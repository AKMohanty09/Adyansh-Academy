/**
 * Strict allowlist SVG sanitizer for uploaded category icons.
 * Rejects scripts, event handlers, foreignObject, iframes, embedded HTML,
 * javascript:/data: URIs, and external entity / DTD declarations.
 */

const DANGEROUS_TAG_RE = /<\s*\/?\s*(script|foreignObject|iframe|object|embed|applet|link|meta|style|form|input|button|textarea|select|audio|video|canvas|base|animate|animateTransform|set|handler|listener)\b[^>]*>/gi;
const DANGEROUS_BLOCK_RE = /<\s*(script|foreignObject|iframe|object|embed|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const DOCTYPE_ENTITY_RE = /<!\s*(DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b[^>]*>/gi;
const XML_PI_RE = /<\?[\s\S]*?\?>/g;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const EVENT_ATTR_RE = /\s+on[a-zA-Z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const HREF_ATTR_RE = /\s+(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const CSS_URL_RE = /url\s*\(\s*(?:"[^"]*"|'[^']*'|[^)]+)\s*\)/gi;

export interface SvgValidationResult {
  ok: true;
  sanitizedSvg: string;
  buffer: Buffer;
}

export interface SvgValidationError {
  ok: false;
  error: string;
}

export function sanitizeSvgIcon(rawSvg: string | Buffer): SvgValidationResult | SvgValidationError {
  const input = (Buffer.isBuffer(rawSvg) ? rawSvg.toString('utf8') : String(rawSvg || '')).trim();
  if (!input) {
    return { ok: false, error: 'SVG file is empty.' };
  }
  if (input.length > 250_000) {
    return { ok: false, error: 'SVG icon must be smaller than 250 KB.' };
  }

  // Reject binary null bytes
  if (input.includes('\0')) {
    return { ok: false, error: 'SVG icon contains invalid binary bytes.' };
  }

  // Reject script/entity attacks upfront as well as stripping
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(input)) {
    return { ok: false, error: 'SVG icon must not contain DOCTYPE or ENTITY declarations.' };
  }
  if (/<\s*script\b/i.test(input) || /<\s*foreignObject\b/i.test(input)) {
    return { ok: false, error: 'SVG icon contains disallowed executable elements.' };
  }
  if (/javascript\s*:/i.test(input) || /vbscript\s*:/i.test(input)) {
    return { ok: false, error: 'SVG icon contains disallowed script URIs.' };
  }

  let cleaned = input
    .replace(XML_PI_RE, '')
    .replace(COMMENT_RE, '')
    .replace(DOCTYPE_ENTITY_RE, '')
    .replace(DANGEROUS_BLOCK_RE, '')
    .replace(DANGEROUS_TAG_RE, '')
    .replace(EVENT_ATTR_RE, '');

  // Strip any external or non-fragment href / xlink:href references
  cleaned = cleaned.replace(HREF_ATTR_RE, (full, g1, g2, g3) => {
    const val = String(g1 ?? g2 ?? g3 ?? '').trim();
    if (val.startsWith('#') && /^#[a-zA-Z0-9_.:-]+$/.test(val)) {
      return full;
    }
    return '';
  });

  // Allow only internal url(#id) references inside style/fill/stroke attributes
  cleaned = cleaned.replace(CSS_URL_RE, (match) => {
    const inner = match.replace(/^url\s*\(\s*|\s*\)$/gi, '').replace(/^["']|["']$/g, '').trim();
    if (inner.startsWith('#') && /^#[a-zA-Z0-9_.:-]+$/.test(inner)) {
      return `url(${inner})`;
    }
    return 'none';
  });

  // Must start with <svg and end with </svg>
  const svgStart = cleaned.search(/<\s*svg\b/i);
  const svgEndMatch = cleaned.match(/<\/\s*svg\s*>/i);
  if (svgStart === -1 || !svgEndMatch || svgEndMatch.index === undefined) {
    return { ok: false, error: 'Uploaded file is not a valid SVG document.' };
  }
  const endIdx = svgEndMatch.index + svgEndMatch[0].length;
  cleaned = cleaned.slice(svgStart, endIdx).trim();

  // Ensure XML-safe xmlns attribute is present on root <svg>
  cleaned = cleaned.replace(/^<\s*svg\b([^>]*)>/i, (_full, attrs: string) => {
    const hasXmlns = /\bxmlns\s*=/i.test(attrs);
    return hasXmlns ? `<svg${attrs}>` : `<svg xmlns="http://www.w3.org/2000/svg"${attrs}>`;
  });

  // Final safety check
  if (/\bon[a-z]+\s*=/i.test(cleaned) || /<\s*script\b/i.test(cleaned) || /<\s*foreignObject\b/i.test(cleaned)) {
    return { ok: false, error: 'SVG icon failed security validation.' };
  }

  return {
    ok: true,
    sanitizedSvg: cleaned,
    buffer: Buffer.from(cleaned, 'utf8'),
  };
}
