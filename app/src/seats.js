const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SEAT_CACHE_MS = 10_000;
const SECRET_CACHE_MS = 60_000;

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function cached(ttlMs) {
  const map = new Map();
  return async (key, load) => {
    const hit = map.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = await load();
    map.set(key, { at: Date.now(), value });
    if (map.size > 5000) map.delete(map.keys().next().value);
    return value;
  };
}

/** End of the schedule window that is running now (or the next one), for the attendee's countdown. */
function windowEnd(schedule, now = Date.now()) {
  const windows = (schedule?.windows || []).filter((w) => Date.parse(w.end) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return windows.length ? Date.parse(windows[0].end) : null;
}

// ---------- File mode: one static lab (single-lab mode and local development) ----------
function createFileSource(config) {
  const lab = JSON.parse(fs.readFileSync(path.join(config.labDir, 'lab.json'), 'utf8'));
  const content = {
    title: lab.title,
    durationMinutes: lab.durationMinutes || 480,
    markdown: fs.readFileSync(path.join(config.labDir, lab.instructions || 'instructions.md'), 'utf8'),
    checks: lab.checks || {},
  };
  const byId = new Map(config.students.map((s) => [s.id, s]));
  const ended = () => config.labEndsAt != null && Date.now() > config.labEndsAt;
  const toStudent = (s) => ({
    key: `local:${s.id}`,
    id: s.id,
    labId: 'local',
    generation: 0,
    displayName: s.displayName || s.id,
    vm: { ...config.vmDefaults, ...s.vm },
    entra: s.entra || {},
    foundry: { endpoint: config.foundry.endpoint, ...(s.foundry || {}) },
  });
  return {
    mode: 'file',
    description: `${config.students.length} seats from configuration`,
    async login(code) {
      if (ended()) return { status: 403, error: 'This lab has ended.' };
      const s = config.students.find((x) => safeEqual(x.accessCode, code));
      return s ? { session: { labId: 'local', seatId: s.id, gen: 0 } } : { status: 401, error: 'Invalid access code' };
    },
    async session({ seatId }) {
      if (ended()) return null;
      const s = byId.get(seatId);
      return s ? { student: toStudent(s), lab: { ...content, endsAt: config.labEndsAt } } : null;
    },
    async secrets(student) {
      return { vmPassword: student.vm.password, tap: student.entra.signInSecret, tapType: student.entra.signInSecretType };
    },
    async activity() {},
    async event() {},
  };
}

// ---------- Cosmos mode: seats and labs managed by the instructor backoffice ----------
function createCosmosSource(config, credential, overrides = {}) {
  const ttl = overrides.cacheMs ?? SEAT_CACHE_MS;
  let containers = overrides.containers;
  let kv = overrides.kv;
  if (!containers) {
    const { CosmosClient } = require('@azure/cosmos');
    const db = new CosmosClient({ endpoint: config.cosmos.endpoint, aadCredentials: credential }).database(config.cosmos.database);
    containers = { seats: db.container('seats'), labs: db.container('labs'), activity: db.container('activity'), events: db.container('events') };
  }
  if (!kv) {
    const { SecretClient } = require('@azure/keyvault-secrets');
    kv = new SecretClient(config.keyVaultUri, credential);
  }
  const { seats, labs, activity, events } = containers;
  const seatCache = cached(ttl);
  const labCache = cached(ttl);
  const secretCache = cached(overrides.secretCacheMs ?? SECRET_CACHE_MS);
  const lastSeenWrites = new Map();

  const read = async (container, id, pk) => {
    try {
      const { resource } = await container.item(id, pk).read();
      return resource;
    } catch (e) {
      if (e.code === 404) return undefined;
      throw e;
    }
  };
  const getLab = (id) => labCache(id, () => read(labs, id, id));
  const getSeat = (labId, seatId) => seatCache(`${labId}/${seatId}`, () => read(seats, seatId, labId));
  const getSecret = (name) =>
    name
      ? secretCache(name, async () => {
          try {
            return ((await kv.getSecret(name)).value || '').trim() || undefined;
          } catch (e) {
            if (e.statusCode === 404) return undefined;
            throw e;
          }
        })
      : Promise.resolve(undefined);

  const toStudent = (seat, lab) => {
    const models = lab.template?.environment?.foundry?.models || [];
    return {
      key: `${lab.id}:${seat.id}`,
      id: seat.id,
      labId: lab.id,
      seatName: seat.name,
      generation: seat.sessionGeneration,
      displayName: seat.label || `Attendee ${seat.name}`,
      vm: {
        host: seat.vm?.privateIp,
        protocol: 'rdp',
        username: seat.vm?.username || lab.vmAdminUsername,
        resourceId: seat.vm?.resourceId,
        passwordSecret: seat.vm?.passwordSecret,
      },
      entra: { upn: seat.entra?.upn, tapSecret: seat.entra?.tapSecret, signInSecretType: 'Temporary Access Pass' },
      foundry: {
        project: seat.foundry?.project,
        endpoint: lab.foundry?.endpoint,
        model: models.find((m) => m.kind !== 'embedding')?.deploymentName,
        embeddingModel: models.find((m) => m.kind === 'embedding')?.deploymentName,
      },
    };
  };

  const content = (lab) => ({
    title: lab.template.title,
    durationMinutes: lab.template.durationMinutes,
    markdown: lab.template.instructions,
    checks: lab.template.checks || {},
    endsAt: windowEnd(lab.schedule),
  });

  const closedMessage = (state) => {
    if (state === 'open') return null;
    if (['deleting', 'deleted'].includes(state)) return { status: 401, error: 'This activation code is no longer valid.' };
    if (['closing', 'closed'].includes(state)) return { status: 403, error: 'This lab is closed. Contact your instructor if you need more time.' };
    return { status: 403, error: "This lab hasn't opened yet. Check the start time with your instructor." };
  };

  return {
    mode: 'cosmos',
    description: `Cosmos DB ${config.cosmos?.endpoint ?? '(injected)'}`,
    async login(code) {
      const { resources } = await seats.items
        .query({ query: "SELECT * FROM c WHERE c.accessCode = @c AND c.status != 'deleted'", parameters: [{ name: '@c', value: code }] })
        .fetchAll();
      const seat = resources[0];
      if (!seat) return { status: 401, error: 'Invalid activation code' };
      const lab = await read(labs, seat.labId, seat.labId);
      const blocked = closedMessage(lab?.state || 'deleted');
      if (blocked) return blocked;
      return { session: { labId: seat.labId, seatId: seat.id, gen: seat.sessionGeneration } };
    },
    async session({ labId, seatId, gen }) {
      const [seat, lab] = await Promise.all([getSeat(labId, seatId), getLab(labId)]);
      if (!seat || !lab || seat.status === 'deleted' || seat.sessionGeneration !== gen || lab.state !== 'open') return null;
      return { student: toStudent(seat, lab), lab: content(lab) };
    },
    async secrets(student) {
      const [vmPassword, tap] = await Promise.all([getSecret(student.vm.passwordSecret), getSecret(student.entra.tapSecret)]);
      return { vmPassword, tap, tapType: 'Temporary Access Pass' };
    },
    /** Merges attendee activity (last seen, console, checks, VM actions) for the instructor's seat view. */
    async activity(student, patch) {
      if (patch.lastSeenAt) {
        const last = lastSeenWrites.get(student.key) || 0;
        if (Object.keys(patch).length === 1 && Date.now() - last < 60_000) return;
        lastSeenWrites.set(student.key, Date.now());
      }
      const current = (await read(activity, student.id, student.labId)) || { id: student.id, labId: student.labId };
      const next = { ...current, ...patch };
      if (patch.checks) next.checks = { ...(current.checks || {}), ...patch.checks };
      if (patch.vmActions) next.vmActions = [...(current.vmActions || []), ...patch.vmActions].slice(-20);
      await activity.items.upsert(next);
    },
    async event(student, type, message) {
      await events.items.create({ id: crypto.randomUUID(), labId: student.labId, seatId: student.id, type, actor: 'attendee', message, at: new Date().toISOString() });
    },
  };
}

module.exports = { createFileSource, createCosmosSource, windowEnd, safeEqual };
