import { describe, expect, it } from 'vitest';
import {
  defaultScheduleDraft,
  draftToSchedule,
  followingWindow,
  hasScheduleErrors,
  localInputToIso,
  nextWindow,
  scheduleToDraft,
  toLocalInputValue,
  totalScheduledHours,
  validateSchedule,
} from './schedule';

describe('schedule helpers', () => {
  it('defaults to one window from the next full hour lasting the running hours', () => {
    const draft = defaultScheduleDraft(480, new Date(2026, 10, 6, 9, 15));
    expect(draft.enabled).toBe(true);
    expect(draft.windows).toHaveLength(1);
    expect(draft.windows[0].start).toBe('2026-11-06T10:00');
    expect(draft.windows[0].end).toBe('2026-11-06T18:00');
    expect(draft).toMatchObject({ warmupMinutes: 30, autoWarmup: true, autoOpen: true, autoClose: true });
    expect(draft.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('converts datetime-local values to UTC ISO strings and back', () => {
    const iso = localInputToIso('2026-11-06T10:00');
    expect(iso).toBe(new Date(2026, 10, 6, 10, 0).toISOString());
    expect(toLocalInputValue(iso!)).toBe('2026-11-06T10:00');
    expect(localInputToIso('')).toBeNull();
  });

  it('returns null for on-demand labs and ISO windows otherwise', () => {
    const draft = defaultScheduleDraft(120, new Date(2026, 10, 6, 9, 15));
    expect(draftToSchedule({ ...draft, enabled: false })).toBeNull();
    const schedule = draftToSchedule(draft)!;
    expect(schedule.windows).toEqual([
      { start: new Date(2026, 10, 6, 10, 0).toISOString(), end: new Date(2026, 10, 6, 12, 0).toISOString() },
    ]);
    expect(schedule.timeZone).toBe(draft.timeZone);
  });

  it('keeps progress markers of unchanged windows only', () => {
    const start = new Date(2026, 10, 6, 9, 0).toISOString();
    const end = new Date(2026, 10, 6, 17, 0).toISOString();
    const draft = scheduleToDraft(
      { windows: [{ start, end, warmedAt: start }], warmupMinutes: 15, autoWarmup: true, autoOpen: false, autoClose: true, timeZone: 'UTC' },
      480,
    );
    expect(draftToSchedule(draft)!.windows[0]).toEqual({ start, end, warmedAt: start });
    const moved = { ...draft, windows: [{ ...draft.windows[0], end: '2026-11-06T18:00' }] };
    expect(draftToSchedule(moved)!.windows[0]).toEqual({ start, end: new Date(2026, 10, 6, 18, 0).toISOString() });
  });

  it('validates windows and totals their hours', () => {
    const draft = defaultScheduleDraft(60, new Date(2026, 10, 6, 9, 15));
    const second = followingWindow(draft.windows, 60);
    expect(second.start).toBe('2026-11-07T10:00');
    const both = { ...draft, windows: [...draft.windows, second] };
    expect(totalScheduledHours(both)).toBe(2);
    expect(hasScheduleErrors(validateSchedule(both))).toBe(false);

    const backwards = { ...draft, windows: [{ ...draft.windows[0], end: '2026-11-06T09:00' }] };
    expect(validateSchedule(backwards).windows[draft.windows[0].key]).toMatch(/after the start/);
    expect(validateSchedule({ ...draft, windows: [] }).general).toBeDefined();
  });

  it('finds the running or next window', () => {
    const now = Date.parse('2026-11-06T12:00:00Z');
    const schedule = {
      windows: [
        { start: '2026-11-07T09:00:00Z', end: '2026-11-07T17:00:00Z' },
        { start: '2026-11-06T09:00:00Z', end: '2026-11-06T17:00:00Z' },
        { start: '2026-11-05T09:00:00Z', end: '2026-11-05T17:00:00Z' },
      ],
      warmupMinutes: 30,
      autoWarmup: true,
      autoOpen: true,
      autoClose: true,
      timeZone: 'UTC',
    };
    expect(nextWindow(schedule, now)).toMatchObject({ active: true, start: new Date('2026-11-06T09:00:00Z') });
    expect(nextWindow(schedule, Date.parse('2026-11-06T18:00:00Z'))).toMatchObject({ active: false, start: new Date('2026-11-07T09:00:00Z') });
    expect(nextWindow(schedule, Date.parse('2026-11-08T00:00:00Z'))).toBeNull();
    expect(nextWindow(null, now)).toBeNull();
  });
});
