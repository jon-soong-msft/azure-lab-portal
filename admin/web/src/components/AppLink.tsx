import type { MouseEvent, ReactNode } from 'react';
import { Link } from '@fluentui/react-components';
import { useHref, useLinkClickHandler } from 'react-router-dom';
import type { To } from 'react-router-dom';

export interface AppLinkProps {
  to: To;
  children: ReactNode;
  className?: string;
  inline?: boolean;
  'aria-label'?: string;
}

/** A Fluent Link that navigates with React Router (and still works with Ctrl/middle click). */
export function AppLink({ to, children, className, inline, ...rest }: AppLinkProps) {
  const href = useHref(to);
  const navigate = useLinkClickHandler<HTMLAnchorElement>(to);
  return (
    <Link
      href={href}
      className={className}
      inline={inline}
      aria-label={rest['aria-label']}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => navigate(event)}
    >
      {children}
    </Link>
  );
}
