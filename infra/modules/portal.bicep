@description('Azure region.')
param location string

param prefix string

@description('Subnet delegated to Microsoft.App/environments.')
param subnetId string

@description('User-assigned identity used for ACR pull and Foundry API calls.')
param identityId string
param identityClientId string

param acrLoginServer string

@description('Portal container image, e.g. myacr.azurecr.io/lab-portal:1.')
param portalImage string

param guacdImage string = 'docker.io/guacamole/guacd:1.6.0'

param foundryEndpoint string

param vmAdminUsername string

@secure()
param vmAdminPassword string

@secure()
param sessionSecret string

@description('Exactly 32 characters; encrypts console connection tokens.')
@secure()
param guacTokenKey string

@description('Base64-encoded JSON array of lab seats (see README).')
@secure()
param studentsJson string

param labId string = 'foundry-prompt-agent'

@description('Optional absolute lab end (ISO 8601, e.g. 2026-11-20T17:00:00Z). After this, logins and sessions are refused.')
param labEndsAt string = ''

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
      infrastructureSubnetId: subnetId
      internal: false
    }
    workloadProfiles: [
      {
        name: 'Consumption'
        workloadProfileType: 'Consumption'
      }
    ]
  }
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-${prefix}-portal'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identityId}': {} }
  }
  properties: {
    managedEnvironmentId: env.id
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
        // Console tokens are single-use per replica, so keep a browser on one replica.
        stickySessions: { affinity: 'sticky' }
      }
      registries: [
        {
          server: acrLoginServer
          identity: identityId
        }
      ]
      secrets: [
        { name: 'session-secret', value: sessionSecret }
        { name: 'guac-token-key', value: guacTokenKey }
        { name: 'vm-password', value: vmAdminPassword }
        { name: 'students-json', value: studentsJson }
      ]
    }
    template: {
      containers: [
        {
          name: 'portal'
          image: portalImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'PORT', value: '8080' }
            { name: 'GUACD_HOST', value: '127.0.0.1' }
            { name: 'GUACD_PORT', value: '4822' }
            { name: 'LAB_ID', value: labId }
            { name: 'LAB_ENDS_AT', value: labEndsAt }
            { name: 'VM_USERNAME', value: vmAdminUsername }
            { name: 'VM_PASSWORD', secretRef: 'vm-password' }
            { name: 'SESSION_SECRET', secretRef: 'session-secret' }
            { name: 'GUAC_TOKEN_KEY', secretRef: 'guac-token-key' }
            { name: 'STUDENTS_JSON', secretRef: 'students-json' }
            { name: 'FOUNDRY_ENDPOINT', value: foundryEndpoint }
            { name: 'AZURE_CLIENT_ID', value: identityClientId }
          ]
          probes: [
            {
              type: 'Liveness'
              httpGet: { path: '/healthz', port: 8080 }
              periodSeconds: 30
            }
          ]
        }
        {
          // guacd sidecar: shares localhost with the portal and speaks RDP to the lab VMs.
          name: 'guacd'
          image: guacdImage
          resources: { cpu: json('1.5'), memory: '3Gi' }
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 3
        rules: [
          {
            name: 'concurrent-connections'
            http: { metadata: { concurrentRequests: '30' } }
          }
        ]
      }
    }
  }
}

output url string = 'https://${app.properties.configuration.ingress.fqdn}'
