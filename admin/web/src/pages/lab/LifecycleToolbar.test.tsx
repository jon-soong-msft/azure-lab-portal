import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeJob } from '../../test/fixtures';
import { callsTo, findDialog, lastBody, mockFetch, renderWithProviders } from '../../test/utils';
import { LifecycleToolbar } from './LifecycleToolbar';

const ALL = ['Provision', 'Warm up', 'Open', 'Close', 'Reset all', 'Add seats', 'Delete'];

describe('LifecycleToolbar', () => {
  it('enables only the allowed actions', () => {
    mockFetch({});
    renderWithProviders(<LifecycleToolbar labId="lab-1" labName="Agents 101" allowedActions={['open', 'close', 'delete']} />);

    const enabled = ALL.filter((name) => !screen.getByRole('button', { name }).hasAttribute('disabled'));
    expect(enabled).toEqual(['Open', 'Close', 'Delete']);
  });

  it('starts actions without a confirmation directly', async () => {
    const url = '/api/labs/lab-1/actions/open';
    const fetchMock = mockFetch({ [`POST ${url}`]: { status: 202, body: makeJob({ type: 'open' }) } });
    const onActionStarted = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(
      <LifecycleToolbar labId="lab-1" labName="Agents 101" allowedActions={['open']} onActionStarted={onActionStarted} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open' }));

    await waitFor(() => expect(onActionStarted).toHaveBeenCalledWith('open', expect.objectContaining({ type: 'open' })));
    expect(callsTo(fetchMock, 'POST', url)).toHaveLength(1);
  });

  it('requires typing the lab name before deleting', async () => {
    const url = '/api/labs/lab-1/actions/delete';
    const fetchMock = mockFetch({ [`POST ${url}`]: { status: 202, body: makeJob({ type: 'delete' }) } });
    const user = userEvent.setup();
    renderWithProviders(<LifecycleToolbar labId="lab-1" labName="Agents 101" allowedActions={['delete']} />);

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await findDialog();
    const confirm = await dialog.findByRole('button', { name: 'Delete lab' });
    const input = dialog.getByRole('textbox', { name: /Type Agents 101 to confirm/ });
    expect(confirm).toBeDisabled();

    await user.type(input, 'Agents');
    expect(confirm).toBeDisabled();
    await user.type(input, ' 101');
    expect(confirm).toBeEnabled();
    expect(callsTo(fetchMock, 'POST', url)).toHaveLength(0);

    await user.click(confirm);
    await waitFor(() => expect(callsTo(fetchMock, 'POST', url)).toHaveLength(1));
  });

  it('confirms before closing and sends the seat count when adding seats', async () => {
    const fetchMock = mockFetch({
      'POST /api/labs/lab-1/actions/close': { status: 202, body: makeJob({ type: 'close' }) },
      'POST /api/labs/lab-1/actions/addSeats': { status: 202, body: makeJob({ type: 'addSeats' }) },
    });
    const user = userEvent.setup();
    renderWithProviders(<LifecycleToolbar labId="lab-1" labName="Agents 101" allowedActions={['close', 'addSeats']} />);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    const closeDialog = await findDialog();
    expect(callsTo(fetchMock, 'POST', '/api/labs/lab-1/actions/close')).toHaveLength(0);
    await user.click(await closeDialog.findByRole('button', { name: 'Close lab' }));
    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/labs/lab-1/actions/close')).toHaveLength(1));
    // The closing dialog is hidden from role queries before it leaves the DOM, so wait on the element itself.
    await waitFor(() => expect(closeDialog.element).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Add seats' }));
    const dialog = await findDialog();
    const count = await dialog.findByRole('spinbutton', { name: /Number of seats to add/ });
    await user.clear(count);
    await user.type(count, '5');
    await user.tab();
    await user.click(dialog.getByRole('button', { name: 'Add seats' }));
    await waitFor(() => expect(lastBody(fetchMock, 'POST', '/api/labs/lab-1/actions/addSeats')).toEqual({ count: 5 }));
  });
});
