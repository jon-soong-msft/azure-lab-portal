import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ZodError, z } from 'zod';
import { actorOf, requireInstructor } from './auth';
import { ArmError } from './cloud/arm';
import { GraphError } from './cloud/graph';
import type { Config } from './config';
import { totalScheduledHours } from './domain/schedule';
import { parseTemplateContent, TemplateIdSchema } from './domain/templates';
import type { LabAction, PlatformInfo, PublicConfig } from './domain/types';
import { logEvent, type Deps } from './jobs/common';
import { enqueueJob, JobError } from './jobs/engine';
import { labCosts, platformCosts } from './services/costs';
import { CreateLabSchema, createLab, labDetail, normalizeSchedule, rosterCsv, ScheduleSchema, seatAction, templateContent, type SeatAction } from './services/labs';
import { estimate, freePoolAccounts, preflight } from './services/planning';
import { ConflictError, NotFoundError } from './store/store';

const LAB_ACTIONS: LabAction[] = ['provision', 'warmup', 'open', 'close', 'reset', 'addSeats', 'delete'];
const SEAT_ACTIONS: SeatAction[] = ['rotateCode', 'reissueTap', 'restartVm', 'startVm', 'stopVm', 'reset'];

const PlanSchema = z.object({
  templateId: z.string().min(1),
  templateVersion: z.number().int().positive().optional(),
  seatCount: z.number().int().min(1).max(100),
  vmSize: z.string().regex(/^Standard_[A-Za-z0-9_]+$/).optional(),
  hours: z.number().positive().max(24 * 30).optional(),
});

export function createApp(deps: Deps, opts: { version: string; verify?: Parameters<typeof requireInstructor>[1] }) {
  const { store, config } = deps;
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' https://login.microsoftonline.com; frame-src https://login.microsoftonline.com; frame-ancestors 'none'",
    });
    next();
  });

  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.get('/api/version', (_req, res) => res.json({ version: opts.version }));
  app.get('/config.json', (_req, res) => {
    const body: PublicConfig = {
      authMode: config.authMode,
      tenantId: config.tenantId,
      clientId: config.apiClientId,
      apiScope: config.apiClientId ? `api://${config.apiClientId}/access_as_user` : '',
      portalUrl: config.portalUrl,
      version: opts.version,
    };
    res.json(body);
  });

  app.use('/api', requireInstructor(config, opts.verify));

  app.get('/api/me', (req, res) => res.json(req.user));

  let platformCache: { at: number; info: PlatformInfo } | undefined;
  app.get('/api/platform', async (_req, res) => {
    if (!platformCache || Date.now() - platformCache.at > 60_000) {
      const status = await deps.cloud.accounts.status();
      const pool = config.accountMode === 'pool' && status.ready ? await freePoolAccounts(deps).catch(() => undefined) : undefined;
      platformCache = {
        at: Date.now(),
        info: {
          subscriptionId: config.subscriptionId,
          location: config.location,
          platformResourceGroup: config.platformResourceGroup,
          portalUrl: config.portalUrl,
          accountMode: config.accountMode,
          labUsersAuId: config.labUsersAuId,
          upnDomain: config.upnDomain,
          tapMaxMinutes: config.tapMaxMinutes,
          pool: pool ? { total: pool.total, available: pool.free } : undefined,
          entraReady: status.ready,
          entraMessage: status.message,
        },
      };
    }
    res.json(platformCache.info);
  });

  // ---------- Templates ----------
  app.get('/api/templates', async (_req, res) => res.json(await store.templates.listLatest()));

  app.post('/api/templates', async (req, res) => {
    const templateId = TemplateIdSchema.parse(req.body?.templateId);
    const content = parseTemplateContent(req.body?.content);
    const created = await store.templates.create(templateId, content, actorOf(req));
    res.status(201).json(created);
  });

  app.get('/api/templates/:templateId', async (req, res) => {
    const versions = await store.templates.versions(req.params.templateId);
    const latest = versions.find((v) => v.isLatest);
    if (!latest) return res.status(404).json({ error: 'Template not found' });
    res.json({ latest, versions: versions.map((v) => ({ version: v.version, createdAt: v.createdAt, createdBy: v.createdBy })) });
  });

  app.get('/api/templates/:templateId/versions/:version', async (req, res) => {
    const t = await store.templates.get(req.params.templateId, Number(req.params.version));
    if (!t) return res.status(404).json({ error: 'Template version not found' });
    res.json(t);
  });

  app.post('/api/templates/:templateId/versions', async (req, res) => {
    const content = parseTemplateContent(req.body?.content);
    res.status(201).json(await store.templates.addVersion(req.params.templateId, content, actorOf(req)));
  });

  app.post('/api/templates/:templateId/archive', async (req, res) => {
    await store.templates.archive(req.params.templateId);
    res.status(204).end();
  });

  // ---------- Planning ----------
  async function planTemplate(body: unknown) {
    const input = PlanSchema.parse(body);
    const t = await store.templates.get(input.templateId, input.templateVersion);
    if (!t) throw new NotFoundError('Template not found');
    return { input, template: templateContent(t) };
  }

  app.post('/api/preflight', async (req, res) => {
    const { input, template } = await planTemplate(req.body);
    res.json(await preflight(deps, { template, seatCount: input.seatCount, vmSize: input.vmSize }));
  });

  app.post('/api/estimate', async (req, res) => {
    const { input, template } = await planTemplate(req.body);
    res.json(await estimate(deps, { template, seatCount: input.seatCount, hours: input.hours ?? template.durationMinutes / 60, vmSize: input.vmSize }));
  });

  // ---------- Labs ----------
  async function loadLab(req: Request) {
    const lab = await store.labs.get(String(req.params.id));
    if (!lab) throw new NotFoundError('Lab not found');
    return lab;
  }

  async function loadSeat(req: Request) {
    const lab = await loadLab(req);
    const seat = await store.seats.get(lab.id, String(req.params.seatId));
    if (!seat || seat.status === 'deleted') throw new NotFoundError('Seat not found');
    return { lab, seat };
  }

  app.get('/api/labs', async (req, res) => {
    const includeDeleted = req.query.includeDeleted === 'true';
    const labs = (await store.labs.list()).filter((l) => includeDeleted || l.state !== 'deleted');
    const withSeats = await Promise.all(
      labs.map(async (l) => ({ ...l, seatsReady: (await store.seats.listByLab(l.id)).filter((s) => s.status === 'ready').length })),
    );
    res.json(withSeats);
  });

  app.post('/api/labs', async (req, res) => {
    const body = CreateLabSchema.parse(req.body);
    const lab = await createLab(deps, body, actorOf(req));
    res.status(201).json(await labDetail(deps, lab));
  });

  app.get('/api/labs/:id', async (req, res) => {
    res.json(await labDetail(deps, await loadLab(req)));
  });

  app.patch('/api/labs/:id', async (req, res) => {
    const lab = await loadLab(req);
    const body = z.object({ name: z.string().trim().min(3).max(80).optional(), schedule: ScheduleSchema.nullable().optional() }).parse(req.body);
    const updated = await store.labs.update(lab.id, (l) => {
      if (body.name) l.name = body.name;
      if (body.schedule !== undefined) l.schedule = normalizeSchedule(body.schedule);
    });
    await logEvent(store, { labId: lab.id, type: 'lab.updated', actor: actorOf(req), message: body.schedule !== undefined ? 'Schedule updated' : 'Lab renamed' });
    res.json(updated);
  });

  app.post('/api/labs/:id/actions/:action', async (req, res) => {
    const lab = await loadLab(req);
    const action = String(req.params.action) as LabAction;
    if (!LAB_ACTIONS.includes(action)) return res.status(400).json({ error: `Unknown action ${action}` });
    const params: Record<string, unknown> = {};
    if (action === 'addSeats') params.count = z.object({ count: z.number().int().min(1).max(50) }).parse(req.body).count;
    if (action === 'provision') params.warmAfter = Boolean(req.body?.warmAfter);
    const job = await enqueueJob(deps, lab.id, action, params, actorOf(req));
    res.status(202).json(job);
  });

  app.get('/api/labs/:id/roster.csv', async (req, res) => {
    const lab = await loadLab(req);
    await logEvent(store, { labId: lab.id, type: 'roster.downloaded', actor: actorOf(req), message: 'Roster downloaded' });
    res.type('text/csv').attachment(`${lab.name.replace(/[^A-Za-z0-9-_]+/g, '-')}-roster.csv`).send(rosterCsv(config, lab, await store.seats.listByLab(lab.id)));
  });

  app.patch('/api/labs/:id/seats/:seatId', async (req, res) => {
    const { lab, seat } = await loadSeat(req);
    const { label } = z.object({ label: z.string().max(80) }).parse(req.body);
    res.json(await store.seats.update(lab.id, seat.id, (s) => { s.label = label.trim(); }));
  });

  app.post('/api/labs/:id/seats/:seatId/actions/:action', async (req, res) => {
    const { lab, seat } = await loadSeat(req);
    const action = String(req.params.action) as SeatAction;
    if (!SEAT_ACTIONS.includes(action)) return res.status(400).json({ error: `Unknown seat action ${action}` });
    const result = await seatAction(deps, lab, seat, action, actorOf(req));
    if (result.job) return res.status(202).json(result.job);
    res.json(result.seat);
  });

  app.get('/api/labs/:id/seats/:seatId/tap', async (req, res) => {
    const { lab, seat } = await loadSeat(req);
    const secret = seat.entra?.tapSecret;
    const tap = secret ? (await deps.cloud.secrets.get(secret))?.trim() : undefined;
    if (!tap || !seat.entra?.tapExpiresAt) return res.status(404).json({ error: 'No Temporary Access Pass is active for this seat.' });
    await logEvent(store, { labId: lab.id, seatId: seat.id, type: 'seat.tapRevealed', actor: actorOf(req), message: `Temporary Access Pass for ${seat.name} revealed` });
    res.set('Cache-Control', 'no-store').json({ tap, expiresAt: seat.entra.tapExpiresAt });
  });

  app.get('/api/labs/:id/costs', async (req, res) => {
    res.json(await labCosts(deps, await loadLab(req), { refreshActual: req.query.refresh === 'true' }));
  });

  // ---------- Costs ----------
  app.get('/api/costs', async (_req, res) => {
    const labs = await store.labs.list();
    res.json({
      currency: 'USD',
      labs: labs.map((l) => ({
        labId: l.id,
        name: l.name,
        state: l.state,
        estimateToDate: l.costs?.estimateToDate ?? 0,
        actualTotal: l.costs?.actual?.total,
        asOf: l.costs?.actual?.asOf,
        scheduledHours: totalScheduledHours(l.schedule),
      })),
      platform: { estimatePerDay: config.platformDailyCostUsd, ...(await platformCosts(deps)) },
    });
  });

  // ---------- Web app ----------
  app.use(express.static(config.webRoot, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(join(config.webRoot, 'index.html'), (err) => {
      if (err) res.status(404).send('The backoffice web app has not been built yet (npm run build:web).');
    });
  });

  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) return res.status(400).json({ error: 'Invalid input', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    if (err instanceof NotFoundError) return res.status(404).json({ error: err.message });
    if (err instanceof ConflictError) return res.status(409).json({ error: err.message });
    if (err instanceof JobError) return res.status(err.status).json({ error: err.message });
    if (err instanceof ArmError || err instanceof GraphError) return res.status(502).json({ error: err.message });
    if ((err as { type?: string }).type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Check the backoffice logs.' });
  });

  return app;
}
