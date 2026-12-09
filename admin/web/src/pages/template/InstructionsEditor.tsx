import { Caption1, Field, MessageBar, MessageBarBody, Text, Textarea, makeStyles, tokens } from '@fluentui/react-components';
import type { ModelDeployment } from '../../api/types';
import { InstructionsPreview } from './InstructionsPreview';
import { PLACEHOLDERS, referencedCheckIds } from './instructions';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  split: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
    gap: tokens.spacingHorizontalL,
    alignItems: 'start',
    '@media (max-width: 1100px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
  editor: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    lineHeight: tokens.lineHeightBase300,
    minHeight: '480px',
  },
  previewColumn: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalXS, minWidth: 0 },
  placeholders: { color: tokens.colorNeutralForeground2 },
  code: { fontFamily: tokens.fontFamilyMonospace },
});

export interface InstructionsEditorProps {
  value: string;
  onChange: (value: string) => void;
  models: ModelDeployment[];
  checkIds: string[];
  readOnly?: boolean;
}

/** Markdown on the left, the attendee preview on the right (stacked on narrow screens). */
export function InstructionsEditor({ value, onChange, models, checkIds, readOnly }: InstructionsEditorProps) {
  const styles = useStyles();
  const unknownChecks = referencedCheckIds(value).filter((id) => !checkIds.includes(id));
  return (
    <div className={styles.root}>
      <Caption1 className={styles.placeholders}>
        Placeholders:{' '}
        {PLACEHOLDERS.map((name, index) => (
          <span key={name}>
            {index > 0 && ', '}
            <code className={styles.code}>{`{{${name}}}`}</code>
          </span>
        ))}
      </Caption1>
      {unknownChecks.length > 0 && (
        <MessageBar intent="warning">
          <MessageBarBody>
            The instructions reference check IDs that are not defined below: {unknownChecks.join(', ')}.
          </MessageBarBody>
        </MessageBar>
      )}
      <div className={styles.split}>
        <Field
          label="Markdown"
          hint="A line containing only --- starts a new page. ```type blocks get a Type button; ```check blocks hold a check ID."
        >
          <Textarea
            value={value}
            readOnly={readOnly}
            resize="vertical"
            rows={28}
            textarea={{ className: styles.editor, spellCheck: false }}
            onChange={(_, data) => onChange(data.value)}
          />
        </Field>
        <div className={styles.previewColumn}>
          <Text weight="semibold">Preview</Text>
          <InstructionsPreview markdown={value} models={models} checkIds={checkIds} />
        </div>
      </div>
    </div>
  );
}
