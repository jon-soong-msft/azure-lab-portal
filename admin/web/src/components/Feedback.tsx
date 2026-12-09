import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Body1, Caption1, Spinner, Subtitle1, Title3, makeStyles, tokens } from '@fluentui/react-components';
import { formatDateTime, formatRelativeTime } from '../utils/format';

const useStyles = makeStyles({
  loading: { display: 'flex', justifyContent: 'center', padding: `${tokens.spacingVerticalXXXL} 0` },
  empty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: tokens.spacingVerticalM,
    padding: `${tokens.spacingVerticalXXXL} ${tokens.spacingHorizontalXL}`,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `${tokens.strokeWidthThin} dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusLarge,
  },
  emptyIcon: { fontSize: '40px', color: tokens.colorBrandForeground1, display: 'flex' },
  emptyText: { color: tokens.colorNeutralForeground2, maxWidth: '520px' },
  page: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: tokens.spacingHorizontalXL,
    boxSizing: 'border-box',
    backgroundColor: tokens.colorNeutralBackground2,
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    textAlign: 'center',
    gap: tokens.spacingVerticalL,
    maxWidth: '520px',
    padding: `${tokens.spacingVerticalXXL} ${tokens.spacingHorizontalXXL}`,
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: tokens.borderRadiusXLarge,
    boxShadow: tokens.shadow8,
  },
  pageIcon: { fontSize: '48px', display: 'flex', color: tokens.colorBrandForeground1 },
  actions: { display: 'flex', gap: tokens.spacingHorizontalS, flexWrap: 'wrap', justifyContent: 'center' },
  updated: { color: tokens.colorNeutralForeground3 },
});

export function Loading({ label = 'Loading…' }: { label?: string }) {
  const styles = useStyles();
  return (
    <div className={styles.loading}>
      <Spinner label={label} />
    </div>
  );
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}

export function EmptyState({ icon, title, children, action }: EmptyStateProps) {
  const styles = useStyles();
  return (
    <div className={styles.empty}>
      {icon && (
        <span className={styles.emptyIcon} aria-hidden="true">
          {icon}
        </span>
      )}
      <Subtitle1 as="h2">{title}</Subtitle1>
      {children && <Body1 className={styles.emptyText}>{children}</Body1>}
      {action}
    </div>
  );
}

export interface FullPageMessageProps {
  title: string;
  message?: ReactNode;
  icon?: ReactNode;
  busy?: boolean;
  actions?: ReactNode;
}

/** Centered message used before the app shell is available (loading, sign-in, access denied). */
export function FullPageMessage({ title, message, icon, busy, actions }: FullPageMessageProps) {
  const styles = useStyles();
  return (
    <main className={styles.page}>
      <div className={styles.card} role={busy ? 'status' : undefined}>
        {busy ? <Spinner size="large" aria-hidden="true" /> : icon ? <span className={styles.pageIcon} aria-hidden="true">{icon}</span> : null}
        <Title3 as="h1">{title}</Title3>
        {message && <Body1>{message}</Body1>}
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
    </main>
  );
}

/** "Updated 2 minutes ago" for auto-refreshing data; re-renders itself every 15 seconds. */
export function UpdatedAt({ at }: { at: number | undefined }) {
  const styles = useStyles();
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!at) return null;
  return (
    <Caption1 className={styles.updated} title={formatDateTime(at)}>
      Updated {formatRelativeTime(at)}
    </Caption1>
  );
}
