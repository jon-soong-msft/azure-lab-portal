import { useNavigate } from 'react-router-dom';
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { AddRegular, DocumentTextRegular } from '@fluentui/react-icons';
import type { TemplateVersion } from '../api/types';
import { AppLink } from '../components/AppLink';
import { ErrorBar } from '../components/ErrorBar';
import { EmptyState, Loading } from '../components/Feedback';
import { PageHeader } from '../components/PageHeader';
import { TableScroll } from '../components/Section';
import { useApi } from '../hooks/useApi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatDateTime, formatHours, formatRelativeTime } from '../utils/format';
import { modelNames, osLabel } from '../utils/labels';

const useStyles = makeStyles({
  stack: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  row: { cursor: 'pointer' },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  nowrap: { whiteSpace: 'nowrap' },
});

export function TemplatesPage() {
  const styles = useStyles();
  const navigate = useNavigate();
  useDocumentTitle('Templates');
  const { data: templates, error, loading, reload } = useApi<TemplateVersion[]>('/api/templates');
  const open = (templateId: string) => navigate(`/templates/${encodeURIComponent(templateId)}`);

  const newTemplate = (
    <Button appearance="primary" icon={<AddRegular />} onClick={() => navigate('/templates/new')}>
      New template
    </Button>
  );

  return (
    <div className={styles.stack}>
      <PageHeader
        title="Templates"
        subtitle="Instructions, checks, running hours and the environment every lab is created from."
        actions={newTemplate}
      />
      <ErrorBar error={error} title="Could not load templates" onRetry={() => void reload()} />
      {loading && !templates ? (
        <Loading label="Loading templates…" />
      ) : templates && templates.length === 0 ? (
        <EmptyState icon={<DocumentTextRegular />} title="No templates yet" action={newTemplate}>
          A template describes the lab: instructions, checks, the attendee VM and the Foundry model deployments.
        </EmptyState>
      ) : templates ? (
        <TableScroll>
          <Table aria-label="Templates">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Title</TableHeaderCell>
                <TableHeaderCell>Template ID</TableHeaderCell>
                <TableHeaderCell>Latest version</TableHeaderCell>
                <TableHeaderCell>OS</TableHeaderCell>
                <TableHeaderCell>VM size</TableHeaderCell>
                <TableHeaderCell>Models</TableHeaderCell>
                <TableHeaderCell>Running hours</TableHeaderCell>
                <TableHeaderCell>Created</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {templates.map((template) => (
                <TableRow
                  key={template.templateId}
                  className={styles.row}
                  onClick={(event) => {
                    // Let the title link handle its own clicks (including Ctrl/middle click).
                    if (!(event.target as HTMLElement).closest('a')) open(template.templateId);
                  }}
                >
                  <TableCell>
                    <AppLink to={`/templates/${encodeURIComponent(template.templateId)}`}>{template.title}</AppLink>
                  </TableCell>
                  <TableCell>
                    <span className={styles.mono}>{template.templateId}</span>
                  </TableCell>
                  <TableCell>v{template.version}</TableCell>
                  <TableCell className={styles.nowrap}>{osLabel(template.environment?.os)}</TableCell>
                  <TableCell className={styles.nowrap}>{template.environment?.vmSize}</TableCell>
                  <TableCell>{modelNames(template.environment?.foundry?.models)}</TableCell>
                  <TableCell className={styles.nowrap}>{formatHours(template.durationMinutes)}</TableCell>
                  <TableCell className={styles.nowrap}>
                    <span title={`${formatDateTime(template.createdAt)} by ${template.createdBy}`}>{formatRelativeTime(template.createdAt)}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      ) : null}
    </div>
  );
}
