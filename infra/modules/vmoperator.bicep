@description('Principal ID of the portal managed identity.')
param principalId string

// Only what attendee self-service needs: read status, start and restart. No delete, deallocate or run-command.
resource vmOperator 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(resourceGroup().id, 'lab-vm-operator')
  properties: {
    roleName: 'Lab VM Operator (${resourceGroup().name})'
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
    assignableScopes: [resourceGroup().id]
  }
}

resource assignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, principalId, 'lab-vm-operator')
  properties: {
    principalId: principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', vmOperator.name)
  }
}

output roleDefinitionId string = vmOperator.name
