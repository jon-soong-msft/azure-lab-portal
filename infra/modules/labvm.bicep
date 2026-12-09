@description('Azure region.')
param location string

@description('VM name (max 15 characters, also used for the computer name).')
@maxLength(15)
param vmName string

param subnetId string

@description('Static private IP so the portal knows where to connect.')
param privateIp string

param vmSize string

param adminUsername string

@secure()
param adminPassword string

@description('win11 = Windows 11 Pro; server = Windows Server 2025; linux = Ubuntu with an XFCE desktop, Chrome and xrdp. Windows access licensing is separate where applicable.')
@allowed(['win11', 'server', 'linux'])
param osFlavor string

@description('Daily auto-shutdown time (HHmm).')
param autoShutdownTime string

param timeZoneId string

@description('Tags applied to the VM, NIC and shutdown schedule (for example the lab and seat IDs used in cost reports).')
param tags object = {}

var images = {
  win11: {
    imageReference: {
      publisher: 'MicrosoftWindowsDesktop'
      offer: 'windows-11'
      sku: 'win11-24h2-pro'
      version: 'latest'
    }
    licenseType: 'Windows_Client'
  }
  server: {
    imageReference: {
      publisher: 'MicrosoftWindowsServer'
      offer: 'WindowsServer'
      sku: '2025-datacenter-azure-edition'
      version: 'latest'
    }
    licenseType: null
  }
  linux: {
    imageReference: {
      publisher: 'Canonical'
      offer: 'ubuntu-24_04-lts'
      sku: 'server'
      version: 'latest'
    }
    licenseType: null
  }
}

resource nic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'nic-${vmName}'
  location: location
  tags: tags
  properties: {
    ipConfigurations: [
      {
        name: 'ipconfig1'
        properties: {
          subnet: { id: subnetId }
          privateIPAllocationMethod: 'Static'
          privateIPAddress: privateIp
        }
      }
    ]
  }
}

resource vm 'Microsoft.Compute/virtualMachines@2024-07-01' = {
  name: vmName
  location: location
  tags: tags
  properties: {
    hardwareProfile: { vmSize: vmSize }
    licenseType: images[osFlavor].licenseType
    securityProfile: {
      securityType: 'TrustedLaunch'
      uefiSettings: {
        secureBootEnabled: true
        vTpmEnabled: true
      }
    }
    osProfile: {
      computerName: vmName
      adminUsername: adminUsername
      adminPassword: adminPassword
      windowsConfiguration: osFlavor == 'linux' ? null : {
        provisionVMAgent: true
        enableAutomaticUpdates: true
        patchSettings: { patchMode: 'AutomaticByOS' }
      }
      linuxConfiguration: osFlavor == 'linux' ? {
        disablePasswordAuthentication: false
        provisionVMAgent: true
        patchSettings: { patchMode: 'ImageDefault' }
      } : null
    }
    storageProfile: {
      imageReference: images[osFlavor].imageReference
      osDisk: {
        createOption: 'FromImage'
        deleteOption: 'Delete'
        managedDisk: { storageAccountType: 'StandardSSD_LRS' }
      }
    }
    networkProfile: {
      networkInterfaces: [{ id: nic.id, properties: { deleteOption: 'Delete' } }]
    }
    diagnosticsProfile: { bootDiagnostics: { enabled: true } }
  }
}

// Prepare the desktop: Foundry shortcut for students.
resource setup 'Microsoft.Compute/virtualMachines/extensions@2024-07-01' = if (osFlavor != 'linux') {
  parent: vm
  name: 'lab-setup'
  location: location
  properties: {
    publisher: 'Microsoft.Compute'
    type: 'CustomScriptExtension'
    typeHandlerVersion: '1.10'
    autoUpgradeMinorVersion: true
    protectedSettings: {
      commandToExecute: 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Content -Path \'C:\\Users\\Public\\Desktop\\Microsoft Foundry.url\' -Value \'[InternetShortcut]\',\'URL=https://ai.azure.com\'"'
    }
  }
}

resource linuxSetup 'Microsoft.Compute/virtualMachines/extensions@2024-07-01' = if (osFlavor == 'linux') {
  parent: vm
  name: 'lab-setup'
  location: location
  properties: {
    publisher: 'Microsoft.Azure.Extensions'
    type: 'CustomScript'
    typeHandlerVersion: '2.1'
    autoUpgradeMinorVersion: true
    protectedSettings: {
      script: base64(replace(loadTextContent('linux-desktop.sh'), '__LAB_USERNAME__', adminUsername))
    }
  }
}

resource shutdown 'Microsoft.DevTestLab/schedules@2018-09-15' = {
  name: 'shutdown-computevm-${vmName}'
  location: location
  tags: tags
  properties: {
    status: 'Enabled'
    taskType: 'ComputeVmShutdownTask'
    dailyRecurrence: { time: autoShutdownTime }
    timeZoneId: timeZoneId
    targetResourceId: vm.id
    notificationSettings: { status: 'Disabled' }
  }
}

output name string = vm.name
output id string = vm.id
output privateIp string = privateIp
