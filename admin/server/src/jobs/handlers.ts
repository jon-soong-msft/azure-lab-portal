import { allocateLabSubnet } from '../domain/network';
import { nowIso } from '../domain/ids';
import type { Job, JobType, Lab, Seat } from '../domain/types';
import { preflight } from '../services/planning';
import {
  accountsLock,
  activateAccounts,
  deallocateVms,
  deploymentParameters,
  issueTaps,
  recordPower,
  revokeAccess,
  rotateCode,
  startVms,
  tapSecretName,
  vmPasswordSecretName,
  waitForAccounts,
  waitForRdp,
  createSeats,
  type Deps,
} from './common';

export interface StepContext extends Deps {
  job: Job;
  lab(): Promise<Lab>;
  /** All seats of the lab that aren't deleted. */
  seats(): Promise<Seat[]>;
  /** Seats this job works on (one seat for resetSeat, the new seats for addSeats, otherwise all). */
  targetSeats(): Promise<Seat[]>;
  progress(detail: string): Promise<void>;
  setParams(patch: Record<string, unknown>): Promise<void>;
}

export interface StepDef {
  name: string;
  label: string;
  /** Keep going if this step fails (used when tearing down access, where partial success still matters). */
  continueOnError?: boolean;
  run(ctx: StepContext): Promise<string | void>;
}

const running = (lab: Lab, job: Job) => ['warm', 'open'].includes(String(job.params.fromState ?? lab.state));

const preflightStep: StepDef = {
  name: 'preflight',
  label: 'Check capacity and quotas',
  async run(ctx) {
    const lab = await ctx.lab();
    if (lab.foundry) return 'Already provisioned; skipped';
    const r = await preflight(ctx, { template: lab.template, seatCount: (await ctx.seats()).length, vmSize: lab.vmSize, region: lab.region });
    const errors = r.checks.filter((c) => c.status === 'error');
    if (errors.length) throw new Error(errors.map((e) => `${e.label}: ${e.detail}`).join(' '));
    if (r.vmSize !== lab.vmSize) await ctx.store.labs.update(lab.id, (l) => { l.vmSize = r.vmSize; });
    return `Using ${r.vmSize}; ${r.checks.filter((c) => c.status === 'warning').length} warning(s)`;
  },
};

const networkStep: StepDef = {
  name: 'network',
  label: 'Allocate a lab subnet',
  async run(ctx) {
    const lab = await ctx.lab();
    if (lab.subnetPrefix) return lab.subnetPrefix;
    const used = (await ctx.store.labs.list()).filter((l) => l.id !== lab.id && l.state !== 'deleted' && l.subnetPrefix).map((l) => l.subnetPrefix!);
    const prefix = allocateLabSubnet(ctx.config.labSubnetPool, used);
    await ctx.store.labs.update(lab.id, (l) => { l.subnetPrefix = prefix; });
    return prefix;
  },
};

const accountsStep: StepDef = {
  name: 'accounts',
  label: 'Assign lab accounts',
  run: (ctx) =>
    accountsLock.run(async () => {
      const lab = await ctx.lab();
      if (ctx.config.accountMode === 'none') return 'Lab accounts are turned off (ACCOUNT_MODE=none)';
      const seats = (await ctx.targetSeats()).filter((s) => !s.entra?.objectId);
      if (!seats.length) return 'Every seat already has a lab account';
      if (ctx.config.accountMode === 'create') {
        for (const s of seats) {
          const a = await ctx.cloud.accounts.create(lab.id, s.name);
          await ctx.store.seats.update(lab.id, s.id, (x) => { x.entra = { upn: a.upn, objectId: a.objectId }; });
        }
        return `${seats.length} lab account(s) created`;
      }
      const pool = await ctx.cloud.accounts.listPool();
      const used = new Set<string>();
      for (const other of await ctx.store.labs.list()) {
        if (other.state === 'deleted') continue;
        for (const s of await ctx.store.seats.listByLab(other.id)) if (s.status !== 'deleted' && s.entra?.objectId) used.add(s.entra.objectId);
      }
      const free = pool.filter((a) => !used.has(a.objectId)).sort((a, b) => a.upn.localeCompare(b.upn));
      if (free.length < seats.length) throw new Error(`Needs ${seats.length} lab accounts but only ${free.length} of ${pool.length} are free. Add accounts with the Entra bootstrap script.`);
      for (const [i, s] of seats.entries()) {
        const a = free[i];
        await ctx.cloud.accounts.setDisplayName(a.objectId, `Lab attendee ${s.name} (${lab.name})`.slice(0, 250));
        await ctx.cloud.accounts.setEnabled(a.objectId, false);
        await ctx.store.seats.update(lab.id, s.id, (x) => { x.entra = { upn: a.upn, objectId: a.objectId, enabled: false }; });
      }
      return `${seats.length} lab account(s) assigned from the pool`;
    }),
};

const deployStep: StepDef = {
  name: 'deploy',
  label: 'Deploy VMs and Foundry',
  async run(ctx) {
    let lab = await ctx.lab();
    const seats = await ctx.seats();
    let name = ctx.job.params.deploymentName as string | undefined;
    if (!name) {
      lab = await ctx.store.labs.update(lab.id, (l) => { l.deploymentCounter += 1; });
      name = `lab-${lab.id}-${lab.deploymentCounter}`;
      await ctx.setParams({ deploymentName: name });
    }
    await ctx.cloud.ensureResourceGroup(lab.resourceGroup, lab.region, { labId: lab.id, labName: lab.name.slice(0, 200), platform: 'lab-portal' });
    let status = await ctx.cloud.getDeployment(lab.resourceGroup, name);
    if (status.state === 'NotFound') {
      for (const s of seats.filter((x) => x.status === 'pending')) await ctx.store.seats.update(lab.id, s.id, (x) => { x.status = 'provisioning'; });
      await ctx.cloud.startDeployment(lab.resourceGroup, name, ctx.labTemplate, await deploymentParameters(ctx, lab, seats));
      status = await ctx.cloud.getDeployment(lab.resourceGroup, name);
    }
    const started = Date.now();
    while (status.state === 'Running' || status.state === 'NotFound') {
      if (Date.now() - started > 120 * 60_000) throw new Error(`Deployment ${name} did not finish within 2 hours`);
      await ctx.progress(`Deploying (${Math.round((Date.now() - started) / 60_000)} min so far)`);
      await new Promise((r) => setTimeout(r, ctx.config.cloudMode === 'fake' ? 200 : 15_000));
      status = await ctx.cloud.getDeployment(lab.resourceGroup, name);
    }
    if (status.state !== 'Succeeded') throw new Error(status.error ?? `Deployment ${status.state}`);

    const vms = (status.outputs?.vms?.value ?? []) as { seat: string; name: string; id: string; privateIp: string }[];
    const foundry = status.outputs?.foundry?.value as { id: string; name: string; endpoint: string } | undefined;
    const at = nowIso();
    for (const vm of vms) {
      const seat = seats.find((s) => s.name === vm.seat);
      if (!seat) continue;
      await ctx.store.seats.update(lab.id, seat.id, (x) => {
        x.vm = {
          ...x.vm,
          name: vm.name,
          resourceId: vm.id,
          privateIp: vm.privateIp,
          username: lab.vmAdminUsername,
          passwordSecret: vmPasswordSecretName(lab.id, x.name),
        };
        if (!x.vm.runningSince && x.vm.powerState !== 'running') recordPower(x, 'running', at);
        x.foundry = { project: `proj-${x.name}` };
        if (x.status === 'provisioning' || x.status === 'pending' || x.status === 'resetting' || x.status === 'failed') x.status = 'ready';
      });
    }
    if (foundry) await ctx.store.labs.update(lab.id, (l) => { l.foundry = { id: foundry.id, name: foundry.name, endpoint: foundry.endpoint }; });
    return `${vms.length} VM(s) and ${foundry ? 'the Foundry resource' : 'no Foundry resource'} deployed`;
  },
};

const startVmsStep: StepDef = {
  name: 'start-vms',
  label: 'Start VMs',
  async run(ctx) {
    return startVms(ctx, await ctx.lab(), await ctx.targetSeats());
  },
};

const waitRdpStep: StepDef = {
  name: 'wait-rdp',
  label: 'Wait for desktops',
  async run(ctx) {
    return waitForRdp(ctx, await ctx.lab(), await ctx.targetSeats(), 10 * 60_000, ctx.config.cloudMode === 'fake' ? 50 : 10_000);
  },
};

const issueTapsStep: StepDef = {
  name: 'issue-taps',
  label: 'Issue Temporary Access Passes',
  async run(ctx) {
    const lab = await ctx.lab();
    const soon = ctx.now().getTime() + 60 * 60_000;
    // A lab that is already warm keeps TAPs that are still good for at least an hour.
    const seats = (await ctx.targetSeats()).filter((s) => !s.entra?.tapExpiresAt || Date.parse(s.entra.tapExpiresAt) < soon || ctx.job.type !== 'open');
    if (!seats.length) return 'Existing Temporary Access Passes are still valid';
    return issueTaps(ctx, lab, seats);
  },
};

const revokeStep: StepDef = {
  name: 'revoke-access',
  label: 'End sessions and revoke access',
  continueOnError: true,
  async run(ctx) {
    return revokeAccess(ctx, await ctx.lab(), await ctx.targetSeats());
  },
};

const deallocateStep: StepDef = {
  name: 'deallocate-vms',
  label: 'Deallocate VMs',
  continueOnError: true,
  async run(ctx) {
    return deallocateVms(ctx, await ctx.lab(), await ctx.targetSeats());
  },
};

/** After provisioning, reset or adding seats: match the lab's running state. */
const settleStep: StepDef = {
  name: 'settle',
  label: 'Match the lab state',
  async run(ctx) {
    const lab = await ctx.lab();
    const seats = await ctx.targetSeats();
    const warm = ctx.job.type === 'provision' ? Boolean(ctx.job.params.warmAfter) : running(lab, ctx.job);
    if (warm) {
      // Accounts first, so Entra propagates them while the VMs start.
      const taps = await issueTaps(ctx, lab, seats);
      await startVms(ctx, lab, seats);
      const rdp = await waitForRdp(ctx, lab, seats, 10 * 60_000, ctx.config.cloudMode === 'fake' ? 50 : 10_000);
      return `${taps}; ${rdp}`;
    }
    return deallocateVms(ctx, lab, seats);
  },
};

/** Reset and add-seats enable accounts before the VM deployment, which then gives Entra time to propagate them. */
const activateAccountsStep: StepDef = {
  name: 'activate-accounts',
  label: 'Activate lab accounts',
  async run(ctx) {
    const lab = await ctx.lab();
    if (!running(lab, ctx.job)) return "The lab isn't running; lab accounts stay disabled until it opens";
    const seats = (await ctx.targetSeats()).filter((s) => s.entra?.objectId);
    if (!seats.length) return 'No lab accounts';
    return activateAccounts(ctx, lab, seats);
  },
};

/** Codes only start working once just-enabled lab accounts can sign in. */
const accountsReadyStep: StepDef = {
  name: 'accounts-ready',
  label: 'Wait for lab accounts to activate',
  async run(ctx) {
    return waitForAccounts(ctx, await ctx.lab(), await ctx.targetSeats(), ctx.progress);
  },
};

const rotateCodesStep: StepDef = {
  name: 'rotate-codes',
  label: 'Issue new activation codes',
  async run(ctx) {
    const lab = await ctx.lab();
    const seats = await ctx.targetSeats();
    for (const s of seats) await rotateCode(ctx, lab, s);
    return `${seats.length} new activation code(s)`;
  },
};

const deleteVmsStep: StepDef = {
  name: 'delete-vms',
  label: 'Delete VMs',
  async run(ctx) {
    const lab = await ctx.lab();
    const seats = (await ctx.targetSeats()).filter((s) => s.vm?.resourceId);
    for (const s of seats) {
      await ctx.store.seats.update(lab.id, s.id, (x) => { x.status = 'resetting'; recordPower(x, 'deleting', nowIso()); });
      await ctx.cloud.deleteVm(s.vm!.resourceId);
    }
    return `${seats.length} VM(s) deleted`;
  },
};

const createSeatsStep: StepDef = {
  name: 'create-seats',
  label: 'Create seats',
  async run(ctx) {
    if (Array.isArray(ctx.job.params.seatIds)) return `${(ctx.job.params.seatIds as string[]).length} seat(s) already created`;
    const lab = await ctx.lab();
    const count = Number(ctx.job.params.count);
    if (!Number.isInteger(count) || count < 1) throw new Error('Seat count must be at least 1');
    const all = await ctx.store.seats.listByLab(lab.id);
    const next = Math.max(0, ...all.map((s) => s.number)) + 1;
    const created = await createSeats(ctx.store, lab, next, count);
    await ctx.store.labs.update(lab.id, (l) => { l.seatCount += count; });
    await ctx.setParams({ seatIds: created.map((s) => s.id) });
    return `${count} seat(s) created`;
  },
};

const releaseAccountsStep: StepDef = {
  name: 'release-accounts',
  label: 'Release lab accounts',
  continueOnError: true,
  async run(ctx) {
    const seats = (await ctx.seats()).filter((s) => s.entra?.objectId);
    for (const s of seats) {
      if (ctx.config.accountMode === 'create') await ctx.cloud.accounts.remove(s.entra!.objectId);
      else {
        await ctx.cloud.accounts.setEnabled(s.entra!.objectId, false);
        await ctx.cloud.accounts.setDisplayName(s.entra!.objectId, 'Lab attendee (available)');
      }
    }
    return `${seats.length} lab account(s) ${ctx.config.accountMode === 'create' ? 'deleted' : 'returned to the pool'}`;
  },
};

const deleteResourcesStep: StepDef = {
  name: 'delete-resources',
  label: 'Delete Azure resources',
  async run(ctx) {
    const lab = await ctx.lab();
    await ctx.cloud.deleteResourceGroup(lab.resourceGroup);
    return `${lab.resourceGroup} deleted`;
  },
};

const purgeFoundryStep: StepDef = {
  name: 'purge-foundry',
  label: 'Purge the Foundry resource',
  continueOnError: true,
  async run(ctx) {
    const lab = await ctx.lab();
    if (!lab.foundry) return 'No Foundry resource';
    const result = await ctx.cloud.purgeFoundryAccount(lab.region, lab.resourceGroup, lab.foundry.name);
    return result === 'purged' ? `${lab.foundry.name} purged` : `Purge of ${lab.foundry.name} requested; Azure finishes it in the background`;
  },
};

const deleteNetworkStep: StepDef = {
  name: 'delete-network',
  label: 'Delete the lab subnet',
  continueOnError: true,
  async run(ctx) {
    const lab = await ctx.lab();
    await ctx.cloud.deleteLabNetwork(lab.id);
    return lab.subnetPrefix ? `${lab.subnetPrefix} released` : 'No subnet';
  },
};

const finalizeDeleteStep: StepDef = {
  name: 'finalize',
  label: 'Clean up secrets and seats',
  async run(ctx) {
    const lab = await ctx.lab();
    const seats = await ctx.seats();
    for (const s of seats) {
      await ctx.cloud.secrets.remove(vmPasswordSecretName(lab.id, s.name)).catch(() => undefined);
      await ctx.cloud.secrets.remove(tapSecretName(lab.id, s.name)).catch(() => undefined);
      await ctx.store.seats.update(lab.id, s.id, (x) => {
        x.status = 'deleted';
        x.accessCode = `deleted-${x.id}`;
        x.sessionGeneration += 1;
        if (x.vm) recordPower(x, 'deleted', nowIso());
      });
    }
    return `${seats.length} seat(s) closed`;
  },
};

export const STEPS: Record<JobType, StepDef[]> = {
  provision: [preflightStep, networkStep, accountsStep, deployStep, settleStep],
  // Accounts are enabled first so Entra propagates them while the VMs start.
  warmup: [issueTapsStep, startVmsStep, waitRdpStep],
  open: [issueTapsStep, startVmsStep, waitRdpStep, accountsReadyStep],
  close: [revokeStep, deallocateStep],
  reset: [revokeStep, rotateCodesStep, deleteVmsStep, activateAccountsStep, deployStep, settleStep],
  resetSeat: [revokeStep, rotateCodesStep, deleteVmsStep, activateAccountsStep, deployStep, settleStep],
  addSeats: [createSeatsStep, accountsStep, activateAccountsStep, deployStep, settleStep],
  delete: [revokeStep, releaseAccountsStep, deleteResourcesStep, purgeFoundryStep, deleteNetworkStep, finalizeDeleteStep],
};

export const STEP_LABELS: Record<string, string> = Object.fromEntries(Object.values(STEPS).flat().map((s) => [s.name, s.label]));
