import { useEffect, useMemo, useState } from 'react';
import { Button, Spinner, makeStyles, tokens } from '@fluentui/react-components';
import { SaveRegular } from '@fluentui/react-icons';
import { api } from '../../api/client';
import type { Lab } from '../../api/types';
import { ErrorBar } from '../../components/ErrorBar';
import { ScheduleEditor } from '../../components/ScheduleEditor';
import { useNotify } from '../../hooks/useNotify';
import { draftToSchedule, hasScheduleErrors, scheduleToDraft, validateSchedule } from '../../utils/schedule';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL, maxWidth: '860px' },
  actions: { display: 'flex', gap: tokens.spacingHorizontalS, flexWrap: 'wrap' },
});

export interface ScheduleTabProps {
  lab: Lab;
  onSaved: (lab: Lab) => void;
}

/** Shows and edits the lab's running hours; saving PATCHes the lab. */
export function ScheduleTab({ lab, onSaved }: ScheduleTabProps) {
  const styles = useStyles();
  const notify = useNotify();
  const durationMinutes = lab.template?.durationMinutes ?? 480;
  const [draft, setDraft] = useState(() => scheduleToDraft(lab.schedule, durationMinutes));
  const [dirty, setDirty] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>();
  const errors = useMemo(() => validateSchedule(draft), [draft]);
  const readOnly = lab.state === 'deleting' || lab.state === 'deleted';

  // Follow server-side progress (warmedAt, openedAt, …) while there are no local edits.
  const serverSchedule = JSON.stringify(lab.schedule);
  useEffect(() => {
    if (!dirty) setDraft(scheduleToDraft(lab.schedule, durationMinutes));
    // Keyed on the serialized schedule so polling with identical data keeps the form (and focus) intact.
  }, [serverSchedule]);

  const save = async () => {
    if (hasScheduleErrors(errors)) {
      setShowErrors(true);
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const updated = await api.patch<Lab>(`/api/labs/${encodeURIComponent(lab.id)}`, { schedule: draftToSchedule(draft) });
      setDirty(false);
      setShowErrors(false);
      if (updated?.schedule !== undefined) setDraft(scheduleToDraft(updated.schedule, durationMinutes));
      notify.success('Schedule saved');
      onSaved(updated);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setDraft(scheduleToDraft(lab.schedule, durationMinutes));
    setDirty(false);
    setShowErrors(false);
    setError(undefined);
  };

  return (
    <div className={styles.root}>
      <ScheduleEditor
        value={draft}
        defaultDurationMinutes={durationMinutes}
        errors={showErrors ? errors : undefined}
        disabled={readOnly || saving}
        onChange={(next) => {
          setDraft(next);
          setDirty(true);
        }}
      />
      <ErrorBar error={error} title="Could not save the schedule" />
      {!readOnly && (
        <div className={styles.actions}>
          <Button
            appearance="primary"
            icon={saving ? <Spinner size="tiny" aria-hidden="true" /> : <SaveRegular />}
            disabled={!dirty || saving}
            onClick={() => void save()}
          >
            Save schedule
          </Button>
          {dirty && (
            <Button appearance="secondary" disabled={saving} onClick={discard}>
              Discard changes
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
