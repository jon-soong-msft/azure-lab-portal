import { randomBytes, randomUUID } from 'node:crypto';
import type { ActualCosts, Cloud, DeploymentStatus, LabAccount } from './cloud';

export interface FakeCloudOptions {
  /** How long a fake ARM deployment takes. */
  deploymentMs?: number;
  poolSize?: number;
  upnDomain?: string;
  restrictedSizes?: string[];
  failDeployment?: (rg: string, name: string) => string | undefined;
  /** Cost Management totals by resource group; other groups have no billing data yet. */
  actualCosts?: Record<string, number>;
}

interface FakeDeployment {
  rg: string;
  name: string;
  parameters: Record<string, unknown>;
  doneAt: number;
  error?: string;
}

/** In-memory stand-in for Azure and Graph so the backoffice runs locally and in tests without a subscription. */
export function createFakeCloud(opts: FakeCloudOptions = {}) {
  const deploymentMs = opts.deploymentMs ?? 1500;
  const domain = opts.upnDomain ?? 'contoso.onmicrosoft.com';
  const restricted = new Set((opts.restrictedSizes ?? ['Standard_D2s_v5']).map((s) => s.toLowerCase()));
  const state = {
    resourceGroups: new Map<string, Record<string, string>>(),
    deletedGroups: [] as string[],
    deployments: new Map<string, FakeDeployment>(),
    vms: new Map<string, string>(),
    accounts: new Map<string, LabAccount & { tap?: { tap: string; expiresAt: string }; revokedAt?: string }>(),
    secrets: new Map<string, string>(),
    purged: [] as string[],
    deletedNetworks: [] as string[],
    restarts: [] as string[],
  };
  for (let i = 1; i <= (opts.poolSize ?? 60); i++) {
    const id = randomUUID();
    state.accounts.set(id, { objectId: id, upn: `labuser-${String(i).padStart(3, '0')}@${domain}`, displayName: 'Lab attendee (available)', accountEnabled: false });
  }

  const account = (id: string) => {
    const a = state.accounts.get(id);
    if (!a) throw new Error(`Unknown account ${id}`);
    return a;
  };

  function outputs(d: FakeDeployment): DeploymentStatus['outputs'] {
    const p = d.parameters as { labId: string; seats: { name: string; privateIp: string }[]; foundryAccountName: string };
    const sub = '/subscriptions/00000000-0000-0000-0000-000000000000';
    const vms = p.seats.map((s) => {
      const name = `vm-${p.labId}-${s.name}`;
      const id = `${sub}/resourceGroups/${d.rg}/providers/Microsoft.Compute/virtualMachines/${name}`;
      if (!state.vms.has(id)) state.vms.set(id, 'running');
      return { seat: s.name, name, id, privateIp: s.privateIp };
    });
    return {
      vms: { value: vms },
      foundry: {
        value: {
          id: `${sub}/resourceGroups/${d.rg}/providers/Microsoft.CognitiveServices/accounts/${p.foundryAccountName}`,
          name: p.foundryAccountName,
          endpoint: `https://${p.foundryAccountName}.services.ai.azure.com`,
          projects: p.seats.map((s) => `proj-${s.name}`),
        },
      },
    };
  }

  const cloud: Cloud = {
    async vmSkuAvailability(_location, sizes) {
      return sizes.map((size) =>
        restricted.has(size.toLowerCase())
          ? { size, available: false, reason: 'NotAvailableForSubscription', family: 'standardDSv5Family', vcpus: 2 }
          : { size, available: true, family: `${size.replace(/^Standard_D\d+/i, 'standardD').replace(/_v(\d)$/i, 'v$1')}Family`.toLowerCase(), vcpus: Number(/D(\d+)/i.exec(size)?.[1] ?? 2) },
      );
    },
    async vcpuUsage() {
      return new Proxy({} as Record<string, { used: number; limit: number }>, { get: (_t, key) => (typeof key === 'string' ? { used: 0, limit: 100 } : undefined) });
    },
    async modelQuota() {
      return new Proxy({} as Record<string, { used: number; limit: number }>, { get: (_t, key) => (typeof key === 'string' ? { used: 0, limit: 1000 } : undefined) });
    },
    async foundryAccountCount() {
      return [...state.resourceGroups.keys()].length;
    },
    async ensureResourceGroup(name, _location, tags) {
      state.resourceGroups.set(name, tags);
    },
    async startDeployment(rg, name, _template, parameters) {
      if (!state.resourceGroups.has(rg)) throw new Error(`Resource group ${rg} not found`);
      state.deployments.set(`${rg}/${name}`, { rg, name, parameters, doneAt: Date.now() + deploymentMs, error: opts.failDeployment?.(rg, name) });
    },
    async getDeployment(rg, name) {
      const d = state.deployments.get(`${rg}/${name}`);
      if (!d) return { state: 'NotFound' };
      if (Date.now() < d.doneAt) return { state: 'Running' };
      if (d.error) return { state: 'Failed', error: d.error };
      return { state: 'Succeeded', outputs: outputs(d) };
    },
    async deleteResourceGroup(name) {
      state.resourceGroups.delete(name);
      state.deletedGroups.push(name);
      for (const id of [...state.vms.keys()]) if (id.includes(`/resourceGroups/${name}/`)) state.vms.delete(id);
    },
    async purgeFoundryAccount(_location, _rg, name) {
      state.purged.push(name);
      return 'purged' as const;
    },
    async deleteLabNetwork(labId) {
      state.deletedNetworks.push(labId);
    },
    async vmPowerState(id) {
      return state.vms.get(id) ?? 'deleted';
    },
    async startVm(id) {
      state.vms.set(id, 'running');
    },
    async deallocateVm(id) {
      state.vms.set(id, 'deallocated');
    },
    async restartVm(id) {
      state.restarts.push(id);
    },
    async deleteVm(id) {
      state.vms.delete(id);
    },
    async probeRdp(host) {
      return Boolean(host) && [...state.vms.values()].some((s) => s === 'running');
    },
    accounts: {
      async status() {
        return { ready: true, message: `Fake Entra automation (${state.accounts.size} lab accounts).` };
      },
      async listPool() {
        return [...state.accounts.values()].filter((a) => a.upn.startsWith('labuser-')).map(({ tap: _t, revokedAt: _r, ...a }) => a);
      },
      async create(labId, seatName) {
        const id = randomUUID();
        const a = { objectId: id, upn: `labuser-${labId}-${seatName}@${domain}`, displayName: `Lab attendee ${seatName}`, accountEnabled: false };
        state.accounts.set(id, a);
        return a;
      },
      async remove(objectId) {
        state.accounts.delete(objectId);
      },
      async setEnabled(objectId, enabled) {
        account(objectId).accountEnabled = enabled;
      },
      async setDisplayName(objectId, name) {
        account(objectId).displayName = name;
      },
      async issueTap(objectId, minutes) {
        const tap = { tap: randomBytes(6).toString('base64url'), expiresAt: new Date(Date.now() + minutes * 60_000).toISOString() };
        account(objectId).tap = tap;
        return tap;
      },
      async deleteTaps(objectId) {
        delete account(objectId).tap;
      },
      async revokeSessions(objectId) {
        account(objectId).revokedAt = new Date().toISOString();
      },
    },
    secrets: {
      async set(name, value) {
        state.secrets.set(name, value);
      },
      async get(name) {
        return state.secrets.get(name);
      },
      async remove(name) {
        state.secrets.delete(name);
      },
    },
    costs: {
      async prices({ models }) {
        return {
          currency: 'USD',
          vmHourly: 0.0908,
          diskMonthly: 2.4,
          models: Object.fromEntries(models.map((m) => [m.modelName, m.kind === 'embedding' ? { inputPer1M: 0.13, outputPer1M: 0 } : { inputPer1M: 1.25, outputPer1M: 10 }])),
          sources: ['Sample prices (fake cloud).'],
        };
      },
      async actual(rg): Promise<ActualCosts | null> {
        const total = opts.actualCosts?.[rg];
        return total === undefined ? null : { currency: 'USD', total, byService: { 'Azure Container Apps': total }, byResource: {}, byProject: {} };
      },
      async tokenUsage() {
        return [];
      },
    },
  };
  return { cloud, state };
}
