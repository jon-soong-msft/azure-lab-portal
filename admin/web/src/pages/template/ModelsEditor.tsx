import {
  Button,
  Caption1,
  Field,
  Input,
  Select,
  SpinButton,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { AddRegular, DeleteRegular } from '@fluentui/react-icons';
import type { ModelKind, ModelSku } from '../../api/types';
import { TableScroll } from '../../components/Section';
import { spinValue } from '../../utils/numbers';
import { MAX_MODELS, MODEL_KINDS, MODEL_SKUS, newModelRow } from './templateForm';
import type { ModelRow, TemplateErrors } from './templateForm';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  note: { color: tokens.colorNeutralForeground2 },
  wide: { minWidth: '170px' },
  medium: { minWidth: '120px' },
  narrow: { minWidth: '96px' },
  cell: { verticalAlign: 'top', paddingTop: tokens.spacingVerticalXS, paddingBottom: tokens.spacingVerticalXS },
  error: { color: tokens.colorStatusDangerForeground1 },
});

export interface ModelsEditorProps {
  models: ModelRow[];
  onChange: (models: ModelRow[]) => void;
  /** Validation errors to show (empty until the user tries to save). */
  errors: TemplateErrors;
  readOnly?: boolean;
}

/** Foundry model deployments: one row per deployment, shared by every attendee in a lab. */
export function ModelsEditor({ models, onChange, errors, readOnly }: ModelsEditorProps) {
  const styles = useStyles();
  const update = (key: string, patch: Partial<ModelRow>) => onChange(models.map((model) => (model.key === key ? { ...model, ...patch } : model)));
  const fieldProps = (key: string, field: string) => {
    const message = errors[`model.${key}.${field}`];
    return message ? { validationMessage: message, validationState: 'error' as const } : {};
  };

  return (
    <div className={styles.root}>
      <Caption1 className={styles.note}>
        Deployments are created once per lab on its Foundry resource and shared by every attendee's project.
      </Caption1>
      {errors.models && <Caption1 className={styles.error}>{errors.models}</Caption1>}
      {models.length > 0 && (
        <TableScroll plain>
          <Table size="small" aria-label="Foundry model deployments">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Deployment name</TableHeaderCell>
                <TableHeaderCell>Model</TableHeaderCell>
                <TableHeaderCell>Version</TableHeaderCell>
                <TableHeaderCell>SKU</TableHeaderCell>
                <TableHeaderCell>Capacity (K TPM)</TableHeaderCell>
                <TableHeaderCell>Kind</TableHeaderCell>
                <TableHeaderCell>
                  <span className={styles.note}>Remove</span>
                </TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {models.map((model, index) => {
                const row = index + 1;
                return (
                  <TableRow key={model.key}>
                    <TableCell className={styles.cell}>
                      <Field {...fieldProps(model.key, 'deploymentName')}>
                        <Input
                          className={styles.wide}
                          value={model.deploymentName}
                          readOnly={readOnly}
                          aria-label={`Deployment name, model ${row}`}
                          onChange={(_, data) => update(model.key, { deploymentName: data.value })}
                        />
                      </Field>
                    </TableCell>
                    <TableCell className={styles.cell}>
                      <Field {...fieldProps(model.key, 'modelName')}>
                        <Input
                          className={styles.wide}
                          value={model.modelName}
                          readOnly={readOnly}
                          aria-label={`Model name, model ${row}`}
                          onChange={(_, data) => update(model.key, { modelName: data.value })}
                        />
                      </Field>
                    </TableCell>
                    <TableCell className={styles.cell}>
                      <Field {...fieldProps(model.key, 'version')}>
                        <Input
                          className={styles.medium}
                          value={model.version}
                          readOnly={readOnly}
                          aria-label={`Model version, model ${row}`}
                          onChange={(_, data) => update(model.key, { version: data.value })}
                        />
                      </Field>
                    </TableCell>
                    <TableCell className={styles.cell}>
                      <Field {...fieldProps(model.key, 'sku')}>
                        <Select
                          className={styles.medium}
                          value={model.sku}
                          disabled={readOnly}
                          aria-label={`SKU, model ${row}`}
                          onChange={(_, data) => update(model.key, { sku: data.value as ModelSku })}
                        >
                          {MODEL_SKUS.map((sku) => (
                            <option key={sku} value={sku}>
                              {sku}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </TableCell>
                    <TableCell className={styles.cell}>
                      <Field {...fieldProps(model.key, 'capacity')}>
                        <SpinButton
                          className={styles.narrow}
                          min={1}
                          max={1000}
                          value={model.capacity}
                          disabled={readOnly}
                          aria-label={`Capacity in thousands of tokens per minute, model ${row}`}
                          onChange={(_, data) => {
                            const value = spinValue(data);
                            if (value !== null) update(model.key, { capacity: Math.round(value) });
                          }}
                        />
                      </Field>
                    </TableCell>
                    <TableCell className={styles.cell}>
                      <Field {...fieldProps(model.key, 'kind')}>
                        <Select
                          className={styles.narrow}
                          value={model.kind}
                          disabled={readOnly}
                          aria-label={`Kind, model ${row}`}
                          onChange={(_, data) => update(model.key, { kind: data.value as ModelKind })}
                        >
                          {MODEL_KINDS.map((kind) => (
                            <option key={kind} value={kind}>
                              {kind}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </TableCell>
                    <TableCell className={styles.cell}>
                      <Button
                        appearance="subtle"
                        icon={<DeleteRegular />}
                        disabled={readOnly}
                        aria-label={`Remove model ${row}${model.deploymentName ? ` (${model.deploymentName})` : ''}`}
                        onClick={() => onChange(models.filter((m) => m.key !== model.key))}
                      />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableScroll>
      )}
      {!readOnly && (
        <div>
          <Button icon={<AddRegular />} disabled={models.length >= MAX_MODELS} onClick={() => onChange([...models, newModelRow()])}>
            Add model
          </Button>
        </div>
      )}
    </div>
  );
}
