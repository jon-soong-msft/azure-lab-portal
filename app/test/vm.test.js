const assert = require('node:assert/strict');
const { test } = require('node:test');
const net = require('node:net');
const { createVmControl, createCooldowns, powerStateFrom, probeTcp } = require('../src/vm');

const VM_ID = '/subscriptions/s/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/vm-student01';

function fakeArm(handler) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, method: opts.method, auth: opts.headers.Authorization });
    return handler(url, opts);
  };
  return { calls, fetchImpl };
}

test('reads the power state from an ARM instance view', () => {
  assert.equal(powerStateFrom({ statuses: [{ code: 'ProvisioningState/succeeded' }, { code: 'PowerState/deallocated' }] }), 'deallocated');
  assert.equal(powerStateFrom({}), 'unknown');
});

test('azure control restarts and starts the VM with the managed identity token', async () => {
  const { calls, fetchImpl } = fakeArm(async () => ({ ok: false, status: 202, json: async () => ({}) }));
  const credential = { getToken: async (scope) => ({ token: `token-for-${scope}` }) };
  const { azureVmControl } = loadInternals();
  const control = azureVmControl({ credential, fetchImpl, probe: async () => true });
  await control.restart({ resourceId: VM_ID });
  await control.start({ resourceId: VM_ID });
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [
    ['POST', `https://management.azure.com${VM_ID}/restart?api-version=2024-07-01`],
    ['POST', `https://management.azure.com${VM_ID}/start?api-version=2024-07-01`],
  ]);
  assert.equal(calls[0].auth, 'Bearer token-for-https://management.azure.com/.default');
});

test('azure status only probes RDP while the VM is running', async () => {
  const probes = [];
  const credential = { getToken: async () => ({ token: 't' }) };
  const { azureVmControl } = loadInternals();
  for (const [power, expectedReady] of [['running', true], ['deallocated', false]]) {
    const { fetchImpl } = fakeArm(async () => ({ ok: true, status: 200, json: async () => ({ statuses: [{ code: `PowerState/${power}` }] }) }));
    const control = azureVmControl({ credential, fetchImpl, probe: async (host) => { probes.push(host); return true; } });
    const status = await control.status({ resourceId: VM_ID, host: '10.0.0.4' });
    assert.deepEqual(status, { powerState: power, rdpReady: expectedReady });
  }
  assert.deepEqual(probes, ['10.0.0.4']);
});

test('azure errors surface the HTTP status', async () => {
  const { fetchImpl } = fakeArm(async () => ({ ok: false, status: 403, text: async () => 'AuthorizationFailed' }));
  const { azureVmControl } = loadInternals();
  const control = azureVmControl({ credential: { getToken: async () => ({ token: 't' }) }, fetchImpl });
  await assert.rejects(control.restart({ resourceId: VM_ID }), (err) => err.status === 403 && /AuthorizationFailed/.test(err.message));
});

test('mock control transitions through starting back to running', async () => {
  const control = createVmControl({ mode: 'mock', transitionMs: 50, initialPowerState: 'deallocated' });
  const vm = { resourceId: VM_ID };
  assert.equal((await control.status(vm)).powerState, 'deallocated');
  await control.start(vm);
  assert.deepEqual(await control.status(vm), { powerState: 'starting', rdpReady: false });
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(await control.status(vm), { powerState: 'running', rdpReady: true });
});

test('controls are disabled unless a mode is configured', () => {
  assert.equal(createVmControl({ mode: 'off' }), null);
});

test('cooldowns are per seat and per action', () => {
  const cooldowns = createCooldowns({ restartSeconds: 180, startSeconds: 60 });
  cooldowns.record('a', 'restart', 1_000);
  assert.equal(cooldowns.retryAfterSeconds('a', 'restart', 61_000), 120);
  assert.equal(cooldowns.retryAfterSeconds('a', 'start', 61_000), 0);
  assert.equal(cooldowns.retryAfterSeconds('b', 'restart', 61_000), 0);
  assert.equal(cooldowns.retryAfterSeconds('a', 'restart', 181_001), 0);
  cooldowns.record('a', 'start', 0);
  cooldowns.clear('a', 'start');
  assert.equal(cooldowns.retryAfterSeconds('a', 'start', 1), 0);
});

test('RDP probe detects an open and a closed port', async () => {
  const server = net.createServer((s) => s.end());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  assert.equal(await probeTcp('127.0.0.1', port, 1000), true);
  server.close();
  await new Promise((r) => server.once('close', r));
  assert.equal(await probeTcp('127.0.0.1', port, 1000), false);
  assert.equal(await probeTcp('', port, 1000), false);
});

function loadInternals() {
  return { azureVmControl: require('../src/vm').azureVmControl };
}
