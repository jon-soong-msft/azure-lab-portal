const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { version } = require('../package.json');

test('portal exposes the package version and a non-blocking badge', async () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const appRoot = path.resolve(__dirname, '..');
  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: appRoot,
    env: {
      ...process.env,
      PORT: '0',
      SESSION_SECRET: 'version-test-session-secret',
      GUAC_TOKEN_KEY: '0123456789abcdef0123456789abcdef',
      STUDENTS_JSON: JSON.stringify([
        { id: 'existing', accessCode: 'existing-test', vm: { host: '127.0.0.1' }, entra: { upn: 'existing@example.test' } },
        { id: 'temporary', accessCode: 'temporary-test', vm: { host: '127.0.0.1' }, entra: { upn: 'temporary@example.test', signInSecret: 'test-only-pass', signInSecretType: 'Temporary Access Pass' } },
      ]),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  server.stderr.on('data', (data) => { stderr += data; });
  try {
    const port = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Server did not start: ${stderr}`)), 10000);
      server.once('error', (err) => { clearTimeout(timeout); reject(err); });
      server.once('exit', (code) => {
        clearTimeout(timeout);
        reject(new Error(`Server exited with ${code}: ${stderr}`));
      });
      server.stdout.on('data', (data) => {
        const match = data.toString().match(/listening on :(\d+)/);
        if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
      });
    });
    const response = await fetch(`http://127.0.0.1:${port}/api/version`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { version });
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(html, /<footer[^>]+data-testid="app-footer"/);
    const client = fs.readFileSync(path.join(appRoot, 'public', 'app.js'), 'utf8');
    assert.ok(client.includes('`Version ${version}`'));
    const css = fs.readFileSync(path.join(appRoot, 'public', 'styles.css'), 'utf8');
    assert.match(css, /\.version-badge\s*\{[^}]*position:\s*fixed/);
    assert.match(css, /\.version-badge\s*\{[^}]*pointer-events:\s*none/);
    for (const accessCode of ['existing-test', 'temporary-test']) {
      const login = await fetch(`http://127.0.0.1:${port}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessCode }),
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.getSetCookie()[0].split(';')[0];
      const me = await (await fetch(`http://127.0.0.1:${port}/api/me`, { headers: { Cookie: cookie } })).json();
      assert.ok(me.lab.markdown.includes('whoami'));
      assert.ok(!me.lab.markdown.includes('{{student.entra.'));
      if (accessCode === 'existing-test') {
        assert.ok(me.lab.markdown.includes('including MFA'));
        assert.ok(!me.lab.markdown.includes('test-only-pass'));
      } else {
        assert.ok(me.lab.markdown.includes('```type\ntest-only-pass\n```'));
      }
    }
  } finally {
    server.kill();
  }
});
