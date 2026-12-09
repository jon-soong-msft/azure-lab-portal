import { useState } from 'react';
import type { ReactElement } from 'react';
import { Body1, Field, SpinButton, Spinner, Toolbar, ToolbarButton, makeStyles } from '@fluentui/react-components';
import {
  ArrowResetRegular,
  DeleteRegular,
  LockClosedRegular,
  LockOpenRegular,
  PersonAddRegular,
  PlayRegular,
  WeatherSunnyRegular,
} from '@fluentui/react-icons';
import { api, errorMessage } from '../../api/client';
import type { Job, LabAction } from '../../api/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useNotify } from '../../hooks/useNotify';
import { clamp, spinValue } from '../../utils/numbers';

const useStyles = makeStyles({
  toolbar: { flexWrap: 'wrap', padding: 0 },
  narrow: { maxWidth: '200px' },
});

const ACTIONS: { action: LabAction; label: string; icon: ReactElement; started: string }[] = [
  { action: 'provision', label: 'Provision', icon: <PlayRegular />, started: 'Provisioning started' },
  { action: 'warmup', label: 'Warm up', icon: <WeatherSunnyRegular />, started: 'Warm-up started' },
  { action: 'open', label: 'Open', icon: <LockOpenRegular />, started: 'Opening the lab' },
  { action: 'close', label: 'Close', icon: <LockClosedRegular />, started: 'Closing the lab' },
  { action: 'reset', label: 'Reset all', icon: <ArrowResetRegular />, started: 'Resetting every seat' },
  { action: 'addSeats', label: 'Add seats', icon: <PersonAddRegular />, started: 'Adding seats' },
  { action: 'delete', label: 'Delete', icon: <DeleteRegular />, started: 'Deleting the lab' },
];

const NEEDS_DIALOG: LabAction[] = ['close', 'reset', 'delete', 'addSeats'];

export interface LifecycleToolbarProps {
  labId: string;
  labName: string;
  allowedActions: LabAction[];
  /** Called after the API accepted an action (202 Job). */
  onActionStarted?: (action: LabAction, job: Job) => void;
}

/** Provision / Warm up / Open / Close / Reset all / Add seats / Delete, each enabled only when allowed. */
export function LifecycleToolbar({ labId, labName, allowedActions, onActionStarted }: LifecycleToolbarProps) {
  const styles = useStyles();
  const notify = useNotify();
  const [dialog, setDialog] = useState<LabAction | null>(null);
  const [busy, setBusy] = useState<LabAction | null>(null);
  const [count, setCount] = useState(1);

  const run = async (action: LabAction) => {
    const meta = ACTIONS.find((a) => a.action === action);
    setBusy(action);
    try {
      const job = await api.post<Job>(
        `/api/labs/${encodeURIComponent(labId)}/actions/${action}`,
        action === 'addSeats' ? { count } : {},
      );
      setDialog(null);
      notify.success(meta?.started ?? 'Action started');
      onActionStarted?.(action, job);
    } catch (error) {
      notify.error(`Could not ${(meta?.label ?? action).toLowerCase()}`, errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const start = (action: LabAction) => {
    if (NEEDS_DIALOG.includes(action)) {
      if (action === 'addSeats') setCount(1);
      setDialog(action);
    } else {
      void run(action);
    }
  };

  const dialogProps = (action: LabAction) => ({
    open: dialog === action,
    busy: busy === action,
    onConfirm: () => void run(action),
    onCancel: () => setDialog(null),
  });

  return (
    <>
      <Toolbar aria-label="Lab lifecycle actions" className={styles.toolbar}>
        {ACTIONS.map(({ action, label, icon }) => (
          <ToolbarButton
            key={action}
            icon={busy === action && !NEEDS_DIALOG.includes(action) ? <Spinner size="tiny" aria-hidden="true" /> : icon}
            disabled={!allowedActions.includes(action) || busy !== null}
            onClick={() => start(action)}
          >
            {label}
          </ToolbarButton>
        ))}
      </Toolbar>

      <ConfirmDialog {...dialogProps('close')} title="Close the lab?" confirmLabel="Close lab">
        <Body1>
          Activation codes stop working, attendee sessions end, Entra sessions are revoked, Temporary Access Passes are deleted and VMs
          are deallocated.
        </Body1>
      </ConfirmDialog>

      <ConfirmDialog {...dialogProps('reset')} title="Reset every seat?" confirmLabel="Reset all seats" danger>
        <Body1>
          Every seat gets a new VM, a new activation code and a new Temporary Access Pass. Work on the attendees' VMs is lost and you
          need to share the new codes.
        </Body1>
      </ConfirmDialog>

      <ConfirmDialog {...dialogProps('delete')} title={`Delete ${labName}?`} confirmLabel="Delete lab" confirmText={labName} danger>
        <Body1>This removes the lab's Azure resources (VMs, Foundry resource and projects) and its lab accounts. It can't be undone.</Body1>
      </ConfirmDialog>

      <ConfirmDialog {...dialogProps('addSeats')} title="Add seats" confirmLabel="Add seats">
        <Body1>New seats get their own VM, lab account, Foundry project and activation code.</Body1>
        <Field label="Number of seats to add" required className={styles.narrow}>
          <SpinButton
            min={1}
            max={50}
            value={count}
            onChange={(_, data) => {
              const value = spinValue(data);
              if (value !== null) setCount(clamp(Math.round(value), 1, 50));
            }}
          />
        </Field>
      </ConfirmDialog>
    </>
  );
}
