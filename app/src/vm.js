const net = require('net');

const ARM_ENDPOINT = 'https://management.azure.com';
const COMPUTE_API_VERSION = '2024-07-01';
const TRANSITIONAL = new Set(['starting', 'stopping', 'deallocating']);

// Returns true when something accepts TCP connections on host:port (the VM's RDP listener).
function probeTcp(host, port = 3389, timeoutMs = 3000) {
  return new Promise((resolve) => {
    if (!host) return resolve(false);
    const socket = net.connect({ host, port });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function powerStateFrom(instanceView) {
  const status = (instanceView?.statuses || []).find((s) => String(s.code).startsWith('PowerState/'));
  return status ? status.code.split('/')[1] : 'unknown';
}

// Azure: ARM calls with the portal's managed identity, which only holds the Lab VM Operator role.
function azureVmControl({ credential, fetchImpl = fetch, probe = probeTcp }) {
  async function arm(method, resourceId, action) {
    const { token } = await credential.getToken(`${ARM_ENDPOINT}/.default`);
    const url = `${ARM_ENDPOINT}${resourceId}/${action}?api-version=${COMPUTE_API_VERSION}`;
    const res = await fetchImpl(url, { method, headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok && res.status !== 202) {
      const body = await res.text().catch(() => '');
      throw Object.assign(new Error(`Azure returned ${res.status} for ${action}: ${body.slice(0, 300)}`), { status: res.status });
    }
    return res.status === 204 || res.status === 202 ? null : res.json();
  }
  return {
    async status(vm) {
      const view = await arm('GET', vm.resourceId, 'instanceView');
      const powerState = powerStateFrom(view);
      const rdpReady = powerState === 'running' ? await probe(vm.host, vm.port || 3389) : false;
      return { powerState, rdpReady };
    },
    async restart(vm) {
      await arm('POST', vm.resourceId, 'restart');
    },
    async start(vm) {
      await arm('POST', vm.resourceId, 'start');
    },
  };
}

// Mock: in-memory power states for local development and tests (no Azure calls).
function mockVmControl({ transitionMs = 1500, initialPowerState = 'running' } = {}) {
  const vms = new Map();
  const state = (vm) => {
    let s = vms.get(vm.resourceId);
    if (!s) {
      s = { powerState: initialPowerState, until: 0, next: initialPowerState };
      vms.set(vm.resourceId, s);
    }
    if (s.until && Date.now() >= s.until) Object.assign(s, { powerState: s.next, until: 0 });
    return s;
  };
  const transition = (vm, during, next) => Object.assign(state(vm), { powerState: during, next, until: Date.now() + transitionMs });
  return {
    async status(vm) {
      const s = state(vm);
      return { powerState: s.powerState, rdpReady: s.powerState === 'running' };
    },
    async restart(vm) {
      transition(vm, 'starting', 'running');
    },
    async start(vm) {
      transition(vm, 'starting', 'running');
    },
    setPowerState(resourceId, powerState) {
      vms.set(resourceId, { powerState, until: 0, next: powerState });
    },
  };
}

function createVmControl({ mode, credential, transitionMs, initialPowerState } = {}) {
  if (mode === 'mock') return mockVmControl({ transitionMs, initialPowerState });
  if (mode === 'azure') return azureVmControl({ credential });
  return null;
}

// Per-seat cooldowns so a stuck attendee can't hammer Azure with restart requests.
function createCooldowns({ restartSeconds = 180, startSeconds = 60 } = {}) {
  const last = new Map();
  const limits = { restart: restartSeconds * 1000, start: startSeconds * 1000 };
  return {
    retryAfterSeconds(seatKey, action, now = Date.now()) {
      const at = last.get(`${seatKey}:${action}`);
      if (!at) return 0;
      const remaining = at + limits[action] - now;
      return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
    },
    record(seatKey, action, now = Date.now()) {
      last.set(`${seatKey}:${action}`, now);
    },
    clear(seatKey, action) {
      last.delete(`${seatKey}:${action}`);
    },
  };
}

module.exports = { createVmControl, createCooldowns, powerStateFrom, probeTcp, azureVmControl, TRANSITIONAL };
