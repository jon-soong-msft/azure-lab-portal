import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** pool: reuse pre-created accounts; create: one new account per seat; none: no Entra lab accounts (VM-only labs). */
export type AccountMode = 'pool' | 'create' | 'none';

export interface Config {
  port: number;
  authMode: 'entra' | 'dev';
  tenantId: string;
  apiClientId: string;
  instructorRole: string;
  storeMode: 'cosmos' | 'memory';
  cloudMode: 'azure' | 'fake';
  subscriptionId: string;
  location: string;
  platformResourceGroup: string;
  vnetName: string;
  natGatewayId: string;
  appsSubnetPrefix: string;
  labSubnetPool: string;
  portalPrincipalId: string;
  portalUrl: string;
  labVmOperatorRoleId: string;
  cosmosEndpoint: string;
  cosmosDatabase: string;
  keyVaultUri: string;
  managedIdentityClientId?: string;
  accountMode: AccountMode;
  labUsersAuId: string;
  upnDomain: string;
  poolPrefix: string;
  tapMaxMinutes: number;
  /** How long a just-enabled lab account needs before Entra sign-ins accept it; opening a lab waits for this. */
  accountActivationSeconds: number;
  workerEnabled: boolean;
  workerPollMs: number;
  schedulerIntervalMs: number;
  reconcileIntervalMs: number;
  labTemplatePath: string;
  webRoot: string;
  /** Shared platform cost per day (Container Apps, NAT gateway, logs, registry) used in estimates. */
  platformDailyCostUsd: number;
}

const here = dirname(fileURLToPath(import.meta.url));

function env(name: string, fallback = ''): string {
  return process.env[name] ?? fallback;
}

function locate(...candidates: string[]): string {
  for (const c of candidates) {
    try {
      readFileSync(c);
      return c;
    } catch {
      // try the next location
    }
  }
  return candidates[0];
}

export function loadConfig(): Config {
  const local = env('NODE_ENV') !== 'production';
  const cloudMode = env('CLOUD_MODE', env('SUBSCRIPTION_ID') ? 'azure' : 'fake') === 'azure' ? 'azure' : 'fake';
  return {
    port: parseInt(env('PORT', '8080'), 10),
    authMode: env('AUTH_MODE', local ? 'dev' : 'entra') === 'dev' ? 'dev' : 'entra',
    tenantId: env('TENANT_ID'),
    apiClientId: env('API_CLIENT_ID'),
    instructorRole: env('INSTRUCTOR_ROLE', 'Lab.Instructor'),
    storeMode: env('STORE_MODE', env('COSMOS_ENDPOINT') ? 'cosmos' : 'memory') === 'cosmos' ? 'cosmos' : 'memory',
    cloudMode,
    subscriptionId: env('SUBSCRIPTION_ID'),
    location: env('LOCATION', 'eastus2'),
    platformResourceGroup: env('PLATFORM_RG', 'rg-labs-platform'),
    vnetName: env('VNET_NAME', 'vnet-labs'),
    natGatewayId: env('NAT_GATEWAY_ID'),
    appsSubnetPrefix: env('APPS_SUBNET_PREFIX', '10.20.0.0/23'),
    labSubnetPool: env('LAB_SUBNET_POOL', '10.20.16.0/20'),
    portalPrincipalId: env('PORTAL_PRINCIPAL_ID'),
    portalUrl: env('PORTAL_URL', 'http://localhost:8081'),
    labVmOperatorRoleId: env('LAB_VM_OPERATOR_ROLE_ID'),
    cosmosEndpoint: env('COSMOS_ENDPOINT'),
    cosmosDatabase: env('COSMOS_DATABASE', 'labs'),
    keyVaultUri: env('KEY_VAULT_URI'),
    managedIdentityClientId: env('AZURE_CLIENT_ID') || undefined,
    accountMode: (['pool', 'create', 'none'] as const).find((m) => m === env('ACCOUNT_MODE', 'pool')) ?? 'pool',
    labUsersAuId: env('LAB_USERS_AU_ID'),
    upnDomain: env('UPN_DOMAIN'),
    poolPrefix: env('POOL_PREFIX', 'labuser'),
    tapMaxMinutes: parseInt(env('TAP_MAX_MINUTES', '480'), 10),
    accountActivationSeconds: parseInt(env('ACCOUNT_ACTIVATION_SECONDS', cloudMode === 'azure' ? '300' : '0'), 10),
    workerEnabled: env('WORKER_ENABLED', 'true') !== 'false',
    workerPollMs: parseInt(env('WORKER_POLL_MS', '3000'), 10),
    schedulerIntervalMs: parseInt(env('SCHEDULER_INTERVAL_MS', '60000'), 10),
    reconcileIntervalMs: parseInt(env('RECONCILE_INTERVAL_MS', '120000'), 10),
    labTemplatePath: env('LAB_TEMPLATE_PATH', locate(resolve(here, 'assets/lab.json'), resolve(here, '../assets/lab.json'), resolve(here, '../../server/assets/lab.json'))),
    webRoot: env('WEB_ROOT', locate(resolve(here, '../web/index.html'), resolve(here, '../../dist/web/index.html')).replace(/index\.html$/, '')),
    platformDailyCostUsd: parseFloat(env('PLATFORM_DAILY_COST_USD', '6.5')),
  };
}

export function readVersion(): string {
  const pkg = locate(resolve(here, '../package.json'), resolve(here, '../../package.json'), resolve(here, '../../../package.json'));
  return (JSON.parse(readFileSync(pkg, 'utf8')) as { version: string }).version;
}
