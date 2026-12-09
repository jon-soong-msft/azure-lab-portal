import { describe, expect, it } from 'vitest';
import { harness } from './harness';
import { createLab } from '../src/services/labs';
import { enqueueJob } from '../src/jobs/engine';
import { runReconciler, runScheduler } from '../src/jobs/scheduler';
import { seatAction } from '../src/services/labs';
import { labCosts } from '../src/services/costs';
import { preflight } from '../src/services/planning';
import { SEED_TEMPLATE, SEED_TEMPLATE_ID } from '../src/domain/templates';

describe('lab lifecycle', () => {
  it('provisions, opens, closes, grows, resets and deletes a lab', async () => {
    const { deps, store, fake, engine } = await harness();
    const lab = await createLab(deps, { name: 'Contoso workshop', templateId: SEED_TEMPLATE_ID, seatCount: 2 }, 'instructor@contoso.com');
    expect(lab.state).toBe('draft');
    const seats0 = await store.seats.listByLab(lab.id);
    expect(seats0.map((s) => s.name)).toEqual(['s01', 's02']);
    expect(new Set(seats0.map((s) => s.accessCode)).size).toBe(2);

    // Provision: subnet, pooled accounts, deployment, then VMs deallocated until warm-up.
    await engine.drain();
    let current = (await store.labs.get(lab.id))!;
    expect(current.state).toBe('ready');
    expect(current.subnetPrefix).toBe('10.20.16.0/24');
    expect(current.foundry?.name).toMatch(new RegExp(`^aif-${lab.id}-`));
    let seats = await store.seats.listByLab(lab.id);
    expect(seats.every((s) => s.status === 'ready' && s.vm?.resourceId && s.entra?.objectId)).toBe(true);
    expect(seats[0].vm?.privateIp).toBe('10.20.16.11');
    expect(seats.every((s) => s.vm?.powerState === 'deallocated')).toBe(true);
    expect([...fake.state.vms.values()].every((s) => s === 'deallocated')).toBe(true);
    const account = fake.state.accounts.get(seats[0].entra!.objectId)!;
    expect(account.displayName).toContain('Lab attendee s01');
    expect(account.accountEnabled).toBe(false);
    expect(fake.state.secrets.get(`vm-${lab.id}-s01`)).toHaveLength(24);

    // Open: VMs start, accounts enabled, TAPs issued and stored in Key Vault.
    await enqueueJob(deps, lab.id, 'open', {}, 'instructor@contoso.com');
    await engine.drain();
    current = (await store.labs.get(lab.id))!;
    expect(current.state).toBe('open');
    seats = await store.seats.listByLab(lab.id);
    expect(seats.every((s) => s.vm?.powerState === 'running' && s.vm.rdpReady && s.entra?.tapExpiresAt)).toBe(true);
    expect(fake.state.accounts.get(seats[0].entra!.objectId)!.accountEnabled).toBe(true);
    expect(fake.state.secrets.get(`tap-${lab.id}-s01`)).toBe(fake.state.accounts.get(seats[0].entra!.objectId)!.tap!.tap);
    await expect(enqueueJob(deps, lab.id, 'open', {}, 'x')).rejects.toThrow(/isn't available while the lab is open/);

    // Seat actions run inline and are audited.
    const before = seats[0];
    const rotated = (await seatAction(deps, current, before, 'rotateCode', 'instructor@contoso.com')).seat!;
    expect(rotated.accessCode).not.toBe(before.accessCode);
    expect(rotated.sessionGeneration).toBe(before.sessionGeneration + 1);
    await seatAction(deps, current, rotated, 'restartVm', 'instructor@contoso.com');
    expect(fake.state.restarts).toContain(rotated.vm!.resourceId);

    // Add a seat while open: it gets an account, a VM and a TAP straight away.
    await enqueueJob(deps, lab.id, 'addSeats', { count: 1 }, 'instructor@contoso.com');
    await engine.drain();
    seats = await store.seats.listByLab(lab.id);
    expect(seats.map((s) => s.name)).toEqual(['s01', 's02', 's03']);
    expect(seats[2]).toMatchObject({ status: 'ready', vm: { powerState: 'running', privateIp: '10.20.16.13' } });
    expect(seats[2].entra?.tapExpiresAt).toBeTruthy();
    expect((await store.labs.get(lab.id))!.state).toBe('open');

    // Reset one seat: new VM, new code, new TAP, old portal sessions invalid.
    const s2 = seats[1];
    await seatAction(deps, (await store.labs.get(lab.id))!, s2, 'reset', 'instructor@contoso.com');
    await engine.drain();
    const s2After = (await store.seats.get(lab.id, s2.id))!;
    expect(s2After.accessCode).not.toBe(s2.accessCode);
    expect(s2After.sessionGeneration).toBeGreaterThan(s2.sessionGeneration);
    expect(s2After.status).toBe('ready');
    expect(s2After.entra?.tapExpiresAt).toBeTruthy();

    // Close: codes stop working (state), TAPs deleted, accounts disabled, sessions revoked, VMs deallocated.
    await enqueueJob(deps, lab.id, 'close', {}, 'instructor@contoso.com');
    await engine.drain();
    current = (await store.labs.get(lab.id))!;
    expect(current.state).toBe('closed');
    seats = await store.seats.listByLab(lab.id);
    for (const s of seats) {
      const a = fake.state.accounts.get(s.entra!.objectId)!;
      expect(a.tap).toBeUndefined();
      expect(a.accountEnabled).toBe(false);
      expect(a.revokedAt).toBeTruthy();
      expect(s.vm?.powerState).toBe('deallocated');
      expect(s.entra?.tapExpiresAt).toBeUndefined();
    }

    // Costs are estimated from tracked runtime.
    const costs = await labCosts(deps, current);
    expect(costs.estimateToDate).toBeGreaterThanOrEqual(0);
    expect(costs.estimateLines.map((l) => l.category)).toEqual(expect.arrayContaining(['vm', 'disk']));

    // Delete: accounts go back to the pool, resources and network are removed, seats are retired.
    await enqueueJob(deps, lab.id, 'delete', {}, 'instructor@contoso.com');
    await engine.drain();
    current = (await store.labs.get(lab.id))!;
    expect(current.state).toBe('deleted');
    expect(fake.state.deletedGroups).toContain(`rg-lab-${lab.id}`);
    expect(fake.state.deletedNetworks).toContain(lab.id);
    expect(fake.state.purged).toContain(current.foundry!.name);
    seats = await store.seats.listByLab(lab.id);
    expect(seats.every((s) => s.status === 'deleted')).toBe(true);
    expect(await store.seats.findByCode(s2After.accessCode)).toBeUndefined();
    expect(fake.state.accounts.get(seats[0].entra!.objectId)!.displayName).toBe('Lab attendee (available)');
    expect(fake.state.secrets.has(`vm-${lab.id}-s01`)).toBe(false);

    const events = await store.events.listByLab(lab.id, 200);
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['lab.created', 'job.succeeded', 'seat.rotateCode', 'seat.restartVm']));
  });

  it('keeps VMs running and TAPs issued when asked to warm after provisioning', async () => {
    const { deps, store, engine } = await harness();
    const lab = await createLab(deps, { name: 'Warm lab', templateId: SEED_TEMPLATE_ID, seatCount: 1, warmAfterProvision: true }, 'i');
    await engine.drain();
    expect((await store.labs.get(lab.id))!.state).toBe('warm');
    const [seat] = await store.seats.listByLab(lab.id);
    expect(seat.vm?.powerState).toBe('running');
    expect(seat.entra?.tapExpiresAt).toBeTruthy();
  });

  it('marks the lab failed with the deployment error and allows a retry', async () => {
    let fail = true;
    const { deps, store, engine } = await harness({ cloud: { failDeployment: () => (fail ? 'vm-x: SkuNotAvailable' : undefined) } });
    const lab = await createLab(deps, { name: 'Failing lab', templateId: SEED_TEMPLATE_ID, seatCount: 1 }, 'i');
    await engine.drain();
    let current = (await store.labs.get(lab.id))!;
    expect(current.state).toBe('failed');
    expect(current.lastError).toMatch(/SkuNotAvailable/);
    const [job] = await store.jobs.listByLab(lab.id);
    expect(job.status).toBe('failed');
    expect(job.steps.find((s) => s.name === 'deploy')?.error).toMatch(/SkuNotAvailable/);
    expect(job.steps.find((s) => s.name === 'settle')?.status).toBe('skipped');

    fail = false;
    await enqueueJob(deps, lab.id, 'provision', {}, 'i');
    await engine.drain();
    current = (await store.labs.get(lab.id))!;
    expect(current.state).toBe('ready');
    expect(current.lastError).toBeUndefined();
  });

  it('refuses to provision more seats than there are free pooled accounts', async () => {
    const { deps, store, engine } = await harness({ cloud: { poolSize: 1 } });
    const lab = await createLab(deps, { name: 'Too big', templateId: SEED_TEMPLATE_ID, seatCount: 2 }, 'i');
    await engine.drain();
    const current = (await store.labs.get(lab.id))!;
    expect(current.state).toBe('failed');
    expect(current.lastError).toMatch(/Lab accounts: Needs 2 lab accounts but only 1/);
  });

  it('falls back to an available VM size', async () => {
    const { deps, store, engine } = await harness({ cloud: { restrictedSizes: ['Standard_D2as_v7'] } });
    const lab = await createLab(deps, { name: 'Fallback', templateId: SEED_TEMPLATE_ID, seatCount: 1 }, 'i');
    await engine.drain();
    expect((await store.labs.get(lab.id))!.vmSize).toBe('Standard_D2s_v6');
  });

  it('runs a lab without Entra lab accounts when accounts are turned off', async () => {
    const { deps, store, fake, engine } = await harness({ config: { accountMode: 'none', labUsersAuId: '' }, cloud: { poolSize: 0 } });
    const check = (await preflight(deps, { template: SEED_TEMPLATE, seatCount: 2 })).checks.find((c) => c.id === 'accounts')!;
    expect(check.status).toBe('warning');

    const lab = await createLab(deps, { name: 'VM only', templateId: SEED_TEMPLATE_ID, seatCount: 2 }, 'i');
    await engine.drain();
    expect((await store.labs.get(lab.id))!.state).toBe('ready');
    await enqueueJob(deps, lab.id, 'open', {}, 'i');
    await engine.drain();
    expect((await store.labs.get(lab.id))!.state).toBe('open');
    const seats = await store.seats.listByLab(lab.id);
    expect(seats.every((s) => s.vm?.rdpReady && !s.entra)).toBe(true);

    await enqueueJob(deps, lab.id, 'close', {}, 'i');
    await engine.drain();
    expect((await store.labs.get(lab.id))!.state).toBe('closed');
    await enqueueJob(deps, lab.id, 'delete', {}, 'i');
    await engine.drain();
    expect((await store.labs.get(lab.id))!.state).toBe('deleted');
    expect(fake.state.accounts.size).toBe(0);
  });

  it('enables lab accounts first and only accepts codes once Entra has had time to activate them', async () => {
    const { deps, store, engine } = await harness({ config: { accountActivationSeconds: 1 } });
    const lab = await createLab(deps, { name: 'Activation', templateId: SEED_TEMPLATE_ID, seatCount: 1 }, 'i');
    await engine.drain();
    let [seat] = await store.seats.listByLab(lab.id);
    expect(seat.entra).toMatchObject({ enabled: false });

    const job = await enqueueJob(deps, lab.id, 'open', {}, 'i');
    expect(job.steps.map((s) => s.name)).toEqual(['issue-taps', 'start-vms', 'wait-rdp', 'accounts-ready']);
    expect(job.steps[3].label).toBe('Wait for lab accounts to activate');
    const started = Date.now();
    await engine.drain();
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
    expect((await store.labs.get(lab.id))!.state).toBe('open');
    [seat] = await store.seats.listByLab(lab.id);
    expect(seat.entra).toMatchObject({ enabled: true });
    const enabledAt = seat.entra!.enabledAt;
    const opened = (await store.jobs.listByLab(lab.id)).find((j) => j.type === 'open')!;
    expect(opened.steps.find((s) => s.name === 'accounts-ready')?.detail).toMatch(/waited/);

    // A new TAP for an already-enabled account doesn't restart the activation clock.
    await seatAction(deps, (await store.labs.get(lab.id))!, seat, 'reissueTap', 'i');
    expect((await store.seats.get(lab.id, seat.id))!.entra!.enabledAt).toBe(enabledAt);

    // Closing disables the account again, so reopening waits once more.
    await enqueueJob(deps, lab.id, 'close', {}, 'i');
    await engine.drain();
    [seat] = await store.seats.listByLab(lab.id);
    expect(seat.entra).toMatchObject({ enabled: false });
    expect(seat.entra?.enabledAt).toBeUndefined();
  });

  it('opens a warmed-up lab without waiting again', async () => {
    const { deps, store, engine } = await harness({ config: { accountActivationSeconds: 60 } });
    const lab = await createLab(deps, { name: 'Warm first', templateId: SEED_TEMPLATE_ID, seatCount: 1 }, 'i');
    await engine.drain();
    await enqueueJob(deps, lab.id, 'warmup', {}, 'i');
    await engine.drain();
    const [seat] = await store.seats.listByLab(lab.id);
    // Warm-up normally runs well before the window starts.
    await store.seats.update(lab.id, seat.id, (x) => { x.entra!.enabledAt = new Date(Date.now() - 10 * 60_000).toISOString(); });

    const started = Date.now();
    await enqueueJob(deps, lab.id, 'open', {}, 'i');
    await engine.drain();
    expect(Date.now() - started).toBeLessThan(5_000);
    const opened = (await store.jobs.listByLab(lab.id)).find((j) => j.type === 'open')!;
    expect(opened.steps.find((s) => s.name === 'accounts-ready')?.detail).toBe('Lab accounts are active');
  });
});

describe('scheduler and reconciler', () => {
  it('warms, opens and closes a lab on schedule', async () => {
    const h = await harness();
    const start = new Date(Date.now() + 60 * 60_000);
    const end = new Date(start.getTime() + 2 * 60 * 60_000);
    const lab = await createLab(
      h.deps,
      {
        name: 'Scheduled',
        templateId: SEED_TEMPLATE_ID,
        seatCount: 1,
        schedule: { windows: [{ start: start.toISOString(), end: end.toISOString() }], warmupMinutes: 30, autoWarmup: true, autoOpen: true, autoClose: true, timeZone: 'UTC' },
      },
      'i',
    );
    await h.engine.drain();
    expect((await h.store.labs.get(lab.id))!.state).toBe('ready');

    h.setNow(new Date(start.getTime() - 20 * 60_000));
    await runScheduler(h.deps);
    await h.engine.drain();
    expect((await h.store.labs.get(lab.id))!.state).toBe('warm');

    h.setNow(new Date(start.getTime() + 60_000));
    await runScheduler(h.deps);
    await h.engine.drain();
    expect((await h.store.labs.get(lab.id))!.state).toBe('open');

    // Running the scheduler again within the window changes nothing.
    await runScheduler(h.deps);
    expect(await h.store.jobs.listActive()).toHaveLength(0);

    h.setNow(new Date(end.getTime() + 60_000));
    await runScheduler(h.deps);
    await h.engine.drain();
    const closed = (await h.store.labs.get(lab.id))!;
    expect(closed.state).toBe('closed');
    expect(closed.schedule!.windows[0]).toMatchObject({ warmedAt: expect.any(String), openedAt: expect.any(String), closedAt: expect.any(String) });
  });

  it('notices VMs stopped outside the backoffice (for example by auto-shutdown)', async () => {
    const h = await harness();
    const lab = await createLab(h.deps, { name: 'Reconcile', templateId: SEED_TEMPLATE_ID, seatCount: 1, warmAfterProvision: true }, 'i');
    await h.engine.drain();
    const [seat] = await h.store.seats.listByLab(lab.id);
    h.fake.state.vms.set(seat.vm!.resourceId, 'deallocated');
    await runReconciler(h.deps);
    const after = (await h.store.seats.get(lab.id, seat.id))!;
    expect(after.vm).toMatchObject({ powerState: 'deallocated', rdpReady: false, runningSince: null });
    expect(after.vm!.accumulatedSeconds).toBeGreaterThanOrEqual(0);
  });
});
