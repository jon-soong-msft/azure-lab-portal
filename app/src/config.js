const fs = require('fs');
const path = require('path');

function required(name) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

function loadStudents() {
  let raw;
  if (process.env.STUDENTS_FILE) {
    raw = fs.readFileSync(process.env.STUDENTS_FILE, 'utf8');
  } else {
    raw = required('STUDENTS_JSON');
    if (!raw.trim().startsWith('[')) raw = Buffer.from(raw, 'base64').toString('utf8');
  }
  const students = JSON.parse(raw);
  for (const s of students) {
    if (!s.id || !s.accessCode || !s.vm || !s.vm.host) {
      throw new Error(`Invalid student entry: ${JSON.stringify({ id: s.id })} (needs id, accessCode, vm.host)`);
    }
  }
  return students;
}

const guacTokenKey = required('GUAC_TOKEN_KEY');
if (Buffer.byteLength(guacTokenKey) !== 32) throw new Error('GUAC_TOKEN_KEY must be exactly 32 bytes');

// file: seats from STUDENTS_JSON/STUDENTS_FILE (single-lab mode, local dev); cosmos: seats and labs managed by the backoffice.
const seatSource = process.env.SEAT_SOURCE === 'cosmos' ? 'cosmos' : 'file';

module.exports = {
  port: parseInt(process.env.PORT || '8080', 10),
  sessionSecret: required('SESSION_SECRET'),
  guacTokenKey,
  seatSource,
  cosmos: { endpoint: process.env.COSMOS_ENDPOINT, database: process.env.COSMOS_DATABASE || 'labs' },
  keyVaultUri: process.env.KEY_VAULT_URI,
  managedIdentityClientId: process.env.AZURE_CLIENT_ID,
  guacd: { host: process.env.GUACD_HOST || '127.0.0.1', port: parseInt(process.env.GUACD_PORT || '4822', 10) },
  vmDefaults: {
    protocol: process.env.VM_PROTOCOL || 'rdp',
    username: process.env.VM_USERNAME,
    password: process.env.VM_PASSWORD,
  },
  labDir: path.resolve(process.env.LAB_DIR || path.join(__dirname, '..', 'labs', process.env.LAB_ID || 'foundry-prompt-agent')),
  secureCookies: process.env.SECURE_COOKIES !== 'false',
  foundry: {
    endpoint: (process.env.FOUNDRY_ENDPOINT || '').replace(/\/$/, ''),
    agentsApiVersion: process.env.FOUNDRY_AGENTS_API_VERSION || '2025-11-15-preview',
  },
  labEndsAt: process.env.LAB_ENDS_AT ? Date.parse(process.env.LAB_ENDS_AT) : null,
  validationMode: process.env.VALIDATION_MODE || 'foundry',
  vmControl: {
    // azure: restart/start through ARM with the portal identity; mock: simulated; off: hidden.
    mode: process.env.VM_CONTROL_MODE || (process.env.VALIDATION_MODE === 'mock' ? 'mock' : 'azure'),
    restartCooldownSeconds: parseInt(process.env.VM_RESTART_COOLDOWN_SECONDS || '180', 10),
    startCooldownSeconds: parseInt(process.env.VM_START_COOLDOWN_SECONDS || '60', 10),
    mockTransitionMs: parseInt(process.env.VM_MOCK_TRANSITION_MS || '1500', 10),
    mockInitialPowerState: process.env.VM_MOCK_INITIAL_STATE || 'running',
  },
  students: seatSource === 'file' ? loadStudents() : [],
};
