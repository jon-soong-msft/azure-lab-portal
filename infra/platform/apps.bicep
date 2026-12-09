// Student portal and instructor backoffice Container Apps.
param location string
param prefix string
param environmentId string
param environmentDomain string
param acrLoginServer string
param portalImage string
param adminImage string
param guacdImage string = 'docker.io/guacamole/guacd:1.6.0'

param portalIdentityId string
param portalClientId string
param adminIdentityId string
param adminClientId string
param portalPrincipalId string

param cosmosEndpoint string
param keyVaultUri string
param vnetName string
param natGatewayId string
param appsSubnetPrefix string
param labSubnetPool string
param labVmOperatorRoleId string

@description('Entra settings from the bootstrap script: tenant, backoffice API app (client) ID, Lab users administrative unit, UPN domain and account pool.')
param entra object

@description('Optional IP ranges (CIDR) allowed to reach the backoffice. Empty allows any address (Entra sign-in still required).')
param adminAllowedIpRanges array = []

@description('Portal cookie-signing secret (64 hex characters). The deploy script generates it once and reuses it on redeploys.')
@secure()
param portalSessionSecret string

@description('Portal console token key (32 characters).')
@secure()
param portalGuacTokenKey string

var portalUrl = 'https://ca-${prefix}-portal.${environmentDomain}'
var adminUrl = 'https://ca-${prefix}-admin.${environmentDomain}'

resource portal 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-${prefix}-portal'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${portalIdentityId}': {} }
  }
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
        // Console tokens are single-use per replica, so keep a browser on one replica.
        stickySessions: { affinity: 'sticky' }
      }
      registries: [{ server: acrLoginServer, identity: portalIdentityId }]
      secrets: [
        { name: 'session-secret', value: portalSessionSecret }
        { name: 'guac-token-key', value: portalGuacTokenKey }
      ]
    }
    template: {
      containers: [
        {
          name: 'portal'
          image: portalImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'PORT', value: '8080' }
            { name: 'GUACD_HOST', value: '127.0.0.1' }
            { name: 'GUACD_PORT', value: '4822' }
            { name: 'SEAT_SOURCE', value: 'cosmos' }
            { name: 'COSMOS_ENDPOINT', value: cosmosEndpoint }
            { name: 'COSMOS_DATABASE', value: 'labs' }
            { name: 'KEY_VAULT_URI', value: keyVaultUri }
            { name: 'AZURE_CLIENT_ID', value: portalClientId }
            { name: 'VM_CONTROL_MODE', value: 'azure' }
            { name: 'SESSION_SECRET', secretRef: 'session-secret' }
            { name: 'GUAC_TOKEN_KEY', secretRef: 'guac-token-key' }
          ]
          probes: [{ type: 'Liveness', httpGet: { path: '/healthz', port: 8080 }, periodSeconds: 30 }]
        }
        {
          // guacd sidecar: shares localhost with the portal and speaks RDP to the lab VMs.
          name: 'guacd'
          image: guacdImage
          resources: { cpu: json('1.5'), memory: '3Gi' }
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 3
        rules: [{ name: 'concurrent-connections', http: { metadata: { concurrentRequests: '30' } } }]
      }
    }
  }
}

resource admin 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-${prefix}-admin'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${adminIdentityId}': {} }
  }
  properties: {
    managedEnvironmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
        ipSecurityRestrictions: [
          for (cidr, i) in adminAllowedIpRanges: { name: 'allow-${i}', action: 'Allow', ipAddressRange: cidr }
        ]
      }
      registries: [{ server: acrLoginServer, identity: adminIdentityId }]
    }
    template: {
      containers: [
        {
          name: 'admin'
          image: adminImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'PORT', value: '8080' }
            { name: 'AUTH_MODE', value: 'entra' }
            { name: 'TENANT_ID', value: entra.tenantId }
            { name: 'API_CLIENT_ID', value: entra.apiClientId }
            { name: 'AZURE_CLIENT_ID', value: adminClientId }
            { name: 'SUBSCRIPTION_ID', value: subscription().subscriptionId }
            { name: 'LOCATION', value: location }
            { name: 'PLATFORM_RG', value: resourceGroup().name }
            { name: 'VNET_NAME', value: vnetName }
            { name: 'NAT_GATEWAY_ID', value: natGatewayId }
            { name: 'APPS_SUBNET_PREFIX', value: appsSubnetPrefix }
            { name: 'LAB_SUBNET_POOL', value: labSubnetPool }
            { name: 'PORTAL_PRINCIPAL_ID', value: portalPrincipalId }
            { name: 'PORTAL_URL', value: portalUrl }
            { name: 'ADMIN_URL', value: adminUrl }
            { name: 'LAB_VM_OPERATOR_ROLE_ID', value: labVmOperatorRoleId }
            { name: 'COSMOS_ENDPOINT', value: cosmosEndpoint }
            { name: 'COSMOS_DATABASE', value: 'labs' }
            { name: 'KEY_VAULT_URI', value: keyVaultUri }
            { name: 'ACCOUNT_MODE', value: entra.accountMode }
            { name: 'LAB_USERS_AU_ID', value: entra.labUsersAuId }
            { name: 'UPN_DOMAIN', value: entra.upnDomain }
            { name: 'POOL_PREFIX', value: entra.poolPrefix }
            { name: 'TAP_MAX_MINUTES', value: string(entra.tapMaxMinutes) }
            { name: 'WORKER_ENABLED', value: 'true' }
          ]
          probes: [{ type: 'Liveness', httpGet: { path: '/healthz', port: 8080 }, periodSeconds: 30 }]
        }
      ]
      // One replica: the job worker and scheduler run in-process.
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

output portalUrl string = portalUrl
output adminUrl string = adminUrl
