import { BulkOperationType, CosmosClient, type Container, type JSONObject } from '@azure/cosmos';
import type { TokenCredential } from '@azure/identity';
import type { Job, Lab, LabEvent, Seat, SeatActivity, TemplateContent, TemplateVersion } from '../domain/types';
import { ConflictError, NotFoundError, withRetries, type Store } from './store';

const statusOf = (e: unknown): number | undefined => (e as { code?: number; statusCode?: number })?.code ?? (e as { statusCode?: number })?.statusCode;
const isPreconditionFailed = (e: unknown) => statusOf(e) === 412;

function clean<T>(doc: T | undefined): T | undefined {
  if (!doc) return undefined;
  const { _rid, _self, _attachments, _ts, ...rest } = doc as Record<string, unknown>;
  void _rid; void _self; void _attachments; void _ts;
  return rest as T;
}

async function read<T>(c: Container, id: string, pk: string): Promise<T | undefined> {
  try {
    const { resource } = await c.item(id, pk).read<T & JSONObject>();
    return clean(resource as T | undefined);
  } catch (e) {
    if (statusOf(e) === 404) return undefined;
    throw e;
  }
}

async function query<T>(c: Container, text: string, parameters: { name: string; value: string | number | boolean }[] = []): Promise<T[]> {
  const { resources } = await c.items.query<T>({ query: text, parameters }).fetchAll();
  return resources.map((r) => clean(r) as T);
}

async function update<T extends { id: string; _etag?: string }>(c: Container, id: string, pk: string, mutate: (d: T) => void, touch?: (d: T) => void): Promise<T> {
  return withRetries(async () => {
    const current = await read<T>(c, id, pk);
    if (!current) throw new NotFoundError(`${id} not found`);
    mutate(current);
    touch?.(current);
    const etag = current._etag;
    const { resource } = await c.item(id, pk).replace(current as T & JSONObject, etag ? { accessCondition: { type: 'IfMatch', condition: etag } } : {});
    return clean(resource as unknown as T) as T;
  }, isPreconditionFailed);
}

async function create<T extends { id: string }>(c: Container, doc: T): Promise<T> {
  try {
    const { resource } = await c.items.create(doc as T & JSONObject);
    return clean(resource as unknown as T) as T;
  } catch (e) {
    if (statusOf(e) === 409) throw new ConflictError(`${doc.id} already exists`);
    throw e;
  }
}

export function createCosmosStore(opts: { endpoint: string; database: string; credential: TokenCredential }): Store {
  const db = new CosmosClient({ endpoint: opts.endpoint, aadCredentials: opts.credential }).database(opts.database);
  const templates = db.container('templates');
  const labs = db.container('labs');
  const seats = db.container('seats');
  const jobs = db.container('jobs');
  const events = db.container('events');
  const activity = db.container('activity');
  const settings = db.container('settings');
  const touch = <T extends { updatedAt: string }>(d: T) => { d.updatedAt = new Date().toISOString(); };

  const newVersion = (templateId: string, version: number, content: TemplateContent, by: string, archived = false): TemplateVersion => ({
    ...structuredClone(content),
    id: `v${version}`,
    templateId,
    version,
    isLatest: true,
    archived,
    createdAt: new Date().toISOString(),
    createdBy: by,
  });

  return {
    templates: {
      listLatest: () => query<TemplateVersion>(templates, 'SELECT * FROM c WHERE c.isLatest = true AND (NOT IS_DEFINED(c.archived) OR c.archived = false) ORDER BY c.title'),
      versions: (templateId) => query<TemplateVersion>(templates, 'SELECT * FROM c WHERE c.templateId = @t ORDER BY c.version DESC', [{ name: '@t', value: templateId }]),
      async get(templateId, version) {
        if (version) return read<TemplateVersion>(templates, `v${version}`, templateId);
        const [latest] = await query<TemplateVersion>(templates, 'SELECT * FROM c WHERE c.templateId = @t AND c.isLatest = true', [{ name: '@t', value: templateId }]);
        return latest;
      },
      async create(templateId, content, by) {
        const existing = await query<{ id: string }>(templates, 'SELECT c.id FROM c WHERE c.templateId = @t', [{ name: '@t', value: templateId }]);
        if (existing.length) throw new ConflictError(`Template ${templateId} already exists`);
        return create(templates, newVersion(templateId, 1, content, by));
      },
      async addVersion(templateId, content, by) {
        return withRetries(async () => {
          const [latest] = await query<TemplateVersion>(templates, 'SELECT * FROM c WHERE c.templateId = @t AND c.isLatest = true', [{ name: '@t', value: templateId }]);
          if (!latest) throw new NotFoundError(`Template ${templateId} not found`);
          const next = newVersion(templateId, latest.version + 1, content, by, latest.archived);
          // Create the new version and demote the old one atomically (same partition).
          const result = await templates.items.batch(
            [
              { operationType: BulkOperationType.Create, resourceBody: next as unknown as JSONObject },
              { operationType: BulkOperationType.Patch, id: latest.id, resourceBody: { operations: [{ op: 'set', path: '/isLatest', value: false }] } },
            ],
            templateId,
          );
          const failed = result.result?.find((r) => r.statusCode >= 400);
          if (failed) throw Object.assign(new Error(`Could not save template version (${failed.statusCode})`), { code: failed.statusCode === 409 ? 412 : failed.statusCode });
          return next;
        }, isPreconditionFailed);
      },
      async archive(templateId) {
        const all = await query<TemplateVersion>(templates, 'SELECT * FROM c WHERE c.templateId = @t', [{ name: '@t', value: templateId }]);
        if (!all.length) throw new NotFoundError(`Template ${templateId} not found`);
        for (const t of all) await update<TemplateVersion>(templates, t.id, templateId, (d) => { d.archived = true; });
      },
    },
    labs: {
      list: () => query<Lab>(labs, 'SELECT * FROM c ORDER BY c.createdAt DESC'),
      get: (id) => read<Lab>(labs, id, id),
      create: (lab) => create(labs, lab),
      update: (id, mutate) => update<Lab>(labs, id, id, mutate, touch),
    },
    seats: {
      listByLab: (labId) => query<Seat>(seats, 'SELECT * FROM c WHERE c.labId = @l ORDER BY c.number', [{ name: '@l', value: labId }]),
      get: (labId, id) => read<Seat>(seats, id, labId),
      create: (seat) => create(seats, seat),
      update: (labId, id, mutate) => update<Seat>(seats, id, labId, mutate, touch),
      async findByCode(code) {
        const [seat] = await query<Seat>(seats, "SELECT * FROM c WHERE c.accessCode = @c AND c.status != 'deleted'", [{ name: '@c', value: code }]);
        return seat;
      },
    },
    jobs: {
      create: (job) => create(jobs, job),
      get: (labId, id) => read<Job>(jobs, id, labId),
      listByLab: (labId, limit = 20) => query<Job>(jobs, `SELECT TOP ${Math.max(1, Math.min(100, limit))} * FROM c WHERE c.labId = @l ORDER BY c.createdAt DESC`, [{ name: '@l', value: labId }]),
      listActive: () => query<Job>(jobs, "SELECT * FROM c WHERE c.status IN ('queued', 'running') ORDER BY c.createdAt"),
      update: (labId, id, mutate) => update<Job>(jobs, id, labId, mutate),
    },
    events: {
      async add(event) {
        await events.items.create(event as LabEvent & JSONObject);
      },
      listByLab: (labId, limit = 50) => query<LabEvent>(events, `SELECT TOP ${Math.max(1, Math.min(500, limit))} * FROM c WHERE c.labId = @l ORDER BY c.at DESC`, [{ name: '@l', value: labId }]),
    },
    activity: {
      listByLab: (labId) => query<SeatActivity>(activity, 'SELECT * FROM c WHERE c.labId = @l', [{ name: '@l', value: labId }]),
      async put(doc) {
        await activity.items.upsert(doc as SeatActivity & JSONObject);
      },
    },
    settings: {
      get: <T extends { id: string }>(id: string) => read<T>(settings, id, id),
      async put(doc) {
        await settings.items.upsert(doc as typeof doc & JSONObject);
      },
      async acquireLease(name, owner, ttlMs) {
        const id = `lease-${name}`;
        const now = Date.now();
        const lease = await read<{ id: string; owner: string; expiresAt: number; _etag?: string }>(settings, id, id);
        if (lease && lease.owner !== owner && lease.expiresAt > now) return false;
        const doc = { id, owner, expiresAt: now + ttlMs };
        try {
          if (!lease) await settings.items.create(doc);
          else await settings.item(id, id).replace(doc, { accessCondition: { type: 'IfMatch', condition: lease._etag! } });
          return true;
        } catch (e) {
          if (statusOf(e) === 409 || statusOf(e) === 412) return false;
          throw e;
        }
      },
    },
  };
}
