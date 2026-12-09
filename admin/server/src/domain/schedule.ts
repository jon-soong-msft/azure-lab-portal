import type { LabAction, LabSchedule, LabState, ScheduleWindow } from './types';

export interface ScheduledAction {
  windowIndex: number;
  action: Extract<LabAction, 'warmup' | 'open' | 'close'>;
  /** Window flag to set once handled. */
  mark: 'warmedAt' | 'openedAt' | 'closedAt';
  /** false when the window only needs to be marked as handled (nothing to change on the lab). */
  jobRequired: boolean;
}

const BUSY: LabState[] = ['provisioning', 'warming', 'closing', 'deleting'];

/**
 * Decides which scheduled transition (if any) is due for a lab. Each window's warm-up, open and close
 * fire at most once (tracked with warmedAt/openedAt/closedAt), so manual actions in between are respected.
 */
export function dueScheduledAction(schedule: LabSchedule | null, state: LabState, now: Date): ScheduledAction | null {
  if (!schedule || state === 'deleted' || state === 'deleting') return null;
  const t = now.getTime();
  for (const [windowIndex, w] of schedule.windows.entries()) {
    const start = Date.parse(w.start);
    const end = Date.parse(w.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    if (t >= end) {
      if (w.closedAt || BUSY.includes(state)) continue;
      const running = state === 'open' || state === 'warm';
      return { windowIndex, action: 'close', mark: 'closedAt', jobRequired: schedule.autoClose && running };
    }
    if (t >= start && !w.openedAt && schedule.autoOpen && ['ready', 'closed', 'warm'].includes(state)) {
      return { windowIndex, action: 'open', mark: 'openedAt', jobRequired: true };
    }
    const warmFrom = start - schedule.warmupMinutes * 60_000;
    if (t >= warmFrom && t < start && !w.warmedAt && schedule.autoWarmup && ['ready', 'closed'].includes(state)) {
      return { windowIndex, action: 'warmup', mark: 'warmedAt', jobRequired: true };
    }
  }
  return null;
}

export function nextWindow(schedule: LabSchedule | null, now: Date): ScheduleWindow | null {
  if (!schedule) return null;
  const t = now.getTime();
  return schedule.windows.filter((w) => Date.parse(w.end) > t).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] ?? null;
}

/** Minutes a TAP should last: until 30 minutes after the current/next window ends, capped by the tenant policy. */
export function tapMinutes(schedule: LabSchedule | null, defaultMinutes: number, maxMinutes: number, now: Date): number {
  const w = nextWindow(schedule, now);
  const wanted = w ? Math.ceil((Date.parse(w.end) - now.getTime()) / 60_000) + 30 : defaultMinutes;
  return Math.max(60, Math.min(maxMinutes, wanted));
}

export function totalScheduledHours(schedule: LabSchedule | null): number {
  if (!schedule) return 0;
  return schedule.windows.reduce((sum, w) => sum + Math.max(0, Date.parse(w.end) - Date.parse(w.start)) / 3_600_000, 0);
}
