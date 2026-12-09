import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Body1,
  Button,
  Caption1,
  Dropdown,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  Option,
  SpinButton,
  Spinner,
  Subtitle2,
  Switch,
  makeStyles,
  mergeClasses,
  tokens,
} from '@fluentui/react-components';
import { ArrowLeftRegular, ArrowRightRegular, CheckmarkRegular } from '@fluentui/react-icons';
import { api } from '../api/client';
import type { CostEstimate, CreateLabRequest, LabDetail, PreflightResult, TemplateVersion } from '../api/types';
import { AppLink } from '../components/AppLink';
import { CostLinesTable } from '../components/CostLinesTable';
import { ErrorBar } from '../components/ErrorBar';
import { Loading } from '../components/Feedback';
import { PageHeader } from '../components/PageHeader';
import { PreflightList } from '../components/PreflightList';
import { ScheduleEditor } from '../components/ScheduleEditor';
import { Section } from '../components/Section';
import { TemplateSummary } from '../components/TemplateSummary';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useNotify } from '../hooks/useNotify';
import { formatHours } from '../utils/format';
import { VM_SIZE_PATTERN } from '../utils/labels';
import { clamp, spinValue } from '../utils/numbers';
import { defaultScheduleDraft, draftToSchedule, hasScheduleErrors, totalScheduledHours, validateSchedule } from '../utils/schedule';
import type { ScheduleDraft } from '../utils/schedule';

const useStyles = makeStyles({
  page: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL, maxWidth: '960px' },
  steps: { display: 'flex', flexWrap: 'wrap', gap: tokens.spacingHorizontalS, listStyle: 'none', margin: 0, padding: 0 },
  step: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalM}`,
    borderRadius: tokens.borderRadiusCircular,
    color: tokens.colorNeutralForeground2,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
  },
  stepCurrent: {
    color: tokens.colorNeutralForegroundOnBrand,
    backgroundColor: tokens.colorBrandBackground,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorBrandBackground}`,
    fontWeight: tokens.fontWeightSemibold,
  },
  stepDone: { color: tokens.colorBrandForeground1, border: `${tokens.strokeWidthThin} solid ${tokens.colorBrandStroke2}` },
  stepNumber: { fontVariantNumeric: 'tabular-nums' },
  form: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalL },
  narrow: { maxWidth: '320px' },
  option: { display: 'flex', flexDirection: 'column', paddingBlock: '2px' },
  muted: { color: tokens.colorNeutralForeground3 },
  footer: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: tokens.spacingHorizontalM },
  footerActions: { display: 'flex', gap: tokens.spacingHorizontalS, flexWrap: 'wrap' },
  summary: {
    display: 'grid',
    gridTemplateColumns: 'max-content 1fr',
    columnGap: tokens.spacingHorizontalL,
    rowGap: tokens.spacingVerticalXS,
    margin: 0,
  },
  term: { color: tokens.colorNeutralForeground2, fontWeight: tokens.fontWeightSemibold },
  value: { margin: 0, overflowWrap: 'anywhere' },
  assumptions: { margin: 0, paddingLeft: tokens.spacingHorizontalXL, color: tokens.colorNeutralForeground2 },
  options: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalXS },
});

const STEPS = ['Details', 'Schedule', 'Review'] as const;

interface Plan {
  loading: boolean;
  preflight?: PreflightResult;
  preflightError?: unknown;
  estimate?: CostEstimate;
  estimateError?: unknown;
}

interface DetailsErrors {
  template?: string;
  name?: string;
  seats?: string;
  vmSize?: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function NewLabPage() {
  const styles = useStyles();
  const navigate = useNavigate();
  const notify = useNotify();
  useDocumentTitle('New lab');
  const templates = useApi<TemplateVersion[]>('/api/templates');

  const [step, setStep] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [templateId, setTemplateId] = useState('');
  const [name, setName] = useState('');
  const [seats, setSeats] = useState(10);
  const [vmSize, setVmSize] = useState('');
  const [schedule, setSchedule] = useState<ScheduleDraft | null>(null);
  const [scheduleFor, setScheduleFor] = useState<string>();
  const [scheduleTouched, setScheduleTouched] = useState(false);
  const [provisionNow, setProvisionNow] = useState(true);
  const [keepWarm, setKeepWarm] = useState(false);
  const [plan, setPlan] = useState<Plan>({ loading: false });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<unknown>();

  const template = templates.data?.find((t) => t.templateId === templateId);
  const vmOverride = vmSize.trim();

  const detailsErrors = useMemo<DetailsErrors>(() => {
    const errors: DetailsErrors = {};
    if (!template) errors.template = 'Select a template.';
    if (!name.trim()) errors.name = 'Enter a name for the lab.';
    else if (name.trim().length > 120) errors.name = 'Use at most 120 characters.';
    if (!Number.isInteger(seats) || seats < 1 || seats > 100) errors.seats = 'Use 1–100 seats.';
    if (vmOverride && !VM_SIZE_PATTERN.test(vmOverride)) errors.vmSize = 'Use an Azure VM size such as Standard_D2as_v7.';
    return errors;
  }, [template, name, seats, vmOverride]);

  const scheduleErrors = useMemo(() => (schedule ? validateSchedule(schedule) : undefined), [schedule]);
  const hours = template ? (schedule?.enabled ? totalScheduledHours(schedule) : template.durationMinutes / 60) : 0;

  // Preflight and estimate for the review step; re-run whenever the inputs change.
  const planKey = step === 2 && template ? JSON.stringify([template.templateId, template.version, seats, vmOverride, round2(hours)]) : null;
  useEffect(() => {
    if (!planKey || !template) return;
    let active = true;
    const body = {
      templateId: template.templateId,
      templateVersion: template.version,
      seatCount: seats,
      ...(vmOverride ? { vmSize: vmOverride } : {}),
    };
    setPlan({ loading: true });
    void Promise.allSettled([
      api.post<PreflightResult>('/api/preflight', body),
      api.post<CostEstimate>('/api/estimate', { ...body, hours: round2(hours) }),
    ]).then(([preflight, estimate]) => {
      if (!active) return;
      setPlan({
        loading: false,
        preflight: preflight.status === 'fulfilled' ? preflight.value : undefined,
        preflightError: preflight.status === 'rejected' ? preflight.reason : undefined,
        estimate: estimate.status === 'fulfilled' ? estimate.value : undefined,
        estimateError: estimate.status === 'rejected' ? estimate.reason : undefined,
      });
    });
    return () => {
      active = false;
    };
    // planKey captures every input of the request.
  }, [planKey]);

  const goTo = (next: number) => {
    setShowErrors(false);
    setStep(next);
    window.scrollTo?.({ top: 0 });
  };

  const next = () => {
    if (step === 0) {
      if (Object.keys(detailsErrors).length || !template) {
        setShowErrors(true);
        return;
      }
      // Default schedule: one window from the next full hour, for the template's running hours.
      if (!schedule || (!scheduleTouched && scheduleFor !== template.templateId)) {
        setSchedule(defaultScheduleDraft(template.durationMinutes));
        setScheduleFor(template.templateId);
      }
      goTo(1);
    } else if (step === 1) {
      if (!schedule || (scheduleErrors && hasScheduleErrors(scheduleErrors))) {
        setShowErrors(true);
        return;
      }
      goTo(2);
    }
  };

  const create = async () => {
    if (!template || !schedule) return;
    setCreating(true);
    setCreateError(undefined);
    try {
      const request: CreateLabRequest = {
        name: name.trim(),
        templateId: template.templateId,
        templateVersion: template.version,
        seatCount: seats,
        ...(vmOverride ? { vmSize: vmOverride } : {}),
        schedule: draftToSchedule(schedule),
        provision: provisionNow,
        warmAfterProvision: provisionNow && keepWarm,
      };
      const detail = await api.post<LabDetail>('/api/labs', request);
      notify.success('Lab created', provisionNow ? 'Provisioning has started.' : 'Provision it from the lab page when you are ready.');
      navigate(`/labs/${encodeURIComponent(detail.lab.id)}`);
    } catch (error) {
      setCreateError(error);
      setCreating(false);
    }
  };

  const fieldError = (message: string | undefined) =>
    showErrors && message ? { validationMessage: message, validationState: 'error' as const } : {};

  const renderDetails = () => {
    if (templates.loading) return <Loading label="Loading templates…" />;
    if (templates.data && templates.data.length === 0) {
      return (
        <MessageBar intent="warning">
          <MessageBarBody>
            There are no lab templates yet. <AppLink to="/templates/new">Create a template</AppLink> first.
          </MessageBarBody>
        </MessageBar>
      );
    }
    return (
      <div className={styles.form}>
        <Field label="Template" required {...fieldError(detailsErrors.template)}>
          <Dropdown
            placeholder="Select a template"
            value={template?.title ?? ''}
            selectedOptions={templateId ? [templateId] : []}
            onOptionSelect={(_, data) => setTemplateId(data.optionValue ?? '')}
          >
            {(templates.data ?? []).map((t) => (
              <Option key={t.templateId} value={t.templateId} text={t.title}>
                <span className={styles.option}>
                  <span>{t.title}</span>
                  {t.description && <Caption1 className={styles.muted}>{t.description}</Caption1>}
                </span>
              </Option>
            ))}
          </Dropdown>
        </Field>
        {template && <TemplateSummary template={template} vmSizeOverride={vmOverride || undefined} />}
        <Field label="Lab name" required hint="Shown to you and on printed activation cards." {...fieldError(detailsErrors.name)}>
          <Input value={name} maxLength={120} onChange={(_, data) => setName(data.value)} />
        </Field>
        <Field
          label="Seats"
          required
          className={styles.narrow}
          hint="One seat per attendee: a VM, a lab account and a Foundry project."
          {...fieldError(detailsErrors.seats)}
        >
          <SpinButton
            min={1}
            max={100}
            value={seats}
            onChange={(_, data) => {
              const value = spinValue(data);
              if (value !== null) setSeats(clamp(Math.round(value), 1, 100));
            }}
          />
        </Field>
        <Field
          label="VM size override"
          className={styles.narrow}
          hint="Optional. Leave empty to use the template's size and fallbacks."
          {...fieldError(detailsErrors.vmSize)}
        >
          <Input value={vmSize} placeholder={template?.environment.vmSize ?? 'Standard_D2as_v7'} onChange={(_, data) => setVmSize(data.value)} />
        </Field>
      </div>
    );
  };

  const renderSchedule = () =>
    schedule &&
    template && (
      <ScheduleEditor
        value={schedule}
        defaultDurationMinutes={template.durationMinutes}
        errors={showErrors ? scheduleErrors : undefined}
        onChange={(draft) => {
          setSchedule(draft);
          setScheduleTouched(true);
        }}
      />
    );

  const renderReview = () => {
    if (!template || !schedule) return null;
    const windows = schedule.enabled ? schedule.windows.length : 0;
    return (
      <div className={styles.form}>
        <dl className={styles.summary} aria-label="Lab summary">
          <dt className={styles.term}>Template</dt>
          <dd className={styles.value}>
            {template.title} (v{template.version})
          </dd>
          <dt className={styles.term}>Name</dt>
          <dd className={styles.value}>{name.trim()}</dd>
          <dt className={styles.term}>Seats</dt>
          <dd className={styles.value}>{seats}</dd>
          <dt className={styles.term}>Schedule</dt>
          <dd className={styles.value}>
            {schedule.enabled ? `${windows} window${windows === 1 ? '' : 's'}, ${formatHours(hours * 60)} in total` : `On demand (estimated for ${formatHours(template.durationMinutes)})`}
          </dd>
          <dt className={styles.term}>VM size</dt>
          <dd className={styles.value}>{plan.preflight?.vmSize ?? (vmOverride || template.environment.vmSize)}</dd>
        </dl>

        <Subtitle2 as="h3">Preflight checks</Subtitle2>
        {plan.loading ? (
          <Spinner size="small" label="Checking capacity and quotas…" labelPosition="after" />
        ) : (
          <>
            <ErrorBar error={plan.preflightError} title="Preflight failed" />
            {plan.preflight && (
              <>
                {plan.preflight.vmSize && vmOverride && plan.preflight.vmSize !== vmOverride && (
                  <Body1>
                    {vmOverride} is not available; {plan.preflight.vmSize} will be used instead.
                  </Body1>
                )}
                <PreflightList checks={plan.preflight.checks} />
                {!plan.preflight.ok && (
                  <MessageBar intent="error">
                    <MessageBarBody>Fix the failed checks (or change seats or VM size) before creating the lab.</MessageBarBody>
                  </MessageBar>
                )}
              </>
            )}
          </>
        )}

        <Subtitle2 as="h3">Cost estimate</Subtitle2>
        {plan.loading ? (
          <Spinner size="small" label="Estimating cost…" labelPosition="after" />
        ) : (
          <>
            <ErrorBar error={plan.estimateError} title="Could not estimate the cost" />
            {plan.estimate && (
              <>
                <CostLinesTable
                  aria-label="Cost estimate"
                  lines={plan.estimate.lines}
                  total={plan.estimate.total}
                  currency={plan.estimate.currency}
                  totalLabel={`Total for ${formatHours(hours * 60)}`}
                />
                {plan.estimate.assumptions.length > 0 && (
                  <ul className={styles.assumptions} aria-label="Assumptions">
                    {plan.estimate.assumptions.map((assumption) => (
                      <li key={assumption}>
                        <Caption1>{assumption}</Caption1>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <Caption1 className={styles.muted}>Estimates use Azure retail prices and exclude negotiated discounts and taxes.</Caption1>
          </>
        )}

        <Subtitle2 as="h3">Options</Subtitle2>
        <div className={styles.options}>
          <Switch label="Provision now" checked={provisionNow} onChange={(_, data) => setProvisionNow(data.checked)} />
          <Switch
            label="Keep VMs running after provisioning"
            checked={keepWarm}
            disabled={!provisionNow}
            onChange={(_, data) => setKeepWarm(data.checked)}
          />
        </div>
        <ErrorBar error={createError} title="Could not create the lab" />
      </div>
    );
  };

  const createDisabled = plan.loading || creating || plan.preflight?.ok === false;

  return (
    <div className={styles.page}>
      <PageHeader title="New lab" back={{ to: '/', label: 'Labs' }} />
      <ErrorBar error={templates.error} title="Could not load templates" onRetry={() => void templates.reload()} />

      <ol className={styles.steps} aria-label="Steps">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={mergeClasses(styles.step, index === step && styles.stepCurrent, index < step && styles.stepDone)}
            aria-current={index === step ? 'step' : undefined}
          >
            {index < step ? <CheckmarkRegular aria-hidden="true" /> : <span className={styles.stepNumber}>{index + 1}</span>}
            {label}
          </li>
        ))}
      </ol>

      <Section title={STEPS[step]}>
        {step === 0 && renderDetails()}
        {step === 1 && renderSchedule()}
        {step === 2 && renderReview()}
      </Section>

      <div className={styles.footer}>
        <Button appearance="subtle" onClick={() => navigate('/')}>
          Cancel
        </Button>
        <div className={styles.footerActions}>
          {step > 0 && (
            <Button icon={<ArrowLeftRegular />} onClick={() => goTo(step - 1)} disabled={creating}>
              Back
            </Button>
          )}
          {step < 2 ? (
            <Button appearance="primary" icon={<ArrowRightRegular />} iconPosition="after" onClick={next} disabled={templates.loading}>
              Next
            </Button>
          ) : (
            <Button
              appearance="primary"
              icon={creating ? <Spinner size="tiny" aria-hidden="true" /> : <CheckmarkRegular />}
              onClick={() => void create()}
              disabled={createDisabled}
            >
              Create lab
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
