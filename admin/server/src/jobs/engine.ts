import { randomUUID } from 'node:crypto';
import { newId, nowIso } from '../domain/ids';
import { allowedActions } from '../domain/lifecycle';
import type { Job, JobType, Lab, LabAction, LabState } from '../domain/types';
import { logEvent, type Deps } from './common';
import { STEPS, type StepContext } from './handlers';

const START_STATE: Partial<Record<JobType, LabState>> = {
  provision: 'provisioning',
  warmup: 'warming',
  open: 'warming',
  close: 'closing',
  delete: 'deleting',
};

function successState(job: Job, from: LabState): LabState {
  switch (job.type) {
    case 'provision':
      return job.params.warmAfter ? 'warm' : 'ready';
    case 'warmup':
      return 'warm';
    case 'open':
      return 'open';
    case 'close':
      return 'closed';
    case 'delete':
      return 'deleted';
    default:
      return from;
  }
}

function failureState(job: Job, from: LabState): LabState {
  if (job.type === 'provision' || job.type === 'delete') return 'failed';
  if (job.type === 'close') return 'closed';
  return from;
}

export class JobError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

/** Queues a lab-level job after checking the lab's state allows it. */
export async function enqueueJob(deps: Deps, labId: string, type: JobType, params: Record<string, unknown>, actor: string, opts: { action?: LabAction; skipStateCheck?: boolean } = {}): Promise<Job> {
  const lab = await deps.store.labs.get(labId);
  if (!lab) throw new JobError('Lab not found', 404);
  const active = (await deps.store.jobs.listByLab(labId, 5)).some((j) => j.status === 'queued' || j.status === 'running');
  if (!opts.skipStateCheck) {
    const action = opts.action ?? (type as LabAction);
    if (!allowedActions(lab.state, active).includes(action)) {
      throw new JobError(active ? 'Another operation is still running for this lab.' : `"${action}" isn't available while the lab is ${lab.state}.`);
    }
  } else if (active) {
    throw new JobError('Another operation is still running for this lab.');
  }
  const job: Job = {
    id: newId(),
    labId,
    type,
    params: { ...params, fromState: lab.state },
    status: 'queued',
    steps: STEPS[type].map((s) => ({ name: s.name, label: s.label, status: 'pending' })),
    requestedBy: actor,
    createdAt: nowIso(),
    attempts: 0,
  };
  await deps.store.jobs.create(job);
  await logEvent(deps.store, { labId, type: `job.queued`, actor, message: `${type} requested`, details: { jobId: job.id } });
  return job;
}

/** Runs queued jobs one at a time per lab; resumable because each step is idempotent and its status is persisted. */
export class JobEngine {
  private readonly owner = randomUUID();
  private readonly running = new Map<string, Promise<void>>();
  private timer?: NodeJS.Timeout;

  constructor(private deps: Deps, private opts: { pollMs: number; maxConcurrent: number } = { pollMs: 3000, maxConcurrent: 2 }) {}

  start(): void {
    this.timer = setInterval(() => this.tick().catch((e) => console.error('Job engine tick failed:', e)), this.opts.pollMs);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    if (!(await this.deps.store.settings.acquireLease('worker', this.owner, Math.max(30_000, this.opts.pollMs * 10)))) return;
    for (const job of await this.deps.store.jobs.listActive()) {
      if (this.running.size >= this.opts.maxConcurrent) break;
      if (this.running.has(job.labId)) continue;
      const p = this.run(job).finally(() => this.running.delete(job.labId));
      this.running.set(job.labId, p);
    }
  }

  /** Test helper: processes jobs until none are queued or running. */
  async drain(timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await this.tick();
      await Promise.all(this.running.values());
      if (!(await this.deps.store.jobs.listActive()).length && !this.running.size) return;
    }
    throw new Error('Jobs did not finish in time');
  }

  private async run(initial: Job): Promise<void> {
    const { store } = this.deps;
    const labId = initial.labId;
    let job = await store.jobs.update(labId, initial.id, (j) => {
      j.status = 'running';
      j.startedAt ??= nowIso();
      j.attempts += 1;
    });
    const from = (job.params.fromState as LabState) ?? 'draft';
    const startState = START_STATE[job.type];
    if (startState) await store.labs.update(labId, (l) => { l.state = startState; });
    if (job.attempts === 1) await logEvent(store, { labId, type: 'job.started', actor: 'system', message: `${job.type} started`, details: { jobId: job.id } });

    const ctx: StepContext = {
      ...this.deps,
      job,
      lab: async () => {
        const lab = await store.labs.get(labId);
        if (!lab) throw new Error('Lab no longer exists');
        return lab;
      },
      seats: async () => (await store.seats.listByLab(labId)).filter((s) => s.status !== 'deleted'),
      targetSeats: async () => {
        const all = (await store.seats.listByLab(labId)).filter((s) => s.status !== 'deleted');
        if (job.type === 'resetSeat') return all.filter((s) => s.id === job.params.seatId);
        if (job.type === 'addSeats' && Array.isArray(job.params.seatIds)) return all.filter((s) => (job.params.seatIds as string[]).includes(s.id));
        return all;
      },
      progress: async (detail) => {
        job = await store.jobs.update(labId, job.id, (j) => {
          const step = j.steps.find((s) => s.status === 'running');
          if (step) step.detail = detail;
        });
        ctx.job = job;
      },
      setParams: async (patch) => {
        job = await store.jobs.update(labId, job.id, (j) => { j.params = { ...j.params, ...patch }; });
        ctx.job = job;
      },
    };

    const softErrors: string[] = [];
    for (const def of STEPS[job.type]) {
      const step = job.steps.find((s) => s.name === def.name);
      if (!step || step.status === 'succeeded' || step.status === 'skipped') continue;
      job = await store.jobs.update(labId, job.id, (j) => {
        const s = j.steps.find((x) => x.name === def.name)!;
        s.status = 'running';
        s.startedAt = nowIso();
        delete s.error;
      });
      ctx.job = job;
      try {
        const detail = await def.run(ctx);
        job = await store.jobs.update(labId, job.id, (j) => {
          const s = j.steps.find((x) => x.name === def.name)!;
          s.status = 'succeeded';
          s.endedAt = nowIso();
          if (detail) s.detail = detail;
        });
        ctx.job = job;
      } catch (e) {
        const message = (e as Error).message || String(e);
        job = await store.jobs.update(labId, job.id, (j) => {
          const s = j.steps.find((x) => x.name === def.name)!;
          s.status = 'failed';
          s.endedAt = nowIso();
          s.error = message;
        });
        ctx.job = job;
        if (def.continueOnError) {
          softErrors.push(`${def.label}: ${message}`);
          continue;
        }
        await this.finish(job, from, 'failed', `${def.label} failed: ${message}`);
        return;
      }
    }
    await this.finish(job, from, 'succeeded', softErrors.length ? softErrors.join(' ') : undefined);
  }

  private async finish(job: Job, from: LabState, status: 'succeeded' | 'failed', error?: string): Promise<void> {
    const { store } = this.deps;
    await store.jobs.update(job.labId, job.id, (j) => {
      j.status = status;
      j.endedAt = nowIso();
      if (error) j.error = error;
      for (const s of j.steps) if (s.status === 'pending') s.status = 'skipped';
    });
    const state = status === 'succeeded' ? successState(job, from) : failureState(job, from);
    await store.labs.update(job.labId, (l: Lab) => {
      l.state = state;
      if (status === 'failed') l.lastError = error;
      else if (error) l.lastError = error;
      else delete l.lastError;
      if (state === 'open') l.openedAt = nowIso();
      if (state === 'closed') l.closedAt = nowIso();
    });
    await logEvent(store, {
      labId: job.labId,
      type: `job.${status}`,
      actor: 'system',
      message: status === 'succeeded' ? `${job.type} finished${error ? ' with warnings' : ''}` : `${job.type} failed: ${error}`,
      details: { jobId: job.id },
    });
  }
}
