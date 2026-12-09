import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deploymentParameters } from '../src/jobs/common';
import { createLab } from '../src/services/labs';
import { SEED_TEMPLATE_ID } from '../src/domain/templates';
import { harness } from './harness';

describe('per-lab ARM template', () => {
  it('receives exactly the parameters the compiled template declares', async () => {
    const template = JSON.parse(readFileSync(resolve(__dirname, '../assets/lab.json'), 'utf8')) as { parameters: Record<string, { type: string; defaultValue?: unknown }> };
    const { deps, store } = await harness();
    const lab = await createLab(deps, { name: 'Params', templateId: SEED_TEMPLATE_ID, seatCount: 2, provision: false }, 'i');
    await store.labs.update(lab.id, (l) => { l.subnetPrefix = '10.20.16.0/24'; });
    const params = await deploymentParameters(deps, (await store.labs.get(lab.id))!, await store.seats.listByLab(lab.id));

    const declared = Object.keys(template.parameters).sort();
    const required = declared.filter((k) => template.parameters[k].defaultValue === undefined);
    expect(Object.keys(params).sort()).toEqual(declared);
    for (const k of required) expect(params[k], k).not.toBeUndefined();
    expect(template.parameters.vmPasswords.type).toBe('secureObject');
    expect(params.seats).toEqual([
      { name: 's01', principalId: '', privateIp: '10.20.16.11' },
      { name: 's02', principalId: '', privateIp: '10.20.16.12' },
    ]);
    expect((params.models as { kind?: string }[]).every((m) => m.kind === undefined)).toBe(true);
  });
});
