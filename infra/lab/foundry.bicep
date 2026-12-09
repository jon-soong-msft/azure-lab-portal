// One Foundry resource per lab: shared model deployments, one project per seat.
param location string
param accountName string
param seats array
param models array
param portalPrincipalId string
param tags object = {}

// "Foundry User" (formerly "Azure AI User"): build and run agents in the project, nothing else.
var foundryUserRoleId = '53ca6127-db72-4b80-b1b0-d745d6d5456d'
// Reader on the resource lets attendees see the shared model deployments (Microsoft's recommended developer mapping:
// Foundry User on the project + Reader on the resource). It grants no data access to other attendees' projects.
var readerRoleId = 'acdd72a7-3385-48ef-bd42-f606fba81ae7'

resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: accountName
  location: location
  tags: tags
  kind: 'AIServices'
  sku: { name: 'S0' }
  identity: { type: 'SystemAssigned' }
  properties: {
    customSubDomainName: accountName
    allowProjectManagement: true
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

// Deployments belong to the resource and are shared by every project in it.
@batchSize(1)
resource deployments 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = [
  for m in models: {
    parent: account
    name: m.deploymentName
    sku: {
      name: m.sku
      capacity: m.capacity
    }
    properties: {
      model: {
        format: 'OpenAI'
        name: m.modelName
        version: m.version
      }
    }
  }
]

@batchSize(1)
resource projects 'Microsoft.CognitiveServices/accounts/projects@2025-06-01' = [
  for s in seats: {
    parent: account
    name: 'proj-${s.name}'
    location: location
    tags: union(tags, { seat: s.name })
    identity: { type: 'SystemAssigned' }
    properties: {
      displayName: 'Lab project ${s.name}'
      description: 'Hands-on lab project'
    }
    dependsOn: [deployments]
  }
]

resource seatRbac 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (s, i) in seats: if (!empty(s.principalId)) {
    name: guid(projects[i].id, s.principalId, foundryUserRoleId)
    scope: projects[i]
    properties: {
      principalId: s.principalId
      principalType: 'User'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUserRoleId)
    }
  }
]

resource seatReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for s in seats: if (!empty(s.principalId)) {
    name: guid(account.id, s.principalId, readerRoleId)
    scope: account
    properties: {
      principalId: s.principalId
      principalType: 'User'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', readerRoleId)
    }
  }
]

// Agents call the shared models through the project, using the project's managed identity.
resource projectInference 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (s, i) in seats: {
    name: guid(account.id, projects[i].id, foundryUserRoleId)
    scope: account
    properties: {
      principalId: projects[i].identity.principalId
      principalType: 'ServicePrincipal'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUserRoleId)
    }
  }
]

// The portal reads agents for "Check my work".
resource portalRbac 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(account.id, portalPrincipalId, foundryUserRoleId)
  scope: account
  properties: {
    principalId: portalPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUserRoleId)
  }
}

output id string = account.id
output name string = account.name
output endpoint string = 'https://${accountName}.services.ai.azure.com'
output projectNames array = [for (s, i) in seats: projects[i].name]
