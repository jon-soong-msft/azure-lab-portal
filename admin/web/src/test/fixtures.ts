import type { Job, Lab, LabDetail, Seat, SeatActivity, TemplateVersion } from '../api/types';
import { DEFAULT_MODELS } from '../pages/template/templateForm';

export const templateFixture: TemplateVersion = {
  id: 'v3',
  templateId: 'foundry-agents',
  version: 3,
  isLatest: true,
  archived: false,
  createdAt: '2026-11-01T10:00:00Z',
  createdBy: 'ada@contoso.com',
  title: 'Build your first Foundry prompt agent',
  description: 'Create and test a prompt agent in Microsoft Foundry.',
  durationMinutes: 480,
  tapLifetimeMinutes: 480,
  environment: {
    os: 'linux',
    vmSize: 'Standard_D2as_v7',
    fallbackVmSizes: ['Standard_D2s_v6', 'Standard_D2ds_v7'],
    autoShutdownTime: '2300',
    foundry: { projectPerSeat: true, models: DEFAULT_MODELS },
  },
  instructions: '# Welcome',
  checks: {
    'agent-exists': { type: 'foundry-prompt-agent', agentName: 'contoso-travel-agent' },
    'agent-instructions': { type: 'foundry-prompt-agent', agentName: 'contoso-travel-agent', instructionsContain: 'Contoso' },
  },
};

export function makeLab(overrides: Partial<Lab> = {}): Lab {
  return {
    id: 'lab-1',
    name: 'Agents 101',
    templateId: templateFixture.templateId,
    templateVersion: templateFixture.version,
    template: templateFixture,
    seatCount: 3,
    region: 'swedencentral',
    vmSize: 'Standard_D2as_v7',
    state: 'open',
    schedule: null,
    resourceGroup: 'rg-lab-1',
    vmAdminUsername: 'labadmin',
    createdAt: '2026-11-05T08:00:00Z',
    createdBy: 'ada@contoso.com',
    updatedAt: '2026-11-05T09:00:00Z',
    deploymentCounter: 1,
    ...overrides,
  };
}

export function makeSeat(number: number, overrides: Partial<Seat & { activity?: SeatActivity }> = {}): Seat & { activity?: SeatActivity } {
  const name = `s${String(number).padStart(2, '0')}`;
  return {
    id: `lab-1-${name}`,
    labId: 'lab-1',
    name,
    number,
    label: '',
    accessCode: `ABCD-100${number}`,
    status: 'ready',
    sessionGeneration: 1,
    entra: {
      upn: `labuser-00${number}@contoso.onmicrosoft.com`,
      objectId: `oid-${number}`,
      tapExpiresAt: new Date(Date.now() + 4 * 3_600_000).toISOString(),
    },
    vm: {
      name: `vm-${name}`,
      resourceId: `/subscriptions/x/vm-${name}`,
      privateIp: `10.0.0.${number}`,
      username: 'labadmin',
      passwordSecret: 'secret-ref',
      powerState: 'running',
      rdpReady: true,
    },
    createdAt: '2026-11-05T08:00:00Z',
    updatedAt: '2026-11-05T09:00:00Z',
    ...overrides,
  };
}

export function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: 'job-1',
    labId: 'lab-1',
    type: 'provision',
    params: {},
    status: 'running',
    steps: [
      { name: 'Create network', status: 'succeeded' },
      { name: 'Create VMs', status: 'running', detail: '2 of 3 ready' },
    ],
    requestedBy: 'ada@contoso.com',
    createdAt: '2026-11-05T08:00:00Z',
    startedAt: '2026-11-05T08:00:05Z',
    attempts: 1,
    ...overrides,
  };
}

export function makeLabDetail(overrides: Partial<LabDetail> = {}): LabDetail {
  return {
    lab: makeLab(),
    seats: [
      makeSeat(1, {
        label: 'Alice',
        activity: {
          id: 'lab-1-s01',
          labId: 'lab-1',
          lastSeenAt: new Date(Date.now() - 5 * 60_000).toISOString(),
          checks: { 'agent-exists': { passed: true, at: '2026-11-05T10:00:00Z', message: 'ok' } },
        },
      }),
      makeSeat(2, { entra: { upn: 'labuser-002@contoso.onmicrosoft.com', objectId: 'oid-2' } }),
      makeSeat(3, { status: 'deleted', accessCode: 'GONE-0003' }),
    ],
    jobs: [],
    events: [],
    allowedActions: ['close', 'reset', 'addSeats', 'delete'],
    portalUrl: 'https://portal.example.com',
    ...overrides,
  };
}
