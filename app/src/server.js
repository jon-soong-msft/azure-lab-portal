const crypto = require('crypto');
const http = require('http');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const GuacamoleLite = require('guacamole-lite');
const Crypt = require('guacamole-lite/lib/Crypt.js');
const config = require('./config');
const { version } = require('../package.json');
const { runCheck, getCredential } = require('./checks');
const { createVmControl, createCooldowns, TRANSITIONAL } = require('./vm');
const { createFileSource, createCosmosSource } = require('./seats');

const COOKIE = 'lab_session';
const TOKEN_TTL_MS = 60 * 1000;
const crypt = new Crypt('AES-256-CBC', config.guacTokenKey);
const credential = { getToken: (scope) => getCredential().getToken(scope) };

const source = config.seatSource === 'cosmos' ? createCosmosSource(config, getCredential()) : createFileSource(config);
const vmControl = createVmControl({
  mode: config.vmControl.mode,
  credential,
  transitionMs: config.vmControl.mockTransitionMs,
  initialPowerState: config.vmControl.mockInitialPowerState,
});
const vmCooldowns = createCooldowns({
  restartSeconds: config.vmControl.restartCooldownSeconds,
  startSeconds: config.vmControl.startCooldownSeconds,
});

// The VM is always resolved from the signed-in seat; the client never names a VM.
function seatVm(student) {
  const vm = student.vm || {};
  return vmControl && vm.resourceId ? { resourceId: vm.resourceId, host: vm.host, port: vm.port } : null;
}

function renderTemplate(text, student, lab, secrets) {
  const signInHelp = secrets.tap
    ? `When prompted, use your **${secrets.tapType || 'Temporary Access Pass'}**:\n\n\`\`\`type\n${secrets.tap}\n\`\`\``
    : config.seatSource === 'cosmos'
      ? "Your Temporary Access Pass isn't ready yet. Ask your instructor."
      : 'Complete your normal account sign-in, including MFA. No temporary password is issued for this existing-account test.';
  const ctx = { student: { ...student, entra: { ...student.entra, signInHelp } }, lab };
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, key) => {
    const value = key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx);
    return value == null ? match : String(value);
  });
}

// Minimal in-memory rate limiter for the login endpoint.
const loginAttempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > entry.reset) Object.assign(entry, { count: 0, reset: now + 60_000 });
  entry.count++;
  loginAttempts.set(ip, entry);
  return entry.count > 10;
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use(cookieParser(config.sessionSecret));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  });
  next();
});

const MAX_SESSION_MS = 72 * 3_600_000;

function parseCookie(raw) {
  const [labId, seatId, issued, gen] = String(raw || '').split('|');
  if (!labId || !seatId || !issued) return null;
  return { labId, seatId, issued: Number(issued), gen: Number(gen) };
}

// Every request re-checks the seat: lab still open, seat not reset, session generation unchanged.
async function requireStudent(req, res, next) {
  const cookie = parseCookie(req.signedCookies[COOKIE]);
  if (!cookie || Date.now() - cookie.issued > MAX_SESSION_MS) return res.status(401).json({ error: 'Not signed in' });
  try {
    const session = await source.session(cookie);
    if (!session) return res.status(401).json({ error: 'Your lab session has ended. Sign in again with your activation code.' });
    if (Date.now() - cookie.issued > (session.lab.durationMinutes || 480) * 60_000 + 3_600_000) return res.status(401).json({ error: 'Not signed in' });
    req.student = session.student;
    req.lab = session.lab;
    req.sessionIssued = cookie.issued;
    next();
  } catch (err) {
    console.error('Session lookup failed:', err.message);
    res.status(503).json({ error: 'The lab service is temporarily unavailable. Try again in a moment.' });
  }
}

function track(student, patch) {
  source.activity(student, patch).catch((err) => console.error(`Activity write failed for ${student.id}:`, err.message));
}

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/api/version', (req, res) => res.json({ version }));

app.post('/api/login', async (req, res) => {
  if (rateLimited(req.ip)) return res.status(429).json({ error: 'Too many attempts. Wait a minute.' });
  const code = String(req.body?.accessCode || '').trim();
  if (!code) return res.status(401).json({ error: 'Invalid activation code' });
  try {
    const result = await source.login(code);
    if (result.error) return res.status(result.status).json({ error: result.error });
    const { labId, seatId, gen } = result.session;
    res.cookie(COOKIE, `${labId}|${seatId}|${Date.now()}|${gen}`, {
      signed: true,
      httpOnly: true,
      sameSite: 'strict',
      secure: config.secureCookies,
      maxAge: MAX_SESSION_MS,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('Login failed:', err.message);
    res.status(503).json({ error: 'The lab service is temporarily unavailable. Try again in a moment.' });
  }
});

app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE);
  res.json({ ok: true });
});

app.get('/api/me', requireStudent, async (req, res) => {
  const s = req.student;
  const secrets = await source.secrets(s).catch((err) => {
    console.error(`Secret lookup failed for ${s.id}:`, err.message);
    return {};
  });
  track(s, { lastSeenAt: new Date().toISOString() });
  res.json({
    student: { id: s.id, displayName: s.displayName || s.id },
    vm: { controls: Boolean(seatVm(s)) },
    lab: {
      title: req.lab.title,
      durationMinutes: req.lab.durationMinutes || 480,
      startedAt: req.sessionIssued,
      endsAt: req.lab.endsAt,
      markdown: renderTemplate(req.lab.markdown, s, req.lab, secrets),
    },
  });
});

// Short-lived, single-use, encrypted token: the browser never sees VM credentials.
const issuedNonces = new Map();
app.post('/api/console-token', requireStudent, async (req, res) => {
  const s = req.student;
  const vm = { protocol: 'rdp', ...s.vm };
  let password = vm.password;
  if (!password) {
    try {
      password = (await source.secrets(s)).vmPassword;
    } catch (err) {
      console.error(`VM credential lookup failed for ${s.id}:`, err.message);
    }
  }
  if (!vm.host || !password) return res.status(503).json({ error: "Your lab VM isn't ready yet. Try again in a minute." });
  const nonce = crypto.randomUUID();
  const expires = Date.now() + TOKEN_TTL_MS;
  issuedNonces.set(nonce, expires);
  const settings = {
    hostname: vm.host,
    port: String(vm.port || (vm.protocol === 'vnc' ? 5900 : 3389)),
    username: vm.username,
    password,
  };
  if (vm.protocol === 'rdp') {
    Object.assign(settings, {
      security: vm.security || 'any',
      'ignore-cert': true,
      'resize-method': 'display-update',
      'enable-font-smoothing': true,
      'disable-audio': true,
      'server-layout': vm.keyboardLayout || 'en-us-qwerty',
    });
  }
  const seat = { labId: s.labId, seatId: s.id, gen: s.generation };
  const token = crypt.encrypt({ nonce, expires, seat, connection: { type: vm.protocol, settings } });
  res.json({ token, path: '/guaclite' });
});

app.post('/api/checks/:checkId', requireStudent, async (req, res) => {
  const result = await runCheck(req.params.checkId, req.lab, req.student, config);
  track(req.student, { checks: { [req.params.checkId]: { passed: result.passed, at: new Date().toISOString(), message: result.message } } });
  res.json(result);
});

function requireVm(req, res, next) {
  req.vm = seatVm(req.student);
  if (!req.vm) return res.status(501).json({ error: 'VM controls are not available for this lab.' });
  next();
}

function vmAudit(event, student, extra = {}) {
  console.log(JSON.stringify({ event, seat: student.id, lab: student.labId, at: new Date().toISOString(), ...extra }));
  track(student, { vmActions: [{ action: event.replace('vm.', ''), at: new Date().toISOString() }] });
  source.event(student, event, `Attendee used ${event.replace('vm.', '')} VM`).catch(() => undefined);
}

async function vmStatusBody(student, vm) {
  const { powerState, rdpReady } = await vmControl.status(vm);
  return {
    powerState,
    rdpReady,
    busy: TRANSITIONAL.has(powerState),
    canStart: ['stopped', 'deallocated'].includes(powerState),
    restartRetryAfterSeconds: vmCooldowns.retryAfterSeconds(student.key, 'restart'),
  };
}

app.get('/api/vm/status', requireStudent, requireVm, async (req, res) => {
  try {
    res.json(await vmStatusBody(req.student, req.vm));
  } catch (err) {
    console.error(`VM status failed for ${req.student.id}:`, err.message);
    res.status(502).json({ error: 'Could not read your VM status. Try again in a moment.' });
  }
});

function vmAction(action) {
  return async (req, res) => {
    const key = req.student.key;
    const retryAfter = vmCooldowns.retryAfterSeconds(key, action);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: `Please wait ${retryAfter} seconds before trying to ${action} your VM again.`, retryAfterSeconds: retryAfter });
    }
    // Reserve the cooldown before any await so concurrent clicks can't both restart the VM.
    vmCooldowns.record(key, action);
    let keepCooldown = false;
    try {
      const status = await vmControl.status(req.vm);
      if (action === 'start' && !['stopped', 'deallocated'].includes(status.powerState)) {
        return res.status(409).json({ error: `Your VM is ${status.powerState}, so it doesn't need starting.` });
      }
      if (action === 'restart' && status.powerState !== 'running') {
        return res.status(409).json({ error: `Your VM is ${status.powerState}. Restart is available once it is running.` });
      }
      await vmControl[action](req.vm);
      keepCooldown = true;
      vmAudit(`vm.${action}`, req.student);
      res.status(202).json({ accepted: true });
    } catch (err) {
      console.error(`VM ${action} failed for ${req.student.id}:`, err.message);
      res.status(502).json({ error: `Could not ${action} your VM. Try again in a moment.` });
    } finally {
      if (!keepCooldown) vmCooldowns.clear(key, action);
    }
  };
}

app.post('/api/vm/restart', requireStudent, requireVm, vmAction('restart'));
app.post('/api/vm/start', requireStudent, requireVm, vmAction('start'));

const nodeModules = path.join(__dirname, '..', 'node_modules');
const vendor = {
  'guacamole-common.js': path.join(nodeModules, 'guacamole-common-js/dist/esm/guacamole-common.min.js'),
  'marked.esm.js': path.join(nodeModules, 'marked/lib/marked.esm.js'),
};
app.get('/vendor/:file', (req, res) => {
  const file = vendor[req.params.file];
  if (!file) return res.sendStatus(404);
  res.type('application/javascript').sendFile(file);
});
app.use(express.static(path.join(__dirname, '..', 'public')));

const server = http.createServer(app);

function verifyClient(info, done) {
  try {
    const url = new URL(info.req.url, 'http://localhost');
    const decoded = crypt.decrypt(url.searchParams.get('token') || '');
    const expires = issuedNonces.get(decoded.nonce);
    issuedNonces.delete(decoded.nonce);
    if (!expires || expires < Date.now()) return done(false, 401, 'Token expired or already used');
    done(true);
  } catch {
    done(false, 401, 'Invalid token');
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [n, exp] of issuedNonces) if (exp < now) issuedNonces.delete(n);
  for (const [ip, entry] of loginAttempts) if (entry.reset < now) loginAttempts.delete(ip);
}, 60_000).unref();

const guac = new GuacamoleLite(
  { server, path: '/guaclite', verifyClient },
  config.guacd,
  {
    crypt: { cypher: 'AES-256-CBC', key: config.guacTokenKey },
    maxInactivityTime: 30_000,
    log: { level: process.env.GUAC_LOG_LEVEL || 'NORMAL' },
  },
);

guac.on('open', (conn) => {
  const seat = conn.connectionSettings?.seat;
  if (seat) source.session(seat).then((s) => s && track(s.student, { consoleConnectedAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() })).catch(() => undefined);
});

// Ends live consoles whose seat lost access (lab closed, seat reset or code rotated).
setInterval(async () => {
  for (const conn of guac.activeConnections.values()) {
    const seat = conn.connectionSettings?.seat;
    if (!seat) continue;
    let session;
    try {
      session = await source.session(seat);
    } catch (err) {
      // Keep the console if the seat store is briefly unreachable.
      console.error(`Console check failed for seat ${seat.seatId}:`, err.message);
      continue;
    }
    if (!session) {
      console.log(JSON.stringify({ event: 'console.closed', reason: 'session ended', seat: seat.seatId, lab: seat.labId, at: new Date().toISOString() }));
      try {
        conn.close();
      } catch (err) {
        console.error(`Could not close the console for seat ${seat.seatId}:`, err.message);
      }
    }
  }
}, 15_000).unref();

server.listen(config.port, () => {
  console.log(`Lab portal listening on :${server.address().port} (${source.mode}: ${source.description})`);
});
