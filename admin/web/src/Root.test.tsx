import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { Root } from './Root';
import { resetSession } from './auth/bootstrap';
import { callsTo, mockFetch } from './test/utils';

const devConfig = { authMode: 'dev', tenantId: '', clientId: '', apiScope: '', portalUrl: 'https://portal.example.com', version: '1.2.3' };

beforeEach(() => {
  resetSession();
  window.history.replaceState(null, '', '/');
});

describe('Root', () => {
  it('shows a friendly page when the user lacks the Lab.Instructor role', async () => {
    mockFetch({
      'GET /config.json': { body: devConfig },
      'GET /api/version': { body: { version: '1.2.3' } },
      'GET /api/me': { status: 403, body: { error: 'Missing role Lab.Instructor' } },
    });
    render(<Root />);

    expect(
      await screen.findByText('You need the Lab.Instructor role to use the backoffice. Ask your administrator to assign it.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(await screen.findByTestId('app-footer')).toHaveTextContent('Version 1.2.3');
  });

  it('signs in (dev mode), shows the shell with the user and exactly one version badge', async () => {
    const fetchMock = mockFetch({
      'GET /config.json': { body: devConfig },
      'GET /api/version': { body: { version: '1.2.3' } },
      'GET /api/me': { body: { name: 'Ada Instructor', upn: 'ada@contoso.com', oid: 'oid', roles: ['Lab.Instructor'] } },
      'GET /api/labs': { body: [] },
    });
    render(<Root />);

    expect(await screen.findByText('Ada Instructor')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Labs' })).toHaveAttribute('aria-current', 'page');
    for (const name of ['Templates', 'Costs', 'Settings']) expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    expect(await screen.findByText('No labs yet')).toBeInTheDocument();
    expect(screen.getAllByTestId('app-footer')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
    // Dev mode: the API is called without a bearer token.
    const [me] = callsTo(fetchMock, 'GET', '/api/me');
    expect((me.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('explains when the configuration cannot be loaded', async () => {
    mockFetch({ 'GET /api/version': { body: { version: '1.2.3' } } });
    render(<Root />);
    expect(await screen.findByRole('heading', { name: 'The backoffice could not start' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
