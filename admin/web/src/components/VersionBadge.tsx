import { useEffect, useState } from 'react';
import { makeStyles, tokens } from '@fluentui/react-components';
import { api } from '../api/client';
import type { VersionInfo } from '../api/types';

const useStyles = makeStyles({
  badge: {
    position: 'fixed',
    left: '8px',
    bottom: '6px',
    zIndex: 10,
    padding: '1px 8px',
    fontSize: '11px',
    lineHeight: '16px',
    color: tokens.colorNeutralForeground3,
    // Opaque so page content scrolling underneath doesn't show through the label.
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    pointerEvents: 'none',
    userSelect: 'none',
  },
});

/** Floating "Version X.Y.Z" label shown on every page; the number comes from GET /api/version. */
export function VersionBadge() {
  const styles = useStyles();
  const [version, setVersion] = useState<string>();

  useEffect(() => {
    let active = true;
    api
      .get<VersionInfo>('/api/version', { anonymous: true })
      .then((info) => {
        if (active && info?.version) setVersion(info.version);
      })
      .catch(() => {
        // The badge is informational; without a version it simply stays hidden.
      });
    return () => {
      active = false;
    };
  }, []);

  if (!version) return null;
  return (
    <footer className={styles.badge} data-testid="app-footer">
      {`Version ${version}`}
    </footer>
  );
}
