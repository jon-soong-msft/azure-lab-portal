targetScope = 'resourceGroup'

@description('Azure region for all resources. Pick one where the model below is available.')
param location string = resourceGroup().location

@description('Short prefix used in resource names (lowercase letters/numbers).')
@maxLength(8)
param prefix string = 'lab'

@description('Lab seats. name: short seat id (e.g. student01), principalId: Entra object ID of the lab user (empty string to skip RBAC).')
param students array

@description('Lab VM size. D2s_v5 is enough for a browser-based lab; use D4s_v5 for heavier tooling.')
param vmSize string = 'Standard_D2s_v5'

@allowed(['win11', 'server', 'linux'])
param osFlavor string = 'win11'

param vmAdminUsername string = 'labadmin'

@secure()
param vmAdminPassword string

param autoShutdownTime string = '1900'
param timeZoneId string = 'UTC'

param modelName string = 'gpt-5-mini'
param modelVersion string = '2025-08-07'
param modelSkuName string = 'GlobalStandard'
param modelCapacity int = 100

@description('Phase 2 only: deploy the Container Apps portal once the image is in ACR.')
param deployPortal bool = false
param portalImage string = ''

@secure()
param sessionSecret string = ''

@secure()
param guacTokenKey string = ''

@secure()
param studentsJson string = ''

@description('Optional absolute lab end (ISO 8601). After this, the portal refuses logins and sessions.')
param labEndsAt string = ''

var suffix = uniqueString(resourceGroup().id)
var acrPullRoleId = '7f951dda-4ed3-4680-a7ca-43fe172d538d'

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${prefix}-portal'
  location: location
}

resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: 'acr${prefix}${suffix}'
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acr.id, identity.id, acrPullRoleId)
  scope: acr
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPullRoleId)
  }
}

module network 'modules/network.bicep' = {
  name: 'network'
  params: {
    location: location
    prefix: prefix
  }
}

module foundry 'modules/foundry.bicep' = {
  name: 'foundry'
  params: {
    location: location
    accountName: 'aif-${prefix}-${suffix}'
    students: students
    modelName: modelName
    modelVersion: modelVersion
    modelSkuName: modelSkuName
    modelCapacity: modelCapacity
    portalPrincipalId: identity.properties.principalId
  }
}

module vms 'modules/labvm.bicep' = [
  for (s, i) in students: {
    name: 'labvm-${s.name}'
    params: {
      location: location
      vmName: take('vm-${s.name}', 15)
      subnetId: network.outputs.labVmSubnetId
      privateIp: '10.10.2.${10 + i}'
      vmSize: vmSize
      adminUsername: vmAdminUsername
      adminPassword: vmAdminPassword
      osFlavor: osFlavor
      autoShutdownTime: autoShutdownTime
      timeZoneId: timeZoneId
    }
  }
]

// Lets the portal start and restart lab VMs for attendee self-service.
module vmOperator 'modules/vmoperator.bicep' = {
  name: 'vm-operator'
  params: {
    principalId: identity.properties.principalId
  }
}

module portal 'modules/portal.bicep' = if (deployPortal) {
  name: 'portal'
  params: {
    location: location
    prefix: prefix
    subnetId: network.outputs.portalSubnetId
    identityId: identity.id
    identityClientId: identity.properties.clientId
    acrLoginServer: acr.properties.loginServer
    portalImage: portalImage
    foundryEndpoint: foundry.outputs.endpoint
    vmAdminUsername: vmAdminUsername
    vmAdminPassword: vmAdminPassword
    sessionSecret: sessionSecret
    guacTokenKey: guacTokenKey
    studentsJson: studentsJson
    labEndsAt: labEndsAt
  }
  dependsOn: [acrPull]
}

output acrName string = acr.name
output acrLoginServer string = acr.properties.loginServer
output foundryEndpoint string = foundry.outputs.endpoint
output modelName string = modelName
output seats array = [
  for (s, i) in students: {
    name: s.name
    vmIp: vms[i].outputs.privateIp
    vmId: vms[i].outputs.id
    project: foundry.outputs.projectNames[i]
  }
]
output portalUrl string = deployPortal ? portal!.outputs.url : ''
