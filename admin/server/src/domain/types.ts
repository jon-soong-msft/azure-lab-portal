// Shared domain model for the lab backoffice. The web app imports these types (type-only),
// so keep this file free of runtime dependencies.

export type OsFlavor = 'linux' | 'win11' | 'server';
export type ModelKind = 'chat' | 'embedding';
export type ModelSku = 'GlobalStandard' | 'Standard' | 'DataZoneStandard';

export interface ModelDeployment {
  /** Deployment name shown to attendees, e.g. "gpt-5.1". */
  deploymentName: string;
  modelName: string;
  version: string;
  sku: ModelSku;
  /** Capacity in thousands of tokens per minute, shared by every attendee in the lab. */
  capacity: number;
  kind: ModelKind;
}

export interface LabEnvironment {
  os: OsFlavor;
  vmSize: string;
  /** Tried in order when the preferred size is unavailable in the region. */
  fallbackVmSizes: string[];
  /** Daily backstop shutdown (HHmm, lab time zone). */
  autoShutdownTime: string;
  foundry: {
    /** Each attendee gets their own project; model deployments are shared at the Foundry resource. */
    projectPerSeat: boolean;
    models: ModelDeployment[];
  };
}

export interface FoundryPromptAgentCheck {
  type: 'foundry-prompt-agent';
  agentName?: string;
  instructionsContain?: string;
  successMessage?: string;
}
export type LabCheck = FoundryPromptAgentCheck;

/** Editable fields of a lab template. */
export interface TemplateContent {
  title: string;
  description: string;
  /** Default running hours for labs created from this template. */
  durationMinutes: number;
  tapLifetimeMinutes: number;
  environment: LabEnvironment;
  /** Markdown; a line containing only --- starts a new page; ```type and ```check blocks are interactive. */
  instructions: string;
  checks: Record<string, LabCheck>;
}

export interface TemplateVersion extends TemplateContent {
  id: string; // "v<version>"
  templateId: string;
  version: number;
  isLatest: boolean;
  archived: boolean;
  createdAt: string;
  createdBy: string;
}

export type LabState =
  | 'draft'
  | 'provisioning'
  | 'ready'
  | 'warming'
  | 'warm'
  | 'open'
  | 'closing'
  | 'closed'
  | 'deleting'
  | 'deleted'
  | 'failed';

export type LabAction = 'provision' | 'warmup' | 'open' | 'close' | 'reset' | 'addSeats' | 'delete';

export interface ScheduleWindow {
  start: string; // ISO 8601
  end: string;
  warmedAt?: string;
  openedAt?: string;
  closedAt?: string;
}

export interface LabSchedule {
  windows: ScheduleWindow[];
  /** Minutes before a window starts to begin warming up (start VMs, issue TAPs). */
  warmupMinutes: number;
  autoWarmup: boolean;
  autoOpen: boolean;
  autoClose: boolean;
  timeZone: string;
}

export interface Lab {
  id: string;
  name: string;
  templateId: string;
  templateVersion: number;
  /** Snapshot of the template version used, so later template edits don't change a running lab. */
  template: TemplateContent;
  seatCount: number;
  region: string;
  /** VM size actually used (after availability fallback). */
  vmSize: string;
  state: LabState;
  schedule: LabSchedule | null;
  resourceGroup: string;
  subnetPrefix?: string;
  foundry?: { id: string; name: string; endpoint: string };
  vmAdminUsername: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  openedAt?: string;
  closedAt?: string;
  lastError?: string;
  /** Monotonic counter bumped by deployments so each ARM deployment has a unique name. */
  deploymentCounter: number;
  costs?: LabCostSummary;
  _etag?: string;
}

export type SeatStatus = 'pending' | 'provisioning' | 'ready' | 'resetting' | 'failed' | 'deleted';

export interface Seat {
  id: string; // "<labId>-s01"
  labId: string;
  name: string; // "s01"
  number: number;
  label: string;
  accessCode: string;
  status: SeatStatus;
  /** Bumped on reset/close; portal sessions carrying an older value are rejected. */
  sessionGeneration: number;
  entra?: {
    upn: string;
    objectId: string;
    tapSecret?: string;
    tapIssuedAt?: string;
    tapExpiresAt?: string;
    /** Whether the backoffice last enabled (true) or disabled (false) the account. */
    enabled?: boolean;
    /** When the account was last enabled; Entra needs a few minutes before sign-ins see it. */
    enabledAt?: string;
  };
  vm?: {
    name: string;
    resourceId: string;
    privateIp: string;
    username: string;
    passwordSecret: string;
    powerState?: string;
    powerStateAt?: string;
    rdpReady?: boolean;
    runningSince?: string | null;
    accumulatedSeconds?: number;
  };
  foundry?: { project: string };
  createdAt: string;
  updatedAt: string;
  lastError?: string;
  _etag?: string;
}

/** Written by the student portal; read by the backoffice. */
export interface SeatActivity {
  id: string; // seat id
  labId: string;
  lastSeenAt?: string;
  consoleConnectedAt?: string;
  checks?: Record<string, { passed: boolean; at: string; message: string }>;
  vmActions?: { action: string; at: string }[];
}

export type JobType = 'provision' | 'warmup' | 'open' | 'close' | 'reset' | 'resetSeat' | 'addSeats' | 'delete';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export interface JobStep {
  name: string;
  /** Human-readable step name for the UI. */
  label?: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
  startedAt?: string;
  endedAt?: string;
  detail?: string;
  error?: string;
}

export interface Job {
  id: string;
  labId: string;
  type: JobType;
  params: Record<string, unknown>;
  status: JobStatus;
  steps: JobStep[];
  requestedBy: string;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  error?: string;
  attempts: number;
  _etag?: string;
}

export interface LabEvent {
  id: string;
  labId: string;
  seatId?: string;
  type: string;
  actor: string;
  message: string;
  at: string;
  details?: Record<string, unknown>;
}

export interface PreflightCheck {
  id: string;
  label: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
}

export interface PreflightResult {
  ok: boolean;
  vmSize: string;
  checks: PreflightCheck[];
}

export interface CostLine {
  category: 'vm' | 'disk' | 'models' | 'network' | 'platform' | 'other';
  label: string;
  amount: number;
}

export interface CostEstimate {
  currency: string;
  total: number;
  lines: CostLine[];
  assumptions: string[];
}

export interface LabCostSummary {
  currency: string;
  estimateToDate: number;
  estimateLines: CostLine[];
  actual?: { total: number; byService: Record<string, number>; bySeat: Record<string, number>; asOf: string };
  updatedAt: string;
}

export interface Me {
  name: string;
  upn: string;
  oid: string;
  roles: string[];
}

export interface PublicConfig {
  authMode: 'entra' | 'dev';
  tenantId: string;
  clientId: string;
  apiScope: string;
  portalUrl: string;
  version: string;
}

/** GET /api/labs/:id */
export interface LabDetail {
  lab: Lab;
  seats: (Seat & { activity?: SeatActivity })[];
  jobs: Job[];
  events: LabEvent[];
  allowedActions: LabAction[];
  portalUrl: string;
}

/** POST /api/labs */
export interface CreateLabRequest {
  name: string;
  templateId: string;
  templateVersion?: number;
  seatCount: number;
  vmSize?: string;
  schedule?: LabSchedule | null;
  /** Start provisioning immediately (default true). */
  provision?: boolean;
  /** Leave VMs running and TAPs issued after provisioning instead of deallocating (default false). */
  warmAfterProvision?: boolean;
}

export interface PlatformInfo {
  subscriptionId: string;
  location: string;
  platformResourceGroup: string;
  portalUrl: string;
  accountMode: 'pool' | 'create' | 'none';
  labUsersAuId: string;
  upnDomain: string;
  tapMaxMinutes: number;
  pool?: { total: number; available: number };
  entraReady: boolean;
  entraMessage?: string;
}
