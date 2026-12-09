import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { TemplateContent } from '../../api/types';
import { callsTo, lastBody, mockFetch, renderWithProviders } from '../../test/utils';
import { TemplateEditorPage } from './TemplateEditorPage';

function renderNewTemplate() {
  renderWithProviders(<TemplateEditorPage />, { route: '/templates/new', path: '/templates/new' });
}

describe('TemplateEditorPage (new template)', () => {
  it('shows an error for an invalid template ID and does not save', async () => {
    const fetchMock = mockFetch({});
    const user = userEvent.setup();
    renderNewTemplate();

    await user.type(screen.getByRole('textbox', { name: /Template ID/ }), 'Bad ID!');
    await user.type(screen.getByRole('textbox', { name: /^Title/ }), 'Agents 101');
    await user.click(screen.getAllByRole('button', { name: 'Create template' })[0]);

    expect(await screen.findByText(/Use 3–41 lowercase letters, digits or hyphens/)).toBeInTheDocument();
    expect(screen.getByText(/Fix the 1 highlighted field before saving/)).toBeInTheDocument();
    expect(callsTo(fetchMock, 'POST', '/api/templates')).toHaveLength(0);
  });

  it('warns about Windows licensing when a Windows desktop is chosen', async () => {
    mockFetch({});
    const user = userEvent.setup();
    renderNewTemplate();

    expect(screen.queryByText(/Windows\/RDS access licensing/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Windows 11' }));
    expect(screen.getByText('Windows desktops need appropriate Windows/RDS access licensing for each attendee.')).toBeInTheDocument();
  });

  it('creates the template with the default environment and models', async () => {
    const fetchMock = mockFetch({
      'POST /api/templates': ({ body }) => {
        const { templateId, content } = body as { templateId: string; content: TemplateContent };
        return {
          status: 201,
          body: { ...content, templateId, id: 'v1', version: 1, isLatest: true, archived: false, createdAt: '2026-11-06T10:00:00Z', createdBy: 'ada' },
        };
      },
    });
    const user = userEvent.setup();
    renderNewTemplate();

    await user.type(screen.getByRole('textbox', { name: /Template ID/ }), 'agents-101');
    await user.type(screen.getByRole('textbox', { name: /^Title/ }), 'Agents 101');
    await user.click(screen.getAllByRole('button', { name: 'Create template' })[0]);

    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/templates')).toHaveLength(1));
    const body = lastBody<{ templateId: string; content: TemplateContent }>(fetchMock, 'POST', '/api/templates');
    expect(Object.keys(body).sort()).toEqual(['content', 'templateId']);
    expect(body.templateId).toBe('agents-101');
    expect(body.content).toMatchObject({ title: 'Agents 101', durationMinutes: 480, tapLifetimeMinutes: 480, checks: {} });
    expect(body.content.environment).toEqual({
      os: 'linux',
      vmSize: 'Standard_D2as_v7',
      fallbackVmSizes: ['Standard_D2s_v6', 'Standard_D2ds_v7'],
      autoShutdownTime: '2300',
      foundry: {
        projectPerSeat: true,
        models: [
          { deploymentName: 'gpt-5.1', modelName: 'gpt-5.1', version: '2025-11-13', sku: 'GlobalStandard', capacity: 50, kind: 'chat' },
          {
            deploymentName: 'text-embedding-3-large',
            modelName: 'text-embedding-3-large',
            version: '1',
            sku: 'GlobalStandard',
            capacity: 50,
            kind: 'embedding',
          },
        ],
      },
    });
    expect(body.content.instructions).toContain('{{student.entra.upn}}');
  });

  it('shows server validation errors in a message bar', async () => {
    mockFetch({
      'POST /api/templates': {
        status: 400,
        body: { error: 'Invalid input', details: [{ path: 'content.environment.vmSize', message: 'Not offered in this region' }] },
      },
    });
    const user = userEvent.setup();
    renderNewTemplate();

    await user.type(screen.getByRole('textbox', { name: /Template ID/ }), 'agents-101');
    await user.type(screen.getByRole('textbox', { name: /^Title/ }), 'Agents 101');
    await user.click(screen.getAllByRole('button', { name: 'Create template' })[0]);

    expect(await screen.findByText('The template was not saved')).toBeInTheDocument();
    expect(screen.getByText('Invalid input')).toBeInTheDocument();
    expect(screen.getByText('content.environment.vmSize: Not offered in this region')).toBeInTheDocument();
  });
});
