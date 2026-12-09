import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Button,
  Caption1,
  Link,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Tab,
  TabList,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { BeakerRegular, OpenRegular } from '@fluentui/react-icons';
import { ApiError } from '../../api/client';
import type { LabDetail } from '../../api/types';
import { AppLink } from '../../components/AppLink';
import { ErrorBar } from '../../components/ErrorBar';
import { EmptyState, Loading, UpdatedAt } from '../../components/Feedback';
import { PageHeader } from '../../components/PageHeader';
import { Section } from '../../components/Section';
import { StateBadge } from '../../components/StateBadge';
import { useApi } from '../../hooks/useApi';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { formatCurrency, formatDateTime, formatRelativeTime } from '../../utils/format';
import { NextWindowText } from '../LabsPage';
import { ActivityTab } from './ActivityTab';
import { CostsTab } from './CostsTab';
import { JobProgress } from './JobProgress';
import { LifecycleToolbar } from './LifecycleToolbar';
import { ScheduleTab } from './ScheduleTab';
import { SeatsTab } from './SeatsTab';

const useStyles = makeStyles({
  page: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL },
  facts: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
    gap: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalXL}`,
    margin: 0,
  },
  fact: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
  term: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  value: { margin: 0, overflowWrap: 'anywhere' },
  tabs: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  tabList: { flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3 },
});

const TABS = ['seats', 'schedule', 'costs', 'activity'] as const;
type TabName = (typeof TABS)[number];
const TAB_LABELS: Record<TabName, string> = { seats: 'Seats', schedule: 'Schedule', costs: 'Costs', activity: 'Activity' };

const FAST_POLL_MS = 5_000;
const SLOW_POLL_MS = 20_000;

/** One lab: header, lifecycle actions, latest job and the Seats / Schedule / Costs / Activity tabs. */
export function LabDetailPage({ labId }: { labId: string }) {
  const styles = useStyles();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') as TabName | null;
  const tab: TabName = requestedTab && TABS.includes(requestedTab) ? requestedTab : 'seats';

  const [pollMs, setPollMs] = useState(SLOW_POLL_MS);
  const detail = useApi<LabDetail>(`/api/labs/${encodeURIComponent(labId)}`, { pollMs });
  const data = detail.data;
  const jobActive = data?.jobs.some((job) => job.status === 'queued' || job.status === 'running') ?? false;
  useEffect(() => setPollMs(jobActive ? FAST_POLL_MS : SLOW_POLL_MS), [jobActive]);
  useDocumentTitle(data?.lab.name ?? 'Lab');

  if (detail.loading && !data) return <Loading label="Loading the lab…" />;

  if (!data) {
    if (detail.error instanceof ApiError && detail.error.status === 404) {
      return (
        <EmptyState icon={<BeakerRegular />} title="Lab not found" action={<AppLink to="/">Back to labs</AppLink>}>
          It may have been deleted.
        </EmptyState>
      );
    }
    return <ErrorBar error={detail.error} title="Could not load the lab" onRetry={() => void detail.reload()} />;
  }

  const { lab, seats, jobs, events, allowedActions, portalUrl } = data;
  const activeSeats = seats.filter((seat) => seat.status !== 'deleted');
  const readySeats = activeSeats.filter((seat) => seat.status === 'ready').length;
  const refresh = () => void detail.reload();

  return (
    <div className={styles.page}>
      <PageHeader
        back={{ to: '/', label: 'Labs' }}
        title={lab.name}
        badge={<StateBadge state={lab.state} />}
        subtitle={
          <>
            {lab.template?.title ?? lab.templateId} v{lab.templateVersion} · {lab.region} · {lab.vmSize}
          </>
        }
        actions={
          <Button as="a" href={portalUrl} target="_blank" rel="noopener noreferrer" icon={<OpenRegular />}>
            Student portal
          </Button>
        }
      />

      <ErrorBar error={detail.error} title="Could not refresh the lab" />
      {lab.lastError && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>Last error</MessageBarTitle>
            {lab.lastError}
          </MessageBarBody>
        </MessageBar>
      )}

      <Section aria-label="Lab summary">
        <dl className={styles.facts}>
          <div className={styles.fact}>
            <dt className={styles.term}>Seats ready</dt>
            <dd className={styles.value}>
              {readySeats} / {activeSeats.length}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.term}>Next window</dt>
            <dd className={styles.value}>
              <NextWindowText schedule={lab.schedule} />
            </dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.term}>Estimated cost to date</dt>
            <dd className={styles.value}>{lab.costs ? formatCurrency(lab.costs.estimateToDate, lab.costs.currency) : '—'}</dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.term}>Created</dt>
            <dd className={styles.value}>
              <span title={formatDateTime(lab.createdAt)}>{formatRelativeTime(lab.createdAt)}</span> by {lab.createdBy}
            </dd>
          </div>
          <div className={styles.fact}>
            <dt className={styles.term}>Student portal</dt>
            <dd className={styles.value}>
              <Link href={portalUrl} target="_blank" rel="noopener noreferrer">
                {portalUrl}
              </Link>
            </dd>
          </div>
        </dl>
        <LifecycleToolbar
          labId={lab.id}
          labName={lab.name}
          allowedActions={allowedActions}
          onActionStarted={() => {
            setPollMs(FAST_POLL_MS);
            refresh();
          }}
        />
        <Caption1 className={styles.muted}>
          <UpdatedAt at={detail.updatedAt} /> · refreshes every {pollMs / 1000} seconds
        </Caption1>
      </Section>

      <JobProgress jobs={jobs} />

      <div className={styles.tabs}>
        <TabList
          className={styles.tabList}
          selectedValue={tab}
          onTabSelect={(_, selection) => setSearchParams({ tab: String(selection.value) }, { replace: true })}
          aria-label="Lab details"
        >
          {TABS.map((name) => (
            <Tab key={name} value={name}>
              {TAB_LABELS[name]}
            </Tab>
          ))}
        </TabList>
        <Section aria-label={TAB_LABELS[tab]}>
          {tab === 'seats' && <SeatsTab lab={lab} seats={seats} portalUrl={portalUrl} onChanged={refresh} />}
          {tab === 'schedule' && <ScheduleTab lab={lab} onSaved={refresh} />}
          {tab === 'costs' && <CostsTab labId={lab.id} seats={seats} />}
          {tab === 'activity' && <ActivityTab events={events} seats={seats} />}
        </Section>
      </div>
    </div>
  );
}
