import { createHash } from 'node:crypto';
import type { Cloud } from '../cloud/cloud';
import type { Config } from '../config';
import { newActivationCode, newId, newVmPassword, nowIso, seatId, seatName } from '../domain/ids';
import { seatIp } from '../domain/network';
import { tapMinutes } from '../domain/schedule';
import type { Lab, LabEvent, Seat } from '../domain/types';
import type { Store } from '../store/store';

export interface Deps {
  store: Store;
  cloud: Cloud;
  config: Config;
  /** Compiled infra/lab/lab.bicep. */
  labTemplate: unknown;
  now: () => Date;
}

/** Serializes lab-account allocation so two labs never pick the same pool account. */
export class Mutex {
  private tail: Promise<void> = Promise.resolve();
  async run<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise((r) => (release = r));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}
export const accountsLock = new Mutex();

export async function logEvent(store: Store, e: Omit<LabEvent, 'id' | 'at'> & { at?: string }): Promise<void> {
  await store.events.add({ id: newId(), at: e.at ?? nowIso(), ...e });
}

export function foundryAccountName(subscriptionId: string, labId: string): string {
  const hash = createHash('sha256').update(`${subscriptionId}/${labId}`).digest('hex').slice(0, 8);
  return `aif-${labId}-${hash}`;
}

export const vmPasswordSecretName = (labId: string, seat: string) => `vm-${labId}-${seat}`;
export const tapSecretName = (labId: string, seat: string) => `tap-${labId}-${seat}`;

/** Activation codes must be unique across every lab that isn't deleted. */
export async function uniqueActivationCode(store: Store): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = newActivationCode();
    if (!(await store.seats.findByCode(code))) return code;
  }
  throw new Error('Could not generate a unique activation code');
}

export async function createSeats(store: Store, lab: Lab, fromNumber: number, count: number): Promise<Seat[]> {
  const created: Seat[] = [];
  for (let n = fromNumber; n < fromNumber + count; n++) {
    const now = nowIso();
    created.push(
      await store.seats.create({
        id: seatId(lab.id, n),
        labId: lab.id,
        name: seatName(n),
        number: n,
        label: '',
        accessCode: await uniqueActivationCode(store),
        status: 'pending',
        sessionGeneration: 1,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }
  return created;
}

/** Converts the template's local HHmm shutdown time to UTC (the VM schedule uses UTC). */
export function shutdownTimeUtc(hhmm: string, timeZone: string | undefined, at: Date): string {
  if (!timeZone) return hhmm;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(at);
  const offset = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(offset);
  const offsetMinutes = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  const local = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(2));
  const utc = (((local - offsetMinutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(utc / 60)).padStart(2, '0')}${String(utc % 60).padStart(2, '0')}`;
}

export async function ensureVmPassword(deps: Deps, lab: Lab, seat: Seat): Promise<string> {
  const name = vmPasswordSecretName(lab.id, seat.name);
  const existing = await deps.cloud.secrets.get(name);
  if (existing) return existing;
  const password = newVmPassword();
  await deps.cloud.secrets.set(name, password);
  return password;
}

export async function deploymentParameters(deps: Deps, lab: Lab, seats: Seat[]): Promise<Record<string, unknown>> {
  const { config } = deps;
  const active = seats.filter((s) => s.status !== 'deleted');
  const passwords: Record<string, string> = {};
  for (const s of active) passwords[s.name] = await ensureVmPassword(deps, lab, s);
  return {
    labId: lab.id,
    location: lab.region,
    platformResourceGroup: config.platformResourceGroup,
    vnetName: config.vnetName,
    natGatewayId: config.natGatewayId,
    appsSubnetPrefix: config.appsSubnetPrefix,
    subnetPrefix: lab.subnetPrefix,
    seats: active.map((s) => ({ name: s.name, principalId: s.entra?.objectId ?? '', privateIp: seatIp(lab.subnetPrefix!, s.number) })),
    vmPasswords: passwords,
    vmSize: lab.vmSize,
    osFlavor: lab.template.environment.os,
    vmAdminUsername: lab.vmAdminUsername,
    autoShutdownTime: shutdownTimeUtc(lab.template.environment.autoShutdownTime, lab.schedule?.timeZone, deps.now()),
    timeZoneId: 'UTC',
    foundryAccountName: foundryAccountName(config.subscriptionId, lab.id),
    models: lab.template.environment.foundry.models.map(({ kind: _kind, ...m }) => m),
    portalPrincipalId: config.portalPrincipalId,
    labVmOperatorRoleId: config.labVmOperatorRoleId,
    tags: { labId: lab.id, labName: lab.name.slice(0, 200), platform: 'lab-portal' },
  };
}

/** Tracks running time per VM so live cost estimates don't depend on billing data. */
export function recordPower(seat: Seat, powerState: string, at: string): void {
  if (!seat.vm) return;
  const running = powerState === 'running' || powerState === 'starting';
  seat.vm.powerState = powerState;
  seat.vm.powerStateAt = at;
  if (running && !seat.vm.runningSince) seat.vm.runningSince = at;
  if (!running && seat.vm.runningSince) {
    seat.vm.accumulatedSeconds = (seat.vm.accumulatedSeconds ?? 0) + Math.max(0, (Date.parse(at) - Date.parse(seat.vm.runningSince)) / 1000);
    seat.vm.runningSince = null;
  }
  if (!running) seat.vm.rdpReady = false;
}

export function seatRuntimeSeconds(seat: Seat, now: Date): number {
  const acc = seat.vm?.accumulatedSeconds ?? 0;
  const since = seat.vm?.runningSince ? Math.max(0, (now.getTime() - Date.parse(seat.vm.runningSince)) / 1000) : 0;
  return acc + since;
}

async function inBatches<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<PromiseSettledResult<void>[]> {
  const results: PromiseSettledResult<void>[] = [];
  for (let i = 0; i < items.length; i += size) results.push(...(await Promise.allSettled(items.slice(i, i + size).map(fn))));
  return results;
}

function failures(results: PromiseSettledResult<void>[], seats: Seat[]): string[] {
  return results.flatMap((r, i) => (r.status === 'rejected' ? [`${seats[i].name}: ${(r.reason as Error).message}`] : []));
}

export async function startVms(deps: Deps, lab: Lab, seats: Seat[]): Promise<string> {
  const targets = seats.filter((s) => s.vm?.resourceId);
  const results = await inBatches(targets, 10, async (s) => {
    const state = await deps.cloud.vmPowerState(s.vm!.resourceId);
    if (state !== 'running') await deps.cloud.startVm(s.vm!.resourceId);
    await deps.store.seats.update(lab.id, s.id, (x) => recordPower(x, 'running', nowIso()));
  });
  const failed = failures(results, targets);
  if (failed.length) throw new Error(`Could not start ${failed.length} VM(s): ${failed.join('; ')}`);
  return `${targets.length} VM(s) running`;
}

export async function deallocateVms(deps: Deps, lab: Lab, seats: Seat[]): Promise<string> {
  const targets = seats.filter((s) => s.vm?.resourceId);
  const results = await inBatches(targets, 10, async (s) => {
    await deps.cloud.deallocateVm(s.vm!.resourceId);
    await deps.store.seats.update(lab.id, s.id, (x) => recordPower(x, 'deallocated', nowIso()));
  });
  const failed = failures(results, targets);
  if (failed.length) throw new Error(`Could not stop ${failed.length} VM(s): ${failed.join('; ')}`);
  return `${targets.length} VM(s) deallocated`;
}

/** Waits until each VM's desktop accepts RDP; seats that never answer are flagged rather than failing the lab. */
export async function waitForRdp(deps: Deps, lab: Lab, seats: Seat[], timeoutMs = 10 * 60_000, intervalMs = 10_000): Promise<string> {
  const pending = new Map(seats.filter((s) => s.vm?.privateIp).map((s) => [s.id, s]));
  const deadline = Date.now() + timeoutMs;
  while (pending.size && Date.now() < deadline) {
    for (const s of [...pending.values()]) {
      if (await deps.cloud.probeRdp(s.vm!.privateIp)) {
        pending.delete(s.id);
        await deps.store.seats.update(lab.id, s.id, (x) => { if (x.vm) x.vm.rdpReady = true; delete x.lastError; });
      }
    }
    if (pending.size) await new Promise((r) => setTimeout(r, intervalMs));
  }
  for (const s of pending.values()) {
    await deps.store.seats.update(lab.id, s.id, (x) => { if (x.vm) x.vm.rdpReady = false; x.lastError = 'The desktop did not respond to RDP in time. Try restarting this seat.'; });
  }
  return pending.size ? `${seats.length - pending.size} of ${seats.length} desktops ready; ${pending.size} not responding` : `${seats.length} desktop(s) ready`;
}

/** Enables a lab account and remembers when it switched from disabled to enabled (Entra needs minutes to propagate it). */
async function enableAccount(deps: Deps, lab: Lab, seat: Seat): Promise<void> {
  await deps.cloud.accounts.setEnabled(seat.entra!.objectId, true);
  await deps.store.seats.update(lab.id, seat.id, (x) => {
    if (!x.entra) return;
    if (x.entra.enabled !== true) x.entra.enabledAt = nowIso();
    x.entra.enabled = true;
  });
}

/** Enables lab accounts ahead of time so Entra has propagated them by the time attendees sign in. */
export async function activateAccounts(deps: Deps, lab: Lab, seats: Seat[]): Promise<string> {
  const targets = seats.filter((s) => s.entra?.objectId);
  const results = await inBatches(targets, 5, (s) => enableAccount(deps, lab, s));
  const failed = failures(results, targets);
  if (failed.length) throw new Error(`Could not enable ${failed.length} lab account(s): ${failed.join('; ')}`);
  return `${targets.length} lab account(s) enabled`;
}

/**
 * Waits until recently enabled lab accounts have had time to propagate in Entra; signing in to a just-enabled account
 * can fail for a few minutes with "Your account has been locked".
 */
export async function waitForAccounts(deps: Deps, lab: Lab, seats: Seat[], progress?: (detail: string) => Promise<void>): Promise<string> {
  const windowMs = deps.config.accountActivationSeconds * 1000;
  const current = await Promise.all(seats.map((s) => deps.store.seats.get(lab.id, s.id)));
  const latest = Math.max(0, ...current.map((s) => (s?.entra?.enabled && s.entra.enabledAt ? Date.parse(s.entra.enabledAt) : 0)));
  const readyAt = latest + windowMs;
  const started = Date.now();
  if (!latest || windowMs <= 0 || readyAt <= started) return 'Lab accounts are active';
  while (Date.now() < readyAt) {
    const left = readyAt - Date.now();
    await progress?.(`Waiting for Microsoft Entra to activate the lab accounts (about ${Math.ceil(left / 60_000)} min left)`);
    await new Promise((r) => setTimeout(r, Math.min(left, 15_000)));
  }
  return `Lab accounts are active (waited ${Math.round((Date.now() - started) / 1000)} s for Microsoft Entra)`;
}

/** Enables each lab account and issues a fresh multi-use Temporary Access Pass, stored in Key Vault for the portal. */
export async function issueTaps(deps: Deps, lab: Lab, seats: Seat[]): Promise<string> {
  const targets = seats.filter((s) => s.entra?.objectId);
  const minutes = tapMinutes(lab.schedule, lab.template.tapLifetimeMinutes, deps.config.tapMaxMinutes, deps.now());
  const results = await inBatches(targets, 5, async (s) => {
    await enableAccount(deps, lab, s);
    const { tap, expiresAt } = await deps.cloud.accounts.issueTap(s.entra!.objectId, minutes);
    const secret = tapSecretName(lab.id, s.name);
    await deps.cloud.secrets.set(secret, tap);
    await deps.store.seats.update(lab.id, s.id, (x) => {
      x.entra = { ...x.entra!, tapSecret: secret, tapIssuedAt: nowIso(), tapExpiresAt: expiresAt };
    });
  });
  const failed = failures(results, targets);
  if (failed.length) throw new Error(`Could not issue ${failed.length} Temporary Access Pass(es): ${failed.join('; ')}`);
  return `${targets.length} Temporary Access Pass(es) issued for ${minutes} minutes`;
}

/** Ends attendee access: portal sessions, Entra sessions, TAPs and the accounts themselves. */
export async function revokeAccess(deps: Deps, lab: Lab, seats: Seat[]): Promise<string> {
  for (const s of seats) {
    await deps.store.seats.update(lab.id, s.id, (x) => { x.sessionGeneration += 1; });
  }
  const targets = seats.filter((s) => s.entra?.objectId);
  const results = await inBatches(targets, 5, async (s) => {
    const id = s.entra!.objectId;
    await deps.cloud.accounts.deleteTaps(id);
    await deps.cloud.accounts.setEnabled(id, false);
    await deps.cloud.accounts.revokeSessions(id);
    if (s.entra?.tapSecret) await deps.cloud.secrets.set(s.entra.tapSecret, ' ');
    await deps.store.seats.update(lab.id, s.id, (x) => {
      if (x.entra) {
        delete x.entra.tapIssuedAt;
        delete x.entra.tapExpiresAt;
        delete x.entra.enabledAt;
        x.entra.enabled = false;
      }
    });
  });
  const failed = failures(results, targets);
  if (failed.length) throw new Error(`Could not fully revoke access for ${failed.length} seat(s): ${failed.join('; ')}`);
  return `Access revoked for ${seats.length} seat(s)`;
}

export async function rotateCode(deps: Deps, lab: Lab, seat: Seat): Promise<Seat> {
  const code = await uniqueActivationCode(deps.store);
  return deps.store.seats.update(lab.id, seat.id, (x) => { x.accessCode = code; x.sessionGeneration += 1; });
}
