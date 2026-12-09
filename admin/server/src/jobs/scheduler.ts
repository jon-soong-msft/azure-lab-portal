import { nowIso } from '../domain/ids';
import { dueScheduledAction } from '../domain/schedule';
import type { Lab } from '../domain/types';
import { logEvent, recordPower, type Deps } from './common';
import { enqueueJob } from './engine';

/** Applies lab schedules: warm up before a window, open at its start, close at its end (each once per window). */
export async function runScheduler(deps: Deps): Promise<void> {
  const now = deps.now();
  for (const lab of await deps.store.labs.list()) {
    if (!lab.schedule || lab.state === 'deleted') continue;
    const active = (await deps.store.jobs.listByLab(lab.id, 5)).some((j) => j.status === 'queued' || j.status === 'running');
    if (active) continue;
    const due = dueScheduledAction(lab.schedule, lab.state, now);
    if (!due) continue;
    try {
      if (due.jobRequired) {
        await enqueueJob(deps, lab.id, due.action, {}, 'scheduler');
        await logEvent(deps.store, { labId: lab.id, type: `schedule.${due.action}`, actor: 'scheduler', message: `Scheduled ${due.action} for window ${due.windowIndex + 1}` });
      }
      await deps.store.labs.update(lab.id, (l) => {
        const w = l.schedule?.windows[due.windowIndex];
        if (w) w[due.mark] = nowIso();
      });
    } catch (e) {
      console.error(`Scheduler could not ${due.action} lab ${lab.id}:`, (e as Error).message);
    }
  }
}

const RECONCILE_STATES: Lab['state'][] = ['ready', 'warm', 'open', 'closed'];

/** Refreshes VM power state and desktop readiness so the instructor view and runtime-based cost estimates stay accurate. */
export async function runReconciler(deps: Deps): Promise<void> {
  for (const lab of await deps.store.labs.list()) {
    if (!RECONCILE_STATES.includes(lab.state)) continue;
    const active = (await deps.store.jobs.listByLab(lab.id, 5)).some((j) => j.status === 'queued' || j.status === 'running');
    if (active) continue;
    for (const seat of await deps.store.seats.listByLab(lab.id)) {
      if (seat.status === 'deleted' || !seat.vm?.resourceId) continue;
      try {
        const power = await deps.cloud.vmPowerState(seat.vm.resourceId);
        const rdpReady = power === 'running' ? await deps.cloud.probeRdp(seat.vm.privateIp) : false;
        if (power !== seat.vm.powerState || rdpReady !== seat.vm.rdpReady) {
          await deps.store.seats.update(lab.id, seat.id, (x) => {
            if (power !== x.vm?.powerState) recordPower(x, power, nowIso());
            if (x.vm) x.vm.rdpReady = rdpReady;
          });
        }
      } catch (e) {
        console.error(`Reconcile failed for ${seat.id}:`, (e as Error).message);
      }
    }
  }
}
