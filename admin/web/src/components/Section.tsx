import type { ReactNode } from 'react';
import { Subtitle1, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';

const useStyles = makeStyles({
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: tokens.spacingVerticalM,
    padding: tokens.spacingHorizontalL,
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: tokens.borderRadiusLarge,
    boxShadow: tokens.shadow2,
    minWidth: 0,
  },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: tokens.spacingHorizontalM },
  title: { margin: 0 },
  actions: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: tokens.spacingHorizontalS },
  scroll: {
    width: '100%',
    overflowX: 'auto',
    backgroundColor: tokens.colorNeutralBackground1,
    borderRadius: tokens.borderRadiusLarge,
    boxShadow: tokens.shadow2,
    // Fluent tables default to a fixed layout; size columns to their content and scroll instead.
    '& > table': { tableLayout: 'auto' },
  },
  plain: { boxShadow: 'none', borderRadius: 0 },
});

export interface SectionProps {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
}

/** A white card-like page section with an optional heading and actions. */
export function Section({ title, actions, children, className, ...rest }: SectionProps) {
  const styles = useStyles();
  return (
    <section className={mergeClasses(styles.section, className)} aria-label={rest['aria-label']}>
      {(title || actions) && (
        <div className={styles.header}>
          {title ? (
            <Subtitle1 as="h2" className={styles.title}>
              {title}
            </Subtitle1>
          ) : (
            <span />
          )}
          {actions && <div className={styles.actions}>{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Lets wide tables scroll horizontally on narrow screens. */
export function TableScroll({ children, plain }: { children: ReactNode; plain?: boolean }) {
  const styles = useStyles();
  return <div className={mergeClasses(styles.scroll, plain && styles.plain)}>{children}</div>;
}
