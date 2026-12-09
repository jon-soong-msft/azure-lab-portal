import { describe, expect, it } from 'vitest';
import { allocateLabSubnet, freeLabSubnets, seatIp } from '../src/domain/network';
import { dueScheduledAction, tapMinutes, totalScheduledHours } from '../src/domain/schedule';
import { estimateLab, estimateToDate } from '../src/domain/estimate';
import { newActivationCode, newLabId, newVmPassword } from '../src/domain/ids';
import { allowedActions } from '../src/domain/lifecycle';
import { parseTemplateContent, SEED_TEMPLATE } from '../src/domain/templates';
import { shutdownTimeUtc, foundryAccountName } from '../src/jobs/common';
import { seatOfResource } from '../src/services/costs';
import type { LabSchedule } from '../src/domain/types';

describe('network', () => {
  it('allocates the first free /24 from the pool', () => {
    expect(allocateLabSubnet('10.20.16.0/20', [])).toBe('10.20.16.0/24');
    expect(allocateLabSubnet('10.20.16.0/20', ['10.20.16.0/24', '10.20.18.0/24'])).toBe('10.20.17.0/24');
    expect(freeLabSubnets('10.20.16.0/20', ['10.20.16.0/24'])).toBe(15);
  });

  it('fails clearly when the pool is exhausted', () => {
    const used = Array.from({ length: 16 }, (_, i) => `10.20.${16 + i}.0/24`);
    expect(() => allocateLabSubnet('10.20.16.0/20', used)).toThrow(/No free \/24/);
  });

  it('gives seat n host .(10+n)', () => {
    expect(seatIp('10.20.17.0/24', 1)).toBe('10.20.17.11');
    expect(seatIp('10.20.17.0/24', 30)).toBe('10.20.17.40');
    expect(() => seatIp('10.20.17.0/24', 0)).toThrow();
  });
});

describe('ids', () => {
  it('generates DNS-safe lab IDs, activation codes and strong VM passwords', () => {
    expect(newLabId()).toMatch(/^[a-z2-9]{5}$/);
    expect(newActivationCode()).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
    const pw = newVmPassword();
    expect(pw).toHaveLength(24);
    for (const re of [/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z0-9]/]) expect(pw).toMatch(re);
  });

  it('derives a stable, globally unique-looking Foundry name per lab', () => {
    expect(foundryAccountName('sub', 'abcde')).toMatch(/^aif-abcde-[0-9a-f]{8}$/);
    expect(foundryAccountName('sub', 'abcde')).toBe(foundryAccountName('sub', 'abcde'));
    expect(foundryAccountName('sub', 'abcde')).not.toBe(foundryAccountName('sub2', 'abcde'));
  });
});

describe('lifecycle', () => {
  it('allows actions by state and blocks everything while a job runs', () => {
    expect(allowedActions('draft', false)).toEqual(['provision', 'delete']);
    expect(allowedActions('ready', false)).toEqual(expect.arrayContaining(['warmup', 'open', 'reset', 'addSeats', 'delete']));
    expect(allowedActions('open', false)).toEqual(expect.arrayContaining(['close', 'reset', 'addSeats', 'delete']));
    expect(allowedActions('open', false)).not.toContain('open');
    expect(allowedActions('ready', true)).toEqual([]);
    expect(allowedActions('deleted', false)).toEqual([]);
  });
});

describe('schedule', () => {
  const schedule = (over: Partial<LabSchedule> = {}): LabSchedule => ({
    windows: [{ start: '2026-11-10T01:00:00Z', end: '2026-11-10T09:00:00Z' }],
    warmupMinutes: 30,
    autoWarmup: true,
    autoOpen: true,
    autoClose: true,
    timeZone: 'Asia/Singapore',
    ...over,
  });
  const at = (iso: string) => new Date(iso);

  it('warms up inside the lead time, opens at the start and closes at the end', () => {
    expect(dueScheduledAction(schedule(), 'ready', at('2026-11-10T00:20:00Z'))).toBeNull();
    expect(dueScheduledAction(schedule(), 'ready', at('2026-11-10T00:40:00Z'))).toMatchObject({ action: 'warmup', jobRequired: true });
    expect(dueScheduledAction(schedule(), 'warm', at('2026-11-10T01:00:00Z'))).toMatchObject({ action: 'open', jobRequired: true });
    expect(dueScheduledAction(schedule(), 'open', at('2026-11-10T09:00:00Z'))).toMatchObject({ action: 'close', jobRequired: true });
  });

  it('fires each step once per window and respects disabled automation', () => {
    const s = schedule();
    s.windows[0].warmedAt = '2026-11-10T00:30:00Z';
    expect(dueScheduledAction(s, 'ready', at('2026-11-10T00:45:00Z'))).toBeNull();
    expect(dueScheduledAction(schedule({ autoOpen: false }), 'warm', at('2026-11-10T02:00:00Z'))).toBeNull();
    // With auto-close off the ended window is only marked; the lab keeps running.
    expect(dueScheduledAction(schedule({ autoClose: false }), 'open', at('2026-11-10T10:00:00Z'))).toMatchObject({ action: 'close', jobRequired: false });
  });

  it('does nothing while a job is changing the lab', () => {
    expect(dueScheduledAction(schedule(), 'provisioning', at('2026-11-10T10:00:00Z'))).toBeNull();
  });

  it('sizes TAPs to the window, within the tenant policy', () => {
    expect(tapMinutes(schedule(), 480, 480, at('2026-11-10T00:30:00Z'))).toBe(480);
    expect(tapMinutes(schedule(), 480, 480, at('2026-11-10T08:00:00Z'))).toBe(90);
    expect(tapMinutes(null, 240, 480, at('2026-11-10T08:00:00Z'))).toBe(240);
    expect(totalScheduledHours(schedule())).toBe(8);
  });
});

describe('estimates', () => {
  const prices = { currency: 'USD', vmHourly: 0.1, diskMonthly: 7.3, models: { 'gpt-5.1': { inputPer1M: 1.25, outputPer1M: 10 }, 'text-embedding-3-large': { inputPer1M: 0.13, outputPer1M: 0 } }, sources: [] };

  it('prices VMs, disks and expected tokens for the planned hours', () => {
    const e = estimateLab({ seatCount: 10, hours: 8, existenceDays: 1, models: SEED_TEMPLATE.environment.foundry.models, prices, platformDailyCost: 6.5 });
    const byCategory = (c: string) => e.lines.filter((l) => l.category === c).reduce((s, l) => s + l.amount, 0);
    expect(byCategory('vm')).toBe(8);
    expect(byCategory('disk')).toBeCloseTo(2.4, 2);
    // 80 seat-hours × (40k × 1.25 + 10k × 10) / 1M = 12; embeddings 80 × 20k × 0.13 / 1M ≈ 0.21
    expect(byCategory('models')).toBeCloseTo(12.21, 2);
    expect(e.total).toBeCloseTo(22.61, 2);
    expect(e.assumptions.join(' ')).toMatch(/platform/);
  });

  it('computes spend so far from runtime and observed tokens', () => {
    const r = estimateToDate({ vmSeconds: 36_000, diskDays: 1, seatCount: 1, tokens: [{ modelName: 'gpt-5.1', kind: 'chat', input: 1_000_000, output: 100_000 }], prices });
    expect(r.total).toBeCloseTo(1 + 0.24 + 2.25, 2);
  });
});

describe('templates', () => {
  it('accepts the seed template and rejects bad input', () => {
    expect(parseTemplateContent(SEED_TEMPLATE).title).toBe(SEED_TEMPLATE.title);
    expect(() => parseTemplateContent({ ...SEED_TEMPLATE, durationMinutes: 5 })).toThrow();
    const dup = structuredClone(SEED_TEMPLATE);
    dup.environment.foundry.models.push({ ...dup.environment.foundry.models[0] });
    expect(() => parseTemplateContent(dup)).toThrow(/unique/);
  });
});

describe('helpers', () => {
  it('converts the local shutdown time to UTC', () => {
    expect(shutdownTimeUtc('2300', 'Asia/Singapore', new Date('2026-11-10T00:00:00Z'))).toBe('1500');
    expect(shutdownTimeUtc('0100', 'Asia/Singapore', new Date('2026-11-10T00:00:00Z'))).toBe('1700');
    expect(shutdownTimeUtc('2300', undefined, new Date())).toBe('2300');
  });

  it('maps billed resources back to seats', () => {
    expect(seatOfResource('abcde', '/subscriptions/x/resourcegroups/rg-lab-abcde/providers/microsoft.compute/disks/vm-abcde-s03_osdisk_1_x')).toBe('s03');
    expect(seatOfResource('abcde', '/subscriptions/x/.../networkinterfaces/nic-vm-abcde-s12')).toBe('s12');
    expect(seatOfResource('abcde', '/subscriptions/x/.../accounts/aif-abcde-1234')).toBeUndefined();
  });
});
