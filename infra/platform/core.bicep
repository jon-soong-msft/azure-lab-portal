// Shared lab platform: network, Container Apps environment, registry, state (Cosmos DB), secrets (Key Vault)
// and the two managed identities (student portal, instructor backoffice).
param location string
param prefix string
param deployerPrincipalId string = ''
param vnetAddressPrefix string = '10.20.0.0/16'
param appsSubnetPrefix string = '10.20.0.0/23'
param privateEndpointSubnetPrefix string = '10.20.2.0/24'

@description('True when the VNet already exists. Redeploys then leave the VNet alone, so lab subnets added by lab deployments are never removed.')
param vnetExists bool = false

var suffix = uniqueString(resourceGroup().id)
var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  keyVaultSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
}
// Cosmos DB built-in data-plane role.
var cosmosDataContributor = '00000000-0000-0000-0000-000000000002'
var containers = [
  { name: 'templates', key: '/templateId', ttl: -1 }
  { name: 'labs', key: '/id', ttl: -1 }
  { name: 'seats', key: '/labId', ttl: -1 }
  { name: 'jobs', key: '/labId', ttl: -1 }
  { name: 'events', key: '/labId', ttl: 7776000 }
  { name: 'activity', key: '/labId', ttl: -1 }
  { name: 'settings', key: '/id', ttl: -1 }
]

resource portalIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${prefix}-portal'
  location: location
}

resource adminIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${prefix}-admin'
  location: location
}

// ---------- Network ----------
resource natIp 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: 'pip-${prefix}-nat'
  location: location
  sku: { name: 'Standard' }
  properties: { publicIPAllocationMethod: 'Static' }
}

resource nat 'Microsoft.Network/natGateways@2024-05-01' = {
  name: 'ng-${prefix}'
  location: location
  sku: { name: 'Standard' }
  properties: {
    idleTimeoutInMinutes: 10
    publicIpAddresses: [{ id: natIp.id }]
  }
}

// Lab subnets are added to this VNet by each lab deployment (one /24 per lab). A VNet PUT replaces its subnet list,
// so the VNet is only created on the first deployment; later deployments add platform subnets individually.
var vnetName = 'vnet-${prefix}'
var appsSubnet = {
  name: 'snet-apps'
  properties: {
    addressPrefix: appsSubnetPrefix
    delegations: [{ name: 'aca', properties: { serviceName: 'Microsoft.App/environments' } }]
  }
}
var privateEndpointSubnet = {
  name: 'snet-pe'
  properties: { addressPrefix: privateEndpointSubnetPrefix }
}

resource newVnet 'Microsoft.Network/virtualNetworks@2024-05-01' = if (!vnetExists) {
  name: vnetName
  location: location
  properties: {
    addressSpace: { addressPrefixes: [vnetAddressPrefix] }
    subnets: [appsSubnet, privateEndpointSubnet]
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' existing = {
  name: vnetName
}

resource privateEndpointSubnetUpdate 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = if (vnetExists) {
  parent: vnet
  name: privateEndpointSubnet.name
  properties: privateEndpointSubnet.properties
}

var appsSubnetId = resourceId('Microsoft.Network/virtualNetworks/subnets', vnetName, appsSubnet.name)
var privateEndpointSubnetId = resourceId('Microsoft.Network/virtualNetworks/subnets', vnetName, privateEndpointSubnet.name)

// ---------- Observability and registry ----------
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-${prefix}'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource env 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-${prefix}'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
    vnetConfiguration: {
      infrastructureSubnetId: appsSubnetId
      internal: false
    }
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
  }
  dependsOn: [newVnet]
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: 'acr${prefix}${suffix}'
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource acrPullPortal 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, portalIdentity.id, roles.acrPull)
  scope: acr
  properties: {
    principalId: portalIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
  }
}

resource acrPullAdmin 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, adminIdentity.id, roles.acrPull)
  scope: acr
  properties: {
    principalId: adminIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.acrPull)
  }
}

// ---------- State ----------
resource cosmos 'Microsoft.DocumentDB/databaseAccounts@2024-11-15' = {
  name: 'cosmos-${prefix}-${suffix}'
  location: location
  kind: 'GlobalDocumentDB'
  properties: {
    databaseAccountOfferType: 'Standard'
    capabilities: [{ name: 'EnableServerless' }]
    consistencyPolicy: { defaultConsistencyLevel: 'Session' }
    locations: [{ locationName: location, failoverPriority: 0 }]
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource database 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases@2024-11-15' = {
  parent: cosmos
  name: 'labs'
  properties: { resource: { id: 'labs' } }
}

resource cosmosContainers 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases/containers@2024-11-15' = [
  for c in containers: {
    parent: database
    name: c.name
    properties: {
      resource: {
        id: c.name
        partitionKey: { paths: [c.key], kind: 'Hash' }
        defaultTtl: c.ttl
      }
    }
  }
]

var cosmosRoleDefinitionId = '${cosmos.id}/sqlRoleDefinitions/${cosmosDataContributor}'

resource cosmosPortal 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  parent: cosmos
  name: guid(cosmos.id, portalIdentity.id, cosmosDataContributor)
  properties: {
    principalId: portalIdentity.properties.principalId
    roleDefinitionId: cosmosRoleDefinitionId
    scope: cosmos.id
  }
}

resource cosmosAdmin 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = {
  parent: cosmos
  name: guid(cosmos.id, adminIdentity.id, cosmosDataContributor)
  properties: {
    principalId: adminIdentity.properties.principalId
    roleDefinitionId: cosmosRoleDefinitionId
    scope: cosmos.id
  }
}

resource cosmosDeployer 'Microsoft.DocumentDB/databaseAccounts/sqlRoleAssignments@2024-11-15' = if (!empty(deployerPrincipalId)) {
  parent: cosmos
  name: guid(cosmos.id, deployerPrincipalId, cosmosDataContributor)
  properties: {
    principalId: deployerPrincipalId
    roleDefinitionId: cosmosRoleDefinitionId
    scope: cosmos.id
  }
}

// ---------- Secrets ----------
// Reachable only through the private endpoint below: the apps run in the VNet, and many tenants enforce
// "Key Vault public network access disabled" by policy anyway.
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-${prefix}-${take(suffix, 10)}'
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    publicNetworkAccess: 'Disabled'
    networkAcls: { defaultAction: 'Deny', bypass: 'AzureServices' }
  }
}

resource kvDnsZone 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: 'privatelink.vaultcore.azure.net'
  location: 'global'
}

resource kvDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: kvDnsZone
  name: 'link-${vnetName}'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
  dependsOn: [newVnet]
}

resource kvPrivateEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = {
  name: 'pe-${kv.name}'
  location: location
  properties: {
    subnet: { id: privateEndpointSubnetId }
    privateLinkServiceConnections: [
      {
        name: 'vault'
        properties: { privateLinkServiceId: kv.id, groupIds: ['vault'] }
      }
    ]
  }
  dependsOn: [newVnet, privateEndpointSubnetUpdate]
}

resource kvPrivateDns 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2024-05-01' = {
  parent: kvPrivateEndpoint
  name: 'default'
  properties: {
    privateDnsZoneConfigs: [{ name: 'vault', properties: { privateDnsZoneId: kvDnsZone.id } }]
  }
}

resource kvPortal 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(kv.id, portalIdentity.id, roles.keyVaultSecretsUser)
  scope: kv
  properties: {
    principalId: portalIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
  }
}

resource kvAdmin 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(kv.id, adminIdentity.id, roles.keyVaultSecretsOfficer)
  scope: kv
  properties: {
    principalId: adminIdentity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsOfficer)
  }
}

resource kvDeployer 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(deployerPrincipalId)) {
  name: guid(kv.id, deployerPrincipalId, roles.keyVaultSecretsOfficer)
  scope: kv
  properties: {
    principalId: deployerPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsOfficer)
  }
}

output portalIdentityId string = portalIdentity.id
output portalPrincipalId string = portalIdentity.properties.principalId
output portalClientId string = portalIdentity.properties.clientId
output adminIdentityId string = adminIdentity.id
output adminPrincipalId string = adminIdentity.properties.principalId
output adminClientId string = adminIdentity.properties.clientId
output vnetName string = vnetName
output natGatewayId string = nat.id
output appsSubnetPrefix string = appsSubnetPrefix
output environmentId string = env.id
output environmentDomain string = env.properties.defaultDomain
output acrName string = acr.name
output acrLoginServer string = acr.properties.loginServer
output cosmosEndpoint string = cosmos.properties.documentEndpoint
output keyVaultName string = kv.name
output keyVaultUri string = kv.properties.vaultUri
