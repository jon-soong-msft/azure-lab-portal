import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { SEED_TEMPLATE, SEED_TEMPLATE_ID } from '../src/domain/templates';
import { harness } from './harness';

async function setup(auth: 'dev' | 'entra' = 'dev') {
  const h = await harness({ config: { authMode: auth }, cloud: { actualCosts: { 'rg-labs-platform': 12.34 } } });
  const verify = async (token: string) => {
    if (token === 'instructor') return { roles: ['Lab.Instructor'], name: 'Ins Tructor', preferred_username: 'ins@contoso.com', oid: '1' };
    if (token === 'attendee') return { roles: [], name: 'Att Endee', preferred_username: 'att@contoso.com', oid: '2' };
    throw new Error('bad token');
  };
  const app = createApp(h.deps, { version: '9.9.9', verify });
  return { ...h, app };
}

describe('API', () => {
  it('serves public config and version without sign-in', async () => {
    const { app } = await setup('entra');
    expect((await request(app).get('/api/version')).body).toEqual({ version: '9.9.9' });
    const cfg = (await request(app).get('/config.json')).body;
    expect(cfg).toMatchObject({ authMode: 'entra', apiScope: 'api://00000000-0000-0000-0000-000000000002/access_as_user', portalUrl: 'https://portal.example.com' });
    expect((await request(app).get('/healthz')).body).toEqual({ ok: true });
  });

  it('requires an Entra token with the Lab.Instructor role', async () => {
    const { app } = await setup('entra');
    expect((await request(app).get('/api/me')).status).toBe(401);
    expect((await request(app).get('/api/me').set('Authorization', 'Bearer nope')).status).toBe(401);
    const forbidden = await request(app).get('/api/labs').set('Authorization', 'Bearer attendee');
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toMatch(/Lab\.Instructor/);
    const me = await request(app).get('/api/me').set('Authorization', 'Bearer instructor');
    expect(me.body).toMatchObject({ name: 'Ins Tructor', upn: 'ins@contoso.com', roles: ['Lab.Instructor'] });
  });

  it('creates and versions templates with validation', async () => {
    const { app } = await setup();
    expect((await request(app).get('/api/templates')).body.map((t: { templateId: string }) => t.templateId)).toEqual([SEED_TEMPLATE_ID]);

    const bad = await request(app).post('/api/templates').send({ templateId: 'Bad Id', content: SEED_TEMPLATE });
    expect(bad.status).toBe(400);
    const invalid = await request(app).post('/api/templates').send({ templateId: 'rag-lab', content: { ...SEED_TEMPLATE, durationMinutes: 1 } });
    expect(invalid.status).toBe(400);
    expect(invalid.body.details[0].path).toBe('durationMinutes');

    const created = await request(app).post('/api/templates').send({ templateId: 'rag-lab', content: { ...SEED_TEMPLATE, title: 'RAG lab' } });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ templateId: 'rag-lab', version: 1, isLatest: true, createdBy: 'developer@localhost' });
    expect((await request(app).post('/api/templates').send({ templateId: 'rag-lab', content: SEED_TEMPLATE })).status).toBe(409);

    const v2 = await request(app).post('/api/templates/rag-lab/versions').send({ content: { ...SEED_TEMPLATE, title: 'RAG lab v2' } });
    expect(v2.body).toMatchObject({ version: 2, title: 'RAG lab v2' });
    const detail = (await request(app).get('/api/templates/rag-lab')).body;
    expect(detail.latest.version).toBe(2);
    expect(detail.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect((await request(app).get('/api/templates/rag-lab/versions/1')).body.title).toBe('RAG lab');

    expect((await request(app).post('/api/templates/rag-lab/archive')).status).toBe(204);
    expect((await request(app).get('/api/templates')).body.map((t: { templateId: string }) => t.templateId)).not.toContain('rag-lab');
  });

  it('plans, creates and operates a lab', async () => {
    const { app, engine } = await setup();
    const pre = await request(app).post('/api/preflight').send({ templateId: SEED_TEMPLATE_ID, seatCount: 2 });
    expect(pre.body.ok).toBe(true);
    expect(pre.body.vmSize).toBe('Standard_D2as_v7');
    expect(pre.body.checks.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['vm-size', 'vcpu-quota', 'model-gpt-5.1', 'foundry-limit', 'subnet', 'accounts']));
    const est = await request(app).post('/api/estimate').send({ templateId: SEED_TEMPLATE_ID, seatCount: 2, hours: 8 });
    expect(est.body.total).toBeGreaterThan(0);

    const bad = await request(app).post('/api/labs').send({ name: 'x', templateId: SEED_TEMPLATE_ID, seatCount: 0 });
    expect(bad.status).toBe(400);
    const missing = await request(app).post('/api/labs').send({ name: 'No template', templateId: 'nope', seatCount: 1 });
    expect(missing.status).toBe(404);

    const created = await request(app).post('/api/labs').send({ name: 'API lab', templateId: SEED_TEMPLATE_ID, seatCount: 2 });
    expect(created.status).toBe(201);
    const id = created.body.lab.id;
    expect(created.body.seats).toHaveLength(2);
    expect(created.body.allowedActions).toEqual([]);
    expect(created.body.jobs[0]).toMatchObject({ type: 'provision', status: 'queued' });

    await engine.drain();
    let detail = (await request(app).get(`/api/labs/${id}`)).body;
    expect(detail.lab.state).toBe('ready');
    expect(detail.allowedActions).toEqual(expect.arrayContaining(['open', 'warmup', 'delete']));
    expect((await request(app).get('/api/labs')).body[0]).toMatchObject({ id, seatsReady: 2 });

    expect((await request(app).post(`/api/labs/${id}/actions/close`)).status).toBe(409);
    expect((await request(app).post(`/api/labs/${id}/actions/explode`)).status).toBe(400);
    expect((await request(app).post(`/api/labs/${id}/actions/open`)).status).toBe(202);
    await engine.drain();
    detail = (await request(app).get(`/api/labs/${id}`)).body;
    expect(detail.lab.state).toBe('open');

    const seat = detail.seats[0];
    const label = await request(app).patch(`/api/labs/${id}/seats/${seat.id}`).send({ label: 'Ada Lovelace' });
    expect(label.body.label).toBe('Ada Lovelace');

    const csv = await request(app).get(`/api/labs/${id}/roster.csv`);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\r\n')[0]).toBe('seat,label,activationCode,inviteLink,labAccount');
    expect(csv.text).toContain(`s01,Ada Lovelace,${seat.accessCode},https://portal.example.com/#code=${seat.accessCode},${seat.entra.upn}`);

    const tap = await request(app).get(`/api/labs/${id}/seats/${seat.id}/tap`);
    expect(tap.status).toBe(200);
    expect(tap.headers['cache-control']).toBe('no-store');
    expect(tap.body.tap).toBeTruthy();
    const events = (await request(app).get(`/api/labs/${id}`)).body.events.map((e: { type: string }) => e.type);
    expect(events).toEqual(expect.arrayContaining(['seat.tapRevealed', 'roster.downloaded']));

    const rotated = await request(app).post(`/api/labs/${id}/seats/${seat.id}/actions/rotateCode`);
    expect(rotated.body.accessCode).not.toBe(seat.accessCode);
    expect((await request(app).post(`/api/labs/${id}/seats/${seat.id}/actions/teleport`)).status).toBe(400);

    const schedule = { windows: [{ start: '2026-12-01T01:00:00Z', end: '2026-12-01T00:00:00Z' }], warmupMinutes: 30, autoWarmup: true, autoOpen: true, autoClose: true, timeZone: 'UTC' };
    expect((await request(app).patch(`/api/labs/${id}`).send({ schedule })).status).toBe(400);
    schedule.windows[0].end = '2026-12-01T09:00:00Z';
    expect((await request(app).patch(`/api/labs/${id}`).send({ schedule })).body.schedule.windows).toHaveLength(1);

    const costs = await request(app).get(`/api/labs/${id}/costs`);
    expect(costs.body).toMatchObject({ currency: 'USD', estimateLines: expect.any(Array) });
    expect((await request(app).get('/api/costs')).body.labs[0]).toMatchObject({ labId: id });
    expect((await request(app).get('/api/costs')).body.platform).toMatchObject({ estimatePerDay: 6.5, actualMonthToDate: 12.34 });

    const platform = (await request(app).get('/api/platform')).body;
    expect(platform).toMatchObject({ accountMode: 'pool', entraReady: true, pool: { total: 10, available: 8 } });
  });
});
