import type { ModelDeployment, OsFlavor } from '../api/types';

export const osLabels: Record<OsFlavor, string> = {
  linux: 'Linux desktop',
  win11: 'Windows 11',
  server: 'Windows Server',
};

export function osLabel(os: OsFlavor | string | undefined): string {
  return (os && osLabels[os as OsFlavor]) || os || '—';
}

/** "gpt-5.1, text-embedding-3-large" */
export function modelNames(models: ModelDeployment[] | undefined): string {
  return models?.length ? models.map((model) => model.deploymentName).join(', ') : 'None';
}

/** "gpt-5.1 (chat, 50K TPM)" */
export function describeModel(model: ModelDeployment): string {
  return `${model.deploymentName} (${model.kind}, ${model.capacity}K TPM)`;
}

export const VM_SIZE_PATTERN = /^Standard_[A-Za-z0-9_]+$/;
