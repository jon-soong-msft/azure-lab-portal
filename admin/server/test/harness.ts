import type { Config } from '../src/config';
import { createFakeCloud, type FakeCloudOptions } from '../src/cloud/fake';
import type { Deps } from '../src/jobs/common';
import { JobEngine } from '../src/jobs/engine';
import { createMemoryStore } from '../src/store/memory';
import { SEED_TEMPLATE, SEED_TEMPLATE_ID } from '../src/domain/templates';

export function testConfig(over: Partial<Config> = {}): Config {
  return {
    port: 0,
    authMode: 'dev',
    tenantId: '00000000-0000-0000-0000-000000000001',
    apiClientId: '00000000-0000-0000-0000-000000000002',
    instructorRole: 'Lab.Instructor',
    storeMode: 'memory',
    cloudMode: 'fake',
    subscriptionId: '00000000-0000-0000-0000-000000000000',
    location: 'eastus2',
    platformResourceGroup: 'rg-labs-platform',
    vnetName: 'vnet-labs',
    natGatewayId: '/subscriptions/x/resourceGroups/rg-labs-platform/providers/Microsoft.Network/natGateways/ng-labs',
    appsSubnetPrefix: '10.20.0.0/23',
    labSubnetPool: '10.20.16.0/20',
    portalPrincipalId: '00000000-0000-0000-0000-0000000000aa',
    portalUrl: 'https://portal.example.com',
    labVmOperatorRoleId: '00000000-0000-0000-0000-0000000000bb',
    cosmosEndpoint: '',
    cosmosDatabase: 'labs',
    keyVaultUri: '',
    accountMode: 'pool',
    labUsersAuId: 'au-1',
    upnDomain: 'contoso.onmicrosoft.com',
    poolPrefix: 'labuser',
    tapMaxMinutes: 480,
    accountActivationSeconds: 0,
    workerEnabled: false,
    workerPollMs: 10,
    schedulerIntervalMs: 1000,
    reconcileIntervalMs: 1000,
    labTemplatePath: '',
    webRoot: '/nonexistent',
    platformDailyCostUsd: 6.5,
    ...over,
  };
}

export async function harness(opts: { config?: Partial<Config>; cloud?: FakeCloudOptions } = {}) {
  const store = createMemoryStore();
  const fake = createFakeCloud({ deploymentMs: 20, poolSize: 10, ...opts.cloud });
  let now = new Date();
  const deps: Deps = { store, cloud: fake.cloud, config: testConfig(opts.config), labTemplate: { resources: [] }, now: () => now };
  await store.templates.create(SEED_TEMPLATE_ID, SEED_TEMPLATE, 'system');
  const engine = new JobEngine(deps, { pollMs: 10, maxConcurrent: 2 });
  return {
    store,
    deps,
    fake,
    engine,
    setNow: (d: Date) => { now = d; },
  };
}
