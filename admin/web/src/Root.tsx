import { useEffect, useState } from 'react';
import { Button, FluentProvider, webLightTheme } from '@fluentui/react-components';
import { ErrorCircleRegular, ShieldErrorRegular } from '@fluentui/react-icons';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { errorMessage } from './api/client';
import { resetSession, startSessionOnce } from './auth/bootstrap';
import type { BootResult } from './auth/bootstrap';
import { INSTRUCTOR_ROLE_MESSAGE, SessionContext } from './auth/session';
import { FullPageMessage } from './components/Feedback';
import { VersionBadge } from './components/VersionBadge';

type BootState = { status: 'loading' } | { status: 'error'; message: string } | BootResult;

/** Loads /config.json, signs the instructor in and checks the role, then renders the app. */
export function Bootstrap() {
  const [state, setState] = useState<BootState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    startSessionOnce().then(
      (result) => {
        if (active) setState(result);
      },
      (error: unknown) => {
        if (active) setState({ status: 'error', message: errorMessage(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = () => {
    resetSession();
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  switch (state.status) {
    case 'loading':
      return <FullPageMessage busy title="Loading the Lab Backoffice…" />;
    case 'signing-in':
      return <FullPageMessage busy title="Signing you in…" message="You are being redirected to Microsoft Entra ID." />;
    case 'forbidden':
      return (
        <FullPageMessage
          icon={<ShieldErrorRegular />}
          title="Access denied"
          message={INSTRUCTOR_ROLE_MESSAGE}
          actions={
            state.auth.mode === 'entra' ? (
              <Button appearance="primary" onClick={() => void state.auth.signOut()}>
                Sign in with another account
              </Button>
            ) : undefined
          }
        />
      );
    case 'error':
      return (
        <FullPageMessage
          icon={<ErrorCircleRegular />}
          title="The backoffice could not start"
          message={state.message}
          actions={
            <Button appearance="primary" onClick={retry}>
              Try again
            </Button>
          }
        />
      );
    case 'ready':
      return (
        <SessionContext.Provider value={state.session}>
          <App />
        </SessionContext.Provider>
      );
  }
}

export function Root() {
  return (
    <FluentProvider theme={webLightTheme}>
      <BrowserRouter>
        <Bootstrap />
      </BrowserRouter>
      <VersionBadge />
    </FluentProvider>
  );
}
