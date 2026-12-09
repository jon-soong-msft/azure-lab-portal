import { createContext, useContext } from 'react';
import type { Me, PublicConfig } from '../api/types';

export interface Auth {
  mode: PublicConfig['authMode'];
  /** Bearer token for the API, or null when none is needed (dev mode). */
  getToken: () => Promise<string | null>;
  /** Starts an interactive sign-in (Entra ID only). */
  login: () => Promise<void>;
  /**
   * Called when the API answers 401: signs in again, unless the user only just signed in
   * (then the API keeps rejecting the token and redirecting would loop), in which case it throws.
   */
  reauthenticate: () => Promise<void>;
  signOut: () => Promise<void>;
}

export interface Session {
  config: PublicConfig;
  me: Me;
  auth: Auth;
}

export const devAuth: Auth = {
  mode: 'dev',
  getToken: async () => null,
  login: async () => {},
  reauthenticate: async () => {},
  signOut: async () => {},
};

export const SessionContext = createContext<Session | null>(null);

/** The signed-in instructor, public config and auth helpers. */
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession must be used inside a signed-in session.');
  return session;
}

export const INSTRUCTOR_ROLE_MESSAGE =
  'You need the Lab.Instructor role to use the backoffice. Ask your administrator to assign it.';
