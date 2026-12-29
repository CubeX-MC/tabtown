/**
 * Zero-dependency, XSS-proof safe Markdown subset parser (zero DOM).
 * Disallows ALL raw HTML tags, inline scripts, and unsafe link schemes.
 * Produces structured AST blocks that React renders strictly as text nodes.
 */
import { validatePointerUri } from './mediaRelic.js';

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'italic'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string };

export type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3; inlines: InlineNode[] }
  | { type: 'paragraph'; inlines: InlineNode[] }
  | { type: 'blockquote'; inlines: InlineNode[] }
  | { type: 'list_item'; inlines: InlineNode[] }
  | { type: 'code_block'; lang: string; code: string };

export const escapeHtmlText = (input: string): string =>
  input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const INLINE_RE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s\n]+\))/g;

export const parseInlineMd = (text: string): InlineNode[] => {
  const nodes: InlineNode[] = [];
  let lastIndex = 0;
  INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push({ type: 'bold', value: token.slice(2, -2) });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push({ type: 'italic', value: token.slice(1, -1) });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push({ type: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('[')) {
      const sep = token.indexOf('](');
      const label = token.slice(1, sep);
      const rawUrl = token.slice(sep + 2, -1);
      const checked = validatePointerUri(rawUrl);
      if (checked.ok) {
        nodes.push({ type: 'link', label, href: rawUrl });
      } else {
        // Unsafe scheme (e.g. javascript:, data:, http:, file:) rendered strictly as plain text
        nodes.push({ type: 'text', value: label });
      }
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    nodes.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return nodes.length > 0 ? nodes : [{ type: 'text', value: text }];
};

export const parseSafeMarkdown = (source: string): MdBlock[] => {
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  const blocks: MdBlock[] = [];
  let inCode = false;
  let codeLang = '';
  let codeBuf: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        blocks.push({ type: 'code_block', lang: codeLang, code: codeBuf.join('\n') });
        inCode = false;
        codeLang = '';
        codeBuf = [];
      } else {
        inCode = true;
        codeLang = line.trim().slice(3).trim().slice(0, 24);
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('### ')) {
      blocks.push({ type: 'heading', level: 3, inlines: parseInlineMd(trimmed.slice(4)) });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'heading', level: 2, inlines: parseInlineMd(trimmed.slice(3)) });
    } else if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'heading', level: 1, inlines: parseInlineMd(trimmed.slice(2)) });
    } else if (trimmed.startsWith('> ')) {
      blocks.push({ type: 'blockquote', inlines: parseInlineMd(trimmed.slice(2)) });
    } else if (/^[-*]\s+/.test(trimmed)) {
      blocks.push({ type: 'list_item', inlines: parseInlineMd(trimmed.replace(/^[-*]\s+/, '')) });
    } else {
      blocks.push({ type: 'paragraph', inlines: parseInlineMd(trimmed) });
    }
  }

  if (inCode && codeBuf.length > 0) {
    blocks.push({ type: 'code_block', lang: codeLang, code: codeBuf.join('\n') });
  }
  return blocks;
};

/** Renders safe Markdown to escaped HTML string (for tests/sanitization checks; UI uses React nodes). */
export const renderSafeMarkdownHtml = (source: string): string => {
  const renderInlines = (nodes: InlineNode[]): string =>
    nodes
      .map((n) => {
        if (n.type === 'bold') return `<strong>${escapeHtmlText(n.value)}</strong>`;
        if (n.type === 'italic') return `<em>${escapeHtmlText(n.value)}</em>`;
        if (n.type === 'code') return `<code>${escapeHtmlText(n.value)}</code>`;
        if (n.type === 'link') {
          return `<a data-safe-href="${escapeHtmlText(n.href)}">${escapeHtmlText(n.label)}</a>`;
        }
        return escapeHtmlText(n.value);
      })
      .join('');

  return parseSafeMarkdown(source)
    .map((b) => {
      if (b.type === 'heading') return `<h${b.level}>${renderInlines(b.inlines)}</h${b.level}>`;
      if (b.type === 'blockquote') return `<blockquote>${renderInlines(b.inlines)}</blockquote>`;
      if (b.type === 'list_item') return `<li>${renderInlines(b.inlines)}</li>`;
      if (b.type === 'code_block') return `<pre><code>${escapeHtmlText(b.code)}</code></pre>`;
      return `<p>${renderInlines(b.inlines)}</p>`;
    })
    .join('\n');
};
