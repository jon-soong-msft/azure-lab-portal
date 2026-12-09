// Lab subnet and NSG, created in the platform resource group (the subnet lives in the shared VNet).
param location string
param labId string
param vnetName string
param subnetPrefix string
param appsSubnetPrefix string
param natGatewayId string
param tags object = {}

// Lab VMs only accept RDP from the apps subnet (portal + backoffice) and cannot reach each other.
resource nsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: 'nsg-lab-${labId}'
  location: location
  tags: tags
  properties: {
    securityRules: [
      {
        name: 'Allow-RDP-From-Apps'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: appsSubnetPrefix
          sourcePortRange: '*'
          destinationAddressPrefix: subnetPrefix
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

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' existing = {
  name: vnetName
}

resource subnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' = {
  parent: vnet
  name: 'snet-lab-${labId}'
  properties: {
    addressPrefix: subnetPrefix
    networkSecurityGroup: { id: nsg.id }
    natGateway: { id: natGatewayId }
    defaultOutboundAccess: false
  }
}

output subnetId string = subnet.id
