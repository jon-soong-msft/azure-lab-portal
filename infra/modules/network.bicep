@description('Azure region.')
param location string

@description('Name prefix for network resources.')
param prefix string

@description('Address space for the lab VNet.')
param addressPrefix string = '10.10.0.0/16'

@description('Subnet for the Container Apps environment (portal + guacd). Must be at least /27.')
param portalSubnetPrefix string = '10.10.0.0/23'

@description('Subnet for student lab VMs.')
param labVmSubnetPrefix string = '10.10.2.0/24'

// Lab VMs only accept RDP from the gateway subnet and cannot reach each other.
resource labNsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: 'nsg-${prefix}-labvms'
  location: location
  properties: {
    securityRules: [
      {
        name: 'Allow-RDP-From-Gateway'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: portalSubnetPrefix
          sourcePortRange: '*'
          destinationAddressPrefix: labVmSubnetPrefix
          destinationPortRange: '3389'
        }
      }
      {
        name: 'Deny-VNet-Inbound'
        properties: {
          priority: 200
          direction: 'Inbound'
          access: 'Deny'
          protocol: '*'
          sourceAddressPrefix: 'VirtualNetwork'
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '*'
        }
      }
    ]
  }
}

// Explicit outbound internet for lab VMs (new VNets have no default outbound access).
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

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'vnet-${prefix}'
  location: location
  properties: {
    addressSpace: { addressPrefixes: [addressPrefix] }
    subnets: [
      {
        name: 'snet-portal'
        properties: {
          addressPrefix: portalSubnetPrefix
          delegations: [
            {
              name: 'aca'
              properties: { serviceName: 'Microsoft.App/environments' }
            }
          ]
        }
      }
      {
        name: 'snet-labvms'
        properties: {
          addressPrefix: labVmSubnetPrefix
          networkSecurityGroup: { id: labNsg.id }
          natGateway: { id: nat.id }
          defaultOutboundAccess: false
        }
      }
    ]
  }
}

output portalSubnetId string = vnet.properties.subnets[0].id
output labVmSubnetId string = vnet.properties.subnets[1].id
