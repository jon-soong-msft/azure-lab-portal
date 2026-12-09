import Guacamole from '/vendor/guacamole-common.js';
import { marked } from '/vendor/marked.esm.js';

const $ = (id) => document.getElementById(id);
let client = null;
let keyboard = null;
let pages = [];
let pageIndex = 0;
let userDisconnected = false;
let vmControls = false;
let vmBusy = false;
let toastTimer;

async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
  return data;
}

api('/api/version').then(({ version }) => {
  $('app-version').textContent = `Version ${version}`;
  $('app-version').hidden = false;
}).catch((err) => console.error('Could not load the app version:', err));

// ---------- Login ----------
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  try {
    await api('/api/login', { method: 'POST', body: { accessCode: $('access-code').value } });
    await start();
  } catch (err) {
    $('login-error').textContent = err.message;
  }
});

$('logout').addEventListener('click', async () => {
  userDisconnected = true;
  client?.disconnect();
  await api('/api/logout', { method: 'POST' });
  location.reload();
});

// ---------- Console (Guacamole) ----------
function paneSize() {
  const pane = $('console-pane');
  return { width: Math.max(640, Math.floor(pane.clientWidth)), height: Math.max(480, Math.floor(pane.clientHeight)) };
}

function fitDisplay() {
  if (!client) return;
  const display = client.getDisplay();
  const pane = $('console-pane');
  if (!display.getWidth()) return;
  const scale = Math.min(pane.clientWidth / display.getWidth(), pane.clientHeight / display.getHeight());
  display.scale(scale);
}

function setStatus(text, cls) {
  const el = $('console-status');
  el.textContent = text;
  el.className = `status ${cls || ''}`;
}

function overlay(text) {
  $('console-overlay').hidden = !text;
  $('console-overlay').textContent = text || '';
}

function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

// ---------- VM self-service (restart / start) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const POWER_LABELS = {
  running: 'running', starting: 'starting', stopping: 'stopping', stopped: 'stopped',
  deallocating: 'shutting down', deallocated: 'stopped', unknown: 'checking',
};

function showVmButtons({ canStart = false } = {}) {
  $('vm-start').hidden = !vmControls || !canStart;
  $('vm-restart').hidden = !vmControls || canStart;
  $('vm-restart').disabled = vmBusy;
  $('vm-start').disabled = vmBusy;
}

function showStopped() {
  setStatus('VM stopped', 'bad');
  overlay('Your lab VM is stopped. Select Start VM to turn it on.');
  $('reconnect').hidden = true;
  showVmButtons({ canStart: true });
}

// Polls until the VM is running and its RDP listener answers, then reconnects the console.
async function waitForVm(message, { expectDown }) {
  vmBusy = true;
  showVmButtons();
  $('reconnect').hidden = true;
  setStatus('Restarting', '');
  overlay(message);
  const started = Date.now();
  let sawDown = !expectDown;
  while (Date.now() - started < 8 * 60_000) {
    await sleep(3000);
    let s;
    try {
      s = await api('/api/vm/status');
    } catch (err) {
      if (err.status === 401) return location.reload();
      continue;
    }
    if (s.powerState !== 'running' || !s.rdpReady) sawDown = true;
    if (s.canStart && sawDown && Date.now() - started > 30_000) {
      vmBusy = false;
      return showStopped();
    }
    // A restart is accepted before the VM goes down, so don't trust "running" until it has dipped (or 60 s pass).
    if (s.powerState === 'running' && s.rdpReady && (sawDown || Date.now() - started > 60_000)) {
      vmBusy = false;
      showVmButtons();
      return connectConsole();
    }
    overlay(`${message}\n${progressText(s, sawDown)}`);
  }
  vmBusy = false;
  showVmButtons();
  overlay('Your VM is taking longer than expected. Select Reconnect in a minute.');
  $('reconnect').hidden = false;
}

// ARM keeps reporting "running" during an in-guest reboot, so describe the desktop's readiness instead.
function progressText(s, sawDown) {
  if (s.powerState === 'running' && !s.rdpReady) return 'Waiting for the desktop to come back…';
  if (s.powerState === 'running' && !sawDown) return 'Your VM is restarting…';
  return `Your VM is ${POWER_LABELS[s.powerState] || s.powerState}…`;
}

async function checkVmAfterDisconnect() {
  if (!vmControls || vmBusy) return;
  try {
    const s = await api('/api/vm/status');
    if (s.canStart) showStopped();
    else if (s.busy) waitForVm('Your VM is changing state…', { expectDown: false });
  } catch {
    // Keep the existing console message; the status check is best-effort.
  }
}

$('vm-restart').addEventListener('click', () => {
  // Escape-dismissal keeps the previous returnValue, so clear it before every opening.
  $('restart-dialog').returnValue = '';
  $('restart-dialog').showModal();
});

$('restart-dialog').addEventListener('close', async () => {
  if ($('restart-dialog').returnValue !== 'restart') return;
  try {
    await api('/api/vm/restart', { method: 'POST' });
  } catch (err) {
    if (err.status === 401) return location.reload();
    return toast(err.message);
  }
  userDisconnected = true;
  client?.disconnect();
  waitForVm('Restarting your VM. This usually takes 1–2 minutes.', { expectDown: true });
});

$('vm-start').addEventListener('click', async () => {
  try {
    await api('/api/vm/start', { method: 'POST' });
  } catch (err) {
    if (err.status === 401) return location.reload();
    return toast(err.message);
  }
  waitForVm('Starting your VM. This usually takes 1–2 minutes.', { expectDown: false });
});

async function connectConsole() {
  userDisconnected = false;
  $('reconnect').hidden = true;
  overlay('Connecting to your lab VM…');
  setStatus('Connecting', '');
  let tokenInfo;
  try {
    tokenInfo = await api('/api/console-token', { method: 'POST' });
  } catch (err) {
    if (err.status === 401) return location.reload();
    overlay(`Could not get a console session: ${err.message}`);
    $('reconnect').hidden = false;
    return;
  }

  const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${tokenInfo.path}`;
  const tunnel = new Guacamole.WebSocketTunnel(wsUrl);
  const thisClient = new Guacamole.Client(tunnel);
  // Guacamole.Client only follows protocol instructions, not its tunnel. When the portal ends the console (lab closed,
  // seat reset or code rotated) or the connection drops, disconnect the client so the page says so.
  tunnel.onstatechange = (state) => {
    if (state === Guacamole.Tunnel.State.CLOSED) thisClient.disconnect();
  };
  client = thisClient;
  const display = client.getDisplay();
  const consoleEl = $('console');
  consoleEl.replaceChildren(display.getElement());
  display.onresize = fitDisplay;
  // Ignore late events from a previous connection, and don't fight the restart/start progress overlay.
  const stale = () => client !== thisClient || vmBusy;

  client.onstatechange = (state) => {
    if (stale()) return;
    // 0 idle, 1 connecting, 2 waiting, 3 connected, 4 disconnecting, 5 disconnected
    if (state === 3) {
      setStatus('Connected', 'ok');
      overlay(null);
      consoleEl.focus();
    } else if (state === 5) {
      setStatus('Disconnected', 'bad');
      if (!userDisconnected) {
        overlay('The console session ended. Select Reconnect to continue.');
        checkVmAfterDisconnect();
      }
      $('reconnect').hidden = false;
    }
  };
  client.onerror = (status) => {
    if (stale()) return;
    setStatus('Error', 'bad');
    overlay(`Console error: ${status.message || status.code}. Your VM may still be starting. Try Reconnect in a minute.`);
    $('reconnect').hidden = false;
    checkVmAfterDisconnect();
  };

  const mouse = new Guacamole.Mouse(display.getElement());
  mouse.onEach(['mousedown', 'mouseup', 'mousemove'], (e) => {
    consoleEl.focus();
    client.sendMouseState(e.state, true);
  });

  keyboard?.reset();
  if (!keyboard) {
    keyboard = new Guacamole.Keyboard(consoleEl);
    keyboard.onkeydown = (keysym) => { client?.sendKeyEvent(1, keysym); return false; };
    keyboard.onkeyup = (keysym) => client?.sendKeyEvent(0, keysym);
    consoleEl.addEventListener('blur', () => keyboard.reset());
  }

  const { width, height } = paneSize();
  client.connect(new URLSearchParams({ token: tokenInfo.token, width, height, dpi: 96 }).toString());
}

let resizeTimer;
function onPaneResized() {
  fitDisplay();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!client) return;
    const { width, height } = paneSize();
    client.sendSize(width, height);
  }, 300);
}
new ResizeObserver(onPaneResized).observe($('console-pane'));

$('reconnect').addEventListener('click', () => {
  userDisconnected = true;
  client?.disconnect();
  connectConsole();
});

$('fullscreen').addEventListener('click', () => $('console-pane').requestFullscreen?.());

// Map characters to X11 keysyms (what guacd expects); guacd handles Shift/layout translation.
function keysymFor(ch) {
  if (ch === '\n') return 0xff0d;
  if (ch === '\t') return 0xff09;
  const cp = ch.codePointAt(0);
  return cp >= 0x20 && cp <= 0xff ? cp : 0x01000000 | cp;
}

async function typeIntoVm(text) {
  if (!client) return;
  $('console').focus();
  for (const ch of text.replace(/\r/g, '')) {
    const k = keysymFor(ch);
    client.sendKeyEvent(1, k);
    client.sendKeyEvent(0, k);
    await new Promise((r) => setTimeout(r, 10));
  }
}

// ---------- Divider ----------
(() => {
  const divider = $('divider');
  const pane = $('console-pane');
  let dragging = false;
  divider.addEventListener('pointerdown', (e) => {
    dragging = true;
    divider.setPointerCapture(e.pointerId);
    divider.classList.add('dragging');
    document.body.classList.add('dragging-active');
  });
  divider.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const pct = Math.min(85, Math.max(30, (e.clientX / window.innerWidth) * 100));
    pane.style.flexBasis = `${pct}%`;
  });
  divider.addEventListener('pointerup', () => {
    dragging = false;
    divider.classList.remove('dragging');
    document.body.classList.remove('dragging-active');
    localStorage.setItem('lab.split', pane.style.flexBasis);
  });
  const saved = localStorage.getItem('lab.split');
  if (saved) pane.style.flexBasis = saved;
})();

// ---------- Instructions ----------
function enhance(container) {
  for (const code of container.querySelectorAll('pre > code.language-type')) {
    const pre = code.parentElement;
    const text = code.textContent.replace(/\n$/, '');
    const wrap = document.createElement('div');
    wrap.className = 'type-block';
    pre.replaceWith(wrap);
    const typeBtn = document.createElement('button');
    typeBtn.textContent = 'Type';
    typeBtn.title = 'Type this text into the VM at the current cursor position';
    typeBtn.addEventListener('click', async () => {
      typeBtn.disabled = true;
      await typeIntoVm(text);
      typeBtn.disabled = false;
    });
    const copyBtn = document.createElement('button');
    copyBtn.className = 'ghost';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => navigator.clipboard?.writeText(text));
    wrap.append(pre, typeBtn, copyBtn);
  }

  for (const code of container.querySelectorAll('pre > code.language-check')) {
    const checkId = code.textContent.trim();
    const wrap = document.createElement('div');
    wrap.className = 'check-block';
    const btn = document.createElement('button');
    btn.textContent = 'Check my work';
    const result = document.createElement('span');
    result.className = 'check-result';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      result.className = 'check-result';
      result.textContent = 'Checking…';
      try {
        const r = await api(`/api/checks/${encodeURIComponent(checkId)}`, { method: 'POST' });
        result.className = `check-result ${r.passed ? 'pass' : 'fail'}`;
        result.textContent = `${r.passed ? '✔' : '✖'} ${r.message}`;
      } catch (err) {
        result.className = 'check-result fail';
        result.textContent = err.message;
      }
      btn.disabled = false;
    });
    wrap.append(btn, result);
    code.parentElement.replaceWith(wrap);
  }

  for (const a of container.querySelectorAll('a[href]')) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
}

function showPage(i) {
  pageIndex = Math.max(0, Math.min(pages.length - 1, i));
  const el = $('instructions');
  el.innerHTML = marked.parse(pages[pageIndex]);
  enhance(el);
  el.scrollTop = 0;
  $('page-label').textContent = `${pageIndex + 1} / ${pages.length}`;
  $('prev').disabled = pageIndex === 0;
  $('next').disabled = pageIndex === pages.length - 1;
  localStorage.setItem('lab.page', String(pageIndex));
}
$('prev').addEventListener('click', () => showPage(pageIndex - 1));
$('next').addEventListener('click', () => showPage(pageIndex + 1));

function startTimer(startedAt, durationMinutes, endsAt) {
  const end = Math.min(startedAt + durationMinutes * 60_000, endsAt || Infinity);
  const tick = () => {
    const ms = Math.max(0, end - Date.now());
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const s = Math.floor((ms % 60_000) / 1000);
    $('timer').textContent = `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };
  tick();
  setInterval(tick, 1000);
}

// ---------- Boot ----------
async function start() {
  let me;
  try {
    me = await api('/api/me');
  } catch {
    $('login-view').hidden = false;
    $('lab-view').hidden = true;
    return;
  }
  $('login-view').hidden = true;
  $('lab-view').hidden = false;
  document.title = me.lab.title;
  $('lab-title').textContent = me.lab.title;
  $('student-name').textContent = me.student.displayName;
  pages = me.lab.markdown.split(/^---\s*$/m).map((p) => p.trim()).filter(Boolean);
  showPage(Number(localStorage.getItem('lab.page') || 0));
  startTimer(me.lab.startedAt, me.lab.durationMinutes, me.lab.endsAt);
  vmControls = Boolean(me.vm?.controls);
  showVmButtons();
  bootConsole();
}

// Don't try RDP against a stopped or rebooting VM; offer Start or wait for it instead.
async function bootConsole() {
  if (vmControls) {
    try {
      const s = await api('/api/vm/status');
      if (s.canStart) return showStopped();
      if (s.busy) return waitForVm('Your VM is changing state…', { expectDown: false });
    } catch {
      // Fall through and try to connect; the console reports its own errors.
    }
  }
  connectConsole();
}

window.addEventListener('beforeunload', () => {
  userDisconnected = true;
  client?.disconnect();
});

// Invite links carry the activation code in the URL fragment (#code=...), which browsers never send to a server.
function inviteCodeFromUrl() {
  const match = /(?:^#|&)code=([^&]+)/.exec(location.hash);
  if (!match) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return decodeURIComponent(match[1]);
}

async function boot() {
  const invite = inviteCodeFromUrl();
  if (!invite) return start();
  // An invite link always signs in as its own seat, replacing any previous session in this browser.
  await api('/api/logout', { method: 'POST' }).catch(() => undefined);
  $('login-view').hidden = false;
  $('lab-view').hidden = true;
  $('access-code').value = invite;
  $('login-form').requestSubmit();
}

// Pasting a new invite link into an open portal tab only changes the fragment, so reload to sign in with it.
window.addEventListener('hashchange', () => {
  if (/(?:^#|&)code=/.test(location.hash)) location.reload();
});

boot();
