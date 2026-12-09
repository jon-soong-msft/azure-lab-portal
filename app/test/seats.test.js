const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createCosmosSource, windowEnd } = require('../src/seats');

// Minimal in-memory stand-ins for the Cosmos containers and Key Vault the portal reads.
function container(docs) {
  const store = new Map(docs.map((d) => [d.id, structuredClone(d)]));
  return {
    store,
    item: (id) => ({
      async read() {
        if (!store.has(id)) throw Object.assign(new Error('not found'), { code: 404 });
        return { resource: structuredClone(store.get(id)) };
      },
    }),
    items: {
      query: ({ parameters }) => ({
        fetchAll: async () => ({ resources: [...store.values()].filter((d) => d.accessCode === parameters[0].value && d.status !== 'deleted') }),
      }),
      upsert: async (doc) => { store.set(doc.id, structuredClone(doc)); },
      create: async (doc) => { store.set(doc.id, structuredClone(doc)); },
    },
  };
}

const lab = (state, extra = {}) => ({
  id: 'abcde',
  state,
  vmAdminUsername: 'labadmin',
  foundry: { endpoint: 'https://aif-abcde.services.ai.azure.com' },
  schedule: { windows: [{ start: '2026-11-10T01:00:00Z', end: '2099-11-10T09:00:00Z' }] },
  template: {
    title: 'Foundry lab',
    durationMinutes: 480,
    instructions: 'Hi {{student.displayName}} {{student.foundry.model}}',
    checks: { 'agent-exists': { type: 'foundry-prompt-agent' } },
    environment: { foundry: { models: [{ deploymentName: 'gpt-5.1', kind: 'chat' }, { deploymentName: 'text-embedding-3-large', kind: 'embedding' }] } },
  },
  ...extra,
});

const seat = (extra = {}) => ({
  id: 'abcde-s01',
  labId: 'abcde',
  name: 's01',
  label: '',
  accessCode: '1111-2222-3333',
  status: 'ready',
  sessionGeneration: 3,
  entra: { upn: 'labuser-001@contoso.com', tapSecret: 'tap-abcde-s01' },
  vm: { privateIp: '10.20.16.11', username: 'labadmin', resourceId: '/subscriptions/s/vm-abcde-s01', passwordSecret: 'vm-abcde-s01' },
  foundry: { project: 'proj-s01' },
  ...extra,
});

function setup(labState = 'open') {
  const containers = { seats: container([seat()]), labs: container([lab(labState)]), activity: container([]), events: container([]) };
  const secrets = { 'vm-abcde-s01': 'Pa55word!', 'tap-abcde-s01': 'TAP-123' };
  const kv = { getSecret: async (name) => (name in secrets ? { value: secrets[name] } : Promise.reject(Object.assign(new Error('nf'), { statusCode: 404 }))) };
  const source = createCosmosSource({}, null, { containers, kv, cacheMs: 0, secretCacheMs: 0 });
  return { source, containers, secrets };
}

test('only open labs accept activation codes, with a reason otherwise', async () => {
  for (const [state, status, re] of [
    ['ready', 403, /hasn't opened yet/],
    ['warm', 403, /hasn't opened yet/],
    ['closed', 403, /closed/],
    ['deleted', 401, /no longer valid/],
  ]) {
    const { source } = setup(state);
    const r = await source.login('1111-2222-3333');
    assert.equal(r.status, status, state);
    assert.match(r.error, re);
  }
  const { source } = setup('open');
  assert.deepEqual(await source.login('1111-2222-3333'), { session: { labId: 'abcde', seatId: 'abcde-s01', gen: 3 } });
  assert.equal((await source.login('9999-9999-9999')).status, 401);
});

test('sessions end when the lab closes, the seat is reset or the code is rotated', async () => {
  const { source, containers } = setup('open');
  const key = { labId: 'abcde', seatId: 'abcde-s01', gen: 3 };
  const s = await source.session(key);
  assert.equal(s.student.displayName, 'Attendee s01');
  assert.deepEqual(s.student.foundry, { project: 'proj-s01', endpoint: 'https://aif-abcde.services.ai.azure.com', model: 'gpt-5.1', embeddingModel: 'text-embedding-3-large' });
  assert.equal(s.student.vm.host, '10.20.16.11');
  assert.equal(s.lab.markdown, 'Hi {{student.displayName}} {{student.foundry.model}}');
  assert.equal(s.lab.endsAt, Date.parse('2099-11-10T09:00:00Z'));

  containers.seats.store.get('abcde-s01').sessionGeneration = 4;
  assert.equal(await source.session(key), null);
  containers.seats.store.get('abcde-s01').sessionGeneration = 3;
  containers.labs.store.get('abcde').state = 'closed';
  assert.equal(await source.session(key), null);
});

test('reads VM credentials and the TAP from Key Vault, tolerating a missing TAP', async () => {
  const { source, secrets } = setup('open');
  const { student } = await source.session({ labId: 'abcde', seatId: 'abcde-s01', gen: 3 });
  assert.deepEqual(await source.secrets(student), { vmPassword: 'Pa55word!', tap: 'TAP-123', tapType: 'Temporary Access Pass' });
  secrets['tap-abcde-s01'] = ' ';
  assert.equal((await source.secrets(student)).tap, undefined);
  delete secrets['tap-abcde-s01'];
  assert.equal((await source.secrets(student)).tap, undefined);
});

test('records activity for the instructor view, merging check results', async () => {
  const { source, containers } = setup('open');
  const { student } = await source.session({ labId: 'abcde', seatId: 'abcde-s01', gen: 3 });
  await source.activity(student, { checks: { a: { passed: false, at: 't1', message: 'no' } } });
  await source.activity(student, { checks: { b: { passed: true, at: 't2', message: 'yes' } }, vmActions: [{ action: 'restart', at: 't3' }] });
  const doc = containers.activity.store.get('abcde-s01');
  assert.deepEqual(Object.keys(doc.checks), ['a', 'b']);
  assert.equal(doc.labId, 'abcde');
  assert.equal(doc.vmActions.length, 1);
  await source.event(student, 'vm.restart', 'Attendee used restart VM');
  assert.equal([...containers.events.store.values()][0].actor, 'attendee');
});

test('the countdown uses the current or next schedule window', () => {
  const now = Date.parse('2026-11-10T05:00:00Z');
  const schedule = { windows: [{ start: '2026-11-11T01:00:00Z', end: '2026-11-11T09:00:00Z' }, { start: '2026-11-10T01:00:00Z', end: '2026-11-10T09:00:00Z' }] };
  assert.equal(windowEnd(schedule, now), Date.parse('2026-11-10T09:00:00Z'));
  assert.equal(windowEnd(null, now), null);
});
