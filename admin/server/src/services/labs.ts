import { z } from 'zod';
import type { Config } from '../config';
import { newLabId, nowIso } from '../domain/ids';
import { allowedActions, SEAT_VM_STATES } from '../domain/lifecycle';
import type { CreateLabRequest, Lab, LabDetail, LabSchedule, Seat, TemplateContent, TemplateVersion } from '../domain/types';
import { createSeats, issueTaps, logEvent, recordPower, rotateCode, type Deps } from '../jobs/common';
import { enqueueJob, JobError } from '../jobs/engine';
import { STEP_LABELS } from '../jobs/handlers';

export const ScheduleSchema = z
  .object({
    windows: z
      .array(
        z.object({
          start: z.iso.datetime({ offset: true }),
          end: z.iso.datetime({ offset: true }),
          warmedAt: z.string().optional(),
          openedAt: z.string().optional(),
          closedAt: z.string().optional(),
        }),
      )
      .min(1)
      .max(20),
    warmupMinutes: z.number().int().min(0).max(240),
    autoWarmup: z.boolean(),
    autoOpen: z.boolean(),
    autoClose: z.boolean(),
    timeZone: z.string().min(1).max(64),
  })
  .superRefine((s, ctx) => {
    s.windows.forEach((w, i) => {
      if (Date.parse(w.end) <= Date.parse(w.start)) ctx.addIssue({ code: 'custom', path: ['windows', i, 'end'], message: 'The window must end after it starts' });
      if (Date.parse(w.end) - Date.parse(w.start) > 72 * 3_600_000) ctx.addIssue({ code: 'custom', path: ['windows', i, 'end'], message: 'A window can last at most 72 hours' });
    });
  });

export const CreateLabSchema = z.object({
  name: z.string().trim().min(3).max(80),
  templateId: z.string().min(1),
  templateVersion: z.number().int().positive().optional(),
  seatCount: z.number().int().min(1).max(100),
  vmSize: z.string().regex(/^Standard_[A-Za-z0-9_]+$/).optional(),
  schedule: ScheduleSchema.nullable().optional(),
  provision: z.boolean().optional(),
  warmAfterProvision: z.boolean().optional(),
});

export function templateContent(t: TemplateVersion): TemplateContent {
  const { id: _id, templateId: _t, version: _v, isLatest: _l, archived: _a, createdAt: _c, createdBy: _b, ...content } = t as TemplateVersion & { _etag?: string };
  delete (content as { _etag?: string })._etag;
  return content;
}

export function normalizeSchedule(s: LabSchedule | null | undefined): LabSchedule | null {
  if (!s) return null;
  return { ...s, windows: [...s.windows].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)) };
}

export async function createLab(deps: Deps, req: CreateLabRequest, actor: string): Promise<Lab> {
  const template = await deps.store.templates.get(req.templateId, req.templateVersion);
  if (!template) throw new JobError('Template not found', 404);
  if (template.archived && !req.templateVersion) throw new JobError('This template is archived', 409);
  let id = newLabId();
  while (await deps.store.labs.get(id)) id = newLabId();
  const now = nowIso();
  const lab: Lab = {
    id,
    name: req.name.trim(),
    templateId: template.templateId,
    templateVersion: template.version,
    template: templateContent(template),
    seatCount: req.seatCount,
    region: deps.config.location,
    vmSize: req.vmSize || template.environment.vmSize,
    state: 'draft',
    schedule: normalizeSchedule(req.schedule),
    resourceGroup: `rg-lab-${id}`,
    vmAdminUsername: 'labadmin',
    createdAt: now,
    createdBy: actor,
    updatedAt: now,
    deploymentCounter: 0,
  };
  const created = await deps.store.labs.create(lab);
  await createSeats(deps.store, created, 1, req.seatCount);
  await logEvent(deps.store, { labId: id, type: 'lab.created', actor, message: `Lab created from ${template.title} v${template.version} with ${req.seatCount} seat(s)` });
  if (req.provision !== false) await enqueueJob(deps, id, 'provision', { warmAfter: Boolean(req.warmAfterProvision) }, actor);
  return (await deps.store.labs.get(id))!;
}

export async function labDetail(deps: Deps, lab: Lab): Promise<LabDetail> {
  const [seats, jobs, events, activity] = await Promise.all([
    deps.store.seats.listByLab(lab.id),
    deps.store.jobs.listByLab(lab.id, 10),
    deps.store.events.listByLab(lab.id, 100),
    deps.store.activity.listByLab(lab.id),
  ]);
  const active = jobs.some((j) => j.status === 'queued' || j.status === 'running');
  return {
    lab,
    seats: seats.map((s) => ({ ...s, activity: activity.find((a) => a.id === s.id) })),
    // Jobs created before steps carried labels get them from the current step definitions.
    jobs: jobs.map((j) => ({ ...j, steps: j.steps.map((s) => ({ ...s, label: s.label ?? STEP_LABELS[s.name] })) })),
    events,
    allowedActions: allowedActions(lab.state, active),
    portalUrl: deps.config.portalUrl,
  };
}

export function inviteLink(config: Config, code: string): string {
  return `${config.portalUrl.replace(/\/$/, '')}/#code=${encodeURIComponent(code)}`;
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function rosterCsv(config: Config, lab: Lab, seats: Seat[]): string {
  const rows = [['seat', 'label', 'activationCode', 'inviteLink', 'labAccount']];
  for (const s of seats.filter((x) => x.status !== 'deleted')) rows.push([s.name, s.label, s.accessCode, inviteLink(config, s.accessCode), s.entra?.upn ?? '']);
  return `${rows.map((r) => r.map((c) => csvCell(c)).join(',')).join('\r\n')}\r\n`;
}

export type SeatAction = 'rotateCode' | 'reissueTap' | 'restartVm' | 'startVm' | 'stopVm' | 'reset';

/** Quick per-seat actions run inline; a full reset (new VM) runs as a job. */
export async function seatAction(deps: Deps, lab: Lab, seat: Seat, action: SeatAction, actor: string): Promise<{ seat?: Seat; job?: unknown }> {
  const log = (message: string) => logEvent(deps.store, { labId: lab.id, seatId: seat.id, type: `seat.${action}`, actor, message });
  const needVm = () => {
    if (!seat.vm?.resourceId) throw new JobError("This seat doesn't have a VM yet.");
    if (!SEAT_VM_STATES.includes(lab.state)) throw new JobError(`Not available while the lab is ${lab.state}.`);
  };
  switch (action) {
    case 'rotateCode': {
      const updated = await rotateCode(deps, lab, seat);
      await log(`New activation code for ${seat.name}; the previous code and sessions stop working`);
      return { seat: updated };
    }
    case 'reissueTap': {
      if (!seat.entra?.objectId) throw new JobError("This seat doesn't have a lab account yet.");
      if (!['warm', 'open'].includes(lab.state)) throw new JobError('Temporary Access Passes are issued while the lab is warm or open.');
      await issueTaps(deps, lab, [seat]);
      await log(`New Temporary Access Pass for ${seat.name}`);
      return { seat: await deps.store.seats.get(lab.id, seat.id) };
    }
    case 'restartVm': {
      needVm();
      await deps.cloud.restartVm(seat.vm!.resourceId);
      await log(`Restarted ${seat.vm!.name}`);
      return { seat };
    }
    case 'startVm': {
      needVm();
      await deps.cloud.startVm(seat.vm!.resourceId);
      const updated = await deps.store.seats.update(lab.id, seat.id, (x) => recordPower(x, 'running', nowIso()));
      await log(`Started ${seat.vm!.name}`);
      return { seat: updated };
    }
    case 'stopVm': {
      needVm();
      await deps.cloud.deallocateVm(seat.vm!.resourceId);
      const updated = await deps.store.seats.update(lab.id, seat.id, (x) => recordPower(x, 'deallocated', nowIso()));
      await log(`Stopped (deallocated) ${seat.vm!.name}`);
      return { seat: updated };
    }
    case 'reset': {
      const job = await enqueueJob(deps, lab.id, 'resetSeat', { seatId: seat.id }, actor, { action: 'reset' });
      return { job };
    }
  }
}
