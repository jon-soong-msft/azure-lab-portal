import type { CostEstimate, CostLine, ModelDeployment } from './types';

export interface ModelPrice {
  /** USD per 1M input tokens (embeddings use this rate only). */
  inputPer1M: number;
  /** USD per 1M output tokens. */
  outputPer1M: number;
}

export interface PriceSheet {
  currency: string;
  vmHourly: number;
  /** Managed OS disk, per disk per month. */
  diskMonthly: number;
  models: Record<string, ModelPrice>;
  /** Where each price came from, shown as assumptions. */
  sources: string[];
}

/** Planning assumptions for token use; instructors see them next to the estimate. */
export const USAGE_ASSUMPTIONS = {
  chatInputTokensPerSeatHour: 40_000,
  chatOutputTokensPerSeatHour: 10_000,
  embeddingTokensPerSeatHour: 20_000,
};

const HOURS_PER_MONTH = 730;

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export function modelTokenCost(models: ModelDeployment[], prices: Record<string, ModelPrice>, seatHours: number): CostLine[] {
  return models.map((m) => {
    const p = prices[m.modelName] ?? prices[m.deploymentName];
    let amount = 0;
    if (p) {
      amount =
        m.kind === 'embedding'
          ? (USAGE_ASSUMPTIONS.embeddingTokensPerSeatHour * seatHours * p.inputPer1M) / 1e6
          : ((USAGE_ASSUMPTIONS.chatInputTokensPerSeatHour * p.inputPer1M + USAGE_ASSUMPTIONS.chatOutputTokensPerSeatHour * p.outputPer1M) * seatHours) / 1e6;
    }
    return { category: 'models', label: `${m.deploymentName} tokens${p ? '' : ' (price unavailable)'}`, amount: round(amount) };
  });
}

export function estimateLab(input: {
  seatCount: number;
  hours: number;
  /** How long the lab's VMs and disks exist (provisioned until deleted), in days. */
  existenceDays: number;
  models: ModelDeployment[];
  prices: PriceSheet;
  platformDailyCost: number;
}): CostEstimate {
  const { seatCount, hours, existenceDays, models, prices } = input;
  const seatHours = seatCount * hours;
  const lines: CostLine[] = [
    { category: 'vm', label: `VM compute (${seatCount} × ${hours} h)`, amount: round(seatHours * prices.vmHourly) },
    {
      category: 'disk',
      label: `OS disks (${seatCount} × ${existenceDays} day${existenceDays === 1 ? '' : 's'})`,
      amount: round((seatCount * prices.diskMonthly * existenceDays * 24) / HOURS_PER_MONTH),
    },
    ...modelTokenCost(models, prices.models, seatHours),
  ];
  const total = round(lines.reduce((s, l) => s + l.amount, 0));
  return {
    currency: prices.currency,
    total,
    lines,
    assumptions: [
      `Chat models: ${USAGE_ASSUMPTIONS.chatInputTokensPerSeatHour.toLocaleString('en-US')} input and ${USAGE_ASSUMPTIONS.chatOutputTokensPerSeatHour.toLocaleString('en-US')} output tokens per attendee-hour; embeddings: ${USAGE_ASSUMPTIONS.embeddingTokensPerSeatHour.toLocaleString('en-US')} tokens per attendee-hour.`,
      'VMs are deallocated outside running hours; disks are billed until the lab is deleted.',
      `The shared platform (portal, backoffice, network) costs about ${prices.currency} ${input.platformDailyCost.toFixed(2)} per day regardless of how many labs run.`,
      ...prices.sources,
    ],
  };
}

/** Estimated spend so far for a running lab, from tracked VM runtime and observed token use. */
export function estimateToDate(input: {
  vmSeconds: number;
  diskDays: number;
  seatCount: number;
  tokens: { modelName: string; kind: 'chat' | 'embedding'; input: number; output: number }[];
  prices: PriceSheet;
}): { total: number; lines: CostLine[] } {
  const { prices } = input;
  const lines: CostLine[] = [
    { category: 'vm', label: `VM compute (${round(input.vmSeconds / 3600)} VM-hours)`, amount: round((input.vmSeconds / 3600) * prices.vmHourly) },
    { category: 'disk', label: `OS disks (${input.seatCount} × ${round(input.diskDays)} days)`, amount: round((input.seatCount * prices.diskMonthly * input.diskDays * 24) / HOURS_PER_MONTH) },
  ];
  for (const t of input.tokens) {
    const p = prices.models[t.modelName];
    const amount = p ? (t.input * p.inputPer1M + (t.kind === 'chat' ? t.output * p.outputPer1M : 0)) / 1e6 : 0;
    lines.push({ category: 'models', label: `${t.modelName} (${(t.input + t.output).toLocaleString('en-US')} tokens)`, amount: round(amount) });
  }
  return { total: round(lines.reduce((s, l) => s + l.amount, 0)), lines };
}
