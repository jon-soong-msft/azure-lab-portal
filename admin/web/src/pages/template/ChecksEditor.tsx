import { Body1, Button, Field, Input, makeStyles, tokens } from '@fluentui/react-components';
import { AddRegular, DeleteRegular } from '@fluentui/react-icons';
import { newCheckRow } from './templateForm';
import type { CheckRow, TemplateErrors } from './templateForm';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  muted: { color: tokens.colorNeutralForeground2 },
  check: {
    margin: 0,
    padding: tokens.spacingHorizontalM,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    minWidth: 0,
  },
  legend: { padding: `0 ${tokens.spacingHorizontalXS}`, fontWeight: tokens.fontWeightSemibold },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: tokens.spacingHorizontalM,
    alignItems: 'start',
  },
  remove: { marginTop: tokens.spacingVerticalS },
});

export interface ChecksEditorProps {
  checks: CheckRow[];
  onChange: (checks: CheckRow[]) => void;
  errors: TemplateErrors;
  readOnly?: boolean;
}

/** "Check my work" definitions; instructions reference them with ```check blocks. */
export function ChecksEditor({ checks, onChange, errors, readOnly }: ChecksEditorProps) {
  const styles = useStyles();
  const update = (key: string, patch: Partial<CheckRow>) => onChange(checks.map((check) => (check.key === key ? { ...check, ...patch } : check)));

  return (
    <div className={styles.root}>
      {checks.length === 0 && (
        <Body1 className={styles.muted}>No checks yet. Add one, then reference its ID from a ```check block in the instructions.</Body1>
      )}
      {checks.map((check, index) => {
        const idError = errors[`check.${check.key}.id`];
        return (
          <fieldset key={check.key} className={styles.check}>
            <legend className={styles.legend}>{check.id.trim() || `Check ${index + 1}`}</legend>
            <div className={styles.grid}>
              <Field label="Check ID" required validationMessage={idError} validationState={idError ? 'error' : 'none'}>
                <Input value={check.id} readOnly={readOnly} onChange={(_, data) => update(check.key, { id: data.value })} />
              </Field>
              <Field label="Type">
                <Input value="foundry-prompt-agent" readOnly />
              </Field>
              <Field label="Agent name" hint="The prompt agent that must exist.">
                <Input value={check.agentName} readOnly={readOnly} onChange={(_, data) => update(check.key, { agentName: data.value })} />
              </Field>
              <Field label="Instructions contain" hint="Optional text the agent's instructions must include.">
                <Input
                  value={check.instructionsContain}
                  readOnly={readOnly}
                  onChange={(_, data) => update(check.key, { instructionsContain: data.value })}
                />
              </Field>
              <Field label="Success message">
                <Input value={check.successMessage} readOnly={readOnly} onChange={(_, data) => update(check.key, { successMessage: data.value })} />
              </Field>
            </div>
            {!readOnly && (
              <Button
                className={styles.remove}
                appearance="subtle"
                icon={<DeleteRegular />}
                aria-label={`Remove check ${check.id.trim() || index + 1}`}
                onClick={() => onChange(checks.filter((c) => c.key !== check.key))}
              >
                Remove check
              </Button>
            )}
          </fieldset>
        );
      })}
      {!readOnly && (
        <div>
          <Button icon={<AddRegular />} onClick={() => onChange([...checks, newCheckRow()])}>
            Add check
          </Button>
        </div>
      )}
    </div>
  );
}
