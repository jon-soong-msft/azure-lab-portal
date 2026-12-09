import type { Job, Lab, LabEvent, Seat, SeatActivity, TemplateContent, TemplateVersion } from '../domain/types';
import { ConflictError, NotFoundError, type Store } from './store';

type Doc = { id: string; _etag?: string };

/** Partitioned in-memory collection that behaves like a Cosmos container (copies in and out, etags). */
class Collection<T extends Doc> {
  private items = new Map<string, T>();
  private counter = 0;
  constructor(private keyOf: (d: T) => string) {}
  private key(pk: string, id: string): string {
    return `${pk}\u0000${id}`;
  }
  all(): T[] {
    return [...this.items.values()].map((d) => structuredClone(d));
  }
  get(pk: string, id: string): T | undefined {
    const d = this.items.get(this.key(pk, id));
    return d ? structuredClone(d) : undefined;
  }
  create(doc: T): T {
    const k = this.key(this.keyOf(doc), doc.id);
    if (this.items.has(k)) throw new ConflictError(`${doc.id} already exists`);
    const stored = { ...structuredClone(doc), _etag: String(++this.counter) };
    this.items.set(k, stored);
    return structuredClone(stored);
  }
  upsert(doc: T): T {
    const stored = { ...structuredClone(doc), _etag: String(++this.counter) };
    this.items.set(this.key(this.keyOf(doc), doc.id), stored);
    return structuredClone(stored);
  }
  update(pk: string, id: string, mutate: (d: T) => void): T {
    const current = this.get(pk, id);
    if (!current) throw new NotFoundError(`${id} not found`);
    mutate(current);
    return this.upsert(current);
  }
}

export function createMemoryStore(): Store {
  const templates = new Collection<TemplateVersion>((d) => d.templateId);
  const labs = new Collection<Lab>((d) => d.id);
  const seats = new Collection<Seat>((d) => d.labId);
  const jobs = new Collection<Job>((d) => d.labId);
  const events = new Collection<LabEvent>((d) => d.labId);
  const activity = new Collection<SeatActivity>((d) => d.labId);
  const settings = new Collection<Doc & Record<string, unknown>>((d) => d.id);

  const newVersion = (templateId: string, version: number, content: TemplateContent, by: string): TemplateVersion => ({
    ...structuredClone(content),
    id: `v${version}`,
    templateId,
    version,
    isLatest: true,
    archived: false,
    createdAt: new Date().toISOString(),
    createdBy: by,
  });

  return {
    templates: {
      async listLatest() {
        return templates.all().filter((t) => t.isLatest && !t.archived).sort((a, b) => a.title.localeCompare(b.title));
      },
      async versions(templateId) {
        return templates.all().filter((t) => t.templateId === templateId).sort((a, b) => b.version - a.version);
      },
      async get(templateId, version) {
        if (version) return templates.get(templateId, `v${version}`);
        return templates.all().find((t) => t.templateId === templateId && t.isLatest);
      },
      async create(templateId, content, by) {
        if (templates.all().some((t) => t.templateId === templateId)) throw new ConflictError(`Template ${templateId} already exists`);
        return templates.create(newVersion(templateId, 1, content, by));
      },
      async addVersion(templateId, content, by) {
        const latest = templates.all().find((t) => t.templateId === templateId && t.isLatest);
        if (!latest) throw new NotFoundError(`Template ${templateId} not found`);
        templates.update(templateId, latest.id, (t) => { t.isLatest = false; });
        return templates.create({ ...newVersion(templateId, latest.version + 1, content, by), archived: latest.archived });
      },
      async archive(templateId) {
        const all = templates.all().filter((t) => t.templateId === templateId);
        if (!all.length) throw new NotFoundError(`Template ${templateId} not found`);
        for (const t of all) templates.update(templateId, t.id, (d) => { d.archived = true; });
      },
    },
    labs: {
      async list() {
        return labs.all().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      },
      async get(id) {
        return labs.get(id, id);
      },
      async create(lab) {
        return labs.create(lab);
      },
      async update(id, mutate) {
        return labs.update(id, id, (l) => { mutate(l); l.updatedAt = new Date().toISOString(); });
      },
    },
    seats: {
      async listByLab(labId) {
        return seats.all().filter((s) => s.labId === labId).sort((a, b) => a.number - b.number);
      },
      async get(labId, id) {
        return seats.get(labId, id);
      },
      async create(seat) {
        return seats.create(seat);
      },
      async update(labId, id, mutate) {
        return seats.update(labId, id, (s) => { mutate(s); s.updatedAt = new Date().toISOString(); });
      },
      async findByCode(code) {
        return seats.all().find((s) => s.accessCode === code && s.status !== 'deleted');
      },
    },
    jobs: {
      async create(job) {
        return jobs.create(job);
      },
      async get(labId, id) {
        return jobs.get(labId, id);
      },
      async listByLab(labId, limit = 20) {
        return jobs.all().filter((j) => j.labId === labId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
      },
      async listActive() {
        return jobs.all().filter((j) => j.status === 'queued' || j.status === 'running').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      },
      async update(labId, id, mutate) {
        return jobs.update(labId, id, mutate);
      },
    },
    events: {
      async add(event) {
        events.create(event);
      },
      async listByLab(labId, limit = 50) {
        return events.all().filter((e) => e.labId === labId).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
      },
    },
    activity: {
      async listByLab(labId) {
        return activity.all().filter((a) => a.labId === labId);
      },
      async put(doc) {
        activity.upsert(doc);
      },
    },
    settings: {
      async get<T extends { id: string }>(id: string) {
        return settings.get(id, id) as T | undefined;
      },
      async put(doc) {
        settings.upsert(doc as Doc & Record<string, unknown>);
      },
      async acquireLease(name, owner, ttlMs) {
        const id = `lease-${name}`;
        const lease = settings.get(id, id) as (Doc & { owner?: string; expiresAt?: number }) | undefined;
        const now = Date.now();
        if (lease && lease.owner !== owner && (lease.expiresAt ?? 0) > now) return false;
        settings.upsert({ id, owner, expiresAt: now + ttlMs });
        return true;
      },
    },
  };
}
