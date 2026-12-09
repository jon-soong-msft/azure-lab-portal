import {
  Body1,
  Button,
  Caption1,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  SpinButton,
  Subtitle2,
  Switch,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { AddRegular, DeleteRegular } from '@fluentui/react-icons';
import { formatDateTime, formatHours } from '../utils/format';
import { clamp, spinValue } from '../utils/numbers';
import { browserTimeZone, followingWindow, totalScheduledHours } from '../utils/schedule';
import type { ScheduleDraft, ScheduleErrors, WindowDraft } from '../utils/schedule';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL },
  section: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  window: {
    margin: 0,
    padding: tokens.spacingHorizontalM,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalS,
    minWidth: 0,
  },
  legend: { padding: `0 ${tokens.spacingHorizontalXS}`, fontWeight: tokens.fontWeightSemibold },
  windowRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: tokens.spacingHorizontalM },
  dateField: { flex: '1 1 220px', minWidth: '200px' },
  remove: { alignSelf: 'flex-end', marginBottom: '2px' },
  progress: { color: tokens.colorNeutralForeground3 },
  switches: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalXS },
  narrow: { maxWidth: '320px' },
  total: { color: tokens.colorNeutralForeground2 },
});

export interface ScheduleEditorProps {
  value: ScheduleDraft;
  onChange: (next: ScheduleDraft) => void;
  errors?: ScheduleErrors;
  /** Length of a newly added window when there is no previous window to copy. */
  defaultDurationMinutes: number;
  disabled?: boolean;
}

function WindowProgress({ window }: { window: WindowDraft }) {
  const styles = useStyles();
  const original = window.original;
  if (!original || (!original.warmedAt && !original.openedAt && !original.closedAt)) return null;
  const parts = [
    original.warmedAt && `Warmed up ${formatDateTime(original.warmedAt)}`,
    original.openedAt && `Opened ${formatDateTime(original.openedAt)}`,
    original.closedAt && `Closed ${formatDateTime(original.closedAt)}`,
  ].filter(Boolean);
  return <Caption1 className={styles.progress}>{parts.join(' · ')}</Caption1>;
}

/** Edits scheduled running hours (windows + automation), or switches the lab to on-demand. */
export function ScheduleEditor({ value, onChange, errors, defaultDurationMinutes, disabled }: ScheduleEditorProps) {
  const styles = useStyles();
  const update = (patch: Partial<ScheduleDraft>) => onChange({ ...value, ...patch });
  const updateWindow = (key: string, patch: Partial<WindowDraft>) =>
    update({ windows: value.windows.map((window) => (window.key === key ? { ...window, ...patch } : window)) });

  return (
    <div className={styles.root}>
      <Switch
        label="Use scheduled running hours"
        checked={value.enabled}
        disabled={disabled}
        onChange={(_, data) => update({ enabled: data.checked })}
      />

      {!value.enabled ? (
        <MessageBar intent="info">
          <MessageBarBody>On demand: the lab only runs when you warm it up, open it and close it from the lab page.</MessageBarBody>
        </MessageBar>
      ) : (
        <>
          <div className={styles.section}>
            <Subtitle2 as="h3">Running windows</Subtitle2>
            {errors?.general && (
              <MessageBar intent="error">
                <MessageBarBody>{errors.general}</MessageBarBody>
              </MessageBar>
            )}
            {value.windows.map((window, index) => {
              const error = errors?.windows[window.key];
              return (
                <fieldset key={window.key} className={styles.window}>
                  <legend className={styles.legend}>Window {index + 1}</legend>
                  <div className={styles.windowRow}>
                    <Field label="Start" required className={styles.dateField}>
                      <Input
                        type="datetime-local"
                        value={window.start}
                        disabled={disabled}
                        onChange={(_, data) => updateWindow(window.key, { start: data.value })}
                      />
                    </Field>
                    <Field label="End" required className={styles.dateField} validationMessage={error} validationState={error ? 'error' : 'none'}>
                      <Input
                        type="datetime-local"
                        value={window.end}
                        disabled={disabled}
                        onChange={(_, data) => updateWindow(window.key, { end: data.value })}
                      />
                    </Field>
                    <Button
                      className={styles.remove}
                      appearance="subtle"
                      icon={<DeleteRegular />}
                      aria-label={`Remove window ${index + 1}`}
                      disabled={disabled}
                      onClick={() => update({ windows: value.windows.filter((w) => w.key !== window.key) })}
                    />
                  </div>
                  <WindowProgress window={window} />
                </fieldset>
              );
            })}
            <div>
              <Button
                icon={<AddRegular />}
                disabled={disabled}
                onClick={() => update({ windows: [...value.windows, followingWindow(value.windows, defaultDurationMinutes)] })}
              >
                Add window
              </Button>
            </div>
            <Body1 className={styles.total}>Total running time: {formatHours(totalScheduledHours(value) * 60)}</Body1>
          </div>

          <div className={styles.section}>
            <Subtitle2 as="h3">Automation</Subtitle2>
            <Field
              label="Warm-up lead time (minutes)"
              hint="VMs start and Temporary Access Passes are issued this long before each window."
              className={styles.narrow}
              validationMessage={errors?.warmupMinutes}
              validationState={errors?.warmupMinutes ? 'error' : 'none'}
            >
              <SpinButton
                min={0}
                max={240}
                step={5}
                value={value.warmupMinutes}
                disabled={disabled}
                onChange={(_, data) => {
                  const minutes = spinValue(data);
                  if (minutes !== null) update({ warmupMinutes: clamp(Math.round(minutes), 0, 240) });
                }}
              />
            </Field>
            <div className={styles.switches}>
              <Switch
                label="Warm up automatically before each window"
                checked={value.autoWarmup}
                disabled={disabled}
                onChange={(_, data) => update({ autoWarmup: data.checked })}
              />
              <Switch
                label="Open automatically when a window starts"
                checked={value.autoOpen}
                disabled={disabled}
                onChange={(_, data) => update({ autoOpen: data.checked })}
              />
              <Switch
                label="Close automatically when a window ends"
                checked={value.autoClose}
                disabled={disabled}
                onChange={(_, data) => update({ autoClose: data.checked })}
              />
            </div>
            <Field
              label="Time zone"
              hint={
                value.timeZone === browserTimeZone()
                  ? 'Windows are entered and shown in this time zone.'
                  : `The lab's time zone. Windows are entered and shown in your browser's time zone (${browserTimeZone()}).`
              }
              className={styles.narrow}
            >
              <Input value={value.timeZone} readOnly />
            </Field>
          </div>
        </>
      )}
    </div>
  );
}
