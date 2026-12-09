import type { Deps } from '../jobs/common';
import { estimateLab } from '../domain/estimate';
import { freeLabSubnets } from '../domain/network';
import type { CostEstimate, PreflightCheck, PreflightResult, TemplateContent } from '../domain/types';

const FOUNDRY_RESOURCE_LIMIT = 30;

export async function freePoolAccounts(deps: Deps): Promise<{ total: number; free: number }> {
  const pool = await deps.cloud.accounts.listPool();
  const used = new Set<string>();
  for (const lab of await deps.store.labs.list()) {
    if (lab.state === 'deleted') continue;
    for (const s of await deps.store.seats.listByLab(lab.id)) if (s.status !== 'deleted' && s.entra?.objectId) used.add(s.entra.objectId);
  }
  return { total: pool.length, free: pool.filter((a) => !used.has(a.objectId)).length };
}

export async function preflight(deps: Deps, input: { template: TemplateContent; seatCount: number; vmSize?: string; region?: string }): Promise<PreflightResult> {
  const { cloud, config } = deps;
  const region = input.region ?? config.location;
  const env = input.template.environment;
  const guard = async (id: string, label: string, fn: () => Promise<PreflightCheck | PreflightCheck[]>): Promise<PreflightCheck[]> => {
    try {
      const r = await fn();
      return Array.isArray(r) ? r : [r];
    } catch (e) {
      return [{ id, label, status: 'warning', detail: `Could not check: ${(e as Error).message}` }];
    }
  };

  // VM size: preferred size first, then the template's fallbacks.
  const sizes = [...new Set([input.vmSize || env.vmSize, ...env.fallbackVmSizes])];
  let chosen = sizes[0];
  let vcpus = 2;
  let family: string | undefined;
  const checkVmSize = async (): Promise<PreflightCheck> => {
    const availability = await cloud.vmSkuAvailability(region, sizes);
    const first = availability.find((a) => a.available);
    if (!first) {
      return { id: 'vm-size', label: 'VM size available', status: 'error', detail: `None of ${sizes.join(', ')} can be deployed in ${region}: ${availability.map((a) => `${a.size} (${a.reason})`).join(', ')}` };
    }
    chosen = first.size;
    vcpus = first.vcpus || vcpus;
    family = first.family;
    const fallback = first.size !== sizes[0];
    return {
      id: 'vm-size',
      label: 'VM size available',
      status: fallback ? 'warning' : 'ok',
      detail: fallback ? `${sizes[0]} isn't available (${availability[0].reason}); ${first.size} will be used instead.` : `${first.size} is available in ${region}.`,
    };
  };
  const checkVcpuQuota = async (): Promise<PreflightCheck> => {
    const usage = await cloud.vcpuUsage(region);
    const needed = input.seatCount * vcpus;
    const fam = family ? usage[family.toLowerCase()] : undefined;
    const total = usage['cores'];
    const problems: string[] = [];
    if (fam && fam.limit - fam.used < needed) problems.push(`${family}: ${fam.limit - fam.used} of ${fam.limit} vCPUs free`);
    if (total && total.limit - total.used < needed) problems.push(`regional total: ${total.limit - total.used} of ${total.limit} vCPUs free`);
    return problems.length
      ? { id: 'vcpu-quota', label: 'vCPU quota', status: 'error', detail: `Needs ${needed} vCPUs; ${problems.join('; ')}. Request a quota increase or use fewer seats.` }
      : { id: 'vcpu-quota', label: 'vCPU quota', status: 'ok', detail: `Needs ${needed} vCPUs${fam ? `; ${fam.limit - fam.used} free in ${family}` : ''}.` };
  };
  // The vCPU check needs the VM size chosen first; the other checks run in parallel.
  const vmChecks = (async () => [...(await guard('vm-size', 'VM size available', checkVmSize)), ...(await guard('vcpu-quota', 'vCPU quota', checkVcpuQuota))])();

  const modelChecks = guard('model-quota', 'Model quota', async () => {
    if (!env.foundry.models.length) return { id: 'model-quota', label: 'Model quota', status: 'ok', detail: 'This template has no model deployments.' };
    const quota = await cloud.modelQuota(region);
    return env.foundry.models.map((m): PreflightCheck => {
      const q = quota[`OpenAI.${m.sku}.${m.modelName}`];
      const id = `model-${m.deploymentName}`;
      const label = `${m.deploymentName} quota`;
      if (!q) return { id, label, status: 'warning', detail: `No ${m.sku} quota information for ${m.modelName} in ${region}.` };
      const free = q.limit - q.used;
      return free >= m.capacity
        ? { id, label, status: 'ok', detail: `${m.capacity}K TPM needed; ${free}K of ${q.limit}K TPM free.` }
        : { id, label, status: 'error', detail: `${m.capacity}K TPM needed but only ${free}K of ${q.limit}K TPM is free. Lower the capacity or request more quota.` };
    });
  });

  const foundryChecks = guard('foundry-limit', 'Foundry resources', async () => {
    const count = await cloud.foundryAccountCount(region);
    return count < FOUNDRY_RESOURCE_LIMIT
      ? { id: 'foundry-limit', label: 'Foundry resources', status: 'ok', detail: `${count} of ${FOUNDRY_RESOURCE_LIMIT} Foundry/OpenAI resources used in ${region}.` }
      : { id: 'foundry-limit', label: 'Foundry resources', status: 'error', detail: `The subscription already has ${count} Foundry/OpenAI resources in ${region} (limit ${FOUNDRY_RESOURCE_LIMIT}). Delete an old lab first.` };
  });

  const subnetChecks = guard('subnet', 'Network space', async () => {
    const used = (await deps.store.labs.list()).filter((l) => l.state !== 'deleted' && l.subnetPrefix).map((l) => l.subnetPrefix!);
    const free = freeLabSubnets(config.labSubnetPool, used);
    return free > 0
      ? { id: 'subnet', label: 'Network space', status: 'ok', detail: `${free} lab subnet(s) free in ${config.labSubnetPool}.` }
      : { id: 'subnet', label: 'Network space', status: 'error', detail: `No free lab subnet in ${config.labSubnetPool}. Delete old labs first.` };
  });

  const accountChecks = guard('accounts', 'Lab accounts', async () => {
    if (config.accountMode === 'create') return { id: 'accounts', label: 'Lab accounts', status: 'ok', detail: 'A new lab account is created for each seat.' };
    if (config.accountMode === 'none') {
      return { id: 'accounts', label: 'Lab accounts', status: 'warning', detail: "Lab accounts are turned off, so attendees can't sign in to Foundry or other Entra-protected services with a lab account." };
    }
    const status = await cloud.accounts.status();
    if (!status.ready) return { id: 'accounts', label: 'Lab accounts', status: 'error', detail: status.message };
    const { total, free } = await freePoolAccounts(deps);
    return free >= input.seatCount
      ? { id: 'accounts', label: 'Lab accounts', status: 'ok', detail: `${free} of ${total} pooled lab accounts are free.` }
      : { id: 'accounts', label: 'Lab accounts', status: 'error', detail: `Needs ${input.seatCount} lab accounts but only ${free} of ${total} are free. Add accounts with the Entra bootstrap script.` };
  });

  const checks = (await Promise.all([vmChecks, modelChecks, foundryChecks, subnetChecks, accountChecks])).flat();
  if (input.seatCount > 100) checks.push({ id: 'seats', label: 'Seat count', status: 'warning', detail: 'Labs larger than 100 seats are outside the tested range.' });
  return { ok: !checks.some((c) => c.status === 'error'), vmSize: chosen, checks };
}

export async function estimate(deps: Deps, input: { template: TemplateContent; seatCount: number; hours: number; vmSize?: string; region?: string }): Promise<CostEstimate> {
  const region = input.region ?? deps.config.location;
  const env = input.template.environment;
  const prices = await deps.cloud.costs.prices({ location: region, vmSize: input.vmSize || env.vmSize, os: env.os, models: env.foundry.models });
  return estimateLab({
    seatCount: input.seatCount,
    hours: input.hours,
    existenceDays: Math.max(1, Math.ceil(input.hours / 24) + 1),
    models: env.foundry.models,
    prices,
    platformDailyCost: deps.config.platformDailyCostUsd,
  });
}
