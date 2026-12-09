import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import { InstructionsPreview } from './InstructionsPreview';
import { isSafeUrl, referencedCheckIds, renderInstructionsPage, splitPages } from './instructions';
import { DEFAULT_MODELS } from './templateForm';

const markdown = [
  '# Welcome {{student.displayName}}',
  '',
  'Sign in as {{student.entra.upn}}, open **{{student.foundry.project}}** and use {{student.foundry.model}} with {{student.foundry.embeddingModel}} at {{student.foundry.endpoint}}.',
  '',
  '{{student.entra.signInHelp}}',
  '',
  '```type',
  'https://ai.azure.com',
  '```',
  '',
  '```check',
  'agent-exists',
  '```',
  '',
  '```check',
  'missing-check',
  '```',
  '',
  '<script>alert("pwned")</script>',
  '',
  'Inline <img src=x onerror="alert(1)"> html and a [bad link](javascript:alert(1)) and a [good link](https://learn.microsoft.com).',
  '',
  '---',
  '',
  '## Page two',
  '',
  'Done.',
].join('\n');

describe('InstructionsPreview', () => {
  it('replaces placeholders and renders type and check blocks', () => {
    renderWithProviders(<InstructionsPreview markdown={markdown} models={DEFAULT_MODELS} checkIds={['agent-exists']} />);
    const preview = screen.getByTestId('instructions-preview');

    expect(within(preview).getByRole('heading', { name: 'Welcome Attendee s01' })).toBeInTheDocument();
    expect(preview).toHaveTextContent('Sign in as labuser-001@contoso.onmicrosoft.com, open proj-s01 and use gpt-5.1 with text-embedding-3-large at https://aif-example.services.ai.azure.com.');
    expect(preview).toHaveTextContent('When prompted, use your Temporary Access Pass: …');
    expect(within(preview).getByText('Temporary Access Pass').tagName).toBe('STRONG');
    expect(preview).not.toHaveTextContent('{{');

    const typeBlock = preview.querySelector('.lab-type-block')!;
    expect(typeBlock.querySelector('code')).toHaveTextContent('https://ai.azure.com');
    expect(within(typeBlock as HTMLElement).getByRole('button', { name: 'Type' })).toBeDisabled();

    const known = preview.querySelector('[data-check="agent-exists"]')!;
    expect(known).toHaveTextContent('Check my work: agent-exists');
    expect(known).not.toHaveClass('lab-check-unknown');
    const unknown = preview.querySelector('[data-check="missing-check"]')!;
    expect(unknown).toHaveClass('lab-check-unknown');
    expect(unknown).toHaveTextContent('Unknown check ID');
  });

  it('never renders raw HTML or unsafe links', () => {
    renderWithProviders(<InstructionsPreview markdown={markdown} models={DEFAULT_MODELS} checkIds={['agent-exists']} />);
    const preview = screen.getByTestId('instructions-preview');

    expect(preview.querySelector('script')).toBeNull();
    expect(preview.querySelector('img')).toBeNull();
    expect(preview.querySelector('[onerror]')).toBeNull();
    expect(preview).toHaveTextContent('<script>alert("pwned")</script>');
    expect(preview.querySelector('a[href^="javascript"]')).toBeNull();
    expect(within(preview).queryByRole('link', { name: 'bad link' })).not.toBeInTheDocument();
    const good = within(preview).getByRole('link', { name: 'good link' });
    expect(good).toHaveAttribute('href', 'https://learn.microsoft.com');
    expect(good).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('pages through the instructions', async () => {
    const user = userEvent.setup();
    renderWithProviders(<InstructionsPreview markdown={markdown} models={DEFAULT_MODELS} checkIds={[]} />);

    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next page' }));

    expect(screen.getByText('Page 2 of 2')).toBeInTheDocument();
    expect(within(screen.getByTestId('instructions-preview')).getByRole('heading', { name: 'Page two' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Page 2: Page two' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('instructions helpers', () => {
  it('splits pages on lines containing only ---', () => {
    expect(splitPages('a\n---\nb\n\n---  \n\nc')).toEqual(['a', 'b', 'c']);
    expect(splitPages('')).toEqual(['']);
  });

  it('finds referenced check IDs', () => {
    expect(referencedCheckIds(markdown)).toEqual(['agent-exists', 'missing-check']);
  });

  it('escapes HTML in the rendered output', () => {
    const html = renderInstructionsPage('<b onclick="x()">hi</b>\n\n<iframe src="https://evil"></iframe>', []);
    expect(html).not.toMatch(/<b|<iframe/);
    expect(html).toContain('&lt;iframe');
  });

  it('only allows http(s), mailto and relative URLs', () => {
    expect(isSafeUrl('https://ai.azure.com')).toBe(true);
    expect(isSafeUrl('/docs')).toBe(true);
    expect(isSafeUrl('#step-2')).toBe(true);
    expect(isSafeUrl('mailto:help@contoso.com')).toBe(true);
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl(' JaVa\nScRipt:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html;base64,xx')).toBe(false);
  });
});
