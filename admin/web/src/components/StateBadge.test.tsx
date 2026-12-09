import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { describe, expect, it } from 'vitest';
import type { LabState } from '../api/types';
import { PowerStateBadge, StateBadge } from './StateBadge';

function renderInProvider(ui: ReactElement) {
  return render(<FluentProvider theme={webLightTheme}>{ui}</FluentProvider>);
}

describe('StateBadge', () => {
  it.each<[LabState, string, string, boolean]>([
    ['open', 'Open', 'success', false],
    ['warm', 'Warm', 'warning', false],
    ['ready', 'Ready', 'subtle', false],
    ['closed', 'Closed', 'subtle', false],
    ['draft', 'Draft', 'subtle', false],
    ['provisioning', 'Provisioning', 'informative', true],
    ['closing', 'Closing', 'informative', true],
    ['failed', 'Failed', 'danger', false],
  ])('renders %s as "%s" (%s)', (state, label, color, busy) => {
    const { container } = renderInProvider(<StateBadge state={state} />);
    const badge = screen.getByText(label).closest('[data-state]');
    expect(badge).toHaveAttribute('data-state', state);
    expect(badge).toHaveAttribute('data-color', color);
    expect(badge).toHaveClass('fui-Badge');
    expect(container.querySelector('.fui-Spinner') !== null).toBe(busy);
  });
});

describe('PowerStateBadge', () => {
  it('shows running VMs as success and unknown states as neutral', () => {
    renderInProvider(
      <>
        <PowerStateBadge powerState="running" />
        <PowerStateBadge powerState="deallocated" />
        <PowerStateBadge />
      </>,
    );
    expect(screen.getByText('Running').closest('[data-color]')).toHaveAttribute('data-color', 'success');
    expect(screen.getByText('Deallocated').closest('[data-color]')).toHaveAttribute('data-color', 'subtle');
    expect(screen.getByText('Unknown').closest('[data-color]')).toHaveAttribute('data-color', 'subtle');
  });
});
