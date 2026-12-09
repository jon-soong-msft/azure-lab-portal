import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import {
  Body1,
  Button,
  Caption1,
  Input,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwiseRegular,
  ArrowDownloadRegular,
  ArrowResetRegular,
  CopyRegular,
  EyeRegular,
  KeyResetRegular,
  LinkRegular,
  MoreHorizontalRegular,
  PasswordRegular,
  PeopleRegular,
  PlayRegular,
  PlugConnectedRegular,
  PlugDisconnectedRegular,
  PrintRegular,
  StopRegular,
} from '@fluentui/react-icons';
import { api, errorMessage } from '../../api/client';
import type { Lab, Seat, SeatActivity } from '../../api/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { CopyButton } from '../../components/CopyButton';
import { EmptyState } from '../../components/Feedback';
import { TableScroll } from '../../components/Section';
import { PowerStateBadge, SeatStatusBadge } from '../../components/StateBadge';
import { useNotify } from '../../hooks/useNotify';
import { copyText } from '../../utils/clipboard';
import { formatDateTime, formatRelativeTime, slugify } from '../../utils/format';
import { PrintCards } from './PrintCards';
import { TapDialog } from './TapDialog';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  toolbar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: tokens.spacingHorizontalS },
  count: { marginLeft: 'auto', color: tokens.colorNeutralForeground2 },
  code: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase300,
    fontWeight: tokens.fontWeightSemibold,
    letterSpacing: '0.03em',
    whiteSpace: 'nowrap',
  },
  inline: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalXXS, whiteSpace: 'nowrap' },
  stack: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', paddingBlock: tokens.spacingVerticalXS, whiteSpace: 'nowrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  ready: { color: tokens.colorStatusSuccessForeground1 },
  error: { color: tokens.colorStatusDangerForeground1, maxWidth: '220px', overflowWrap: 'anywhere' },
  label: { minWidth: '140px' },
  nowrap: { whiteSpace: 'nowrap' },
});

type SeatWithActivity = Seat & { activity?: SeatActivity };
type SeatAction = 'restartVm' | 'startVm' | 'stopVm' | 'rotateCode' | 'reissueTap' | 'reset';

const SEAT_ACTIONS: { action: SeatAction; label: string; icon: ReactElement; done: string }[] = [
  { action: 'restartVm', label: 'Restart VM', icon: <ArrowClockwiseRegular />, done: 'Restart requested' },
  { action: 'startVm', label: 'Start VM', icon: <PlayRegular />, done: 'Start requested' },
  { action: 'stopVm', label: 'Stop VM', icon: <StopRegular />, done: 'Stop requested' },
  { action: 'rotateCode', label: 'Rotate activation code', icon: <KeyResetRegular />, done: 'New activation code issued' },
  { action: 'reissueTap', label: 'Re-issue TAP', icon: <PasswordRegular />, done: 'New Temporary Access Pass issued' },
  { action: 'reset', label: 'Reset seat', icon: <ArrowResetRegular />, done: 'Seat reset started' },
];

/** `<portalUrl>/#code=<activationCode>`; the code stays in the fragment so it is never sent to a server. */
export function inviteLink(portalUrl: string, accessCode: string): string {
  return `${portalUrl.replace(/\/+$/, '')}/#code=${encodeURIComponent(accessCode)}`;
}

function LabelCell({ seat, onSave }: { seat: Seat; onSave: (label: string) => Promise<void> }) {
  const styles = useStyles();
  const [value, setValue] = useState(seat.label);
  const [saving, setSaving] = useState(false);
  const editing = useRef(false);
  const cancelled = useRef(false);

  useEffect(() => {
    if (!editing.current) setValue(seat.label);
  }, [seat.label]);

  const commit = async () => {
    const label = value.trim();
    if (label === seat.label) {
      setValue(seat.label);
      return;
    }
    setSaving(true);
    try {
      await onSave(label);
    } catch {
      setValue(seat.label);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Input
      className={styles.label}
      size="small"
      value={value}
      placeholder="Add a label"
      aria-label={`Label for ${seat.name}`}
      contentAfter={saving ? <Spinner size="extra-tiny" aria-label="Saving" /> : undefined}
      onChange={(_, data) => setValue(data.value)}
      onFocus={() => {
        editing.current = true;
      }}
      onBlur={() => {
        editing.current = false;
        if (cancelled.current) {
          cancelled.current = false;
          return;
        }
        void commit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          cancelled.current = true;
          setValue(seat.label);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function TapCell({ seat, onReveal }: { seat: Seat; onReveal: () => void }) {
  const styles = useStyles();
  const expiresAt = seat.entra?.tapExpiresAt;
  if (!expiresAt) return <span className={styles.muted}>Not issued</span>;
  const expired = new Date(expiresAt).getTime() <= Date.now();
  return (
    <div className={styles.stack}>
      <span className={styles.nowrap}>{expired ? `Expired ${formatRelativeTime(expiresAt)}` : `Expires ${formatRelativeTime(expiresAt)}`}</span>
      <Caption1 wrap={false} className={styles.muted}>{formatDateTime(expiresAt)}</Caption1>
      {!expired && (
        <Button size="small" appearance="subtle" icon={<EyeRegular />} aria-label={`Reveal TAP for ${seat.name}`} onClick={onReveal}>
          Reveal
        </Button>
      )}
    </div>
  );
}

function VmCell({ seat }: { seat: Seat }) {
  const styles = useStyles();
  if (!seat.vm) return <span className={styles.muted}>Not created</span>;
  return (
    <div className={styles.stack}>
      <PowerStateBadge powerState={seat.vm.powerState} />
      {seat.vm.rdpReady ? (
        <Caption1 wrap={false} className={mergeClasses(styles.inline, styles.ready)}>
          <PlugConnectedRegular aria-hidden="true" />
          RDP ready
        </Caption1>
      ) : (
        <Caption1 wrap={false} className={mergeClasses(styles.inline, styles.muted)}>
          <PlugDisconnectedRegular aria-hidden="true" />
          RDP not ready
        </Caption1>
      )}
    </div>
  );
}

function SeatActionsMenu({ seat, busy, onAction }: { seat: Seat; busy: boolean; onAction: (action: SeatAction) => void }) {
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Button
          appearance="subtle"
          icon={busy ? <Spinner size="tiny" aria-hidden="true" /> : <MoreHorizontalRegular />}
          aria-label={`Actions for ${seat.name}`}
          disabled={busy}
        />
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {SEAT_ACTIONS.map(({ action, label, icon }) => (
            <MenuItem key={action} icon={icon} onClick={() => onAction(action)}>
              {label}
            </MenuItem>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

function checkProgress(seat: SeatWithActivity, checkIds: string[]): string {
  if (checkIds.length === 0) return '—';
  const results = seat.activity?.checks ?? {};
  const passed = checkIds.filter((id) => results[id]?.passed).length;
  return `${passed}/${checkIds.length}`;
}

export interface SeatsTabProps {
  lab: Lab;
  seats: SeatWithActivity[];
  portalUrl: string;
  /** Reload the lab after a change. */
  onChanged: () => void;
}

export function SeatsTab({ lab, seats, portalUrl, onChanged }: SeatsTabProps) {
  const styles = useStyles();
  const notify = useNotify();
  const [busySeat, setBusySeat] = useState<string | null>(null);
  const [resetSeat, setResetSeat] = useState<Seat | null>(null);
  const [revealSeat, setRevealSeat] = useState<Seat | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printJob, setPrintJob] = useState(0);
  const [downloading, setDownloading] = useState(false);

  const visible = seats.filter((seat) => seat.status !== 'deleted').sort((a, b) => a.number - b.number);
  const checkIds = Object.keys(lab.template?.checks ?? {});
  const linkFor = (seat: Seat) => inviteLink(portalUrl, seat.accessCode);
  const labPath = `/api/labs/${encodeURIComponent(lab.id)}`;

  useEffect(() => {
    if (printJob === 0) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    window.print();
    return () => window.removeEventListener('afterprint', done);
  }, [printJob]);

  const saveLabel = async (seat: Seat, label: string) => {
    try {
      await api.patch<Seat>(`${labPath}/seats/${encodeURIComponent(seat.id)}`, { label });
      notify.success(`Label saved for ${seat.name}`);
      onChanged();
    } catch (error) {
      notify.error(`Could not save the label for ${seat.name}`, errorMessage(error));
      throw error;
    }
  };

  const runSeatAction = async (seat: Seat, action: SeatAction) => {
    const meta = SEAT_ACTIONS.find((a) => a.action === action);
    setBusySeat(seat.id);
    try {
      await api.post(`${labPath}/seats/${encodeURIComponent(seat.id)}/actions/${action}`);
      notify.success(`${meta?.done ?? 'Done'} for ${seat.name}`);
      setResetSeat(null);
      onChanged();
    } catch (error) {
      notify.error(`${meta?.label ?? action} failed for ${seat.name}`, errorMessage(error));
    } finally {
      setBusySeat(null);
    }
  };

  const onSeatAction = (seat: Seat, action: SeatAction) => {
    if (action === 'reset') setResetSeat(seat);
    else void runSeatAction(seat, action);
  };

  const copyAllCodes = async () => {
    const lines = visible.map((seat) => [seat.name, seat.label, seat.accessCode, linkFor(seat)].join('\t'));
    try {
      await copyText(lines.join('\n'));
      notify.success(`Copied ${visible.length} activation code${visible.length === 1 ? '' : 's'}`, 'Seat, label, code and invite link, separated by tabs.');
    } catch (error) {
      notify.error('Could not copy', errorMessage(error));
    }
  };

  const downloadRoster = async () => {
    setDownloading(true);
    try {
      await api.download(`${labPath}/roster.csv`, `${slugify(lab.name)}-roster.csv`);
    } catch (error) {
      notify.error('Could not download the roster', errorMessage(error));
    } finally {
      setDownloading(false);
    }
  };

  const printCards = () => {
    setPrinting(true);
    setPrintJob((n) => n + 1);
  };

  if (visible.length === 0) {
    return <EmptyState icon={<PeopleRegular />} title="No seats">Seats appear here as soon as the lab is created.</EmptyState>;
  }

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <Button icon={<CopyRegular />} onClick={() => void copyAllCodes()}>
          Copy all codes
        </Button>
        <Button icon={downloading ? <Spinner size="tiny" aria-hidden="true" /> : <ArrowDownloadRegular />} disabled={downloading} onClick={() => void downloadRoster()}>
          Download roster (CSV)
        </Button>
        <Button icon={<PrintRegular />} onClick={printCards}>
          Print cards
        </Button>
        <Body1 className={styles.count}>
          {visible.length} seat{visible.length === 1 ? '' : 's'}
        </Body1>
      </div>

      <TableScroll plain>
        <Table aria-label="Seats" size="small">
          <TableHeader>
            <TableRow>
              <TableHeaderCell>Seat</TableHeaderCell>
              <TableHeaderCell>Label</TableHeaderCell>
              <TableHeaderCell>Activation code</TableHeaderCell>
              <TableHeaderCell>Invite link</TableHeaderCell>
              <TableHeaderCell>Lab account</TableHeaderCell>
              <TableHeaderCell>TAP</TableHeaderCell>
              <TableHeaderCell>VM</TableHeaderCell>
              <TableHeaderCell>Last seen</TableHeaderCell>
              <TableHeaderCell>Checks</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell>
                <span className={styles.muted}>Actions</span>
              </TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((seat) => (
              <TableRow key={seat.id} data-seat={seat.name}>
                <TableCell className={styles.nowrap}>
                  <strong>{seat.name}</strong>
                </TableCell>
                <TableCell>
                  <LabelCell seat={seat} onSave={(label) => saveLabel(seat, label)} />
                </TableCell>
                <TableCell>
                  <span className={styles.inline}>
                    <span className={styles.code}>{seat.accessCode}</span>
                    <CopyButton
                      text={seat.accessCode}
                      label={`Copy activation code for ${seat.name}`}
                      copiedMessage={`Activation code for ${seat.name} copied`}
                    />
                  </span>
                </TableCell>
                <TableCell>
                  <CopyButton
                    text={linkFor(seat)}
                    label={`Copy invite link for ${seat.name}`}
                    copiedMessage={`Invite link for ${seat.name} copied`}
                    icon={<LinkRegular />}
                  />
                </TableCell>
                <TableCell className={styles.nowrap}>{seat.entra?.upn ?? <span className={styles.muted}>Not assigned</span>}</TableCell>
                <TableCell>
                  <TapCell seat={seat} onReveal={() => setRevealSeat(seat)} />
                </TableCell>
                <TableCell>
                  <VmCell seat={seat} />
                </TableCell>
                <TableCell className={styles.nowrap}>
                  {seat.activity?.lastSeenAt ? (
                    <span title={formatDateTime(seat.activity.lastSeenAt)}>{formatRelativeTime(seat.activity.lastSeenAt)}</span>
                  ) : (
                    <span className={styles.muted}>Never</span>
                  )}
                </TableCell>
                <TableCell className={styles.nowrap}>{checkProgress(seat, checkIds)}</TableCell>
                <TableCell>
                  <div className={styles.stack}>
                    <SeatStatusBadge status={seat.status} />
                    {seat.lastError && <Caption1 className={styles.error}>{seat.lastError}</Caption1>}
                  </div>
                </TableCell>
                <TableCell>
                  <SeatActionsMenu seat={seat} busy={busySeat === seat.id} onAction={(action) => onSeatAction(seat, action)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableScroll>

      <ConfirmDialog
        open={resetSeat !== null}
        title={`Reset ${resetSeat?.name ?? 'seat'}?`}
        confirmLabel="Reset seat"
        danger
        busy={resetSeat !== null && busySeat === resetSeat.id}
        onConfirm={() => resetSeat && void runSeatAction(resetSeat, 'reset')}
        onCancel={() => setResetSeat(null)}
      >
        <Body1>
          The seat gets a new VM, a new activation code and a new Temporary Access Pass. The attendee's work on the VM is lost and you need to
          share the new code.
        </Body1>
      </ConfirmDialog>

      <TapDialog labId={lab.id} seat={revealSeat} onClose={() => setRevealSeat(null)} />

      {printing && <PrintCards labName={lab.name} portalUrl={portalUrl} seats={visible} inviteLink={linkFor} />}
    </div>
  );
}
