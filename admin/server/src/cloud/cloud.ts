import type { ModelDeployment, OsFlavor } from '../domain/types';
import type { PriceSheet } from '../domain/estimate';

export interface DeploymentStatus {
  state: 'NotFound' | 'Running' | 'Succeeded' | 'Failed' | 'Canceled';
  outputs?: Record<string, { value: unknown }>;
  error?: string;
}

export interface SkuAvailability {
  size: string;
  available: boolean;
  reason?: string;
  family?: string;
  vcpus?: number;
}

export interface LabAccount {
  objectId: string;
  upn: string;
  displayName?: string;
  accountEnabled?: boolean;
}

export interface ActualCosts {
  currency: string;
  total: number;
  byService: Record<string, number>;
  byResource: Record<string, number>;
  byProject: Record<string, number>;
}

export interface TokenUsage {
  deployment: string;
  input: number;
  output: number;
}

/** Everything the backoffice needs from Azure and Microsoft Graph; faked for local development and tests. */
export interface Cloud {
  vmSkuAvailability(location: string, sizes: string[]): Promise<SkuAvailability[]>;
  /** vCPU usage keyed by quota name (e.g. standardDASv7Family, cores). */
  vcpuUsage(location: string): Promise<Record<string, { used: number; limit: number }>>;
  /** Model quota keyed by usage name (e.g. OpenAI.GlobalStandard.gpt-5.1), in thousands of TPM. */
  modelQuota(location: string): Promise<Record<string, { used: number; limit: number }>>;
  foundryAccountCount(location: string): Promise<number>;

  ensureResourceGroup(name: string, location: string, tags: Record<string, string>): Promise<void>;
  startDeployment(resourceGroup: string, name: string, template: unknown, parameters: Record<string, unknown>): Promise<void>;
  getDeployment(resourceGroup: string, name: string): Promise<DeploymentStatus>;
  deleteResourceGroup(name: string): Promise<void>;
  /** Purges a soft-deleted Foundry resource; 'pending' when Azure accepted the purge but is still finishing it. */
  purgeFoundryAccount(location: string, resourceGroup: string, name: string): Promise<'purged' | 'pending'>;
  deleteLabNetwork(labId: string): Promise<void>;

  vmPowerState(id: string): Promise<string>;
  startVm(id: string): Promise<void>;
  deallocateVm(id: string): Promise<void>;
  restartVm(id: string): Promise<void>;
  deleteVm(id: string): Promise<void>;
  probeRdp(host: string): Promise<boolean>;

  accounts: {
    status(): Promise<{ ready: boolean; message: string }>;
    /** Pool mode: pre-created lab accounts that are members of the Lab users administrative unit. */
    listPool(): Promise<LabAccount[]>;
    /** Create mode: creates a lab account (requires tenant-level user administration rights). */
    create(labId: string, seatName: string): Promise<LabAccount>;
    remove(objectId: string): Promise<void>;
    setEnabled(objectId: string, enabled: boolean): Promise<void>;
    setDisplayName(objectId: string, name: string): Promise<void>;
    issueTap(objectId: string, minutes: number): Promise<{ tap: string; expiresAt: string }>;
    deleteTaps(objectId: string): Promise<void>;
    revokeSessions(objectId: string): Promise<void>;
  };

  secrets: {
    set(name: string, value: string): Promise<void>;
    get(name: string): Promise<string | undefined>;
    remove(name: string): Promise<void>;
  };

  costs: {
    prices(input: { location: string; vmSize: string; os: OsFlavor; models: ModelDeployment[] }): Promise<PriceSheet>;
    actual(resourceGroup: string, from: Date, to: Date): Promise<ActualCosts | null>;
    tokenUsage(foundryResourceId: string, from: Date, to: Date): Promise<TokenUsage[]>;
  };
}
