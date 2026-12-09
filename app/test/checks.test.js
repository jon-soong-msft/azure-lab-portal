const test = require('node:test');
const assert = require('node:assert');
const { runCheck, setCredential } = require('../src/checks');

setCredential({ getToken: async () => ({ token: 'fake' }) });
const config = { foundry: { endpoint: 'https://acct.services.ai.azure.com', agentsApiVersion: '2025-11-15-preview' }, validationMode: 'foundry' };
const lab = {
  checks: {
    exists: { type: 'foundry-prompt-agent', agentName: 'contoso-travel-agent' },
    instr: { type: 'foundry-prompt-agent', agentName: 'contoso-travel-agent', instructionsContain: 'Contoso' },
  },
};
const student = { id: 's1', foundry: { project: 'proj-s1' } };

function mockAgents(data) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url: String(url), auth: opts.headers.Authorization });
    return { ok: true, json: async () => ({ data, has_more: false }) };
  };
  return calls;
}
const agent = (name, instructions) => ({ object: 'agent', name, versions: { latest: { definition: { kind: 'prompt', model: 'gpt-5-mini', instructions } } } });

test('passes when the named prompt agent exists and calls the project-scoped API', async () => {
  const calls = mockAgents([agent('contoso-travel-agent', 'You are the Contoso Travel assistant')]);
  const r = await runCheck('exists', lab, student, config);
  assert.equal(r.passed, true);
  assert.match(calls[0].url, /\/api\/projects\/proj-s1\/agents\?api-version=2025-11-15-preview/);
  assert.equal(calls[0].auth, 'Bearer fake');
});

test('fails with a helpful message when the name does not match', async () => {
  mockAgents([agent('my-agent', 'x')]);
  const r = await runCheck('exists', lab, student, config);
  assert.equal(r.passed, false);
  assert.match(r.message, /my-agent/);
});

test('checks instructions content', async () => {
  mockAgents([agent('Contoso-Travel-Agent', 'generic helper')]);
  assert.equal((await runCheck('instr', lab, student, config)).passed, false);
  mockAgents([agent('contoso-travel-agent', 'Help CONTOSO staff')]);
  assert.equal((await runCheck('instr', lab, student, config)).passed, true);
});

test('API errors produce a friendly failure', async () => {
  global.fetch = async () => ({ ok: false, status: 403, text: async () => 'forbidden' });
  const r = await runCheck('exists', lab, student, config);
  assert.equal(r.passed, false);
  assert.match(r.message, /try again/);
});
