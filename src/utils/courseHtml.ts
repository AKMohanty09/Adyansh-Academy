/**
 * Safe HTML allowlist sanitizer & AST parser for rich course descriptions.
 * Supports headings (h1-h4), paragraphs, bold, italic, underline, lists,
 * blockquotes, horizontal rules, line breaks, and safe links (http/https/mailto)
 * without ever calling dangerouslySetInnerHTML.
 */

export const MAX_COURSE_DESCRIPTION_LENGTH = 20_000;

export type CourseHtmlTag =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'p'
  | 'br'
  | 'strong'
  | 'em'
  | 'u'
  | 'ul'
  | 'ol'
  | 'li'
  | 'blockquote'
  | 'hr'
  | 'a';

export interface CourseHtmlTextNode {
  type: 'text';
  text: string;
}

export interface CourseHtmlElementNode {
  type: 'element';
  tag: CourseHtmlTag;
  href?: string;
  children: CourseHtmlNode[];
}

export type CourseHtmlNode = CourseHtmlTextNode | CourseHtmlElementNode;

const ALLOWED_TAG_MAP: Record<string, CourseHtmlTag> = {
  h1: 'h1',
  h2: 'h2',
  h3: 'h3',
  h4: 'h4',
  p: 'p',
  div: 'p',
  br: 'br',
  strong: 'strong',
  b: 'strong',
  em: 'em',
  i: 'em',
  u: 'u',
  ul: 'ul',
  ol: 'ol',
  li: 'li',
  blockquote: 'blockquote',
  hr: 'hr',
  a: 'a',
};

const VOID_TAGS = new Set<CourseHtmlTag>(['br', 'hr']);

const DANGEROUS_BLOCK_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'svg',
  'math',
  'template',
  'textarea',
  'title',
]);

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

export function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isSafeCourseLinkUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = decodeHtmlEntities(raw).trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractHrefAttribute(rawAttrs: string): string | null {
  const match = rawAttrs.match(/(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  if (!match) return null;
  const value = match[1] ?? match[2] ?? match[3] ?? '';
  return isSafeCourseLinkUrl(value);
}

/**
 * Strip dangerous blocks, disallowed tags, inline event handlers, and unsafe URLs.
 * Plain text (no HTML tags) is preserved as clean paragraphs.
 */
export function parseCourseHtmlToAst(rawInput?: string): CourseHtmlNode[] {
  if (!rawInput) return [];
  const truncated = rawInput.slice(0, MAX_COURSE_DESCRIPTION_LENGTH);

  // Strip HTML comments and normalize CRLF
  const cleaned = truncated.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n?/g, '\n');

  // If the string contains no HTML tags at all, convert blank-line paragraphs & single newlines cleanly
  const hasAnyTag = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/i.test(cleaned);
  if (!hasAnyTag) {
    return cleaned
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean)
      .map((block): CourseHtmlElementNode => {
        const lines = block.split('\n');
        const children: CourseHtmlNode[] = [];
        lines.forEach((line, idx) => {
          if (idx > 0) children.push({ type: 'element', tag: 'br', children: [] });
          children.push({ type: 'text', text: line });
        });
        return { type: 'element', tag: 'p', children };
      });
  }

  const root: CourseHtmlElementNode = { type: 'element', tag: 'p', children: [] };
  const stack: CourseHtmlElementNode[] = [root];
  let dangerousDepth = 0;
  let currentDangerousTag = '';

  const tokenRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)([^<>]*?)(\/?)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex && dangerousDepth === 0) {
      const textChunk = cleaned.slice(lastIndex, match.index);
      if (textChunk) {
        stack[stack.length - 1].children.push({
          type: 'text',
          text: decodeHtmlEntities(textChunk),
        });
      }
    }
    lastIndex = tokenRe.lastIndex;

    const full = match[0];
    const isClosing = full.startsWith('</');
    const rawTag = match[1].toLowerCase();
    const rawAttrs = match[2] || '';
    const isSelfClosing = Boolean(match[3]);

    if (DANGEROUS_BLOCK_TAGS.has(rawTag)) {
      if (isClosing) {
        if (dangerousDepth > 0 && rawTag === currentDangerousTag) {
          dangerousDepth -= 1;
          if (dangerousDepth === 0) currentDangerousTag = '';
        }
      } else if (!isSelfClosing) {
        if (dangerousDepth === 0) currentDangerousTag = rawTag;
        dangerousDepth += 1;
      }
      continue;
    }

    if (dangerousDepth > 0) continue;

    const mappedTag = ALLOWED_TAG_MAP[rawTag];
    if (!mappedTag) continue;

    if (isClosing) {
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tag === mappedTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const node: CourseHtmlElementNode = {
      type: 'element',
      tag: mappedTag,
      children: [],
    };

    if (mappedTag === 'a') {
      const safeHref = extractHrefAttribute(rawAttrs);
      if (!safeHref) continue;
      node.href = safeHref;
    }

    stack[stack.length - 1].children.push(node);
    if (!VOID_TAGS.has(mappedTag) && !isSelfClosing) {
      stack.push(node);
    }
  }

  if (lastIndex < cleaned.length && dangerousDepth === 0) {
    const tail = cleaned.slice(lastIndex);
    if (tail) {
      stack[stack.length - 1].children.push({
        type: 'text',
        text: decodeHtmlEntities(tail),
      });
    }
  }

  return root.children;
}

function serializeNodes(nodes: CourseHtmlNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return escapeHtml(node.text);
      if (VOID_TAGS.has(node.tag)) return `<${node.tag}>`;
      const inner = serializeNodes(node.children);
      if (node.tag === 'a' && node.href) {
        return `<a href="${escapeHtml(node.href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
      }
      return `<${node.tag}>${inner}</${node.tag}>`;
    })
    .join('');
}

/**
 * Produce clean allowlisted HTML string for safe server storage.
 */
export function sanitizeCourseHtml(rawInput?: string): string {
  const ast = parseCourseHtmlToAst(rawInput);
  return serializeNodes(ast).trim();
}

/**
 * Strip HTML tags to plain text (useful for OG tags, WhatsApp previews, search matching).
 */
export function stripCourseHtmlToText(rawInput?: string, maxLength = 240): string {
  const collect = (nodes: CourseHtmlNode[]): string =>
    nodes
      .map((node) => {
        if (node.type === 'text') return node.text;
        if (node.tag === 'br' || node.tag === 'hr') return ' ';
        const inner = collect(node.children);
        if (['h1', 'h2', 'h3', 'h4', 'p', 'li', 'blockquote'].includes(node.tag)) {
          return ` ${inner} `;
        }
        return inner;
      })
      .join('');

  const text = collect(parseCourseHtmlToAst(rawInput)).replace(/\s+/g, ' ').trim();
  if (maxLength > 0 && text.length > maxLength) {
    return `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
  }
  return text;
}
