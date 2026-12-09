import type { LabAction, LabState } from './types';

export const ACTION_FROM: Record<LabAction, LabState[]> = {
  provision: ['draft', 'failed'],
  warmup: ['ready', 'closed'],
  open: ['ready', 'closed', 'warm'],
  close: ['warm', 'open'],
  reset: ['ready', 'warm', 'open', 'closed'],
  addSeats: ['ready', 'warm', 'open', 'closed'],
  delete: ['draft', 'provisioning', 'ready', 'warming', 'warm', 'open', 'closing', 'closed', 'failed'],
};

/** States where a job is changing the lab; only delete can interrupt them (and only once that job ends). */
export const TRANSITIONAL: LabState[] = ['provisioning', 'warming', 'closing', 'deleting'];

export function allowedActions(state: LabState, hasActiveJob: boolean): LabAction[] {
  if (state === 'deleting' || state === 'deleted') return [];
  if (hasActiveJob) return [];
  return (Object.keys(ACTION_FROM) as LabAction[]).filter((a) => ACTION_FROM[a].includes(state));
}

/** Seat-level actions that need running infrastructure. */
export const SEAT_VM_STATES: LabState[] = ['ready', 'warm', 'open', 'closed'];

export function attendeeAccessOpen(state: LabState): boolean {
  return state === 'open';
}
