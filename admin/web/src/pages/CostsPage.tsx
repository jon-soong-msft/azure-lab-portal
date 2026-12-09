import {
  Caption1,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Title3,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import type { CostsOverview } from '../api/types';
import { AppLink } from '../components/AppLink';
import { ErrorBar } from '../components/ErrorBar';
import { Loading } from '../components/Feedback';
import { PageHeader } from '../components/PageHeader';
import { Section, TableScroll } from '../components/Section';
import { StateBadge } from '../components/StateBadge';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatCurrency, formatDateTime, formatRelativeTime } from '../utils/format';

const useStyles = makeStyles({
  stack: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL },
  figures: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: tokens.spacingHorizontalL,
  },
  figure: { display: 'flex', flexDirection: 'column', gap: '2px' },
  muted: { color: tokens.colorNeutralForeground3 },
  amount: { textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  amountHeader: { justifyContent: 'flex-end' },
  nowrap: { whiteSpace: 'nowrap' },
  strong: { fontWeight: tokens.fontWeightSemibold },
  platformRow: { backgroundColor: tokens.colorNeutralBackground2 },
});

function sum(values: (number | undefined)[]): number | undefined {
  const present = values.filter((value): value is number => typeof value === 'number');
  return present.length ? present.reduce((total, value) => total + value, 0) : undefined;
}

function AsOf({ value }: { value?: string }) {
  if (!value) return <>—</>;
  return <span title={formatDateTime(value)}>{formatRelativeTime(value)}</span>;
}

/** Estimated and actual costs per lab, plus the shared platform. */
export function CostsPage() {
  const styles = useStyles();
  useDocumentTitle('Costs');
  const { data, error, loading, reload } = useApi<CostsOverview>('/api/costs', { pollMs: 60_000 });

  const labsEstimate = data ? data.labs.reduce((total, lab) => total + lab.estimateToDate, 0) : 0;
  const labsActual = data ? sum(data.labs.map((lab) => lab.actualTotal)) : undefined;
  const totalActual = data ? sum([labsActual, data.platform.actualMonthToDate]) : undefined;
  const money = (amount: number | undefined) => formatCurrency(amount, data?.currency);

  return (
    <div className={styles.stack}>
      <PageHeader title="Costs" subtitle="Estimated (retail prices) and actual (Cost Management) costs of labs and the shared platform." />
      <ErrorBar error={error} title="Could not load costs" onRetry={() => void reload()} />
      {loading && !data ? (
        <Loading label="Loading costs…" />
      ) : data ? (
        <>
          <Section aria-label="Totals">
            <div className={styles.figures}>
              <div className={styles.figure}>
                <Caption1 className={styles.muted}>Labs, estimate to date</Caption1>
                <Title3>{money(labsEstimate)}</Title3>
              </div>
              <div className={styles.figure}>
                <Caption1 className={styles.muted}>Labs, actual</Caption1>
                <Title3>{money(labsActual)}</Title3>
              </div>
              <div className={styles.figure}>
                <Caption1 className={styles.muted}>Platform, estimate per day</Caption1>
                <Title3>{money(data.platform.estimatePerDay)}</Title3>
              </div>
              <div className={styles.figure}>
                <Caption1 className={styles.muted}>Platform, actual month to date</Caption1>
                <Title3>{money(data.platform.actualMonthToDate)}</Title3>
              </div>
            </div>
          </Section>

          <TableScroll>
            <Table aria-label="Costs per lab">
              <TableHeader>
                <TableRow>
                  <TableHeaderCell>Lab</TableHeaderCell>
                  <TableHeaderCell>State</TableHeaderCell>
                  <TableHeaderCell button={{ className: styles.amountHeader }}>Estimate to date</TableHeaderCell>
                  <TableHeaderCell button={{ className: styles.amountHeader }}>Actual</TableHeaderCell>
                  <TableHeaderCell>As of</TableHeaderCell>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.labs.map((lab) => (
                  <TableRow key={lab.labId}>
                    <TableCell>
                      <AppLink to={`/labs/${encodeURIComponent(lab.labId)}`}>{lab.name}</AppLink>
                    </TableCell>
                    <TableCell>
                      <StateBadge state={lab.state} />
                    </TableCell>
                    <TableCell className={styles.amount}>{money(lab.estimateToDate)}</TableCell>
                    <TableCell className={styles.amount}>{money(lab.actualTotal)}</TableCell>
                    <TableCell className={styles.nowrap}>
                      <AsOf value={lab.asOf} />
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow className={styles.platformRow}>
                  <TableCell>Platform (shared)</TableCell>
                  <TableCell>
                    <span className={styles.muted}>—</span>
                  </TableCell>
                  <TableCell className={styles.amount}>{money(data.platform.estimatePerDay)} / day</TableCell>
                  <TableCell className={styles.amount}>{money(data.platform.actualMonthToDate)} month to date</TableCell>
                  <TableCell className={styles.nowrap}>
                    <AsOf value={data.platform.asOf} />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className={styles.strong}>Total</TableCell>
                  <TableCell />
                  <TableCell className={mergeClasses(styles.amount, styles.strong)}>{money(labsEstimate)}</TableCell>
                  <TableCell className={mergeClasses(styles.amount, styles.strong)}>{money(totalActual)}</TableCell>
                  <TableCell />
                </TableRow>
              </TableBody>
            </Table>
          </TableScroll>
          <Caption1 className={styles.muted}>
            Estimates use Azure retail prices. Actual costs come from Cost Management and can lag by 8–24 hours. The total actual includes the
            platform's month-to-date cost.
          </Caption1>
        </>
      ) : null}
    </div>
  );
}
