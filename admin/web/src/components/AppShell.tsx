import type { MouseEvent } from 'react';
import { Badge, Button, Text, Toaster, Tooltip, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { BeakerRegular, DocumentTextRegular, MoneyRegular, PersonRegular, SettingsRegular, SignOutRegular } from '@fluentui/react-icons';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useSession } from '../auth/session';
import { PRODUCT_NAME } from '../hooks/useDocumentTitle';
import { TOASTER_ID, useNotify } from '../hooks/useNotify';
import { errorMessage } from '../api/client';

const useStyles = makeStyles({
  shell: { minHeight: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: tokens.colorNeutralBackground2 },
  skip: {
    position: 'absolute',
    left: tokens.spacingHorizontalM,
    top: '-48px',
    zIndex: 100,
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorBrandForegroundLink,
    borderRadius: tokens.borderRadiusMedium,
    boxShadow: tokens.shadow8,
    ':focus': { top: tokens.spacingVerticalS },
  },
  header: {
    position: 'sticky',
    top: 0,
    zIndex: 5,
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: tokens.spacingHorizontalXXL,
    rowGap: tokens.spacingVerticalS,
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalXXL}`,
    backgroundColor: tokens.colorNeutralBackground1,
    borderBottom: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    '@media (max-width: 900px)': { padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalL}`, columnGap: tokens.spacingHorizontalL },
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalS,
    color: tokens.colorNeutralForeground1,
    textDecoration: 'none',
    fontSize: tokens.fontSizeBase400,
    fontWeight: tokens.fontWeightSemibold,
    borderRadius: tokens.borderRadiusMedium,
    ':focus-visible': { outline: `${tokens.strokeWidthThick} solid ${tokens.colorStrokeFocus2}`, outlineOffset: '2px' },
  },
  brandIcon: { fontSize: '24px', color: tokens.colorBrandForeground1, display: 'flex' },
  nav: { display: 'flex', flexWrap: 'wrap', gap: tokens.spacingHorizontalXS, flexGrow: 1 },
  navLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: tokens.spacingHorizontalXS,
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    borderRadius: tokens.borderRadiusMedium,
    color: tokens.colorNeutralForeground2,
    textDecoration: 'none',
    fontSize: tokens.fontSizeBase300,
    ':hover': { backgroundColor: tokens.colorSubtleBackgroundHover, color: tokens.colorNeutralForeground1 },
    ':focus-visible': { outline: `${tokens.strokeWidthThick} solid ${tokens.colorStrokeFocus2}`, outlineOffset: '1px' },
  },
  navLinkActive: {
    color: tokens.colorBrandForeground1,
    backgroundColor: tokens.colorBrandBackground2,
    fontWeight: tokens.fontWeightSemibold,
    ':hover': { backgroundColor: tokens.colorBrandBackground2Hover, color: tokens.colorBrandForeground1 },
  },
  user: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, marginLeft: 'auto' },
  userName: { display: 'inline-flex', alignItems: 'center', gap: tokens.spacingHorizontalXS, color: tokens.colorNeutralForeground2 },
  main: {
    flexGrow: 1,
    width: '100%',
    maxWidth: '1440px',
    boxSizing: 'border-box',
    margin: '0 auto',
    padding: `${tokens.spacingVerticalXL} ${tokens.spacingHorizontalXXL} 48px`,
    outline: 'none',
    '@media (max-width: 900px)': { padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalL} 48px` },
  },
});

const navItems = [
  { to: '/', label: 'Labs', icon: <BeakerRegular />, isActive: (path: string) => path === '/' || path.startsWith('/labs') },
  { to: '/templates', label: 'Templates', icon: <DocumentTextRegular />, isActive: (path: string) => path.startsWith('/templates') },
  { to: '/costs', label: 'Costs', icon: <MoneyRegular />, isActive: (path: string) => path.startsWith('/costs') },
  { to: '/settings', label: 'Settings', icon: <SettingsRegular />, isActive: (path: string) => path.startsWith('/settings') },
];

/** Header with navigation and the signed-in user, the routed page, and the toaster. */
export function AppShell() {
  const styles = useStyles();
  const { pathname } = useLocation();
  const { me, auth } = useSession();
  const notify = useNotify();

  const skipToMain = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    document.getElementById('main')?.focus();
  };

  const signOut = async () => {
    try {
      await auth.signOut();
    } catch (error) {
      notify.error('Could not sign out', errorMessage(error));
    }
  };

  return (
    <div className={styles.shell}>
      <a href="#main" className={styles.skip} onClick={skipToMain}>
        Skip to main content
      </a>
      <header className={styles.header}>
        <Link to="/" className={styles.brand}>
          <span className={styles.brandIcon} aria-hidden="true">
            <BeakerRegular />
          </span>
          {PRODUCT_NAME}
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          {navItems.map((item) => {
            const active = item.isActive(pathname);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={mergeClasses(styles.navLink, active && styles.navLinkActive)}
                aria-current={active ? 'page' : undefined}
              >
                <span aria-hidden="true" style={{ display: 'flex' }}>
                  {item.icon}
                </span>
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className={styles.user}>
          {auth.mode === 'dev' && (
            <Tooltip content="Authentication is disabled (AUTH_MODE=dev)." relationship="description">
              <Badge appearance="outline" color="warning" shape="rounded" tabIndex={0}>
                Dev mode
              </Badge>
            </Tooltip>
          )}
          <Text className={styles.userName} title={me.upn}>
            <PersonRegular aria-hidden="true" />
            {me.name || me.upn}
          </Text>
          {auth.mode === 'entra' && (
            <Button appearance="subtle" icon={<SignOutRegular />} onClick={signOut}>
              Sign out
            </Button>
          )}
        </div>
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        <Outlet />
      </main>
      <Toaster toasterId={TOASTER_ID} position="top-end" pauseOnHover pauseOnWindowBlur />
    </div>
  );
}
