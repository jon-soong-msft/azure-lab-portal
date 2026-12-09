import { Body1Strong, Caption1, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { CheckmarkCircleFilled, ErrorCircleFilled, WarningFilled } from '@fluentui/react-icons';
import type { PreflightCheck } from '../api/types';

const useStyles = makeStyles({
  list: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS },
  item: { display: 'flex', alignItems: 'flex-start', gap: tokens.spacingHorizontalS },
  icon: { fontSize: '20px', display: 'flex', flexShrink: 0, marginTop: '1px' },
  ok: { color: tokens.colorStatusSuccessForeground1 },
  warning: { color: tokens.colorStatusWarningForeground1 },
  error: { color: tokens.colorStatusDangerForeground1 },
  text: { display: 'flex', flexDirection: 'column' },
  detail: { color: tokens.colorNeutralForeground2 },
});

const statusText: Record<PreflightCheck['status'], string> = { ok: 'Passed', warning: 'Warning', error: 'Failed' };

/** Preflight results: an icon (with a text alternative), the check name and its detail. */
export function PreflightList({ checks }: { checks: PreflightCheck[] }) {
  const styles = useStyles();
  return (
    <ul className={styles.list} aria-label="Preflight checks">
      {checks.map((check) => (
        <li key={check.id} className={styles.item} data-status={check.status}>
          <span className={mergeClasses(styles.icon, styles[check.status])} role="img" aria-label={statusText[check.status]}>
            {check.status === 'ok' ? <CheckmarkCircleFilled /> : check.status === 'warning' ? <WarningFilled /> : <ErrorCircleFilled />}
          </span>
          <span className={styles.text}>
            <Body1Strong>{check.label}</Body1Strong>
            {check.detail && <Caption1 className={styles.detail}>{check.detail}</Caption1>}
          </span>
        </li>
      ))}
    </ul>
  );
}
