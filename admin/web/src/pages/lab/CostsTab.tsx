import { useState } from 'react';
import {
  Body1,
  Button,
  Caption1,
  MessageBar,
  MessageBarBody,
  Spinner,
  Subtitle2,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Title3,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { ArrowClockwiseRegular } from '@fluentui/react-icons';
import { api, errorMessage } from '../../api/client';
import type { LabCostSummary, Seat } from '../../api/types';
import { CostLinesTable } from '../../components/CostLinesTable';
import { ErrorBar } from '../../components/ErrorBar';
import { Loading } from '../../components/Feedback';
import { TableScroll } from '../../components/Section';
import { useApi } from '../../hooks/useApi';
import { useNotify } from '../../hooks/useNotify';
import { formatCurrency, formatDateTime, formatRelativeTime } from '../../utils/format';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: tokens.spacingHorizontalM },
  figures: { display: 'flex', flexWrap: 'wrap', gap: tokens.spacingHorizontalXXL },
  figure: { display: 'flex', flexDirection: 'column', gap: '2px' },
  muted: { color: tokens.colorNeutralForeground3 },
  columns: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
    gap: tokens.spacingHorizontalXL,
    alignItems: 'start',
  },
  column: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS, minWidth: 0 },
  amount: { textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  amountHeader: { justifyContent: 'flex-end' },
});

function BreakdownTable({ title, rows, currency }: { title: string; rows: [string, number][]; currency: string }) {
  const styles = useStyles();
  return (
    <div className={styles.column}>
      <Subtitle2 as="h3">{title}</Subtitle2>
      {rows.length === 0 ? (
        <Body1 className={styles.muted}>No data.</Body1>
      ) : (
        <TableScroll plain>
          <Table size="small" aria-label={title}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell button={{ className: styles.amountHeader }}>Actual</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(([name, amount]) => (
                <TableRow key={name}>
                  <TableCell>{name}</TableCell>
                  <TableCell className={styles.amount}>{formatCurrency(amount, currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      )}
    </div>
  );
}

export interface CostsTabProps {
  labId: string;
  seats: Seat[];
}

/** Estimate to date (retail prices) and actual costs from Cost Management. */
export function CostsTab({ labId, seats }: CostsTabProps) {
  const styles = useStyles();
  const notify = useNotify();
  const path = `/api/labs/${encodeURIComponent(labId)}/costs`;
  const costs = useApi<LabCostSummary>(path);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      costs.setData(await api.get<LabCostSummary>(`${path}?refresh=true`));
      notify.success('Costs refreshed');
    } catch (error) {
      notify.error('Could not refresh costs', errorMessage(error));
    } finally {
      setRefreshing(false);
    }
  };

  const seatName = (key: string) => seats.find((seat) => seat.id === key || seat.name === key)?.name ?? key;
  const data = costs.data;
  const byDescending = (entries: [string, number][]) => [...entries].sort((a, b) => b[1] - a[1]);

  return (
    <div className={styles.root}>
      <div className={styles.header}>
        <Caption1 className={styles.muted}>
          Estimates use Azure retail prices. Actual costs come from Cost Management and can lag by 8–24 hours.
        </Caption1>
        <Button
          icon={refreshing ? <Spinner size="tiny" aria-hidden="true" /> : <ArrowClockwiseRegular />}
          disabled={refreshing || costs.loading}
          onClick={() => void refresh()}
        >
          Refresh
        </Button>
      </div>
      <ErrorBar error={costs.error} title="Could not load costs" onRetry={() => void costs.reload()} />
      {costs.loading && !data ? (
        <Loading label="Loading costs…" />
      ) : data ? (
        <>
          <div className={styles.figures}>
            <div className={styles.figure}>
              <Caption1 className={styles.muted}>Estimate to date</Caption1>
              <Title3>{formatCurrency(data.estimateToDate, data.currency)}</Title3>
            </div>
            <div className={styles.figure}>
              <Caption1 className={styles.muted}>Actual</Caption1>
              <Title3>{data.actual ? formatCurrency(data.actual.total, data.currency) : '—'}</Title3>
              {data.actual && (
                <Caption1 className={styles.muted} title={formatDateTime(data.actual.asOf)}>
                  As of {formatRelativeTime(data.actual.asOf)}
                </Caption1>
              )}
            </div>
          </div>

          <div className={styles.column}>
            <Subtitle2 as="h3">Estimate to date</Subtitle2>
            <CostLinesTable aria-label="Estimate to date" lines={data.estimateLines} total={data.estimateToDate} currency={data.currency} />
            <Caption1 className={styles.muted}>Updated {formatRelativeTime(data.updatedAt)}</Caption1>
          </div>

          {data.actual ? (
            <div className={styles.columns}>
              <BreakdownTable title="Actual by service" rows={byDescending(Object.entries(data.actual.byService))} currency={data.currency} />
              <BreakdownTable
                title="Actual by seat"
                rows={byDescending(Object.entries(data.actual.bySeat)).map(([key, amount]) => [seatName(key), amount] as [string, number])}
                currency={data.currency}
              />
            </div>
          ) : (
            <MessageBar intent="info">
              <MessageBarBody>No actual costs yet. Cost Management data usually appears 8–24 hours after resources start running.</MessageBarBody>
            </MessageBar>
          )}
        </>
      ) : null}
    </div>
  );
}
