import { Body1, Caption1, makeStyles, tokens } from '@fluentui/react-components';
import type { TemplateContent } from '../api/types';
import { formatHours } from '../utils/format';
import { describeModel, osLabel } from '../utils/labels';

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalS,
    padding: tokens.spacingHorizontalM,
    backgroundColor: tokens.colorNeutralBackground3,
    borderRadius: tokens.borderRadiusMedium,
  },
  list: {
    display: 'grid',
    gridTemplateColumns: 'max-content 1fr',
    columnGap: tokens.spacingHorizontalL,
    rowGap: tokens.spacingVerticalXS,
    margin: 0,
  },
  term: { color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold },
  value: { margin: 0, overflowWrap: 'anywhere' },
});

/** Description and environment of a template: OS, VM size, models, running hours. */
export function TemplateSummary({ template, vmSizeOverride }: { template: TemplateContent; vmSizeOverride?: string }) {
  const styles = useStyles();
  const env = template.environment;
  const checks = Object.keys(template.checks ?? {}).length;
  return (
    <div className={styles.root}>
      {template.description && <Body1>{template.description}</Body1>}
      <dl className={styles.list} aria-label="Template environment">
        <dt className={styles.term}>OS</dt>
        <dd className={styles.value}>{osLabel(env.os)}</dd>
        <dt className={styles.term}>VM size</dt>
        <dd className={styles.value}>
          {vmSizeOverride || env.vmSize}
          {!vmSizeOverride && env.fallbackVmSizes?.length ? <Caption1> (fallback: {env.fallbackVmSizes.join(', ')})</Caption1> : null}
        </dd>
        <dt className={styles.term}>Models</dt>
        <dd className={styles.value}>{env.foundry?.models?.length ? env.foundry.models.map(describeModel).join(', ') : 'None'}</dd>
        <dt className={styles.term}>Running hours</dt>
        <dd className={styles.value}>{formatHours(template.durationMinutes)}</dd>
        <dt className={styles.term}>Checks</dt>
        <dd className={styles.value}>{checks}</dd>
      </dl>
    </div>
  );
}
