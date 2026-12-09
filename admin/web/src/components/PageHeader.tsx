import type { ReactNode } from 'react';
import { Body1, Title2, makeStyles, tokens } from '@fluentui/react-components';
import { ArrowLeftRegular } from '@fluentui/react-icons';
import type { To } from 'react-router-dom';
import { AppLink } from './AppLink';

const useStyles = makeStyles({
  root: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalXS, marginBottom: tokens.spacingVerticalL },
  back: { display: 'inline-flex', alignItems: 'center', gap: tokens.spacingHorizontalXS, width: 'fit-content' },
  row: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: tokens.spacingHorizontalM },
  titles: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalXS, minWidth: 0 },
  titleLine: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: tokens.spacingHorizontalM },
  title: { margin: 0, overflowWrap: 'anywhere' },
  subtitle: { color: tokens.colorNeutralForeground2 },
  actions: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: tokens.spacingHorizontalS },
});

export interface PageHeaderProps {
  title: ReactNode;
  /** Rendered next to the title, e.g. a status badge. */
  badge?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  back?: { to: To; label: string };
}

export function PageHeader({ title, badge, subtitle, actions, back }: PageHeaderProps) {
  const styles = useStyles();
  return (
    <div className={styles.root}>
      {back && (
        <AppLink to={back.to} className={styles.back}>
          <ArrowLeftRegular aria-hidden="true" />
          {back.label}
        </AppLink>
      )}
      <div className={styles.row}>
        <div className={styles.titles}>
          <div className={styles.titleLine}>
            <Title2 as="h1" className={styles.title}>
              {title}
            </Title2>
            {badge}
          </div>
          {subtitle && <Body1 className={styles.subtitle}>{subtitle}</Body1>}
        </div>
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
    </div>
  );
}
