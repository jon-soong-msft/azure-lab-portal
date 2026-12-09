#!/usr/bin/env node
// One-time Entra setup for the lab platform (idempotent; safe to re-run):
//   1. "Lab Backoffice" app registration with the Lab.Instructor app role (Azure CLI sign-in is enough).
//   2. "Lab users" administrative unit, AU-scoped User Administrator + Authentication Administrator (plus read-only
//      Directory Readers) for the backoffice managed identity, and a pool of disabled lab accounts in the AU (needs an
//      interactive sign-in by a Global Administrator, or Privileged Role Administrator + User Administrator; activate
//      the roles in PIM first).
// Usage: node scripts/bootstrap-entra.mjs [--pool-size 60] [--skip-admin] [--allow-azure-cli] [--state ../.lab-state/platform]
//   --allow-azure-cli  pre-authorizes Azure CLI for the backoffice API, so instructors (Lab.Instructor role only) can
//                      script it: az rest --resource api://<apiClientId> --url <backoffice>/api/labs
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AzureCliCredential, InteractiveBrowserCredential } from '@azure/identity';

const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const here = dirname(fileURLToPath(import.meta.url));
const stateDir = resolve(arg('state', resolve(here, '../../.lab-state/platform')));
const poolSize = Number(arg('pool-size', '60'));
const poolPrefix = arg('pool-prefix', 'labuser');
const skipAdmin = args.includes('--skip-admin');
const allowAzureCli = args.includes('--allow-azure-cli');

const outputsFile = resolve(stateDir, 'outputs.json');
if (!existsSync(outputsFile)) throw new Error(`Platform outputs not found at ${outputsFile}. Deploy the platform first (scripts/deploy-platform.sh).`);
const outputs = Object.fromEntries(Object.entries(JSON.parse(readFileSync(outputsFile, 'utf8'))).map(([k, v]) => [k, v.value]));
const entraFile = resolve(stateDir, 'entra.json');
const entra = existsSync(entraFile) ? JSON.parse(readFileSync(entraFile, 'utf8')) : {};

const GRAPH = 'https://graph.microsoft.com/v1.0';
const ROLES = { userAdministrator: 'fe930be7-5e62-47db-91af-98c3a49a38b1', authenticationAdministrator: 'c4e39bd9-1100-46d3-8c65-fb160da0071f' };
// The scoped admin roles above only grant write actions; this read-only role lets the backoffice list the unit's accounts.
const DIRECTORY_READERS = '88d8e3e3-8f55-4a1e-953a-9b9898b8876b';
const GRAPH_CLI_TOOLS = '14d82eec-204b-4c2f-b7e8-296a70dab67e';
const AZURE_CLI = '04b07795-8ddb-461a-bbee-02f9e1bf7b46';

function client(credential, scopes) {
  return async function graph(method, path, body, { allow = [] } = {}) {
    for (let attempt = 0; ; attempt++) {
      const token = await credential.getToken(scopes);
      const res = await fetch(path.startsWith('http') ? path : `${GRAPH}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json', ConsistencyLevel: 'eventual' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      const json = text ? JSON.parse(text) : undefined;
      // Objects created moments ago (apps, ownership, users) take a few seconds to replicate.
      if ((res.status === 403 || res.status === 404) && !allow.includes(res.status) && attempt < 6) {
        await new Promise((r) => setTimeout(r, 5000));
        continue;
      }
      if (!res.ok && !allow.includes(res.status)) throw new Error(`${method} ${path} -> ${res.status}: ${json?.error?.message ?? text}`);
      return { status: res.status, body: json };
    }
  };
}

const cli = client(new AzureCliCredential(), ['https://graph.microsoft.com/.default']);
const step = (msg) => console.log(`\n==> ${msg}`);

const me = (await cli('GET', '/me?$select=id,userPrincipalName')).body;
const org = (await cli('GET', '/organization?$select=id')).body.value[0];
const domains = (await cli('GET', '/domains')).body.value;
const upnDomain = entra.upnDomain || domains.find((d) => d.isDefault)?.id;
console.log(`Signed in as ${me.userPrincipalName}; tenant ${org.id}; lab accounts will use @${upnDomain}`);

// ---------- 1. Backoffice app registration ----------
step('Backoffice app registration (Lab.Instructor role)');
const displayName = `Lab Backoffice (${outputs.platformResourceGroup})`;
const redirectUris = [outputs.adminUrl, 'http://localhost:5173'];
let app = (await cli('GET', `/applications?$filter=displayName eq '${displayName}'`)).body.value[0];
if (!app) {
  const scopeId = randomUUID();
  app = (
    await cli('POST', '/applications', {
      displayName,
      signInAudience: 'AzureADMyOrg',
      spa: { redirectUris },
      api: {
        requestedAccessTokenVersion: 2,
        oauth2PermissionScopes: [
          {
            id: scopeId,
            value: 'access_as_user',
            type: 'User',
            isEnabled: true,
            adminConsentDisplayName: 'Use the lab backoffice',
            adminConsentDescription: 'Lets the signed-in instructor use the lab backoffice.',
            userConsentDisplayName: 'Use the lab backoffice',
            userConsentDescription: 'Lets you use the lab backoffice.',
          },
        ],
      },
      appRoles: [
        {
          id: randomUUID(),
          value: 'Lab.Instructor',
          displayName: 'Lab instructor',
          description: 'Manage lab templates, labs, seats, activation codes and costs.',
          allowedMemberTypes: ['User'],
          isEnabled: true,
        },
      ],
    })
  ).body;
  console.log(`  created app ${app.appId}`);
} else {
  const uris = [...new Set([...(app.spa?.redirectUris ?? []), ...redirectUris])];
  await cli('PATCH', `/applications/${app.id}`, { spa: { redirectUris: uris } });
  console.log(`  using existing app ${app.appId}`);
}
await cli('PATCH', `/applications/${app.id}`, { identifierUris: [`api://${app.appId}`] });
app = (await cli('GET', `/applications/${app.id}`)).body;
const scope = app.api.oauth2PermissionScopes.find((s) => s.value === 'access_as_user');
// The SPA requests its own API scope; pre-authorize it (and optionally Azure CLI) so instructors aren't asked for consent.
const preAuthorized = allowAzureCli ? [{ appId: AZURE_CLI, delegatedPermissionIds: [scope.id] }] : [];
const selfAuthorized = await cli('PATCH', `/applications/${app.id}`, { api: { preAuthorizedApplications: [{ appId: app.appId, delegatedPermissionIds: [scope.id] }, ...preAuthorized] } }, { allow: [400] });
if (selfAuthorized.status === 400) await cli('PATCH', `/applications/${app.id}`, { api: { preAuthorizedApplications: preAuthorized } });
if (allowAzureCli) console.log(`  Azure CLI is pre-authorized: az rest --resource api://${app.appId} --url ${outputs.adminUrl}/api/labs`);
let sp = (await cli('GET', `/servicePrincipals?$filter=appId eq '${app.appId}'`)).body.value[0];
if (!sp) sp = (await cli('POST', '/servicePrincipals', { appId: app.appId })).body;
await cli('PATCH', `/servicePrincipals/${sp.id}`, { appRoleAssignmentRequired: true });
const role = app.appRoles.find((r) => r.value === 'Lab.Instructor');
const assigned = (await cli('GET', `/servicePrincipals/${sp.id}/appRoleAssignedTo`)).body.value.some((a) => a.principalId === me.id && a.appRoleId === role.id);
if (!assigned) await cli('POST', `/servicePrincipals/${sp.id}/appRoleAssignedTo`, { principalId: me.id, resourceId: sp.id, appRoleId: role.id });
console.log(`  ${me.userPrincipalName} has the Lab.Instructor role (assign more instructors in Enterprise applications > ${displayName})`);

const result = {
  tenantId: org.id,
  apiClientId: app.appId,
  accountMode: entra.accountMode || 'pool',
  labUsersAuId: entra.labUsersAuId || '',
  upnDomain,
  poolPrefix,
  tapMaxMinutes: entra.tapMaxMinutes || 480,
};

// ---------- 2. Lab users administrative unit, scoped roles and account pool ----------
if (!skipAdmin) {
  step('Lab users administrative unit (interactive admin sign-in; activate Privileged Role Administrator or Global Administrator in PIM first)');
  const admin = client(
    new InteractiveBrowserCredential({ tenantId: org.id, clientId: GRAPH_CLI_TOOLS, redirectUri: 'http://localhost', loginHint: me.userPrincipalName }),
    [
      'https://graph.microsoft.com/AdministrativeUnit.ReadWrite.All',
      'https://graph.microsoft.com/RoleManagement.ReadWrite.Directory',
      'https://graph.microsoft.com/User.ReadWrite.All',
    ],
  );
  const auName = `Lab users (${outputs.platformResourceGroup})`;
  let au = result.labUsersAuId ? (await admin('GET', `/directory/administrativeUnits/${result.labUsersAuId}`, undefined, { allow: [404] })).body : undefined;
  au ??= (await admin('GET', `/directory/administrativeUnits?$filter=displayName eq '${auName}'`)).body.value[0];
  if (!au?.id) {
    au = (await admin('POST', '/directory/administrativeUnits', { displayName: auName, description: 'Lab attendee accounts managed by the lab backoffice.' })).body;
    console.log(`  created ${auName}`);
  }
  result.labUsersAuId = au.id;

  const scopeId = `/administrativeUnits/${au.id}`;
  const assignments = [...Object.entries(ROLES).map(([name, roleId]) => [`${name} (scoped to the administrative unit)`, roleId, scopeId]), ['directoryReaders (read-only)', DIRECTORY_READERS, '/']];
  for (const [name, roleId, directoryScopeId] of assignments) {
    const existing = (await admin('GET', `/roleManagement/directory/roleAssignments?$filter=principalId eq '${outputs.adminPrincipalId}' and roleDefinitionId eq '${roleId}'`)).body.value;
    if (existing.some((a) => a.directoryScopeId === directoryScopeId)) continue;
    await admin('POST', '/roleManagement/directory/roleAssignments', { principalId: outputs.adminPrincipalId, roleDefinitionId: roleId, directoryScopeId });
    console.log(`  assigned ${name} to the backoffice identity`);
  }

  step(`Lab account pool (${poolSize} disabled accounts in the administrative unit)`);
  const members = new Set((await admin('GET', `/directory/administrativeUnits/${au.id}/members?$select=id&$top=999`)).body.value.map((m) => m.id));
  let created = 0;
  for (let i = 1; i <= poolSize; i++) {
    const upn = `${poolPrefix}-${String(i).padStart(3, '0')}@${upnDomain}`;
    let user = (await admin('GET', `/users/${encodeURIComponent(upn)}?$select=id`, undefined, { allow: [404] })).body;
    if (!user?.id) {
      user = (
        await admin('POST', '/users', {
          accountEnabled: false,
          displayName: 'Lab attendee (available)',
          mailNickname: upn.split('@')[0],
          userPrincipalName: upn,
          // Attendees always sign in with a Temporary Access Pass; this password is never shown.
          passwordProfile: { forceChangePasswordNextSignIn: false, password: `${randomBytes(18).toString('base64url')}aA1!` },
        })
      ).body;
      created++;
    }
    if (!members.has(user.id)) await admin('POST', `/directory/administrativeUnits/${au.id}/members/$ref`, { '@odata.id': `${GRAPH}/directoryObjects/${user.id}` }, { allow: [400] });
  }
  console.log(`  ${created} account(s) created; ${poolSize} in the pool`);
  if (result.accountMode === 'none') {
    result.accountMode = 'pool';
    console.log('  lab accounts turned on (accountMode: pool)');
  }
}

mkdirSync(stateDir, { recursive: true });
writeFileSync(entraFile, `${JSON.stringify(result, null, 2)}\n`);
step(`Wrote ${entraFile}`);
if (!result.labUsersAuId) console.log('Lab accounts are not set up yet: re-run without --skip-admin after activating an admin role in PIM.');
console.log('Next: scripts/deploy-platform.sh deploys the apps with these settings.');
