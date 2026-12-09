import type { SpinButtonOnChangeData } from '@fluentui/react-components';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The number a Fluent SpinButton change represents (typed text arrives as displayValue), or null. */
export function spinValue(data: SpinButtonOnChangeData): number | null {
  if (typeof data.value === 'number' && Number.isFinite(data.value)) return data.value;
  const text = data.displayValue?.trim();
  if (!text) return null;
  const parsed = Number(text.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}
