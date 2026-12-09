import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { Link, MessageBar, MessageBarBody, MessageBarTitle, makeStyles, tokens } from '@fluentui/react-components';
import type { PlatformInfo } from '../api/types';
import { ErrorBar } from '../components/ErrorBar';
import { Loading } from '../components/Feedback';
import { PageHeader } from '../components/PageHeader';
import { Section } from '../components/Section';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const useStyles = makeStyles({
  stack: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL, maxWidth: '960px' },
  list: {
    display: 'grid',
    gridTemplateColumns: 'minmax(160px, max-content) 1fr',
    columnGap: tokens.spacingHorizontalXXL,
    rowGap: tokens.spacingVerticalM,
    margin: 0,
    '@media (max-width: 600px)': { gridTemplateColumns: '1fr', rowGap: tokens.spacingVerticalXS },
  },
  term: { color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold },
  value: { margin: 0, overflowWrap: 'anywhere' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
});

const accountModes: Record<PlatformInfo['accountMode'], string> = {
  pool: 'Pool (pre-created lab accounts are reused)',
  create: 'Create (lab accounts are created per seat)',
  none: 'None (attendees get no Entra lab account)',
};

/** Read-only platform configuration and Entra automation status. */
export function SettingsPage() {
  const styles = useStyles();
  useDocumentTitle('Settings');
  const { data: platform, error, loading, reload } = useApi<PlatformInfo>('/api/platform');

  const rows: [string, ReactNode][] = platform
    ? [
        ['Subscription', <span className={styles.mono}>{platform.subscriptionId || '—'}</span>],
        ['Region', platform.location],
        ['Platform resource group', <span className={styles.mono}>{platform.platformResourceGroup}</span>],
        [
          'Student portal',
          platform.portalUrl ? (
            <Link href={platform.portalUrl} target="_blank" rel="noopener noreferrer">
              {platform.portalUrl}
            </Link>
          ) : (
            '—'
          ),
        ],
        ['Lab account mode', accountModes[platform.accountMode] ?? platform.accountMode],
        ['Lab users administrative unit', <span className={styles.mono}>{platform.labUsersAuId || '—'}</span>],
        ['UPN domain', platform.upnDomain || '—'],
        ['Maximum TAP lifetime', `${platform.tapMaxMinutes} minutes`],
        ['Lab account pool', platform.pool ? `${platform.pool.available} of ${platform.pool.total} available` : '—'],
      ]
    : [];

  return (
    <div className={styles.stack}>
      <PageHeader title="Settings" subtitle="Platform configuration (read-only). Change it through the deployment's environment settings." />
      <ErrorBar error={error} title="Could not load the platform settings" onRetry={() => void reload()} />
      {loading && !platform ? (
        <Loading label="Loading settings…" />
      ) : platform ? (
        <>
          <MessageBar intent={platform.entraReady ? 'success' : 'warning'} layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>{platform.entraReady ? 'Entra automation is ready' : 'Entra automation needs attention'}</MessageBarTitle>
              {platform.entraMessage ??
                (platform.entraReady
                  ? 'Lab accounts and Temporary Access Passes can be managed.'
                  : 'Lab accounts or Temporary Access Passes cannot be managed yet.')}
            </MessageBarBody>
          </MessageBar>
          <Section title="Platform">
            <dl className={styles.list}>
              {rows.map(([term, value]) => (
                <Fragment key={term}>
                  <dt className={styles.term}>{term}</dt>
                  <dd className={styles.value}>{value}</dd>
                </Fragment>
              ))}
            </dl>
          </Section>
        </>
      ) : null}
    </div>
  );
}
