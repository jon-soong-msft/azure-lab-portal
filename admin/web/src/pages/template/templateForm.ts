import type { LabCheck, ModelDeployment, ModelKind, ModelSku, OsFlavor, TemplateContent } from '../../api/types';
import { VM_SIZE_PATTERN } from '../../utils/labels';

export const TEMPLATE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,40}$/;
export const DEPLOYMENT_NAME_PATTERN = /^[a-zA-Z0-9._-]{2,64}$/;
export const CHECK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,40}$/;
export const SHUTDOWN_TIME_PATTERN = /^([01]\d|2[0-3])[0-5]\d$/;
export const MAX_MODELS = 10;
export const MODEL_SKUS: ModelSku[] = ['GlobalStandard', 'Standard', 'DataZoneStandard'];
export const MODEL_KINDS: ModelKind[] = ['chat', 'embedding'];

export const DEFAULT_MODELS: ModelDeployment[] = [
  { deploymentName: 'gpt-5.1', modelName: 'gpt-5.1', version: '2025-11-13', sku: 'GlobalStandard', capacity: 50, kind: 'chat' },
  {
    deploymentName: 'text-embedding-3-large',
    modelName: 'text-embedding-3-large',
    version: '1',
    sku: 'GlobalStandard',
    capacity: 50,
    kind: 'embedding',
  },
];

export const STARTER_INSTRUCTIONS = `# Welcome

Welcome, **{{student.displayName}}**! The virtual machine on the left is yours for the duration of the lab.

> **Tip:** Grey boxes with a **Type** button send the text straight into the VM.

---

## Step 1: Sign in to Microsoft Foundry

1. In the VM, open the browser and go to the Foundry portal:

\`\`\`type
https://ai.azure.com
\`\`\`

2. Sign in with your lab account:

\`\`\`type
{{student.entra.upn}}
\`\`\`

3. {{student.entra.signInHelp}}

---

## Step 2: Open your project

1. Select your project: **{{student.foundry.project}}**.
2. Confirm that the model deployment **{{student.foundry.model}}** is listed under **Models + endpoints**.
`;

export interface ModelRow extends ModelDeployment {
  key: string;
}

export interface CheckRow {
  key: string;
  id: string;
  agentName: string;
  instructionsContain: string;
  successMessage: string;
}

/** Editable state of the template editor (numbers as the user sees them, lists as text). */
export interface TemplateForm {
  templateId: string;
  title: string;
  description: string;
  durationHours: number;
  tapLifetimeMinutes: number;
  os: OsFlavor;
  vmSize: string;
  /** Comma-separated. */
  fallbackVmSizes: string;
  autoShutdownTime: string;
  projectPerSeat: boolean;
  models: ModelRow[];
  checks: CheckRow[];
  instructions: string;
}

/** Field → message; model and check fields are keyed `model.<key>.<field>` and `check.<key>.<field>`. */
export type TemplateErrors = Record<string, string>;

let rowSequence = 0;
export const newRowKey = (prefix: string) => `${prefix}-${++rowSequence}`;

export function newModelRow(model?: Partial<ModelDeployment>): ModelRow {
  return {
    key: newRowKey('model'),
    deploymentName: '',
    modelName: '',
    version: '',
    sku: 'GlobalStandard',
    capacity: 10,
    kind: 'chat',
    ...model,
  };
}

export function newCheckRow(check?: Partial<CheckRow>): CheckRow {
  return { key: newRowKey('check'), id: '', agentName: '', instructionsContain: '', successMessage: '', ...check };
}

/** Defaults for a new template: Linux desktop, D2as_v7 with fallbacks, gpt-5.1 + text-embedding-3-large. */
export function newTemplateForm(): TemplateForm {
  return {
    templateId: '',
    title: '',
    description: '',
    durationHours: 8,
    tapLifetimeMinutes: 480,
    os: 'linux',
    vmSize: 'Standard_D2as_v7',
    fallbackVmSizes: 'Standard_D2s_v6, Standard_D2ds_v7',
    autoShutdownTime: '2300',
    projectPerSeat: true,
    models: DEFAULT_MODELS.map((model) => newModelRow(model)),
    checks: [],
    instructions: STARTER_INSTRUCTIONS,
  };
}

export function contentToForm(templateId: string, content: TemplateContent): TemplateForm {
  const env = content.environment;
  return {
    templateId,
    title: content.title ?? '',
    description: content.description ?? '',
    durationHours: (content.durationMinutes ?? 480) / 60,
    tapLifetimeMinutes: content.tapLifetimeMinutes ?? 480,
    os: env?.os ?? 'linux',
    vmSize: env?.vmSize ?? '',
    fallbackVmSizes: (env?.fallbackVmSizes ?? []).join(', '),
    autoShutdownTime: env?.autoShutdownTime ?? '',
    projectPerSeat: env?.foundry?.projectPerSeat ?? true,
    models: (env?.foundry?.models ?? []).map((model) => newModelRow(model)),
    checks: Object.entries(content.checks ?? {}).map(([id, check]) =>
      newCheckRow({
        id,
        agentName: check.agentName ?? '',
        instructionsContain: check.instructionsContain ?? '',
        successMessage: check.successMessage ?? '',
      }),
    ),
    instructions: content.instructions ?? '',
  };
}

export function parseList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function formToContent(form: TemplateForm): TemplateContent {
  const checks: Record<string, LabCheck> = {};
  for (const row of form.checks) {
    const check: LabCheck = { type: 'foundry-prompt-agent' };
    if (row.agentName.trim()) check.agentName = row.agentName.trim();
    if (row.instructionsContain.trim()) check.instructionsContain = row.instructionsContain.trim();
    if (row.successMessage.trim()) check.successMessage = row.successMessage.trim();
    checks[row.id.trim()] = check;
  }
  return {
    title: form.title.trim(),
    description: form.description.trim(),
    durationMinutes: Math.round(form.durationHours * 60),
    tapLifetimeMinutes: form.tapLifetimeMinutes,
    environment: {
      os: form.os,
      vmSize: form.vmSize.trim(),
      fallbackVmSizes: parseList(form.fallbackVmSizes),
      autoShutdownTime: form.autoShutdownTime.trim(),
      foundry: {
        projectPerSeat: form.projectPerSeat,
        models: form.models.map((model) => ({
          deploymentName: model.deploymentName.trim(),
          modelName: model.modelName.trim(),
          version: model.version.trim(),
          sku: model.sku,
          capacity: model.capacity,
          kind: model.kind,
        })),
      },
    },
    instructions: form.instructions,
    checks,
  };
}

/** Client-side copy of the server's TemplateContent rules (see docs/api.md). */
export function validateTemplateForm(form: TemplateForm, options: { isNew: boolean }): TemplateErrors {
  const errors: TemplateErrors = {};
  if (options.isNew && !TEMPLATE_ID_PATTERN.test(form.templateId.trim())) {
    errors.templateId = 'Use 3–41 lowercase letters, digits or hyphens, starting with a letter or digit.';
  }
  const title = form.title.trim();
  if (title.length < 3 || title.length > 120) errors.title = 'Use 3–120 characters.';

  const minutes = Math.round(form.durationHours * 60);
  if (!Number.isFinite(minutes) || minutes < 30 || minutes > 2880) errors.durationHours = 'Use 0.5–48 hours.';
  if (!Number.isInteger(form.tapLifetimeMinutes) || form.tapLifetimeMinutes < 60 || form.tapLifetimeMinutes > 480) {
    errors.tapLifetimeMinutes = 'Use 60–480 minutes.';
  }

  if (!VM_SIZE_PATTERN.test(form.vmSize.trim())) errors.vmSize = 'Use an Azure VM size such as Standard_D2as_v7.';
  const invalidFallbacks = parseList(form.fallbackVmSizes).filter((size) => !VM_SIZE_PATTERN.test(size));
  if (invalidFallbacks.length) errors.fallbackVmSizes = `Not a VM size: ${invalidFallbacks.join(', ')}.`;
  if (!SHUTDOWN_TIME_PATTERN.test(form.autoShutdownTime.trim())) errors.autoShutdownTime = 'Use HHmm, for example 2300.';

  if (form.models.length > MAX_MODELS) errors.models = `Use at most ${MAX_MODELS} model deployments.`;
  const deploymentNames = new Set<string>();
  for (const model of form.models) {
    const name = model.deploymentName.trim();
    if (!DEPLOYMENT_NAME_PATTERN.test(name)) {
      errors[`model.${model.key}.deploymentName`] = '2–64 letters, digits, dots, hyphens or underscores.';
    } else if (deploymentNames.has(name.toLowerCase())) {
      errors[`model.${model.key}.deploymentName`] = 'Deployment names must be unique.';
    }
    deploymentNames.add(name.toLowerCase());
    if (!model.modelName.trim()) errors[`model.${model.key}.modelName`] = 'Required.';
    if (!model.version.trim()) errors[`model.${model.key}.version`] = 'Required.';
    if (!Number.isInteger(model.capacity) || model.capacity < 1 || model.capacity > 1000) {
      errors[`model.${model.key}.capacity`] = '1–1000.';
    }
    if (!MODEL_SKUS.includes(model.sku)) errors[`model.${model.key}.sku`] = 'Choose a SKU.';
    if (!MODEL_KINDS.includes(model.kind)) errors[`model.${model.key}.kind`] = 'Choose a kind.';
  }

  const checkIds = new Set<string>();
  for (const check of form.checks) {
    const id = check.id.trim();
    if (!CHECK_ID_PATTERN.test(id)) {
      errors[`check.${check.key}.id`] = 'Use 2–41 lowercase letters, digits or hyphens, starting with a letter or digit.';
    } else if (checkIds.has(id)) {
      errors[`check.${check.key}.id`] = 'Check IDs must be unique.';
    }
    checkIds.add(id);
  }
  return errors;
}
