import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CreateLabRequest, PreflightResult } from '../api/types';
import { makeLabDetail, templateFixture } from '../test/fixtures';
import { callsTo, lastBody, mockFetch, renderWithProviders } from '../test/utils';
import { NewLabPage } from './NewLabPage';

function mockPlanning(preflight: PreflightResult) {
  return mockFetch({
    'GET /api/templates': { body: [templateFixture] },
    'POST /api/preflight': { body: preflight },
    'POST /api/estimate': {
      body: { currency: 'USD', total: 12.5, lines: [{ category: 'vm', label: 'Lab VMs', amount: 12.5 }], assumptions: ['VMs only run during windows.'] },
    },
    'POST /api/labs': { status: 201, body: makeLabDetail() },
  });
}

async function fillDetails(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('combobox', { name: /Template/ }));
  await user.click(await screen.findByRole('option', { name: /Build your first Foundry prompt agent/ }));
  await user.type(screen.getByRole('textbox', { name: /Lab name/ }), 'Contoso workshop');
  await user.click(screen.getByRole('button', { name: 'Next' }));
}

describe('NewLabPage', () => {
  it('uses a typed seat count even when the instructor moves straight on', async () => {
    const fetchMock = mockPlanning({ ok: true, vmSize: 'Standard_D2as_v7', checks: [] });
    const user = userEvent.setup();
    renderWithProviders(<NewLabPage />, { route: '/labs/new', path: '/labs/new' });

    await user.click(await screen.findByRole('combobox', { name: /Template/ }));
    await user.click(await screen.findByRole('option', { name: /Build your first Foundry prompt agent/ }));
    await user.type(screen.getByRole('textbox', { name: /Lab name/ }), 'Contoso workshop');
    const seats = screen.getByRole('spinbutton', { name: /Seats/ });
    await user.clear(seats);
    await user.type(seats, '12');
    // No Tab or Enter: clicking Next must still commit the typed value.
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/preflight')).toHaveLength(1));
    expect(lastBody(fetchMock, 'POST', '/api/preflight')).toMatchObject({ seatCount: 12 });
  });
  it('creates a lab with a default window of the template running hours', async () => {
    const fetchMock = mockPlanning({ ok: true, vmSize: 'Standard_D2as_v7', checks: [{ id: 'vm', label: 'VM size available', status: 'ok', detail: 'In stock' }] });
    const user = userEvent.setup();
    renderWithProviders(<NewLabPage />, { route: '/labs/new', path: '/labs/new' });

    await fillDetails(user);
    expect(screen.getByRole('switch', { name: 'Use scheduled running hours' })).toBeChecked();
    expect(screen.getByText('Total running time: 8 h')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('VM size available')).toBeInTheDocument();
    expect(await screen.findByText('Lab VMs')).toBeInTheDocument();
    expect(screen.getByText('Estimates use Azure retail prices and exclude negotiated discounts and taxes.')).toBeInTheDocument();
    expect(lastBody(fetchMock, 'POST', '/api/estimate')).toEqual({ templateId: 'foundry-agents', templateVersion: 3, seatCount: 10, hours: 8 });

    const create = screen.getByRole('button', { name: 'Create lab' });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);

    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/labs')).toHaveLength(1));
    const body = lastBody<CreateLabRequest>(fetchMock, 'POST', '/api/labs');
    expect(body).toMatchObject({
      name: 'Contoso workshop',
      templateId: 'foundry-agents',
      templateVersion: 3,
      seatCount: 10,
      provision: true,
      warmAfterProvision: false,
    });
    expect(body.vmSize).toBeUndefined();
    const window = body.schedule!.windows[0];
    expect(body.schedule).toMatchObject({ warmupMinutes: 30, autoWarmup: true, autoOpen: true, autoClose: true });
    expect(new Date(window.start).getMinutes()).toBe(0); // next full hour, local time
    expect(new Date(window.start).getTime()).toBeGreaterThan(Date.now());
    expect(new Date(window.end).getTime() - new Date(window.start).getTime()).toBe(480 * 60_000);
  });

  it('sends schedule null for on-demand labs and blocks creation when preflight fails', async () => {
    const fetchMock = mockPlanning({ ok: false, vmSize: 'Standard_D2as_v7', checks: [{ id: 'quota', label: 'vCPU quota', status: 'error', detail: 'Not enough vCPUs' }] });
    const user = userEvent.setup();
    renderWithProviders(<NewLabPage />, { route: '/labs/new', path: '/labs/new' });

    await fillDetails(user);
    await user.click(screen.getByRole('switch', { name: 'Use scheduled running hours' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText('Not enough vCPUs')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Failed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create lab' })).toBeDisabled();
    expect(lastBody(fetchMock, 'POST', '/api/estimate')).toMatchObject({ hours: 8 });
  });

  it('requires a template and a name before moving on', async () => {
    mockPlanning({ ok: true, vmSize: 'Standard_D2as_v7', checks: [] });
    const user = userEvent.setup();
    renderWithProviders(<NewLabPage />, { route: '/labs/new', path: '/labs/new' });

    await screen.findByRole('combobox', { name: /Template/ });
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('Select a template.')).toBeInTheDocument();
    expect(screen.getByText('Enter a name for the lab.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Details' })).toBeInTheDocument();
  });
});
