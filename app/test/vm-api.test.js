const assert = require('node:assert/strict');
const { test } = require('node:test');
const { startServer, login, call } = require('./helpers/server');

const VM_A = '/subscriptions/s/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/vm-a';
const seats = (extra = {}) => JSON.stringify([
  { id: 'a', accessCode: 'code-a', vm: { host: '127.0.0.1', resourceId: VM_A }, ...extra },
  { id: 'b', accessCode: 'code-b', vm: { host: '127.0.0.1' } },
]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('attendees can restart only their own VM, with a cooldown', async () => {
  const server = await startServer({ STUDENTS_JSON: seats(), VM_CONTROL_MODE: 'mock', VM_MOCK_TRANSITION_MS: '300' });
  try {
    const { base } = server;
    assert.equal((await call(base, null, 'GET', '/api/vm/status')).status, 401);
    assert.equal((await call(base, null, 'POST', '/api/vm/restart')).status, 401);

    const a = await login(base, 'code-a');
    const me = await (await call(base, a, 'GET', '/api/me')).json();
    assert.equal(me.vm.controls, true);
    assert.deepEqual(await (await call(base, a, 'GET', '/api/vm/status')).json(),
      { powerState: 'running', rdpReady: true, busy: false, canStart: false, restartRetryAfterSeconds: 0 });

    assert.equal((await call(base, a, 'POST', '/api/vm/restart')).status, 202);
    const second = await call(base, a, 'POST', '/api/vm/restart');
    assert.equal(second.status, 429);
    assert.ok(Number(second.headers.get('retry-after')) > 0);
    assert.match((await second.json()).error, /wait/);

    const during = await (await call(base, a, 'GET', '/api/vm/status')).json();
    assert.equal(during.powerState, 'starting');
    assert.equal(during.busy, true);
    assert.ok(during.restartRetryAfterSeconds > 0);
    await sleep(400);
    assert.equal((await (await call(base, a, 'GET', '/api/vm/status')).json()).powerState, 'running');

    assert.equal((await call(base, a, 'POST', '/api/vm/start')).status, 409);
    assert.match(server.output(), /"event":"vm\.restart","seat":"a"/);

    const b = await login(base, 'code-b');
    assert.equal((await (await call(base, b, 'GET', '/api/me')).json()).vm.controls, false);
    assert.equal((await call(base, b, 'GET', '/api/vm/status')).status, 501);
    // A client-supplied VM ID is ignored: seat b still has no VM it may control.
    assert.equal((await call(base, b, 'POST', '/api/vm/restart', { resourceId: VM_A })).status, 501);
  } finally {
    server.stop();
  }
});

test('a stopped VM can be started and is reported as such', async () => {
  const server = await startServer({
    STUDENTS_JSON: seats(), VM_CONTROL_MODE: 'mock', VM_MOCK_TRANSITION_MS: '200', VM_MOCK_INITIAL_STATE: 'deallocated',
  });
  try {
    const a = await login(server.base, 'code-a');
    const stopped = await (await call(server.base, a, 'GET', '/api/vm/status')).json();
    assert.equal(stopped.canStart, true);
    assert.equal(stopped.rdpReady, false);
    assert.equal((await call(server.base, a, 'POST', '/api/vm/restart')).status, 409);
    assert.equal((await call(server.base, a, 'POST', '/api/vm/start')).status, 202);
    assert.equal((await call(server.base, a, 'POST', '/api/vm/start')).status, 429);
    await sleep(300);
    const running = await (await call(server.base, a, 'GET', '/api/vm/status')).json();
    assert.equal(running.powerState, 'running');
    assert.equal(running.canStart, false);
  } finally {
    server.stop();
  }
});

test('VM controls are hidden when disabled', async () => {
  const server = await startServer({ STUDENTS_JSON: seats(), VM_CONTROL_MODE: 'off' });
  try {
    const a = await login(server.base, 'code-a');
    assert.equal((await (await call(server.base, a, 'GET', '/api/me')).json()).vm.controls, false);
    assert.equal((await call(server.base, a, 'POST', '/api/vm/restart')).status, 501);
  } finally {
    server.stop();
  }
});
