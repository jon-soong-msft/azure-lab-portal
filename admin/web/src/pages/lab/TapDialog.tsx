import { useEffect, useState } from 'react';
import {
  Body1,
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { api } from '../../api/client';
import type { Seat, TapReveal } from '../../api/types';
import { CopyButton } from '../../components/CopyButton';
import { ErrorBar } from '../../components/ErrorBar';
import { formatDateTime, formatRelativeTime } from '../../utils/format';

const useStyles = makeStyles({
  content: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  tapRow: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, flexWrap: 'wrap' },
  tap: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase500,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.04em',
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    backgroundColor: tokens.colorNeutralBackground3,
    borderRadius: tokens.borderRadiusMedium,
    overflowWrap: 'anywhere',
  },
  muted: { color: tokens.colorNeutralForeground2 },
});

export interface TapDialogProps {
  labId: string;
  /** The seat whose TAP to reveal; null closes the dialog. */
  seat: Seat | null;
  onClose: () => void;
}

/** Reveals a seat's Temporary Access Pass (an audited API call) with a copy button. */
export function TapDialog({ labId, seat, onClose }: TapDialogProps) {
  const styles = useStyles();
  // Keyed by seat so a previous seat's TAP is never shown while the next one loads.
  const [result, setResult] = useState<{ seatId: string; tap?: TapReveal; error?: unknown }>();

  useEffect(() => {
    if (!seat) {
      setResult(undefined);
      return;
    }
    let active = true;
    api
      .get<TapReveal>(`/api/labs/${encodeURIComponent(labId)}/seats/${encodeURIComponent(seat.id)}/tap`)
      .then((tap) => active && setResult({ seatId: seat.id, tap }))
      .catch((error: unknown) => active && setResult({ seatId: seat.id, error }));
    return () => {
      active = false;
    };
  }, [labId, seat]);

  const current = seat && result?.seatId === seat.id ? result : undefined;
  const tap = current?.tap;
  const error = current?.error;

  return (
    <Dialog open={seat !== null} onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Temporary Access Pass{seat ? ` for ${seat.name}` : ''}</DialogTitle>
          <DialogContent className={styles.content}>
            {seat?.entra?.upn && <Body1>Lab account: {seat.entra.upn}</Body1>}
            {!tap && !error && <Spinner size="small" label="Loading the TAP…" />}
            <ErrorBar error={error} title="Could not reveal the TAP" />
            {tap && (
              <>
                <div className={styles.tapRow}>
                  <span className={styles.tap} data-testid="tap-value">
                    {tap.tap}
                  </span>
                  <CopyButton text={tap.tap} label="Copy TAP" copiedMessage="TAP copied" appearance="secondary" size="medium">
                    Copy
                  </CopyButton>
                </div>
                <Body1>
                  Expires {formatRelativeTime(tap.expiresAt)} ({formatDateTime(tap.expiresAt)}).
                </Body1>
              </>
            )}
            <Caption1 className={styles.muted}>Every reveal is recorded in the lab's activity log.</Caption1>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>
              Close
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
