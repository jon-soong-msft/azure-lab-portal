import { useNavigate } from 'react-router-dom';
import {
  Button,
  Caption1,
  Table,
  TableBody,
  TableCell,
  TableCellLayout,
  TableHeader,
  TableHeaderCell,
  TableRow,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { AddRegular, BeakerRegular } from '@fluentui/react-icons';
import type { LabListItem, LabSchedule } from '../api/types';
import { AppLink } from '../components/AppLink';
import { ErrorBar } from '../components/ErrorBar';
import { EmptyState, Loading, UpdatedAt } from '../components/Feedback';
import { PageHeader } from '../components/PageHeader';
import { TableScroll } from '../components/Section';
import { StateBadge } from '../components/StateBadge';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatCurrency, formatDateTime, formatRelativeTime, formatTime, formatWindow } from '../utils/format';
import { nextWindow } from '../utils/schedule';

const useStyles = makeStyles({
  stack: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  muted: { color: tokens.colorNeutralForeground3 },
  nowrap: { whiteSpace: 'nowrap' },
  amount: { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
});

export function NextWindowText({ schedule }: { schedule: LabSchedule | null }) {
  const styles = useStyles();
  if (!schedule) return <span className={styles.muted}>On demand</span>;
  const window = nextWindow(schedule);
  if (!window) return <span className={styles.muted}>No upcoming window</span>;
  if (window.active) return <span>Running until {formatTime(window.end)}</span>;
  return (
    <span title={formatRelativeTime(window.start)}>{formatWindow(window.start, window.end)}</span>
  );
}

export function LabsPage() {
  const styles = useStyles();
  const navigate = useNavigate();
  useDocumentTitle('Labs');
  const { data: labs, error, loading, updatedAt, reload } = useApi<LabListItem[]>('/api/labs', { pollMs: 15_000 });

  const newLab = (
    <Button appearance="primary" icon={<AddRegular />} onClick={() => navigate('/labs/new')}>
      New lab
    </Button>
  );

  return (
    <div className={styles.stack}>
      <PageHeader title="Labs" subtitle="Scheduled runs of a lab template, with one seat per attendee." actions={newLab} />
      <ErrorBar error={error} title="Could not load labs" onRetry={() => void reload()} />
      {loading && !labs ? (
        <Loading label="Loading labs…" />
      ) : labs && labs.length === 0 ? (
        <EmptyState icon={<BeakerRegular />} title="No labs yet" action={newLab}>
          Create a lab from a template to provision attendee VMs, Foundry projects and activation codes.
        </EmptyState>
      ) : labs ? (
        <>
          <TableScroll>
            <Table aria-label="Labs" size="medium">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell>Name</TableHeaderCell>
                  <TableHeaderCell>Template</TableHeaderCell>
                  <TableHeaderCell>State</TableHeaderCell>
                  <TableHeaderCell>Seats ready</TableHeaderCell>
                  <TableHeaderCell>Next window</TableHeaderCell>
                  <TableHeaderCell>Estimated cost to date</TableHeaderCell>
                  <TableHeaderCell>Created</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {labs.map((lab) => (
                  <TableRow key={lab.id}>
                    <TableCell>
                      <TableCellLayout>
                        <AppLink to={`/labs/${encodeURIComponent(lab.id)}`}>{lab.name}</AppLink>
                      </TableCellLayout>
                    </TableCell>
                    <TableCell>{lab.template?.title ?? lab.templateId}</TableCell>
                    <TableCell>
                      <StateBadge state={lab.state} />
                    </TableCell>
                    <TableCell className={styles.nowrap}>
                      {lab.seatsReady} / {lab.seatCount}
                    </TableCell>
                    <TableCell>
                      <NextWindowText schedule={lab.schedule} />
                    </TableCell>
                    <TableCell className={styles.amount}>
                      {lab.costs ? formatCurrency(lab.costs.estimateToDate, lab.costs.currency) : '—'}
                    </TableCell>
                    <TableCell className={styles.nowrap}>
                      <span title={formatDateTime(lab.createdAt)}>{formatRelativeTime(lab.createdAt)}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableScroll>
          <Caption1 className={styles.muted}>
            <UpdatedAt at={updatedAt} /> · refreshes every 15 seconds
          </Caption1>
        </>
      ) : null}
    </div>
  );
}
