import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Body1,
  Button,
  Dropdown,
  Field,
  Input,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Option,
  Radio,
  RadioGroup,
  SpinButton,
  Spinner,
  Textarea,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { ArchiveRegular, DocumentTextRegular, SaveRegular } from '@fluentui/react-icons';
import { ApiError, api, errorMessage } from '../../api/client';
import type { OsFlavor, TemplateDetail, TemplateVersion } from '../../api/types';
import { AppLink } from '../../components/AppLink';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorBar } from '../../components/ErrorBar';
import { EmptyState, Loading } from '../../components/Feedback';
import { PageHeader } from '../../components/PageHeader';
import { Section } from '../../components/Section';
import { useApi } from '../../hooks/useApi';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useNotify } from '../../hooks/useNotify';
import { formatDateTime } from '../../utils/format';
import { clamp, spinValue } from '../../utils/numbers';
import { ChecksEditor } from './ChecksEditor';
import { InstructionsEditor } from './InstructionsEditor';
import { ModelsEditor } from './ModelsEditor';
import { contentToForm, formToContent, newTemplateForm, validateTemplateForm } from './templateForm';
import type { TemplateErrors, TemplateForm } from './templateForm';

const useStyles = makeStyles({
  page: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
    gap: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalL}`,
    alignItems: 'start',
  },
  full: { gridColumn: '1 / -1' },
  versionPicker: { minWidth: '220px' },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: tokens.spacingHorizontalS, flexWrap: 'wrap' },
  details: { margin: `${tokens.spacingVerticalXS} 0 0`, paddingLeft: tokens.spacingHorizontalXL },
});

const OS_OPTIONS: { value: OsFlavor; label: string }[] = [
  { value: 'linux', label: 'Linux desktop (recommended)' },
  { value: 'win11', label: 'Windows 11' },
  { value: 'server', label: 'Windows Server' },
];

/** Turns a 400 response's `details` (zod issues or similar) into readable lines. */
function detailLines(details: unknown): string[] {
  if (!details) return [];
  if (Array.isArray(details)) {
    return details.flatMap((item): string[] => {
      if (typeof item === 'string') return [item];
      if (item && typeof item === 'object' && 'message' in item) {
        const { path, message } = item as { path?: unknown; message: unknown };
        const where = Array.isArray(path) && path.length ? `${path.join('.')}: ` : typeof path === 'string' && path ? `${path}: ` : '';
        return [`${where}${String(message)}`];
      }
      return [];
    });
  }
  if (typeof details === 'object') {
    const { fieldErrors, formErrors } = details as { fieldErrors?: Record<string, string[]>; formErrors?: string[] };
    if (fieldErrors || formErrors) {
      return [
        ...(formErrors ?? []),
        ...Object.entries(fieldErrors ?? {}).flatMap(([field, messages]) => messages.map((message) => `${field}: ${message}`)),
      ];
    }
  }
  return [];
}

export function TemplateEditorPage({ templateId }: { templateId?: string }) {
  const isNew = templateId === undefined;
  const styles = useStyles();
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useNotify();
  const templatePath = templateId === undefined ? null : `/api/templates/${encodeURIComponent(templateId)}`;
  const detail = useApi<TemplateDetail>(templatePath);

  const [form, setForm] = useState<TemplateForm | null>(() => (isNew ? newTemplateForm() : null));
  const [viewedVersion, setViewedVersion] = useState<number>();
  const [readOnly, setReadOnly] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const [savedVersion, setSavedVersion] = useState<number | undefined>(
    () => (location.state as { savedVersion?: number } | null)?.savedVersion,
  );
  const [loadingVersion, setLoadingVersion] = useState(false);
  const [versionError, setVersionError] = useState<unknown>();
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  useDocumentTitle(isNew ? 'New template' : form?.title || templateId);

  // Fill the form with the latest version once it has loaded.
  useEffect(() => {
    const latest = detail.data?.latest;
    if (!latest || form) return;
    setForm(contentToForm(latest.templateId ?? templateId ?? '', latest));
    setViewedVersion(latest.version);
  }, [detail.data, form, templateId]);

  const versions = useMemo(() => [...(detail.data?.versions ?? [])].sort((a, b) => b.version - a.version), [detail.data]);
  const latestVersion = Math.max(detail.data?.latest.version ?? 0, versions[0]?.version ?? 0, savedVersion ?? 0) || undefined;
  const errors = useMemo<TemplateErrors>(() => (form ? validateTemplateForm(form, { isNew }) : {}), [form, isNew]);
  const errorCount = Object.keys(errors).length;
  const shown: TemplateErrors = showErrors ? errors : {};
  const checkIds = useMemo(() => (form?.checks ?? []).map((check) => check.id.trim()).filter(Boolean), [form?.checks]);

  const update = (patch: Partial<TemplateForm>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
    setSavedVersion(undefined);
  };
  const fieldError = (key: string) => (shown[key] ? { validationMessage: shown[key], validationState: 'error' as const } : {});

  const loadVersion = async (version: number) => {
    if (templateId === undefined) return;
    setLoadingVersion(true);
    setVersionError(undefined);
    try {
      const latest = detail.data?.latest;
      const content =
        latest && latest.version === version
          ? latest
          : await api.get<TemplateVersion>(`/api/templates/${encodeURIComponent(templateId)}/versions/${version}`);
      setForm(contentToForm(templateId, content));
      setViewedVersion(version);
      setReadOnly(version !== latestVersion);
      setDirty(false);
      setShowErrors(false);
      setSaveError(undefined);
      setSavedVersion(undefined);
    } catch (error) {
      setVersionError(error);
    } finally {
      setLoadingVersion(false);
    }
  };

  const requestVersion = (version: number) => {
    if (version === viewedVersion && !dirty) return;
    if (dirty) setPendingVersion(version);
    else void loadVersion(version);
  };

  const save = async () => {
    if (!form || readOnly) return;
    if (errorCount > 0) {
      setShowErrors(true);
      return;
    }
    setSaving(true);
    setSaveError(undefined);
    try {
      const content = formToContent(form);
      if (isNew) {
        const id = form.templateId.trim();
        const created = await api.post<TemplateVersion>('/api/templates', { templateId: id, content });
        notify.success('Template created', `Saved as version ${created?.version ?? 1}.`);
        navigate(`/templates/${encodeURIComponent(created?.templateId ?? id)}`, {
          replace: true,
          state: { savedVersion: created?.version ?? 1 },
        });
        return;
      }
      const created = await api.post<TemplateVersion>(`/api/templates/${encodeURIComponent(templateId)}/versions`, { content });
      setSavedVersion(created.version);
      setViewedVersion(created.version);
      setDirty(false);
      setShowErrors(false);
      notify.success(`Saved version ${created.version}`);
      void detail.reload();
    } catch (error) {
      setSaveError(error);
    } finally {
      setSaving(false);
    }
  };

  const archive = async () => {
    if (templateId === undefined) return;
    setArchiving(true);
    try {
      await api.post(`/api/templates/${encodeURIComponent(templateId)}/archive`);
      notify.success('Template archived', 'Existing labs keep their copy of the template.');
      navigate('/templates');
    } catch (error) {
      notify.error('Could not archive the template', errorMessage(error));
      setArchiving(false);
      setArchiveOpen(false);
    }
  };

  if (!form) {
    if (detail.loading) return <Loading label="Loading the template…" />;
    if (detail.error instanceof ApiError && detail.error.status === 404) {
      return (
        <EmptyState icon={<DocumentTextRegular />} title="Template not found" action={<AppLink to="/templates">Back to templates</AppLink>}>
          It may have been archived.
        </EmptyState>
      );
    }
    return <ErrorBar error={detail.error} title="Could not load the template" onRetry={() => void detail.reload()} />;
  }

  const saveLabel = isNew ? 'Create template' : 'Save new version';
  const saveButton = (
    <Button
      appearance="primary"
      icon={saving ? <Spinner size="tiny" aria-hidden="true" /> : <SaveRegular />}
      disabled={saving || readOnly || loadingVersion}
      onClick={() => void save()}
    >
      {saveLabel}
    </Button>
  );
  const isWindows = form.os === 'win11' || form.os === 'server';
  const saveDetails = saveError instanceof ApiError ? detailLines(saveError.details) : [];

  return (
    <div className={styles.page}>
      <PageHeader
        back={{ to: '/templates', label: 'Templates' }}
        title={isNew ? 'New template' : form.title || templateId}
        subtitle={
          isNew
            ? 'The first save creates version 1. Every later save creates a new version; running labs keep their own copy.'
            : `${templateId} · version ${viewedVersion ?? '—'}${viewedVersion === latestVersion ? ' (latest)' : ''}`
        }
        actions={
          <>
            {!isNew && versions.length > 0 && (
              <Dropdown
                aria-label="Template version"
                className={styles.versionPicker}
                value={viewedVersion ? `Version ${viewedVersion}${viewedVersion === latestVersion ? ' (latest)' : ''}` : ''}
                selectedOptions={viewedVersion ? [String(viewedVersion)] : []}
                disabled={loadingVersion || saving}
                onOptionSelect={(_, data) => data.optionValue && requestVersion(Number(data.optionValue))}
              >
                {versions.map((version) => {
                  const text = `Version ${version.version}${version.version === latestVersion ? ' (latest)' : ''}`;
                  return (
                    <Option key={version.version} value={String(version.version)} text={text}>
                      {`${text} · ${formatDateTime(version.createdAt)} · ${version.createdBy}`}
                    </Option>
                  );
                })}
              </Dropdown>
            )}
            {!isNew && (
              <Button icon={<ArchiveRegular />} onClick={() => setArchiveOpen(true)} disabled={saving}>
                Archive
              </Button>
            )}
            {saveButton}
          </>
        }
      />

      {savedVersion !== undefined && (
        <MessageBar intent="success">
          <MessageBarBody>Saved version {savedVersion}.</MessageBarBody>
        </MessageBar>
      )}
      {readOnly && (
        <MessageBar intent="info" layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>Viewing version {viewedVersion} (read-only)</MessageBarTitle>
            Saving always creates a new version from the form. Edit this version to restore it as the latest.
          </MessageBarBody>
          <MessageBarActions>
            <Button size="small" onClick={() => setReadOnly(false)}>
              Edit as new version
            </Button>
            {latestVersion !== undefined && (
              <Button size="small" onClick={() => void loadVersion(latestVersion)}>
                Back to latest
              </Button>
            )}
          </MessageBarActions>
        </MessageBar>
      )}
      {showErrors && errorCount > 0 && (
        <MessageBar intent="error">
          <MessageBarBody>
            Fix the {errorCount} highlighted field{errorCount === 1 ? '' : 's'} before saving.
          </MessageBarBody>
        </MessageBar>
      )}
      {saveError !== undefined && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>The template was not saved</MessageBarTitle>
            {errorMessage(saveError)}
            {saveDetails.length > 0 && (
              <ul className={styles.details}>
                {saveDetails.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </MessageBarBody>
        </MessageBar>
      )}
      <ErrorBar error={versionError} title="Could not load that version" />
      {loadingVersion && <Spinner size="small" label="Loading version…" labelPosition="after" />}

      <Section title="Basics">
        <div className={styles.grid}>
          <Field
            label="Template ID"
            required={isNew}
            hint={isNew ? 'Lowercase letters, digits and hyphens. It cannot be changed later.' : 'Template IDs cannot be changed.'}
            {...fieldError('templateId')}
          >
            <Input
              value={form.templateId}
              readOnly={!isNew}
              disabled={!isNew}
              spellCheck={false}
              onChange={(_, data) => update({ templateId: data.value })}
            />
          </Field>
          <Field label="Title" required {...fieldError('title')}>
            <Input value={form.title} readOnly={readOnly} maxLength={120} onChange={(_, data) => update({ title: data.value })} />
          </Field>
          <Field label="Description" className={styles.full}>
            <Textarea
              value={form.description}
              readOnly={readOnly}
              resize="vertical"
              onChange={(_, data) => update({ description: data.value })}
            />
          </Field>
          <Field label="Running hours" hint="Default running time of labs created from this template." {...fieldError('durationHours')}>
            <SpinButton
              min={0.5}
              max={48}
              step={0.5}
              value={form.durationHours}
              disabled={readOnly}
              onChange={(_, data) => {
                const hours = spinValue(data);
                if (hours !== null) update({ durationHours: clamp(Math.round(hours * 2) / 2, 0.5, 48) });
              }}
            />
          </Field>
          <Field
            label="TAP lifetime (minutes)"
            hint="How long each attendee's Temporary Access Pass is valid (60–480)."
            {...fieldError('tapLifetimeMinutes')}
          >
            <SpinButton
              min={60}
              max={480}
              step={15}
              value={form.tapLifetimeMinutes}
              disabled={readOnly}
              onChange={(_, data) => {
                const minutes = spinValue(data);
                if (minutes !== null) update({ tapLifetimeMinutes: clamp(Math.round(minutes), 60, 480) });
              }}
            />
          </Field>
        </div>
      </Section>

      <Section title="Environment">
        <div className={styles.grid}>
          <Field label="Operating system" className={styles.full}>
            <RadioGroup
              layout="horizontal"
              value={form.os}
              disabled={readOnly}
              onChange={(_, data) => update({ os: data.value as OsFlavor })}
            >
              {OS_OPTIONS.map((option) => (
                <Radio key={option.value} value={option.value} label={option.label} />
              ))}
            </RadioGroup>
          </Field>
          {isWindows && (
            <MessageBar intent="warning" className={styles.full}>
              <MessageBarBody>Windows desktops need appropriate Windows/RDS access licensing for each attendee.</MessageBarBody>
            </MessageBar>
          )}
          <Field label="VM size" required {...fieldError('vmSize')}>
            <Input value={form.vmSize} readOnly={readOnly} spellCheck={false} onChange={(_, data) => update({ vmSize: data.value })} />
          </Field>
          <Field
            label="Fallback VM sizes"
            hint="Comma-separated; tried in order when the VM size is unavailable."
            {...fieldError('fallbackVmSizes')}
          >
            <Input
              value={form.fallbackVmSizes}
              readOnly={readOnly}
              spellCheck={false}
              onChange={(_, data) => update({ fallbackVmSizes: data.value })}
            />
          </Field>
          <Field
            label="Auto-shutdown time (HHmm)"
            hint="Daily backstop shutdown in the lab's time zone."
            required
            {...fieldError('autoShutdownTime')}
          >
            <Input
              value={form.autoShutdownTime}
              readOnly={readOnly}
              maxLength={4}
              inputMode="numeric"
              placeholder="2300"
              onChange={(_, data) => update({ autoShutdownTime: data.value })}
            />
          </Field>
        </div>
      </Section>

      <Section title="Foundry models">
        <ModelsEditor models={form.models} errors={shown} readOnly={readOnly} onChange={(models) => update({ models })} />
      </Section>

      <Section title="Checks">
        <ChecksEditor checks={form.checks} errors={shown} readOnly={readOnly} onChange={(checks) => update({ checks })} />
      </Section>

      <Section title="Instructions">
        <InstructionsEditor
          value={form.instructions}
          models={form.models}
          checkIds={checkIds}
          readOnly={readOnly}
          onChange={(instructions) => update({ instructions })}
        />
      </Section>

      <div className={styles.footer}>
        {dirty && !isNew && <Body1>You have unsaved changes.</Body1>}
        {saveButton}
      </div>

      <ConfirmDialog
        open={archiveOpen}
        title={`Archive ${form.title || templateId}?`}
        confirmLabel="Archive template"
        danger
        busy={archiving}
        onConfirm={() => void archive()}
        onCancel={() => setArchiveOpen(false)}
      >
        <Body1>The template disappears from the list and can no longer be used for new labs. Existing labs keep their own copy.</Body1>
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingVersion !== null}
        title="Discard unsaved changes?"
        confirmLabel={`Show version ${pendingVersion ?? ''}`}
        onConfirm={() => {
          const version = pendingVersion;
          setPendingVersion(null);
          if (version !== null) void loadVersion(version);
        }}
        onCancel={() => setPendingVersion(null)}
      >
        <Body1>Your changes to the form are lost when you switch versions.</Body1>
      </ConfirmDialog>
    </div>
  );
}
