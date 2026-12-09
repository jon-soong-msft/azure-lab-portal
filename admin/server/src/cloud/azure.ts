import { SecretClient } from '@azure/keyvault-secrets';
import type { TokenCredential } from '@azure/identity';
import type { Config } from '../config';
import { Arm, ArmError } from './arm';
import type { ActualCosts, Cloud, DeploymentStatus, SkuAvailability, TokenUsage } from './cloud';
import { Graph, GraphError } from './graph';
import { RetailPrices } from './prices';
import { probeTcp } from './probe';

const API = {
  resources: '2024-03-01',
  compute: '2024-07-01',
  skus: '2021-07-01',
  cognitive: '2024-10-01',
  network: '2024-05-01',
  cost: '2023-11-01',
  metrics: '2023-10-01',
};

interface Sku {
  resourceType: string;
  name: string;
  family?: string;
  capabilities?: { name: string; value: string }[];
  restrictions?: { type: string; reasonCode?: string; values?: string[] }[];
}

export function createAzureCloud(config: Config, credential: TokenCredential): Cloud {
  const arm = new Arm(credential);
  const graph = new Graph(credential);
  const prices = new RetailPrices();
  const kv = config.keyVaultUri ? new SecretClient(config.keyVaultUri, credential) : undefined;
  const sub = `/subscriptions/${config.subscriptionId}`;
  let skuCache: { at: number; location: string; skus: Sku[] } | undefined;
  // Quota lookups take seconds; the new-lab wizard re-runs pre-flight checks as the instructor edits.
  const memo = new Map<string, { at: number; value: Promise<unknown> }>();
  function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = fn();
    memo.set(key, { at: Date.now(), value });
    value.catch(() => memo.delete(key));
    return value;
  }

  async function skus(location: string): Promise<Sku[]> {
    if (skuCache && skuCache.location === location && Date.now() - skuCache.at < 6 * 3_600_000) return skuCache.skus;
    const all = await arm.list<Sku>(`${sub}/providers/Microsoft.Compute/skus`, API.skus, { $filter: `location eq '${location}'` });
    skuCache = { at: Date.now(), location, skus: all.filter((s) => s.resourceType === 'virtualMachines') };
    return skuCache.skus;
  }

  async function powerState(id: string): Promise<string> {
    const view = await arm.get<{ statuses?: { code: string }[] }>(`${id}/instanceView`, API.compute);
    if (!view) return 'deleted';
    const s = view.statuses?.find((x) => x.code.startsWith('PowerState/'));
    return s ? s.code.split('/')[1] : 'unknown';
  }

  async function costQuery(rg: string, from: Date, to: Date, grouping: { type: string; name: string }[]): Promise<{ columns: { name: string }[]; rows: unknown[][] }> {
    const body = {
      type: 'ActualCost',
      timeframe: 'Custom',
      timePeriod: { from: from.toISOString(), to: to.toISOString() },
      dataset: { granularity: 'None', aggregation: { totalCost: { name: 'Cost', function: 'Sum' } }, grouping },
    };
    const res = await arm.request<{ properties: { columns: { name: string }[]; rows: unknown[][] } }>('POST', `${sub}/resourceGroups/${rg}/providers/Microsoft.CostManagement/query`, {
      apiVersion: API.cost,
      body,
    });
    return res.body.properties;
  }

  async function metrics(resourceId: string, names: string[], from: Date, to: Date): Promise<TokenUsage[]> {
    const body = await arm.get<{
      value: { name: { value: string }; timeseries: { metadatavalues: { name: { value: string }; value: string }[]; data: { total?: number }[] }[] }[];
    }>(`${resourceId}/providers/Microsoft.Insights/metrics`, API.metrics, {
      metricnames: names.join(','),
      timespan: `${from.toISOString()}/${to.toISOString()}`,
      interval: 'PT1H',
      aggregation: 'Total',
      $filter: "ModelDeploymentName eq '*'",
    });
    const usage = new Map<string, TokenUsage>();
    for (const metric of body?.value ?? []) {
      const isInput = metric.name.value === names[0];
      for (const ts of metric.timeseries) {
        const deployment = ts.metadatavalues.find((m) => m.name.value.toLowerCase() === 'modeldeploymentname')?.value ?? 'unknown';
        const total = ts.data.reduce((s, d) => s + (d.total ?? 0), 0);
        const u = usage.get(deployment) ?? { deployment, input: 0, output: 0 };
        if (isInput) u.input += total;
        else u.output += total;
        usage.set(deployment, u);
      }
    }
    return [...usage.values()];
  }

  const cloud: Cloud = {
    async vmSkuAvailability(location, sizes) {
      const all = await skus(location);
      return sizes.map((size): SkuAvailability => {
        const sku = all.find((s) => s.name.toLowerCase() === size.toLowerCase());
        if (!sku) return { size, available: false, reason: 'Not offered in this region' };
        const restriction = sku.restrictions?.find((r) => r.type === 'Location');
        const vcpus = Number(sku.capabilities?.find((c) => c.name === 'vCPUs')?.value ?? 0);
        return restriction
          ? { size, available: false, reason: restriction.reasonCode ?? 'Restricted', family: sku.family, vcpus }
          : { size, available: true, family: sku.family, vcpus };
      });
    },

    vcpuUsage(location) {
      return cached(`vcpu:${location}`, 60_000, async () => {
        const usages = await arm.list<{ name: { value: string }; currentValue: number; limit: number }>(`${sub}/providers/Microsoft.Compute/locations/${location}/usages`, API.compute);
        return Object.fromEntries(usages.map((u) => [u.name.value.toLowerCase(), { used: u.currentValue, limit: u.limit }]));
      });
    },

    modelQuota(location) {
      return cached(`models:${location}`, 60_000, async () => {
        const usages = await arm.list<{ name: { value: string }; currentValue: number; limit: number }>(`${sub}/providers/Microsoft.CognitiveServices/locations/${location}/usages`, API.cognitive);
        return Object.fromEntries(usages.map((u) => [u.name.value, { used: u.currentValue, limit: u.limit }]));
      });
    },

    foundryAccountCount(location) {
      return cached(`foundry:${location}`, 60_000, async () => {
        // The resource index is much faster than listing accounts through the Cognitive Services provider.
        const accounts = await arm.list<{ location: string; kind: string }>(`${sub}/resources`, API.resources, {
          $filter: "resourceType eq 'Microsoft.CognitiveServices/accounts'",
        });
        return accounts.filter((a) => a.location.toLowerCase() === location.toLowerCase() && ['OpenAI', 'AIServices'].includes(a.kind)).length;
      });
    },

    async ensureResourceGroup(name, location, tags) {
      await arm.request('PUT', `${sub}/resourcegroups/${name}`, { apiVersion: API.resources, body: { location, tags } });
    },

    async startDeployment(rg, name, template, parameters) {
      const params = Object.fromEntries(Object.entries(parameters).map(([k, v]) => [k, { value: v }]));
      await arm.request('PUT', `${sub}/resourcegroups/${rg}/providers/Microsoft.Resources/deployments/${name}`, {
        apiVersion: API.resources,
        body: { properties: { mode: 'Incremental', template, parameters: params } },
      });
    },

    async getDeployment(rg, name): Promise<DeploymentStatus> {
      const d = await arm.get<{ properties: { provisioningState: string; outputs?: Record<string, { value: unknown }>; error?: { message?: string; details?: { message?: string }[] } } }>(
        `${sub}/resourcegroups/${rg}/providers/Microsoft.Resources/deployments/${name}`,
        API.resources,
      );
      if (!d) return { state: 'NotFound' };
      const p = d.properties.provisioningState;
      if (p === 'Succeeded') return { state: 'Succeeded', outputs: d.properties.outputs };
      if (p === 'Failed' || p === 'Canceled') {
        // The deployment-level error is generic; the failed operations say what actually went wrong.
        const ops = await arm
          .list<{ properties: { provisioningState: string; statusMessage?: { error?: { message?: string; details?: { message?: string }[] } }; targetResource?: { resourceName?: string } } }>(
            `${sub}/resourcegroups/${rg}/providers/Microsoft.Resources/deployments/${name}/operations`,
            API.resources,
          )
          .catch(() => []);
        const failures = ops
          .filter((o) => o.properties.provisioningState === 'Failed')
          .map((o) => {
            const e = o.properties.statusMessage?.error;
            const detail = e?.details?.map((x) => x.message).filter(Boolean).join('; ');
            return `${o.properties.targetResource?.resourceName ?? 'resource'}: ${detail || e?.message || 'failed'}`;
          });
        return { state: p, error: failures.join(' | ') || d.properties.error?.message || 'Deployment failed' };
      }
      return { state: 'Running' };
    },

    async deleteResourceGroup(name) {
      await arm.lro('DELETE', `${sub}/resourcegroups/${name}`, { apiVersion: API.resources }, 60 * 60_000);
    },

    async purgeFoundryAccount(location, rg, name) {
      try {
        // Purges can take half an hour; once accepted Azure finishes them, so don't hold up the rest of the deletion.
        await arm.lro('DELETE', `${sub}/providers/Microsoft.CognitiveServices/locations/${location}/resourceGroups/${rg}/deletedAccounts/${name}`, { apiVersion: API.cognitive }, 10 * 60_000);
        return 'purged';
      } catch (e) {
        if (e instanceof ArmError && e.status === 404) return 'purged';
        // 504: our wait ran out; 409: a purge requested earlier (for example before a restart) is still running.
        if (e instanceof ArmError && (e.status === 504 || e.status === 409)) return 'pending';
        throw e;
      }
    },

    async deleteLabNetwork(labId) {
      const base = `${sub}/resourceGroups/${config.platformResourceGroup}/providers/Microsoft.Network`;
      await arm.lro('DELETE', `${base}/virtualNetworks/${config.vnetName}/subnets/snet-lab-${labId}`, { apiVersion: API.network });
      await arm.lro('DELETE', `${base}/networkSecurityGroups/nsg-lab-${labId}`, { apiVersion: API.network });
    },

    vmPowerState: powerState,

    async startVm(id) {
      await arm.lro('POST', `${id}/start`, { apiVersion: API.compute });
    },
    async deallocateVm(id) {
      await arm.lro('POST', `${id}/deallocate`, { apiVersion: API.compute });
    },
    async restartVm(id) {
      await arm.request('POST', `${id}/restart`, { apiVersion: API.compute });
    },
    async deleteVm(id) {
      await arm.lro('DELETE', id, { apiVersion: API.compute });
    },
    probeRdp: (host) => probeTcp(host),

    accounts: {
      async status() {
        if (config.accountMode === 'none') return { ready: true, message: "Lab accounts are turned off (ACCOUNT_MODE=none): attendees get a desktop VM but no Entra lab account." };
        if (!config.labUsersAuId) return { ready: false, message: "Lab accounts aren't set up yet. Run the Entra bootstrap script (cd admin && npm run bootstrap:entra), then redeploy the backoffice." };
        try {
          const members = await graph.auMembers(config.labUsersAuId);
          if (config.accountMode === 'pool' && members.length === 0) return { ready: false, message: 'The lab account pool is empty. Run the Entra bootstrap script to create it.' };
          return { ready: true, message: `Entra automation is working (${members.length} lab accounts in the administrative unit).` };
        } catch (e) {
          return { ready: false, message: `Microsoft Graph check failed: ${(e as Error).message}` };
        }
      },
      async listPool() {
        if (!config.labUsersAuId) throw new Error('The Lab users administrative unit is not configured. Run the Entra bootstrap script.');
        const prefix = `${config.poolPrefix}-`.toLowerCase();
        return (await graph.auMembers(config.labUsersAuId)).filter((a) => a.upn.toLowerCase().startsWith(prefix));
      },
      async create(labId, seatName) {
        const account = await graph.createUser(`${config.poolPrefix}-${labId}-${seatName}@${config.upnDomain}`, `Lab attendee ${seatName}`);
        if (config.labUsersAuId) await graph.addToAdministrativeUnit(config.labUsersAuId, account.objectId);
        return account;
      },
      remove: (objectId) => graph.deleteUser(objectId),
      async setEnabled(objectId, enabled) {
        await graph.updateUser(objectId, { accountEnabled: enabled });
      },
      async setDisplayName(objectId, name) {
        await graph.updateUser(objectId, { displayName: name });
      },
      issueTap: (objectId, minutes) => graph.issueTap(objectId, minutes),
      async deleteTaps(objectId) {
        try {
          await graph.deleteTaps(objectId);
        } catch (e) {
          if (!(e instanceof GraphError && e.status === 404)) throw e;
        }
      },
      revokeSessions: (objectId) => graph.revokeSessions(objectId),
    },

    secrets: {
      async set(name, value) {
        if (!kv) throw new Error('KEY_VAULT_URI is not configured');
        await kv.setSecret(name, value);
      },
      async get(name) {
        if (!kv) throw new Error('KEY_VAULT_URI is not configured');
        try {
          return (await kv.getSecret(name)).value;
        } catch (e) {
          if ((e as { statusCode?: number }).statusCode === 404) return undefined;
          throw e;
        }
      },
      async remove(name) {
        if (!kv) return;
        try {
          await (await kv.beginDeleteSecret(name)).pollUntilDone();
        } catch (e) {
          if ((e as { statusCode?: number }).statusCode !== 404) throw e;
        }
      },
    },

    costs: {
      prices: (input) => prices.sheet(input),

      async actual(rg, from, to): Promise<ActualCosts | null> {
        try {
          const byResource = await costQuery(rg, from, to, [
            { type: 'Dimension', name: 'ServiceName' },
            { type: 'Dimension', name: 'ResourceId' },
          ]);
          const col = (name: string) => byResource.columns.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());
          const [iCost, iService, iResource, iCurrency] = [col('Cost'), col('ServiceName'), col('ResourceId'), col('Currency')];
          const result: ActualCosts = { currency: 'USD', total: 0, byService: {}, byResource: {}, byProject: {} };
          for (const row of byResource.rows) {
            const cost = Number(row[iCost]) || 0;
            result.total += cost;
            result.currency = String(row[iCurrency] ?? result.currency);
            const service = String(row[iService] || 'Other');
            result.byService[service] = (result.byService[service] ?? 0) + cost;
            const resource = String(row[iResource] || '').toLowerCase();
            result.byResource[resource] = (result.byResource[resource] ?? 0) + cost;
          }
          // Foundry tags token usage with the project it came from (project-level cost attribution).
          const byProject = await costQuery(rg, from, to, [{ type: 'TagKey', name: 'project' }]).catch(() => undefined);
          if (byProject) {
            const iC = byProject.columns.findIndex((c) => c.name === 'Cost');
            const iTag = byProject.columns.findIndex((c) => c.name.toLowerCase() === 'tagvalue');
            for (const row of byProject.rows) {
              const tag = String(row[iTag] ?? '');
              if (tag) result.byProject[tag] = (result.byProject[tag] ?? 0) + (Number(row[iC]) || 0);
            }
          }
          return result;
        } catch (e) {
          if (e instanceof ArmError && (e.status === 404 || e.status === 400)) return null;
          throw e;
        }
      },

      async tokenUsage(resourceId, from, to) {
        try {
          return await metrics(resourceId, ['InputTokens', 'OutputTokens'], from, to);
        } catch (e) {
          if (e instanceof ArmError && e.status === 400) return metrics(resourceId, ['ProcessedPromptTokens', 'GeneratedTokens'], from, to);
          throw e;
        }
      },
    },
  };
  return cloud;
}
