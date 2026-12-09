@description('Azure region.')
param location string

@description('Foundry (AI Services) account name; also used as the custom subdomain.')
param accountName string

@description('Lab seats: name + Entra object ID of the student user (principalId may be empty to skip RBAC).')
param students array

@description('Model to deploy for the lab.')
param modelName string

@description('Model version.')
param modelVersion string

@description('Deployment SKU, e.g. GlobalStandard.')
param modelSkuName string = 'GlobalStandard'

@description('Deployment capacity in thousands of tokens per minute (shared by all students).')
param modelCapacity int

@description('Principal ID of the portal managed identity (reads agents for "Check my work").')
param portalPrincipalId string

// "Foundry User" (formerly "Azure AI User"): read Foundry projects + data actions (build/run agents).
var foundryUserRoleId = '53ca6127-db72-4b80-b1b0-d745d6d5456d'

resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: accountName
  location: location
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

resource model 'Microsoft.CognitiveServices/accounts/deployments@2025-06-01' = {
  parent: account
  name: modelName
  sku: {
    name: modelSkuName
    capacity: modelCapacity
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: modelName
      version: modelVersion
    }
  }
}

// One project per student so agents are isolated between seats.
@batchSize(1)
resource projects 'Microsoft.CognitiveServices/accounts/projects@2025-06-01' = [
  for s in students: {
    parent: account
    name: 'proj-${s.name}'
    location: location
    identity: { type: 'SystemAssigned' }
    properties: {
      displayName: 'Lab project for ${s.name}'
      description: 'Hands-on lab project'
    }
    dependsOn: [model]
  }
]

resource studentRbac 'Microsoft.Authorization/roleAssignments@2022-04-01' = [
  for (s, i) in students: if (!empty(s.principalId)) {
    name: guid(projects[i].id, s.principalId, foundryUserRoleId)
    scope: projects[i]
    properties: {
      principalId: s.principalId
      principalType: 'User'
      roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUserRoleId)
    }
  }
]

resource portalRbac 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(account.id, portalPrincipalId, foundryUserRoleId)
  scope: account
  properties: {
    principalId: portalPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', foundryUserRoleId)
  }
}

output endpoint string = 'https://${accountName}.services.ai.azure.com'
output projectNames array = [for (s, i) in students: projects[i].name]
