import { render, screen } from '@testing-library/react';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import { callsTo, mockFetch } from '../test/utils';
import { VersionBadge } from './VersionBadge';

function renderBadge() {
  return render(
    <FluentProvider theme={webLightTheme}>
      <VersionBadge />
    </FluentProvider>,
  );
}

describe('VersionBadge', () => {
  it('shows "Version X.Y.Z" from /api/version in a footer with data-testid="app-footer"', async () => {
    const fetchMock = mockFetch({ 'GET /api/version': { body: { version: '1.2.3' } } });
    renderBadge();

    const footer = await screen.findByTestId('app-footer');
    expect(footer.tagName).toBe('FOOTER');
    expect(footer).toHaveTextContent(/^Version 1\.2\.3$/);
    expect(screen.getByText('Version 1.2.3')).toBeInTheDocument();
    // Public endpoint: never sends a bearer token.
    const [init] = callsTo(fetchMock, 'GET', '/api/version');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('renders nothing when the version cannot be loaded', async () => {
    const fetchMock = mockFetch({ 'GET /api/version': { status: 500, body: { error: 'boom' } } });
    renderBadge();
    await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
    expect(screen.queryByTestId('app-footer')).not.toBeInTheDocument();
  });

  it('shows the release number of admin/package.json (the single source of truth served by /api/version)', async () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    mockFetch({ 'GET /api/version': { body: { version: pkg.version } } });
    renderBadge();
    expect(await screen.findByTestId('app-footer')).toHaveTextContent(`Version ${pkg.version}`);
  });
});
