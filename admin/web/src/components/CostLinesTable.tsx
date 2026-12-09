import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import type { CostLine } from '../api/types';
import { formatCurrency } from '../utils/format';
import { TableScroll } from './Section';

const useStyles = makeStyles({
  amount: { textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
  amountHeader: { justifyContent: 'flex-end' },
  total: { fontWeight: tokens.fontWeightSemibold },
});

export interface CostLinesTableProps {
  lines: CostLine[];
  total: number;
  currency: string;
  'aria-label': string;
  totalLabel?: string;
}

/** Cost lines (label, amount) with a total row. */
export function CostLinesTable({ lines, total, currency, totalLabel = 'Total', ...rest }: CostLinesTableProps) {
  const styles = useStyles();
  return (
    <TableScroll plain>
      <Table size="small" aria-label={rest['aria-label']}>
        <TableHeader>
          <TableRow>
            <TableHeaderCell>Item</TableHeaderCell>
            <TableHeaderCell button={{ className: styles.amountHeader }}>Amount</TableHeaderCell>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line, index) => (
            <TableRow key={`${line.category}-${line.label}-${index}`}>
              <TableCell>{line.label}</TableCell>
              <TableCell className={styles.amount}>{formatCurrency(line.amount, currency)}</TableCell>
            </TableRow>
          ))}
          <TableRow>
            <TableCell className={styles.total}>{totalLabel}</TableCell>
            <TableCell className={mergeClasses(styles.amount, styles.total)}>{formatCurrency(total, currency)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </TableScroll>
  );
}
