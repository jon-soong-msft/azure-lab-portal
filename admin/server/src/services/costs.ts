import { estimateToDate } from '../domain/estimate';
import type { Lab, LabCostSummary } from '../domain/types';
import { seatRuntimeSeconds, type Deps } from '../jobs/common';

const ACTUAL_TTL_MS = 60 * 60_000;

let platformActual: { total?: number; asOf: string } | undefined;

/** Month-to-date actual cost of the shared platform resource group (Cost Management, cached for an hour). */
export async function platformCosts(deps: Deps): Promise<{ actualMonthToDate?: number; asOf?: string }> {
  const now = deps.now();
  if (!platformActual || now.getTime() - Date.parse(platformActual.asOf) > ACTUAL_TTL_MS) {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const result = await deps.cloud.costs.actual(deps.config.platformResourceGroup, from, now).catch(() => null);
    // Cache misses too, so the costs page doesn't wait on Cost Management every time.
    platformActual = { total: result ? Math.round(result.total * 100) / 100 : undefined, asOf: now.toISOString() };
  }
  return platformActual.total === undefined ? {} : { actualMonthToDate: platformActual.total, asOf: platformActual.asOf };
}

/** Seat a billed resource belongs to, from its name: vm-<lab>-s01, nic-vm-<lab>-s01, vm-<lab>-s01_OsDisk_..., proj-s01. */
export function seatOfResource(labId: string, resourceId: string): string | undefined {
  const m = new RegExp(`vm-${labId}-(s\\d{2})`, 'i').exec(resourceId);
  return m ? m[1].toLowerCase() : undefined;
}

/** Live estimate from tracked VM runtime and observed tokens, plus Cost Management actuals (cached for an hour). */
export async function labCosts(deps: Deps, lab: Lab, opts: { refreshActual?: boolean } = {}): Promise<LabCostSummary> {
  const now = deps.now();
  const seats = (await deps.store.seats.listByLab(lab.id)).filter((s) => s.vm?.resourceId || s.status === 'deleted');
  const env = lab.template.environment;
  const prices = await deps.cloud.costs.prices({ location: lab.region, vmSize: lab.vmSize, os: env.os, models: env.foundry.models });
  const vmSeconds = seats.reduce((sum, s) => sum + seatRuntimeSeconds(s, now), 0);
  const provisionedAt = Date.parse(lab.createdAt);
  const endAt = lab.state === 'deleted' ? Date.parse(lab.updatedAt) : now.getTime();
  const diskDays = lab.foundry ? Math.max(0, (endAt - provisionedAt) / 86_400_000) : 0;

  let tokens: { modelName: string; kind: 'chat' | 'embedding'; input: number; output: number }[] = [];
  if (lab.foundry && lab.state !== 'deleted') {
    const usage = await deps.cloud.costs.tokenUsage(lab.foundry.id, new Date(provisionedAt), now).catch(() => []);
    tokens = env.foundry.models.map((m) => {
      const u = usage.find((x) => x.deployment === m.deploymentName);
      return { modelName: m.modelName, kind: m.kind, input: u?.input ?? 0, output: u?.output ?? 0 };
    });
  }
  const live = estimateToDate({ vmSeconds, diskDays, seatCount: lab.seatCount, tokens, prices });
  // Metrics disappear with the Foundry resource, so deleted labs keep their last measured token cost.
  if (lab.state === 'deleted' && lab.costs) {
    const modelLines = lab.costs.estimateLines.filter((l) => l.category === 'models');
    live.lines = [...live.lines.filter((l) => l.category !== 'models'), ...modelLines];
    live.total = Math.round(live.lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  }

  let actual = lab.costs?.actual;
  const stale = !actual || now.getTime() - Date.parse(actual.asOf) > ACTUAL_TTL_MS;
  if ((opts.refreshActual || stale) && lab.foundry) {
    const result = await deps.cloud.costs.actual(lab.resourceGroup, new Date(provisionedAt - 86_400_000), now).catch((e) => {
      console.error(`Cost query failed for ${lab.id}:`, (e as Error).message);
      return undefined;
    });
    if (result) {
      const bySeat: Record<string, number> = {};
      for (const [resource, cost] of Object.entries(result.byResource)) {
        const seat = seatOfResource(lab.id, resource);
        if (seat) bySeat[seat] = (bySeat[seat] ?? 0) + cost;
      }
      for (const [project, cost] of Object.entries(result.byProject)) {
        const seat = /proj-(s\d{2})/i.exec(project)?.[1];
        if (seat) bySeat[seat] = (bySeat[seat] ?? 0) + cost;
      }
      actual = { total: Math.round(result.total * 100) / 100, byService: result.byService, bySeat, asOf: now.toISOString() };
    } else if (result === null) {
      actual = { total: 0, byService: {}, bySeat: {}, asOf: now.toISOString() };
    }
  }

  const summary: LabCostSummary = {
    currency: prices.currency,
    estimateToDate: live.total,
    estimateLines: live.lines,
    actual,
    updatedAt: now.toISOString(),
  };
  await deps.store.labs.update(lab.id, (l) => { l.costs = summary; });
  return summary;
}

/** Background refresh of estimates (every few minutes) for labs that still have resources; actuals stay cached for an hour. */
export async function refreshAllCosts(deps: Deps): Promise<void> {
  for (const lab of await deps.store.labs.list()) {
    if (!lab.foundry || lab.state === 'deleted') continue;
    await labCosts(deps, lab).catch((e) => console.error(`Cost refresh failed for ${lab.id}:`, (e as Error).message));
  }
}
