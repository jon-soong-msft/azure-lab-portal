const { DefaultAzureCredential } = require('@azure/identity');

let credential;
function getCredential() {
  if (!credential) credential = new DefaultAzureCredential();
  return credential;
}

async function listAgents(config, project, endpoint) {
  if (!endpoint) throw new Error('The Foundry endpoint is not configured for this lab');
  const { token } = await getCredential().getToken('https://ai.azure.com/.default');
  const agents = [];
  let after;
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${endpoint}/api/projects/${encodeURIComponent(project)}/agents`);
    url.searchParams.set('api-version', config.foundry.agentsApiVersion);
    url.searchParams.set('limit', '100');
    if (after) url.searchParams.set('after', after);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Foundry API returned ${res.status}: ${body.slice(0, 300)}`);
    }
    const json = await res.json();
    agents.push(...(json.data || []));
    if (!json.has_more || !json.last_id) break;
    after = json.last_id;
  }
  return agents;
}

function agentDefinition(agent) {
  return agent?.versions?.latest?.definition || agent?.definition || {};
}

const checkTypes = {
  // Passes when the student's project contains a prompt agent (optionally with a given name / instruction keyword).
  async 'foundry-prompt-agent'(check, student, config) {
    const project = student.foundry?.project;
    if (!project) return { passed: false, message: 'No Foundry project is assigned to your lab seat.' };
    const endpoint = (student.foundry?.endpoint || config.foundry.endpoint || '').replace(/\/$/, '');
    const agents = await listAgents(config, project, endpoint);
    const prompts = agents.filter((a) => (agentDefinition(a).kind || a.kind || 'prompt') === 'prompt');
    if (prompts.length === 0) return { passed: false, message: `No prompt agents found in project "${project}" yet.` };

    let candidates = prompts;
    if (check.agentName) {
      const wanted = check.agentName.toLowerCase();
      candidates = prompts.filter((a) => (a.name || '').toLowerCase() === wanted);
      if (candidates.length === 0) {
        const names = prompts.map((a) => a.name).join(', ');
        return { passed: false, message: `Found agents (${names}) but none named "${check.agentName}".` };
      }
    }
    if (check.instructionsContain) {
      const kw = check.instructionsContain.toLowerCase();
      const ok = candidates.some((a) => (agentDefinition(a).instructions || '').toLowerCase().includes(kw));
      if (!ok) return { passed: false, message: `Agent found, but its instructions don't mention "${check.instructionsContain}".` };
    }
    return { passed: true, message: check.successMessage || 'Agent found. Nice work!' };
  },
};

async function runCheck(checkId, lab, student, config) {
  const check = lab.checks?.[checkId];
  if (!check) return { passed: false, message: `Unknown check "${checkId}".` };
  if (config.validationMode === 'mock') {
    return { passed: true, message: `[mock] ${check.successMessage || 'Check passed.'}` };
  }
  const impl = checkTypes[check.type];
  if (!impl) return { passed: false, message: `Unsupported check type "${check.type}".` };
  try {
    return await impl(check, student, config);
  } catch (err) {
    console.error(`Check ${checkId} failed for ${student.id}:`, err.message);
    return { passed: false, message: 'Could not verify right now. Wait a moment and try again.' };
  }
}

module.exports = { runCheck, getCredential, setCredential: (c) => { credential = c; } };
