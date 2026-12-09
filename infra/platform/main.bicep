// Lab platform entry point (subscription scope): the platform resource group, the custom
// "Lab VM Operator" role, and the backoffice identity's subscription-level permissions.
targetScope = 'subscription'

param location string = 'eastus2'
@maxLength(8)
param prefix string = 'labs'
param platformResourceGroup string = 'rg-${prefix}-platform'

@description('Object ID of the user running the deployment; gets data-plane access to Cosmos DB and Key Vault for operations and local development.')
param deployerPrincipalId string = ''

@description('Address pool for lab subnets; each lab gets one /24.')
param labSubnetPool string = '10.20.16.0/20'

@description('Phase 2 only: deploy the portal and backoffice apps once their images are in ACR.')
param deployApps bool = false
param portalImage string = ''
param adminImage string = ''
@secure()
param portalSessionSecret string = ''
@secure()
param portalGuacTokenKey string = ''

@description('True when the platform VNet already exists (set by the deploy script), so redeploys keep lab subnets.')
param vnetExists bool = false
param entra object = {
  tenantId: tenant().tenantId
  apiClientId: ''
  accountMode: 'pool'
  labUsersAuId: ''
  upnDomain: ''
  poolPrefix: 'labuser'
  tapMaxMinutes: 480
}
param adminAllowedIpRanges array = []

var roles = {
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  costManagementReader: '72fafb9e-0641-4937-9268-a91bfd8191a3'
  rbacAdministrator: 'f58310d9-a9f6-439a-9e8d-f62e7b41a168'
  foundryUser: '53ca6127-db72-4b80-b1b0-d745d6d5456d'
  reader: 'acdd72a7-3385-48ef-bd42-f606fba81ae7'
}

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: platformResourceGroup
  location: location
}

// Attendee self-service: read status, start and restart. No delete, deallocate or run-command.
resource labVmOperator 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(subscription().id, prefix, 'lab-vm-operator')
  properties: {
    roleName: 'Lab VM Operator (${prefix})'
    description: 'Read, start and restart lab VMs. Used by the lab portal for attendee self-service.'
    type: 'CustomRole'
    permissions: [
      {
        actions: [
          'Microsoft.Compute/virtualMachines/read'
          'Microsoft.Compute/virtualMachines/instanceView/read'
          'Microsoft.Compute/virtualMachines/start/action'
          'Microsoft.Compute/virtualMachines/restart/action'
        ]
        notActions: []
      }
    ]
    assignableScopes: [subscription().id]
  }
}

module core 'core.bicep' = {
  name: 'labs-core'
  scope: rg
  params: {
    location: location
    prefix: prefix
    deployerPrincipalId: deployerPrincipalId
    vnetExists: vnetExists
  }
}

// The backoffice creates lab resource groups, VMs and Foundry resources, and reads costs.
resource adminContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(subscription().id, prefix, 'admin', roles.contributor)
  properties: {
    principalId: core.outputs.adminPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.contributor)
  }
}

resource adminCostReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(subscription().id, prefix, 'admin', roles.costManagementReader)
  properties: {
    principalId: core.outputs.adminPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.costManagementReader)
  }
}

// Role assignments are limited by condition to Foundry User, Reader (attendees see their lab's shared model deployments)
// and Lab VM Operator only.
var assignableRoles = '${roles.foundryUser}, ${roles.reader}, ${labVmOperator.name}'
resource adminRbacAdmin 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(subscription().id, prefix, 'admin', roles.rbacAdministrator)
  properties: {
    principalId: core.outputs.adminPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.rbacAdministrator)
    conditionVersion: '2.0'
    condition: '((!(ActionMatches{\'Microsoft.Authorization/roleAssignments/write\'})) OR (@Request[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${assignableRoles}})) AND ((!(ActionMatches{\'Microsoft.Authorization/roleAssignments/delete\'})) OR (@Resource[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${assignableRoles}}))'
  }
}

module apps 'apps.bicep' = if (deployApps) {
  name: 'labs-apps'
  scope: rg
  params: {
    location: location
    prefix: prefix
    environmentId: core.outputs.environmentId
    environmentDomain: core.outputs.environmentDomain
    acrLoginServer: core.outputs.acrLoginServer
    portalImage: portalImage
    adminImage: adminImage
    portalIdentityId: core.outputs.portalIdentityId
    portalClientId: core.outputs.portalClientId
    adminIdentityId: core.outputs.adminIdentityId
    adminClientId: core.outputs.adminClientId
    portalPrincipalId: core.outputs.portalPrincipalId
    cosmosEndpoint: core.outputs.cosmosEndpoint
    keyVaultUri: core.outputs.keyVaultUri
    vnetName: core.outputs.vnetName
    natGatewayId: core.outputs.natGatewayId
    appsSubnetPrefix: core.outputs.appsSubnetPrefix
    labSubnetPool: labSubnetPool
    labVmOperatorRoleId: labVmOperator.name
    entra: entra
    adminAllowedIpRanges: adminAllowedIpRanges
    portalSessionSecret: portalSessionSecret
    portalGuacTokenKey: portalGuacTokenKey
  }
  dependsOn: [adminContributor, adminCostReader, adminRbacAdmin]
}

output platformResourceGroup string = rg.name
output labVmOperatorRoleId string = labVmOperator.name
output adminPrincipalId string = core.outputs.adminPrincipalId
output portalPrincipalId string = core.outputs.portalPrincipalId
output acrName string = core.outputs.acrName
output acrLoginServer string = core.outputs.acrLoginServer
output keyVaultName string = core.outputs.keyVaultName
output keyVaultUri string = core.outputs.keyVaultUri
output cosmosEndpoint string = core.outputs.cosmosEndpoint
output vnetName string = core.outputs.vnetName
output natGatewayId string = core.outputs.natGatewayId
output appsSubnetPrefix string = core.outputs.appsSubnetPrefix
output labSubnetPool string = labSubnetPool
output portalUrl string = 'https://ca-${prefix}-portal.${core.outputs.environmentDomain}'
output adminUrl string = 'https://ca-${prefix}-admin.${core.outputs.environmentDomain}'
