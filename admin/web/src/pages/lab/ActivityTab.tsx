import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, makeStyles, tokens } from '@fluentui/react-components';
import { HistoryRegular } from '@fluentui/react-icons';
import type { LabEvent, Seat } from '../../api/types';
import { EmptyState } from '../../components/Feedback';
import { TableScroll } from '../../components/Section';
import { formatDateTime, formatRelativeTime } from '../../utils/format';

const useStyles = makeStyles({
  nowrap: { whiteSpace: 'nowrap' },
  type: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, whiteSpace: 'nowrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  message: { minWidth: '240px', overflowWrap: 'anywhere' },
});

export interface ActivityTabProps {
  events: LabEvent[];
  seats: Seat[];
}

/** The lab's audit trail, newest first. */
export function ActivityTab({ events, seats }: ActivityTabProps) {
  const styles = useStyles();
  if (events.length === 0) {
    return (
      <EmptyState icon={<HistoryRegular />} title="No activity yet">
        Lifecycle actions, seat changes and TAP reveals are recorded here.
      </EmptyState>
    );
  }
  const seatNames = new Map(seats.map((seat) => [seat.id, seat.name]));
  const sorted = [...events].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  return (
    <TableScroll plain>
      <Table size="small" aria-label="Activity">
        <TableHeader>
          <TableRow>
            <TableHeaderCell>Time</TableHeaderCell>
            <TableHeaderCell>Actor</TableHeaderCell>
            <TableHeaderCell>Type</TableHeaderCell>
            <TableHeaderCell>Seat</TableHeaderCell>
            <TableHeaderCell>Message</TableHeaderCell>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((event) => (
            <TableRow key={event.id}>
              <TableCell className={styles.nowrap}>
                <span title={formatDateTime(event.at)}>{formatRelativeTime(event.at)}</span>
              </TableCell>
              <TableCell className={styles.nowrap}>{event.actor}</TableCell>
              <TableCell>
                <span className={styles.type}>{event.type}</span>
              </TableCell>
              <TableCell className={styles.nowrap}>
                {event.seatId ? seatNames.get(event.seatId) ?? event.seatId : <span className={styles.muted}>—</span>}
              </TableCell>
              <TableCell className={styles.message}>{event.message}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroll>
  );
}
