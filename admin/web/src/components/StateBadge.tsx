import { Badge, Spinner } from '@fluentui/react-components';
import type { BadgeProps } from '@fluentui/react-components';
import type { JobStatus, LabState, SeatStatus } from '../api/types';
import { humanize } from '../utils/format';

export type BadgeColor = NonNullable<BadgeProps['color']>;

export interface StatusBadgeProps {
  label: string;
  color: BadgeColor;
  /** Shows a small spinner for transitional states. */
  busy?: boolean;
  size?: BadgeProps['size'];
  'data-state'?: string;
}

/** A tinted badge with an optional spinner; the base of every status badge in the app. */
export function StatusBadge({ label, color, busy, size = 'large', ...rest }: StatusBadgeProps) {
  return (
    <Badge
      appearance="tint"
      shape="rounded"
      color={color}
      size={size}
      data-color={color}
      data-state={rest['data-state']}
      icon={busy ? <Spinner size="extra-tiny" aria-hidden="true" /> : undefined}
    >
      {label}
    </Badge>
  );
}

const labStates: Record<LabState, { label: string; color: BadgeColor; busy?: boolean }> = {
  draft: { label: 'Draft', color: 'subtle' },
  provisioning: { label: 'Provisioning', color: 'informative', busy: true },
  ready: { label: 'Ready', color: 'subtle' },
  warming: { label: 'Warming up', color: 'informative', busy: true },
  warm: { label: 'Warm', color: 'warning' },
  open: { label: 'Open', color: 'success' },
  closing: { label: 'Closing', color: 'informative', busy: true },
  closed: { label: 'Closed', color: 'subtle' },
  deleting: { label: 'Deleting', color: 'informative', busy: true },
  deleted: { label: 'Deleted', color: 'subtle' },
  failed: { label: 'Failed', color: 'danger' },
};

/** Lab state: open is green, warm amber, transitions informative with a spinner, failed red, the rest neutral. */
export function StateBadge({ state, size }: { state: LabState; size?: BadgeProps['size'] }) {
  const style = labStates[state] ?? { label: humanize(String(state)), color: 'subtle' };
  return <StatusBadge {...style} size={size} data-state={state} />;
}

const seatStatuses: Record<SeatStatus, { label: string; color: BadgeColor; busy?: boolean }> = {
  pending: { label: 'Pending', color: 'subtle' },
  provisioning: { label: 'Provisioning', color: 'informative', busy: true },
  ready: { label: 'Ready', color: 'success' },
  resetting: { label: 'Resetting', color: 'informative', busy: true },
  failed: { label: 'Failed', color: 'danger' },
  deleted: { label: 'Deleted', color: 'subtle' },
};

export function SeatStatusBadge({ status }: { status: SeatStatus }) {
  const style = seatStatuses[status] ?? { label: humanize(String(status)), color: 'subtle' };
  return <StatusBadge {...style} size="medium" data-state={status} />;
}

const jobStatuses: Record<JobStatus, { label: string; color: BadgeColor; busy?: boolean }> = {
  queued: { label: 'Queued', color: 'subtle' },
  running: { label: 'Running', color: 'informative', busy: true },
  succeeded: { label: 'Succeeded', color: 'success' },
  failed: { label: 'Failed', color: 'danger' },
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const style = jobStatuses[status] ?? { label: humanize(String(status)), color: 'subtle' };
  return <StatusBadge {...style} data-state={status} />;
}

/** Azure VM power state, e.g. "running", "deallocated" (also accepts "PowerState/running" and "VM running"). */
export function PowerStateBadge({ powerState }: { powerState?: string }) {
  const state = (powerState || 'unknown').replace(/^PowerState\//i, '').replace(/^VM\s+/i, '').toLowerCase();
  let color: BadgeColor = 'subtle';
  let busy = false;
  if (state === 'running') color = 'success';
  else if (['starting', 'stopping', 'deallocating', 'restarting'].includes(state)) {
    color = 'informative';
    busy = true;
  }
  return <StatusBadge label={humanize(state)} color={color} busy={busy} size="medium" data-state={state} />;
}
