import type { LabSchedule, ScheduleWindow } from '../api/types';

export interface WindowDraft {
  key: string;
  /** `<input type="datetime-local">` value in the browser's time zone, e.g. "2026-11-06T09:00". */
  start: string;
  end: string;
  /** The window as loaded from the server, used to keep its progress markers while it is unchanged. */
  original?: ScheduleWindow & { startInput: string; endInput: string };
}

export interface ScheduleDraft {
  /** False means on demand (`schedule: null`). */
  enabled: boolean;
  windows: WindowDraft[];
  warmupMinutes: number;
  autoWarmup: boolean;
  autoOpen: boolean;
  autoClose: boolean;
  timeZone: string;
}

export interface ScheduleErrors {
  general?: string;
  windows: Record<string, string>;
  warmupMinutes?: string;
}

let keySequence = 0;
const newKey = () => `window-${++keySequence}`;

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** A Date as an `<input type="datetime-local">` value (local time, minute precision). */
export function toLocalInputValue(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Reads a datetime-local value in the browser's time zone and returns it as a UTC ISO 8601 string. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function nextFullHour(now: Date = new Date()): Date {
  const date = new Date(now);
  date.setMinutes(0, 0, 0);
  date.setHours(date.getHours() + 1);
  return date;
}

export function newWindow(start: Date, durationMinutes: number): WindowDraft {
  return {
    key: newKey(),
    start: toLocalInputValue(start),
    end: toLocalInputValue(new Date(start.getTime() + durationMinutes * 60_000)),
  };
}

/** One window starting at the next full hour, lasting the template's running hours. */
export function defaultScheduleDraft(durationMinutes: number, now: Date = new Date()): ScheduleDraft {
  return {
    enabled: true,
    windows: [newWindow(nextFullHour(now), durationMinutes)],
    warmupMinutes: 30,
    autoWarmup: true,
    autoOpen: true,
    autoClose: true,
    timeZone: browserTimeZone(),
  };
}

/** The window to add next: the same hours one day after the last window, or the next full hour. */
export function followingWindow(windows: WindowDraft[], durationMinutes: number, now: Date = new Date()): WindowDraft {
  const last = windows[windows.length - 1];
  const start = last ? localInputToIso(last.start) : null;
  const end = last ? localInputToIso(last.end) : null;
  if (!start || !end) return newWindow(nextFullHour(now), durationMinutes);
  const nextStart = new Date(start);
  const nextEnd = new Date(end);
  nextStart.setDate(nextStart.getDate() + 1);
  nextEnd.setDate(nextEnd.getDate() + 1);
  return { key: newKey(), start: toLocalInputValue(nextStart), end: toLocalInputValue(nextEnd) };
}

export function scheduleToDraft(schedule: LabSchedule | null, durationMinutes: number): ScheduleDraft {
  if (!schedule) return { ...defaultScheduleDraft(durationMinutes), enabled: false };
  return {
    enabled: true,
    windows: schedule.windows.map((window) => {
      const startInput = toLocalInputValue(window.start);
      const endInput = toLocalInputValue(window.end);
      return { key: newKey(), start: startInput, end: endInput, original: { ...window, startInput, endInput } };
    }),
    warmupMinutes: schedule.warmupMinutes,
    autoWarmup: schedule.autoWarmup,
    autoOpen: schedule.autoOpen,
    autoClose: schedule.autoClose,
    timeZone: schedule.timeZone || browserTimeZone(),
  };
}

function draftToWindow(window: WindowDraft): ScheduleWindow {
  const { original } = window;
  if (original && original.startInput === window.start && original.endInput === window.end) {
    // Unchanged: send it back exactly, including its warmedAt/openedAt/closedAt progress markers.
    return {
      start: original.start,
      end: original.end,
      ...(original.warmedAt ? { warmedAt: original.warmedAt } : {}),
      ...(original.openedAt ? { openedAt: original.openedAt } : {}),
      ...(original.closedAt ? { closedAt: original.closedAt } : {}),
    };
  }
  return { start: localInputToIso(window.start) ?? '', end: localInputToIso(window.end) ?? '' };
}

/** The API representation: null when the lab runs on demand. */
export function draftToSchedule(draft: ScheduleDraft): LabSchedule | null {
  if (!draft.enabled) return null;
  return {
    windows: draft.windows.map(draftToWindow),
    warmupMinutes: draft.warmupMinutes,
    autoWarmup: draft.autoWarmup,
    autoOpen: draft.autoOpen,
    autoClose: draft.autoClose,
    timeZone: draft.timeZone,
  };
}

export function validateSchedule(draft: ScheduleDraft): ScheduleErrors {
  const errors: ScheduleErrors = { windows: {} };
  if (!draft.enabled) return errors;
  if (draft.windows.length === 0) errors.general = 'Add at least one window, or turn off scheduled running hours.';
  for (const window of draft.windows) {
    const start = localInputToIso(window.start);
    const end = localInputToIso(window.end);
    if (!start || !end) errors.windows[window.key] = 'Enter a start and an end.';
    else if (new Date(end) <= new Date(start)) errors.windows[window.key] = 'The end must be after the start.';
  }
  if (!Number.isInteger(draft.warmupMinutes) || draft.warmupMinutes < 0 || draft.warmupMinutes > 240) {
    errors.warmupMinutes = 'Use 0–240 minutes.';
  }
  return errors;
}

export function hasScheduleErrors(errors: ScheduleErrors): boolean {
  return Boolean(errors.general || errors.warmupMinutes || Object.keys(errors.windows).length);
}

/** Total running hours of all valid windows. */
export function totalScheduledHours(draft: ScheduleDraft): number {
  let total = 0;
  for (const window of draft.windows) {
    const start = localInputToIso(window.start);
    const end = localInputToIso(window.end);
    if (start && end) total += Math.max(0, new Date(end).getTime() - new Date(start).getTime()) / 3_600_000;
  }
  return total;
}

export interface UpcomingWindow {
  start: Date;
  end: Date;
  /** True while the window is running. */
  active: boolean;
}

/** The running or next window of a schedule, or null if none is left. */
export function nextWindow(schedule: LabSchedule | null | undefined, now: number = Date.now()): UpcomingWindow | null {
  if (!schedule) return null;
  const upcoming = schedule.windows
    .map((window) => ({ start: new Date(window.start), end: new Date(window.end) }))
    .filter((window) => !Number.isNaN(window.start.getTime()) && !Number.isNaN(window.end.getTime()) && window.end.getTime() > now)
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  const first = upcoming[0];
  return first ? { ...first, active: first.start.getTime() <= now } : null;
}
