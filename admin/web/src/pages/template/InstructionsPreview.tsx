import { useMemo, useState } from 'react';
import { Button, Caption1, Tab, TabList, makeStyles, tokens } from '@fluentui/react-components';
import { ChevronLeftRegular, ChevronRightRegular } from '@fluentui/react-icons';
import type { ModelDeployment } from '../../api/types';
import { applyPlaceholders, pageTitle, renderInstructionsPage, samplePlaceholders, splitPages } from './instructions';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS, minWidth: 0 },
  pager: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, flexWrap: 'wrap' },
  pageLabel: { color: tokens.colorNeutralForeground2, minWidth: '90px', textAlign: 'center' },
  tabs: { flexWrap: 'wrap' },
  content: {
    boxSizing: 'border-box',
    minHeight: '420px',
    maxHeight: '70vh',
    overflowY: 'auto',
    padding: `${tokens.spacingVerticalM} ${tokens.spacingHorizontalL}`,
    backgroundColor: tokens.colorNeutralBackground1,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    fontSize: tokens.fontSizeBase300,
    lineHeight: tokens.lineHeightBase300,
    overflowWrap: 'anywhere',
    '& h1': { fontSize: tokens.fontSizeBase600, lineHeight: tokens.lineHeightBase600, marginTop: 0 },
    '& h2': { fontSize: tokens.fontSizeBase500, lineHeight: tokens.lineHeightBase500 },
    '& code': { fontFamily: tokens.fontFamilyMonospace, fontSize: '0.92em' },
    '& pre': {
      fontFamily: tokens.fontFamilyMonospace,
      padding: tokens.spacingHorizontalS,
      backgroundColor: tokens.colorNeutralBackground3,
      borderRadius: tokens.borderRadiusMedium,
      overflowX: 'auto',
    },
    '& blockquote': {
      margin: `${tokens.spacingVerticalS} 0`,
      padding: `0 ${tokens.spacingHorizontalM}`,
      borderLeft: `${tokens.strokeWidthThickest} solid ${tokens.colorNeutralStroke1}`,
      color: tokens.colorNeutralForeground2,
    },
    '& img': { maxWidth: '100%' },
    '& a': { color: tokens.colorBrandForegroundLink },
    '& table': { borderCollapse: 'collapse' },
    '& th': { border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`, padding: tokens.spacingHorizontalXS },
    '& td': { border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`, padding: tokens.spacingHorizontalXS },
    '& .lab-type-block': {
      display: 'flex',
      alignItems: 'flex-start',
      gap: tokens.spacingHorizontalS,
      margin: `${tokens.spacingVerticalS} 0`,
      padding: tokens.spacingHorizontalS,
      backgroundColor: tokens.colorNeutralBackground3,
      borderRadius: tokens.borderRadiusMedium,
    },
    '& .lab-type-block pre': {
      flexGrow: 1,
      margin: 0,
      padding: 0,
      backgroundColor: 'transparent',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
    },
    '& .lab-type-block button': {
      flexShrink: 0,
      padding: `2px ${tokens.spacingHorizontalM}`,
      fontFamily: tokens.fontFamilyBase,
      fontSize: tokens.fontSizeBase200,
      color: tokens.colorNeutralForegroundDisabled,
      backgroundColor: tokens.colorNeutralBackgroundDisabled,
      border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStrokeDisabled}`,
      borderRadius: tokens.borderRadiusMedium,
      cursor: 'not-allowed',
    },
    '& .lab-check-block': {
      margin: `${tokens.spacingVerticalS} 0`,
      padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
      border: `${tokens.strokeWidthThin} dashed ${tokens.colorNeutralStroke1}`,
      borderRadius: tokens.borderRadiusMedium,
    },
    '& .lab-check-unknown': {
      color: tokens.colorStatusDangerForeground1,
      backgroundColor: tokens.colorStatusDangerBackground1,
      border: `${tokens.strokeWidthThin} dashed ${tokens.colorStatusDangerBorder2}`,
    },
    '& .lab-check-warning': { fontWeight: tokens.fontWeightSemibold },
  },
});

export interface InstructionsPreviewProps {
  markdown: string;
  models: ModelDeployment[];
  /** Known check IDs; ```check blocks with other IDs are flagged. */
  checkIds: string[];
}

/** The attendee's view of the instructions, page by page, with sample placeholder values. */
export function InstructionsPreview({ markdown, models, checkIds }: InstructionsPreviewProps) {
  const styles = useStyles();
  const pages = useMemo(() => splitPages(applyPlaceholders(markdown, samplePlaceholders(models))), [markdown, models]);
  const [requestedPage, setPage] = useState(0);
  const page = Math.min(requestedPage, pages.length - 1);
  const html = useMemo(() => renderInstructionsPage(pages[page] ?? '', checkIds), [pages, page, checkIds]);

  return (
    <div className={styles.root}>
      <div className={styles.pager}>
        <Button
          size="small"
          icon={<ChevronLeftRegular />}
          aria-label="Previous page"
          disabled={page === 0}
          onClick={() => setPage(page - 1)}
        />
        <Caption1 className={styles.pageLabel} aria-live="polite">
          Page {page + 1} of {pages.length}
        </Caption1>
        <Button
          size="small"
          icon={<ChevronRightRegular />}
          aria-label="Next page"
          disabled={page >= pages.length - 1}
          onClick={() => setPage(page + 1)}
        />
        {pages.length > 1 && (
          <TabList
            size="small"
            className={styles.tabs}
            selectedValue={page}
            onTabSelect={(_, data) => setPage(Number(data.value))}
            aria-label="Instruction pages"
          >
            {pages.map((content, index) => {
              const title = pageTitle(content);
              return (
                <Tab key={index} value={index} title={title || undefined} aria-label={`Page ${index + 1}${title ? `: ${title}` : ''}`}>
                  {index + 1}
                </Tab>
              );
            })}
          </TabList>
        )}
      </div>
      <div
        className={styles.content}
        data-testid="instructions-preview"
        role="document"
        aria-label={`Preview of page ${page + 1}`}
        // Safe: renderInstructionsPage escapes raw HTML and drops unsafe URLs.
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
