/**
 * Shared Telegram HTML sanitization, plain-text conversion, and length helpers.
 *
 * Telegram Bot API reference:
 * - Supported HTML tags for messages / captions:
 *   <b>, <strong>, <i>, <em>, <u>, <ins>, <s>, <strike>, <del>,
 *   <span class="tg-spoiler">, <tg-spoiler>, <code>, <pre>,
 *   <blockquote [expandable]>, <a href="...">
 * - Allowed URL schemes in <a href>: http://, https://, tg://, mailto:
 * - setChatDescription accepts plain text ONLY (0–255 chars).
 * - Photo captions accept up to 1024 plain-text chars (after HTML entity parsing).
 * - Text messages accept up to 4096 plain-text chars (we cap composers at 3500–4096).
 */

export const TELEGRAM_HTML_MAX_MESSAGE = 4096;
export const TELEGRAM_HTML_MAX_CAPTION = 1024;
export const TELEGRAM_DESCRIPTION_MAX = 255;

const SIMPLE_ALLOWED_TAGS = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'strike',
  'del',
  'tg-spoiler',
  'code',
  'pre',
]);

const ALLOWED_SCHEMES = /^(?:https?:\/\/|tg:\/\/|mailto:)/i;

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Decode common HTML entities back to plain text.
 * Handles named entities plus decimal/hex numeric references.
 */
export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&amp;/gi, '&');
}

/**
 * Escape raw text so it can be safely inserted inside a Telegram HTML message.
 * Preserves already-escaped entities? No—always escapes `&`, `<`, `>`.
 */
function escapeTextPreservingEntities(segment: string): string {
  return segment
    .replace(/&(?!(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Extract a single attribute value from an HTML tag's attribute string.
 */
function extractAttr(attrs: string, name: string): string | null {
  const re = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
    'i'
  );
  const match = re.exec(attrs);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').trim();
}

/**
 * Parse and validate an `<a href="...">` URL for Telegram HTML.
 */
function sanitizeHref(rawHref: string | null): string | null {
  if (!rawHref) return null;
  const decoded = decodeHtmlEntities(rawHref).trim();
  if (!ALLOWED_SCHEMES.test(decoded)) return null;
  // Block control chars / whitespace inside URL schemes
  if (/[\u0000-\u001f\u007f]/.test(decoded)) return null;
  return decoded;
}

/**
 * Sanitize and auto-balance user-supplied HTML so it strictly conforms to the
 * subset supported by Telegram Bot API `parse_mode: 'HTML'`.
 *
 * - Converts `<br>`, `</p>`, `</div>` into newlines.
 * - Drops dangerous/unsupported tags (escaping script/style content or stripping wrapper).
 * - Strips all unsupported attributes; allows `href` (http/https/tg/mailto) on `<a>`,
 *   `class="tg-spoiler"` on `<span>`, `expandable` on `<blockquote>`, and
 *   `class="language-*"` on `<code>` inside `<pre>`.
 * - Auto-closes any unclosed tags in LIFO order and ignores stray closing tags.
 */
export function sanitizeTelegramHtml(raw: string): string {
  if (!raw) return '';

  // Normalize line endings and convert HTML block/break tags to newlines.
  let source = String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Completely remove script/style blocks including their contents
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<(?:p|div|ul|ol|h[1-6]|tr)\b[^>]*>/gi, '')
    .replace(/<li\b[^>]*>/gi, '• ');

  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?\/?>/g;
  const stack: string[] = [];
  const out: string[] = [];
  let lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(source)) !== null) {
    if (match.index > lastIndex) {
      out.push(escapeTextPreservingEntities(source.slice(lastIndex, match.index)));
    }
    lastIndex = match.index + match[0].length;

    const fullTag = match[0];
    const isClosing = fullTag.startsWith('</');
    const isSelfClosing = /\/>$/.test(fullTag);
    const tagName = match[1].toLowerCase();
    const attrs = match[2] || '';

    if (isClosing) {
      const idx = stack.lastIndexOf(tagName);
      if (idx === -1) {
        // Ignore stray closing tag
        continue;
      }
      // Close any inner open tags first to keep strict nesting
      while (stack.length > idx) {
        const openTag = stack.pop()!;
        out.push(`</${openTag}>`);
      }
      continue;
    }

    if (isSelfClosing) {
      continue;
    }

    // Allowed simple tags
    if (SIMPLE_ALLOWED_TAGS.has(tagName)) {
      if (tagName === 'code' && stack[stack.length - 1] === 'pre') {
        const cls = extractAttr(attrs, 'class');
        const langMatch = cls ? /^language-([a-zA-Z0-9_+-]{1,32})$/.exec(cls) : null;
        if (langMatch) {
          out.push(`<code class="language-${langMatch[1]}">`);
        } else {
          out.push('<code>');
        }
      } else {
        out.push(`<${tagName}>`);
      }
      stack.push(tagName);
      continue;
    }

    if (tagName === 'blockquote') {
      const isExpandable = /\bexpandable\b/i.test(attrs);
      out.push(isExpandable ? '<blockquote expandable>' : '<blockquote>');
      stack.push('blockquote');
      continue;
    }

    if (tagName === 'span') {
      const cls = extractAttr(attrs, 'class');
      if (cls && cls.split(/\s+/).includes('tg-spoiler')) {
        out.push('<span class="tg-spoiler">');
        stack.push('span');
      }
      continue;
    }

    if (tagName === 'a') {
      const safeHref = sanitizeHref(extractAttr(attrs, 'href'));
      if (safeHref) {
        out.push(`<a href="${escapeHtmlAttr(safeHref)}">`);
        stack.push('a');
      }
      continue;
    }

    // Any other unknown HTML tag is stripped cleanly (inner text preserved).
  }

  if (lastIndex < source.length) {
    out.push(escapeTextPreservingEntities(source.slice(lastIndex)));
  }

  // Auto-close any remaining open tags in LIFO order
  while (stack.length > 0) {
    const openTag = stack.pop()!;
    out.push(`</${openTag}>`);
  }

  return out
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Convert HTML (or plain text) into clean plain text suitable for Telegram's
 * `setChatDescription` (which strictly does NOT support HTML parsing) and
 * for accurate character counting against Telegram's entity-parsed limits.
 */
export function htmlToTelegramPlainText(raw: string, maxLength?: number): string {
  if (!raw) return '';

  let text = String(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<\/blockquote>/gi, '\n')
    // Strip all remaining HTML tags
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, '');

  text = decodeHtmlEntities(text)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (typeof maxLength === 'number' && maxLength > 0 && text.length > maxLength) {
    return text.slice(0, maxLength).trimEnd();
  }
  return text;
}

/**
 * Returns the character count Telegram sees after parsing HTML entities and tags.
 */
export function getTelegramPlainTextLength(html: string): number {
  return htmlToTelegramPlainText(sanitizeTelegramHtml(html)).length;
}

/**
 * Safe AST token types for rendering a Telegram HTML preview in React
 * without using `dangerouslySetInnerHTML`.
 */
export type TelegramPreviewNode =
  | { type: 'text'; text: string }
  | {
      type: 'element';
      tag: 'b' | 'i' | 'u' | 's' | 'code' | 'pre' | 'blockquote' | 'spoiler' | 'a';
      href?: string;
      expandable?: boolean;
      children: TelegramPreviewNode[];
    };

/**
 * Parse sanitized Telegram HTML into a safe React-renderable AST.
 */
export function parseTelegramHtmlForPreview(raw: string): TelegramPreviewNode[] {
  const sanitized = sanitizeTelegramHtml(raw);
  const root: { children: TelegramPreviewNode[]; tag?: string } = { children: [] };
  const stack: Array<{ tag: string; node: { type: 'element'; tag: any; href?: string; expandable?: boolean; children: TelegramPreviewNode[] } }> = [];

  const currentChildren = () =>
    stack.length > 0 ? stack[stack.length - 1].node.children : root.children;

  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(sanitized)) !== null) {
    if (match.index > lastIndex) {
      const text = decodeHtmlEntities(sanitized.slice(lastIndex, match.index));
      if (text) currentChildren().push({ type: 'text', text });
    }
    lastIndex = match.index + match[0].length;

    const fullTag = match[0];
    const isClosing = fullTag.startsWith('</');
    const tagName = match[1].toLowerCase();
    const attrs = match[2] || '';

    if (isClosing) {
      const idx = stack.map((s) => s.tag).lastIndexOf(tagName);
      if (idx !== -1) {
        stack.length = idx;
      }
      continue;
    }

    let mappedTag: 'b' | 'i' | 'u' | 's' | 'code' | 'pre' | 'blockquote' | 'spoiler' | 'a' | null = null;
    let href: string | undefined;
    let expandable: boolean | undefined;

    if (tagName === 'b' || tagName === 'strong') mappedTag = 'b';
    else if (tagName === 'i' || tagName === 'em') mappedTag = 'i';
    else if (tagName === 'u' || tagName === 'ins') mappedTag = 'u';
    else if (tagName === 's' || tagName === 'strike' || tagName === 'del') mappedTag = 's';
    else if (tagName === 'code') mappedTag = 'code';
    else if (tagName === 'pre') mappedTag = 'pre';
    else if (tagName === 'blockquote') {
      mappedTag = 'blockquote';
      expandable = /\bexpandable\b/i.test(attrs);
    } else if (tagName === 'tg-spoiler' || tagName === 'span') {
      mappedTag = 'spoiler';
    } else if (tagName === 'a') {
      const safeHref = sanitizeHref(extractAttr(attrs, 'href'));
      if (safeHref) {
        mappedTag = 'a';
        href = safeHref;
      }
    }

    if (!mappedTag) continue;

    const node: Extract<TelegramPreviewNode, { type: 'element' }> = {
      type: 'element',
      tag: mappedTag,
      ...(href ? { href } : {}),
      ...(expandable ? { expandable } : {}),
      children: [],
    };
    currentChildren().push(node);
    stack.push({ tag: tagName, node });
  }

  if (lastIndex < sanitized.length) {
    const text = decodeHtmlEntities(sanitized.slice(lastIndex));
    if (text) currentChildren().push({ type: 'text', text });
  }

  return root.children;
}

/**
 * Utility exported for unit tests & escaping raw user text inside HTML templates.
 */
export { escapeHtmlText };
