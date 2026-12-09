import type { ModelDeployment, OsFlavor } from '../domain/types';
import type { ModelPrice, PriceSheet } from '../domain/estimate';

const RETAIL = 'https://prices.azure.com/api/retail/prices';

interface RetailItem {
  serviceName: string;
  productName: string;
  skuName: string;
  meterName: string;
  unitOfMeasure: string;
  retailPrice: number;
  armSkuName?: string;
  type?: string;
}

// Used only when the Retail Prices API has no matching meter (USD, global standard rates).
const FALLBACK_MODEL_PRICES: Record<string, ModelPrice> = {
  'gpt-5.1': { inputPer1M: 1.25, outputPer1M: 10 },
  'gpt-5-mini': { inputPer1M: 0.25, outputPer1M: 2 },
  'text-embedding-3-large': { inputPer1M: 0.13, outputPer1M: 0 },
  'text-embedding-3-small': { inputPer1M: 0.02, outputPer1M: 0 },
};

const SKU_SUFFIX: Record<string, { chat: string; embedding: string }> = {
  GlobalStandard: { chat: 'Gl', embedding: 'glbl' },
  DataZoneStandard: { chat: 'Dz', embedding: 'datazone' },
  Standard: { chat: 'Rgnl', embedding: 'regional' },
};

export class RetailPrices {
  private cache = new Map<string, { at: number; items: RetailItem[] }>();
  constructor(private fetchImpl: typeof fetch = fetch, private ttlMs = 12 * 3_600_000) {}

  async query(filter: string): Promise<RetailItem[]> {
    const hit = this.cache.get(filter);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.items;
    const items: RetailItem[] = [];
    let next: string | null = `${RETAIL}?currencyCode='USD'&$filter=${encodeURIComponent(filter)}`;
    for (let page = 0; next && page < 20; page++) {
      const res = await this.fetchImpl(next);
      if (!res.ok) throw new Error(`Retail Prices API returned ${res.status}`);
      const body = (await res.json()) as { Items: RetailItem[]; NextPageLink: string | null };
      items.push(...body.Items);
      next = body.NextPageLink;
    }
    this.cache.set(filter, { at: Date.now(), items });
    return items;
  }

  async vmHourly(location: string, vmSize: string, os: OsFlavor): Promise<number | undefined> {
    const items = await this.query(`serviceName eq 'Virtual Machines' and armRegionName eq '${location}' and armSkuName eq '${vmSize}' and priceType eq 'Consumption'`);
    const windows = os !== 'linux';
    const match = items.filter(
      (i) => !/spot|low priority/i.test(`${i.skuName} ${i.meterName}`) && /windows/i.test(i.productName) === windows && i.unitOfMeasure === '1 Hour',
    );
    // Windows 11 runs on the Linux rate when the attendee brings eligible Windows licensing.
    if (os === 'win11') {
      const linux = items.filter((i) => !/spot|low priority/i.test(`${i.skuName} ${i.meterName}`) && !/windows/i.test(i.productName) && i.unitOfMeasure === '1 Hour');
      return linux[0]?.retailPrice;
    }
    return match[0]?.retailPrice;
  }

  async diskMonthly(location: string, os: OsFlavor): Promise<number | undefined> {
    // Ubuntu images use a 30 GiB OS disk (E4); Windows images use 127 GiB (E10).
    const tier = os === 'linux' ? 'E4 LRS' : 'E10 LRS';
    const items = await this.query(`serviceName eq 'Storage' and armRegionName eq '${location}' and skuName eq '${tier}' and priceType eq 'Consumption'`);
    return items.find((i) => i.meterName === `${tier} Disk` && i.unitOfMeasure === '1/Month')?.retailPrice;
  }

  async modelPrice(location: string, model: ModelDeployment): Promise<ModelPrice | undefined> {
    const suffix = SKU_SUFFIX[model.sku] ?? SKU_SUFFIX.GlobalStandard;
    const per1M = (i: RetailItem) => (i.unitOfMeasure === '1K' ? i.retailPrice * 1000 : i.unitOfMeasure === '1M' ? i.retailPrice : undefined);
    if (model.kind === 'embedding') {
      const items = await this.query(`serviceName eq 'Foundry Models' and armRegionName eq '${location}' and skuName eq '${model.modelName}-${suffix.embedding}'`);
      const p = items.map(per1M).find((v) => v !== undefined);
      return p === undefined ? undefined : { inputPer1M: p, outputPer1M: 0 };
    }
    // Chat meters are named like "GPT 5.1 inp Gl" / "GPT 5.1 opt Gl".
    const display = model.modelName.replace(/^gpt-/i, 'GPT ');
    const items = await this.query(
      `serviceName eq 'Foundry Models' and armRegionName eq '${location}' and (skuName eq '${display} inp ${suffix.chat}' or skuName eq '${display} opt ${suffix.chat}')`,
    );
    const input = items.find((i) => / inp /i.test(i.skuName));
    const output = items.find((i) => / opt /i.test(i.skuName));
    const inputPer1M = input ? per1M(input) : undefined;
    const outputPer1M = output ? per1M(output) : undefined;
    return inputPer1M === undefined || outputPer1M === undefined ? undefined : { inputPer1M, outputPer1M };
  }

  async sheet(input: { location: string; vmSize: string; os: OsFlavor; models: ModelDeployment[] }): Promise<PriceSheet> {
    const sources: string[] = [];
    const [vmHourly, diskMonthly] = await Promise.all([
      this.vmHourly(input.location, input.vmSize, input.os).catch(() => undefined),
      this.diskMonthly(input.location, input.os).catch(() => undefined),
    ]);
    if (vmHourly === undefined) sources.push(`No retail price found for ${input.vmSize}; VM compute shown as 0.`);
    if (input.os === 'win11') sources.push('Windows 11 VMs use the Linux compute rate, assuming attendees bring eligible Windows licensing.');
    const models: Record<string, ModelPrice> = {};
    for (const m of input.models) {
      const p = await this.modelPrice(input.location, m).catch(() => undefined);
      if (p) models[m.modelName] = p;
      else if (FALLBACK_MODEL_PRICES[m.modelName]) {
        models[m.modelName] = FALLBACK_MODEL_PRICES[m.modelName];
        sources.push(`${m.modelName}: retail meter not found; using a reference rate.`);
      }
    }
    sources.push(`Azure retail prices for ${input.location} (USD, pay-as-you-go).`);
    return { currency: 'USD', vmHourly: vmHourly ?? 0, diskMonthly: diskMonthly ?? 0, models, sources };
  }
}
