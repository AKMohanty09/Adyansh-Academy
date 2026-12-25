import katex from 'katex';

interface MathTextProps {
  text: string;
  className?: string;
}

/**
 * Safely renders text containing inline $...$ or display $$...$$ LaTeX math expressions.
 * Non-math prose is rendered strictly as React text nodes (no raw HTML injection).
 */
export function MathText({ text, className = '' }: MathTextProps) {
  if (!text) return null;

  const parts: Array<{ type: 'text' | 'math'; value: string; display?: boolean }> = [];
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('$$')) {
      parts.push({ type: 'math', value: raw.slice(2, -2), display: true });
    } else {
      parts.push({ type: 'math', value: raw.slice(1, -1), display: false });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    parts.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (part.type === 'text') {
          return <span key={idx}>{part.value}</span>;
        }
        const html = katex.renderToString(part.value, {
          displayMode: Boolean(part.display),
          throwOnError: false,
          strict: false,
          trust: false,
        });
        return (
          <span
            key={idx}
            className={part.display ? 'block my-2 overflow-x-auto' : 'inline-block px-0.5'}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
}
