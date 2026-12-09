import { Body1, Caption1, MessageBar, MessageBarBody, Spinner, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { CheckmarkCircleFilled, CircleRegular, ErrorCircleFilled, SubtractCircleRegular } from '@fluentui/react-icons';
import type { Job, JobStep, JobType } from '../../api/types';
import { JobStatusBadge } from '../../components/StateBadge';
import { Section } from '../../components/Section';
import { formatDateTime, formatRelativeTime } from '../../utils/format';

const useStyles = makeStyles({
  meta: { color: tokens.colorNeutralForeground2 },
  steps: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS },
  step: { display: 'flex', alignItems: 'flex-start', gap: tokens.spacingHorizontalS },
  icon: { display: 'flex', fontSize: '20px', flexShrink: 0, marginTop: '1px', color: tokens.colorNeutralForeground3 },
  succeeded: { color: tokens.colorStatusSuccessForeground1 },
  failed: { color: tokens.colorStatusDangerForeground1 },
  text: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  detail: { color: tokens.colorNeutralForeground2, overflowWrap: 'anywhere' },
  error: { color: tokens.colorStatusDangerForeground1, overflowWrap: 'anywhere' },
});

export const JOB_LABELS: Record<JobType, string> = {
  provision: 'Provision',
  warmup: 'Warm up',
  open: 'Open',
  close: 'Close',
  reset: 'Reset all',
  resetSeat: 'Reset seat',
  addSeats: 'Add seats',
  delete: 'Delete',
};

const stepStatusText: Record<JobStep['status'], string> = {
  pending: 'Pending',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  skipped: 'Skipped',
};

function StepIcon({ status }: { status: JobStep['status'] }) {
  const styles = useStyles();
  const label = stepStatusText[status];
  if (status === 'running') {
    return (
      <span className={styles.icon} role="img" aria-label={label}>
        <Spinner size="extra-tiny" aria-hidden="true" />
      </span>
    );
  }
  const icon =
    status === 'succeeded' ? <CheckmarkCircleFilled /> : status === 'failed' ? <ErrorCircleFilled /> : status === 'skipped' ? <SubtractCircleRegular /> : <CircleRegular />;
  return (
    <span
      className={mergeClasses(styles.icon, status === 'succeeded' && styles.succeeded, status === 'failed' && styles.failed)}
      role="img"
      aria-label={label}
    >
      {icon}
    </span>
  );
}

/** The most recent job with its steps. */
export function JobProgress({ jobs }: { jobs: Job[] }) {
  const styles = useStyles();
  const job = [...jobs].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
  if (!job) return null;
  const started = job.startedAt ?? job.createdAt;
  return (
    <Section title={`Latest job: ${JOB_LABELS[job.type] ?? job.type}`} actions={<JobStatusBadge status={job.status} />} aria-label="Latest job">
      <Caption1 className={styles.meta}>
        Requested by {job.requestedBy} · {job.startedAt ? 'started' : 'queued'}{' '}
        <span title={formatDateTime(started)}>{formatRelativeTime(started)}</span>
        {job.endedAt && (
          <>
            {' '}
            · finished <span title={formatDateTime(job.endedAt)}>{formatRelativeTime(job.endedAt)}</span>
          </>
        )}
      </Caption1>
      {job.error && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody>{job.error}</MessageBarBody>
        </MessageBar>
      )}
      {job.steps.length > 0 && (
        <ol className={styles.steps} aria-label="Job steps">
          {job.steps.map((step, index) => (
            <li key={`${step.name}-${index}`} className={styles.step}>
              <StepIcon status={step.status} />
              <span className={styles.text}>
                <Body1>{step.label ?? step.name}</Body1>
                {step.detail && <Caption1 className={styles.detail}>{step.detail}</Caption1>}
                {step.error && <Caption1 className={styles.error}>{step.error}</Caption1>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
