import { Marked } from 'marked';
import type { ModelDeployment } from '../../api/types';

/** Splits instructions into pages the same way the student portal does: on lines containing only ---. */
export function splitPages(markdown: string): string[] {
  const pages = markdown
    .split(/^---\s*$/m)
    .map((page) => page.trim())
    .filter(Boolean);
  return pages.length ? pages : [''];
}

/** The first heading of a page, used as its tab tooltip. */
export function pageTitle(page: string): string {
  const heading = /^#{1,6}\s+(.+)$/m.exec(page);
  return heading ? heading[1].replace(/[*_`]/g, '').trim() : '';
}

/** Sample values for the student placeholders, so the preview reads like the attendee's view. */
export function samplePlaceholders(models: ModelDeployment[]): Record<string, string> {
  const chat = models.find((model) => model.kind === 'chat');
  const embedding = models.find((model) => model.kind === 'embedding');
  return {
    'student.displayName': 'Attendee s01',
    'student.entra.upn': 'labuser-001@contoso.onmicrosoft.com',
    'student.entra.signInHelp': 'When prompted, use your **Temporary Access Pass**: …',
    'student.foundry.project': 'proj-s01',
    'student.foundry.model': chat?.deploymentName || '(no chat model)',
    'student.foundry.embeddingModel': embedding?.deploymentName || '(no embedding model)',
    'student.foundry.endpoint': 'https://aif-example.services.ai.azure.com',
  };
}

export const PLACEHOLDERS = Object.keys(samplePlaceholders([]));

/** Replaces {{name}} placeholders; unknown placeholders are left as they are. */
export function applyPlaceholders(markdown: string, values: Record<string, string>): string {
  return markdown.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name: string) => values[name] ?? match);
}

/** Check IDs referenced by ```check blocks. */
export function referencedCheckIds(markdown: string): string[] {
  const ids = new Set<string>();
  for (const match of markdown.matchAll(/^```check[^\n]*\n([\s\S]*?)^```/gm)) {
    const id = match[1].trim();
    if (id) ids.add(id);
  }
  return [...ids];
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Relative URLs, anchors, http(s) and mailto only; blocks javascript:, data: and friends. */
export function isSafeUrl(href: string): boolean {
  // Browsers ignore control characters and whitespace inside a scheme ("java\nscript:").
  const compact = href.replace(/[\u0000-\u0020\u007f]+/g, '');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  return !scheme || ['http', 'https', 'mailto'].includes(scheme[1].toLowerCase());
}

/**
 * Renders one page of instructions to HTML that is safe to inject: raw HTML is escaped (never rendered),
 * unsafe link/image URLs are dropped, ```type blocks become a grey box with a disabled Type button and
 * ```check blocks a dashed "Check my work" box (unknown check IDs are flagged).
 */
export function renderInstructionsPage(markdown: string, checkIds: Iterable<string>): string {
  const known = new Set(checkIds);
  const marked = new Marked({
    gfm: true,
    renderer: {
      html({ text, block }) {
        return block ? `<p>${escapeHtml(text)}</p>\n` : escapeHtml(text);
      },
      code({ text, lang }) {
        const language = (lang ?? '').trim().split(/\s+/)[0]?.toLowerCase();
        if (language === 'type') {
          return `<div class="lab-type-block"><pre><code>${escapeHtml(text)}</code></pre><button type="button" disabled>Type</button></div>\n`;
        }
        if (language === 'check') {
          const id = text.trim();
          const label = `<strong>Check my work:</strong> <code>${escapeHtml(id)}</code>`;
          return known.has(id)
            ? `<div class="lab-check-block" data-check="${escapeHtml(id)}">${label}</div>\n`
            : `<div class="lab-check-block lab-check-unknown" data-check="${escapeHtml(id)}">${label} <span class="lab-check-warning">Unknown check ID</span></div>\n`;
        }
        return false;
      },
      link({ href, title, tokens }) {
        const inner = this.parser.parseInline(tokens);
        if (!isSafeUrl(href)) return inner;
        const titleAttribute = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${escapeHtml(href)}"${titleAttribute} target="_blank" rel="noopener noreferrer">${inner}</a>`;
      },
      image({ href, text }) {
        if (!isSafeUrl(href) || /^\s*mailto:/i.test(href)) return escapeHtml(text);
        return false;
      },
    },
  });
  return marked.parse(markdown, { async: false });
}
