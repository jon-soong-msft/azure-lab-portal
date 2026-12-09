// Per-lab environment, deployed by the backoffice into rg-lab-<labId>:
// a subnet in the shared platform VNet, one desktop VM per seat, and one Foundry resource
// with shared model deployments and a project per seat.
targetScope = 'resourceGroup'

param location string = resourceGroup().location
param labId string

@description('Platform resource group that holds the shared VNet and NAT gateway.')
param platformResourceGroup string
param vnetName string
param natGatewayId string
param appsSubnetPrefix string
param subnetPrefix string

@description('Seats: name (e.g. s01), principalId (lab account object ID, may be empty) and privateIp.')
param seats array

@description('Per-seat VM admin passwords keyed by seat name.')
@secure()
param vmPasswords object

param vmSize string
@allowed(['win11', 'server', 'linux'])
param osFlavor string = 'linux'
param vmAdminUsername string = 'labadmin'
param autoShutdownTime string = '2300'
param timeZoneId string = 'UTC'

param foundryAccountName string

@description('Model deployments shared by all projects: deploymentName, modelName, version, sku, capacity.')
param models array

param portalPrincipalId string

@description('GUID of the subscription-level "Lab VM Operator" custom role.')
param labVmOperatorRoleId string

param tags object = {}

module network 'subnet.bicep' = {
  name: 'lab-network-${labId}'
  scope: resourceGroup(platformResourceGroup)
  params: {
    location: location
    labId: labId
    vnetName: vnetName
    subnetPrefix: subnetPrefix
    appsSubnetPrefix: appsSubnetPrefix
    natGatewayId: natGatewayId
    tags: tags
  }
}

module vms '../modules/labvm.bicep' = [
  for s in seats: {
    name: 'labvm-${labId}-${s.name}'
    params: {
      location: location
      vmName: take('vm-${labId}-${s.name}', 15)
      subnetId: network.outputs.subnetId
      privateIp: s.privateIp
      vmSize: vmSize
      adminUsername: vmAdminUsername
      adminPassword: vmPasswords[s.name]
      osFlavor: osFlavor
      autoShutdownTime: autoShutdownTime
      timeZoneId: timeZoneId
      tags: union(tags, { seat: s.name })
    }
  }
]

module foundry 'foundry.bicep' = {
  name: 'lab-foundry-${labId}'
  params: {
    location: location
    accountName: foundryAccountName
    seats: seats
    models: models
    portalPrincipalId: portalPrincipalId
    tags: tags
  }
}

// Lets the portal start and restart this lab's VMs for attendee self-service.
resource portalVmOperator 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, portalPrincipalId, labVmOperatorRoleId)
  properties: {
    principalId: portalPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', labVmOperatorRoleId)
  }
}

output vms array = [
  for (s, i) in seats: {
    seat: s.name
    name: vms[i].outputs.name
    id: vms[i].outputs.id
    privateIp: vms[i].outputs.privateIp
  }
]
output foundry object = {
  id: foundry.outputs.id
  name: foundry.outputs.name
  endpoint: foundry.outputs.endpoint
  projects: foundry.outputs.projectNames
}
output subnetId string = network.outputs.subnetId
