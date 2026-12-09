import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeLabDetail, makeSeat } from '../../test/fixtures';
import { callsTo, findDialog, lastBody, mockClipboard, mockFetch, renderWithProviders } from '../../test/utils';
import { SeatsTab } from './SeatsTab';

const detail = makeLabDetail();

function renderSeats(onChanged = vi.fn()) {
  renderWithProviders(<SeatsTab lab={detail.lab} seats={detail.seats} portalUrl={detail.portalUrl} onChanged={onChanged} />);
  return onChanged;
}

describe('SeatsTab', () => {
  it('shows each seat with its activation code and hides deleted seats', () => {
    mockFetch({});
    renderSeats();

    const table = screen.getByRole('table', { name: 'Seats' });
    expect(within(table).getByText('ABCD-1001')).toBeInTheDocument();
    expect(within(table).getByText('ABCD-1002')).toBeInTheDocument();
    expect(within(table).queryByText('GONE-0003')).not.toBeInTheDocument();
    expect(within(table).queryByText('s03')).not.toBeInTheDocument();
    expect(screen.getByText('2 seats')).toBeInTheDocument();

    const s01 = within(table).getByText('s01').closest('tr')!;
    expect(within(s01).getByText('labuser-001@contoso.onmicrosoft.com')).toBeInTheDocument();
    expect(within(s01).getByText('1/2')).toBeInTheDocument(); // checks passed / defined
    expect(within(s01).getByText('5 minutes ago')).toBeInTheDocument();
    expect(within(s01).getByText('RDP ready')).toBeInTheDocument();
    expect(within(s01).getByRole('button', { name: 'Reveal TAP for s01' })).toBeInTheDocument();

    const s02 = within(table).getByText('s02').closest('tr')!;
    expect(within(s02).getByText('Not issued')).toBeInTheDocument();
    expect(within(s02).getByText('Never')).toBeInTheDocument();
  });

  it('copies the invite link with the activation code in the URL fragment', async () => {
    mockFetch({});
    const user = userEvent.setup();
    const writeText = mockClipboard();
    renderSeats();

    await user.click(screen.getByRole('button', { name: 'Copy invite link for s01' }));

    expect(writeText).toHaveBeenCalledWith('https://portal.example.com/#code=ABCD-1001');
  });

  it('copies all codes as tab-separated lines', async () => {
    mockFetch({});
    const user = userEvent.setup();
    const writeText = mockClipboard();
    renderSeats();

    await user.click(screen.getByRole('button', { name: 'Copy all codes' }));

    expect(writeText).toHaveBeenCalledWith(
      's01\tAlice\tABCD-1001\thttps://portal.example.com/#code=ABCD-1001\n' +
        's02\t\tABCD-1002\thttps://portal.example.com/#code=ABCD-1002',
    );
  });

  it('runs a row action against the seat endpoint', async () => {
    const url = '/api/labs/lab-1/seats/lab-1-s01/actions/restartVm';
    const fetchMock = mockFetch({ [`POST ${url}`]: { body: makeSeat(1) } });
    const user = userEvent.setup();
    const onChanged = renderSeats();

    await user.click(screen.getByRole('button', { name: 'Actions for s01' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Restart VM' }));

    await waitFor(() => expect(callsTo(fetchMock, 'POST', url)).toHaveLength(1));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('asks for confirmation before resetting a seat', async () => {
    const url = '/api/labs/lab-1/seats/lab-1-s02/actions/reset';
    const fetchMock = mockFetch({ [`POST ${url}`]: { status: 202, body: { id: 'job-9' } } });
    const user = userEvent.setup();
    renderSeats();

    await user.click(screen.getByRole('button', { name: 'Actions for s02' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset seat' }));
    const dialog = await findDialog();
    expect(callsTo(fetchMock, 'POST', url)).toHaveLength(0);

    await user.click(await dialog.findByRole('button', { name: 'Reset seat' }));

    await waitFor(() => expect(callsTo(fetchMock, 'POST', url)).toHaveLength(1));
  });

  it('saves an edited label with PATCH', async () => {
    const url = '/api/labs/lab-1/seats/lab-1-s02';
    const fetchMock = mockFetch({ [`PATCH ${url}`]: { body: makeSeat(2, { label: 'Bob' }) } });
    const user = userEvent.setup();
    renderSeats();

    const input = screen.getByRole('textbox', { name: 'Label for s02' });
    await user.type(input, 'Bob{Enter}');

    await waitFor(() => expect(lastBody(fetchMock, 'PATCH', url)).toEqual({ label: 'Bob' }));
  });

  it('reveals a TAP in a dialog', async () => {
    const url = '/api/labs/lab-1/seats/lab-1-s01/tap';
    mockFetch({ [`GET ${url}`]: { body: { tap: 'Q7!x-TAP', expiresAt: new Date(Date.now() + 3_600_000).toISOString() } } });
    const user = userEvent.setup();
    renderSeats();

    await user.click(screen.getByRole('button', { name: 'Reveal TAP for s01' }));

    const dialog = await findDialog();
    expect(await dialog.findByText('Q7!x-TAP')).toBeInTheDocument();
  });

  it('prints one card per visible seat, then removes them', async () => {
    mockFetch({});
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const user = userEvent.setup();
    renderSeats();

    await user.click(screen.getByRole('button', { name: 'Print cards' }));

    expect(print).toHaveBeenCalledOnce();
    expect(document.body).toHaveClass('printing-cards');
    const cards = document.querySelectorAll('.print-root .print-card');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('Agents 101');
    expect(cards[0]).toHaveTextContent('ABCD-1001');
    expect(cards[0]).toHaveTextContent('https://portal.example.com/#code=ABCD-1001');

    act(() => {
      window.dispatchEvent(new Event('afterprint'));
    });
    expect(document.querySelector('.print-root')).toBeNull();
    expect(document.body).not.toHaveClass('printing-cards');
  });
});
