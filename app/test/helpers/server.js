const { spawn } = require('node:child_process');
const path = require('node:path');

const APP_ROOT = path.resolve(__dirname, '..', '..');

// Starts the portal on a random port and resolves once it is listening.
async function startServer(env = {}) {
  const proc = spawn(process.execPath, ['src/server.js'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PORT: '0',
      SESSION_SECRET: 'test-session-secret',
      GUAC_TOKEN_KEY: '0123456789abcdef0123456789abcdef',
      SECURE_COOKIES: 'false',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d; });
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server did not start: ${stderr}`)), 10000);
    proc.once('error', (err) => { clearTimeout(timeout); reject(err); });
    proc.once('exit', (code) => { clearTimeout(timeout); reject(new Error(`Server exited with ${code}: ${stderr}`)); });
    proc.stdout.on('data', (data) => {
      stdout += data;
      const match = stdout.match(/listening on :(\d+)/);
      if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
    });
  });
  return {
    base: `http://127.0.0.1:${port}`,
    output: () => stdout,
    stop: () => proc.kill(),
  };
}

async function login(base, accessCode) {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessCode }),
  });
  if (res.status !== 200) throw new Error(`Login failed with ${res.status}`);
  return res.headers.getSetCookie()[0].split(';')[0];
}

function call(base, cookie, method, urlPath, body) {
  return fetch(`${base}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

module.exports = { startServer, login, call };
