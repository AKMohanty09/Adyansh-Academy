import { Fragment, useState, type RefObject } from 'react';
import {
  Bold,
  Code,
  Eye,
  EyeOff,
  Italic,
  Link2,
  Quote,
  Strikethrough,
  Underline,
  FileCode2,
  Sparkles,
} from 'lucide-react';
import {
  parseTelegramHtmlForPreview,
  type TelegramPreviewNode,
} from '../../utils/telegramHtml';

interface TelegramHtmlToolbarProps {
  value: string;
  onChange: (next: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  previewOpen?: boolean;
  onTogglePreview?: () => void;
  showPreviewToggle?: boolean;
  compact?: boolean;
}

function renderNodes(nodes: TelegramPreviewNode[], keyPrefix = 'n') {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (node.type === 'text') {
      return <Fragment key={key}>{node.text}</Fragment>;
    }
    const children = renderNodes(node.children, key);
    switch (node.tag) {
      case 'b':
        return (
          <strong key={key} className="font-bold text-slate-900 dark:text-slate-50">
            {children}
          </strong>
        );
      case 'i':
        return (
          <em key={key} className="italic">
            {children}
          </em>
        );
      case 'u':
        return (
          <span key={key} className="underline underline-offset-2">
            {children}
          </span>
        );
      case 's':
        return (
          <span key={key} className="line-through opacity-80">
            {children}
          </span>
        );
      case 'code':
        return (
          <code
            key={key}
            className="px-1 py-0.5 rounded bg-slate-200/80 dark:bg-surface-highest font-mono text-[12px] text-slate-900 dark:text-slate-100"
          >
            {children}
          </code>
        );
      case 'pre':
        return (
          <pre
            key={key}
            className="my-1.5 p-2.5 rounded-[8px] bg-slate-900 text-slate-100 font-mono text-[12px] overflow-x-auto whitespace-pre-wrap"
          >
            {children}
          </pre>
        );
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="my-1.5 pl-3 border-l-2 border-[var(--brand-primary)] text-slate-600 dark:text-slate-300 italic"
          >
            {children}
            {node.expandable && (
              <span className="ml-1.5 text-[10px] not-italic uppercase tracking-wide text-slate-400">
                (expandable)
              </span>
            )}
          </blockquote>
        );
      case 'spoiler':
        return (
          <span
            key={key}
            title="Telegram spoiler text"
            className="px-1 rounded bg-slate-800 dark:bg-slate-200 text-slate-100 dark:text-slate-900 select-none"
          >
            {children}
          </span>
        );
      case 'a':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--brand-primary)] underline underline-offset-2 break-all"
          >
            {children}
          </a>
        );
      default:
        return <Fragment key={key}>{children}</Fragment>;
    }
  });
}

export function TelegramHtmlPreview({
  html,
  emptyText = 'Nothing to preview yet.',
}: {
  html: string;
  emptyText?: string;
}) {
  const nodes = parseTelegramHtmlForPreview(html);
  if (nodes.length === 0) {
    return (
      <div className="p-3 rounded-[10px] border border-dashed border-slate-200 dark:border-outline-variant text-xs text-slate-400">
        {emptyText}
      </div>
    );
  }
  return (
    <div className="p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/80 dark:bg-surface-lowest text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
      <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-1.5">
        Telegram Preview
      </div>
      {renderNodes(nodes)}
    </div>
  );
}

export function TelegramHtmlToolbar({
  value,
  onChange,
  textareaRef,
  previewOpen = false,
  onTogglePreview,
  showPreviewToggle = true,
  compact = false,
}: TelegramHtmlToolbarProps) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');

  const wrapSelection = (openTag: string, closeTag: string, placeholder: string) => {
    const el = textareaRef.current;
    const start = el ? el.selectionStart : value.length;
    const end = el ? el.selectionEnd : value.length;
    const selected = value.slice(start, end) || placeholder;
    const next = `${value.slice(0, start)}${openTag}${selected}${closeTag}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const cursorStart = start + openTag.length;
      el.setSelectionRange(cursorStart, cursorStart + selected.length);
    });
  };

  const applyLink = () => {
    const trimmed = linkUrl.trim();
    if (!/^(?:https?:\/\/|tg:\/\/|mailto:)/i.test(trimmed)) return;
    wrapSelection(`<a href="${trimmed.replace(/"/g, '&quot;')}">`, '</a>', 'Open link');
    setLinkOpen(false);
    setLinkUrl('https://');
  };

  const btnCls = `${compact ? 'h-7 w-7' : 'h-8 w-8'} inline-flex items-center justify-center rounded-[8px] text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-surface-high transition-colors cursor-pointer`;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-1.5 py-1 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/90 dark:bg-surface-lowest">
        <div className="flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            title="Bold (<b>)"
            aria-label="Bold"
            onClick={() => wrapSelection('<b>', '</b>', 'bold text')}
            className={btnCls}
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Italic (<i>)"
            aria-label="Italic"
            onClick={() => wrapSelection('<i>', '</i>', 'italic text')}
            className={btnCls}
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Underline (<u>)"
            aria-label="Underline"
            onClick={() => wrapSelection('<u>', '</u>', 'underlined')}
            className={btnCls}
          >
            <Underline className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Strikethrough (<s>)"
            aria-label="Strikethrough"
            onClick={() => wrapSelection('<s>', '</s>', 'strikethrough')}
            className={btnCls}
          >
            <Strikethrough className="w-3.5 h-3.5" />
          </button>
          <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-outline-variant" aria-hidden="true" />
          <button
            type="button"
            title="Inline Code (<code>)"
            aria-label="Inline code"
            onClick={() => wrapSelection('<code>', '</code>', 'code')}
            className={btnCls}
          >
            <Code className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Code Block (<pre>)"
            aria-label="Code block"
            onClick={() => wrapSelection('<pre>', '</pre>', 'code block')}
            className={btnCls}
          >
            <FileCode2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Quote (<blockquote>)"
            aria-label="Blockquote"
            onClick={() => wrapSelection('<blockquote>', '</blockquote>', 'quote')}
            className={btnCls}
          >
            <Quote className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Spoiler (<tg-spoiler>)"
            aria-label="Spoiler"
            onClick={() => wrapSelection('<tg-spoiler>', '</tg-spoiler>', 'spoiler')}
            className={btnCls}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Insert Link (<a href>)"
            aria-label="Insert link"
            onClick={() => setLinkOpen((o) => !o)}
            className={`${btnCls} ${linkOpen ? 'bg-slate-200 dark:bg-surface-high text-[var(--brand-primary)]' : ''}`}
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {showPreviewToggle && onTogglePreview && (
          <button
            type="button"
            onClick={onTogglePreview}
            className={`inline-flex items-center gap-1 px-2.5 ${compact ? 'h-7' : 'h-8'} rounded-[8px] text-[11px] font-semibold transition-colors cursor-pointer ${
              previewOpen
                ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-surface-high'
            }`}
          >
            {previewOpen ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {previewOpen ? 'Hide Preview' : 'Preview'}
          </button>
        )}
      </div>

      {linkOpen && (
        <div className="flex items-center gap-2 p-2 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            placeholder="https://example.com or tg://..."
            className="flex-1 h-8 px-2.5 text-xs rounded-[8px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
          />
          <button
            type="button"
            onClick={applyLink}
            disabled={!/^(?:https?:\/\/|tg:\/\/|mailto:)/i.test(linkUrl.trim())}
            className="h-8 px-3 rounded-[8px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] disabled:opacity-50 text-xs font-semibold cursor-pointer"
          >
            Insert
          </button>
          <button
            type="button"
            onClick={() => setLinkOpen(false)}
            className="h-8 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
