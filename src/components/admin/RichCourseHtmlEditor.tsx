import { useRef, useState } from 'react';
import {
  Bold,
  Eye,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Underline,
  Code2,
} from 'lucide-react';
import { MAX_COURSE_DESCRIPTION_LENGTH } from '../../utils/courseHtml';
import { RichCourseDescription } from '../miniapp/RichCourseDescription';

interface RichCourseHtmlEditorProps {
  value: string;
  onChange: (next: string) => void;
}

export function RichCourseHtmlEditor({ value, onChange }: RichCourseHtmlEditorProps) {
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const wrapSelection = (before: string, after: string, fallback: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${before}${fallback}${after}`.slice(0, MAX_COURSE_DESCRIPTION_LENGTH));
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const inner = selected || fallback;
    const next = `${value.slice(0, start)}${before}${inner}${after}${value.slice(end)}`.slice(
      0,
      MAX_COURSE_DESCRIPTION_LENGTH,
    );
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursorStart = start + before.length;
      const cursorEnd = cursorStart + inner.length;
      el.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${snippet}`.slice(0, MAX_COURSE_DESCRIPTION_LENGTH));
      return;
    }
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}${snippet}${value.slice(end)}`.slice(
      0,
      MAX_COURSE_DESCRIPTION_LENGTH,
    );
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = Math.min(next.length, start + snippet.length);
      el.setSelectionRange(pos, pos);
    });
  };

  const tools = [
    {
      label: 'Heading 2',
      icon: Heading2,
      action: () => wrapSelection('<h2>', '</h2>\n', 'Section Heading'),
    },
    {
      label: 'Heading 3',
      icon: Heading3,
      action: () => wrapSelection('<h3>', '</h3>\n', 'Subheading'),
    },
    {
      label: 'Paragraph',
      icon: Pilcrow,
      action: () => wrapSelection('<p>', '</p>\n', 'Write paragraph details here...'),
    },
    {
      label: 'Bold',
      icon: Bold,
      action: () => wrapSelection('<strong>', '</strong>', 'important text'),
    },
    {
      label: 'Italic',
      icon: Italic,
      action: () => wrapSelection('<em>', '</em>', 'emphasized text'),
    },
    {
      label: 'Underline',
      icon: Underline,
      action: () => wrapSelection('<u>', '</u>', 'underlined text'),
    },
    {
      label: 'Bullet List',
      icon: List,
      action: () => insertSnippet('<ul>\n  <li>Key highlight 1</li>\n  <li>Key highlight 2</li>\n</ul>\n'),
    },
    {
      label: 'Numbered List',
      icon: ListOrdered,
      action: () => insertSnippet('<ol>\n  <li>Step 1</li>\n  <li>Step 2</li>\n</ol>\n'),
    },
    {
      label: 'Quote',
      icon: Quote,
      action: () => wrapSelection('<blockquote>', '</blockquote>\n', 'Highlighted note for students'),
    },
    {
      label: 'Link',
      icon: Link2,
      action: () => wrapSelection('<a href="https://">', '</a>', 'Link Text'),
    },
    {
      label: 'Divider',
      icon: Minus,
      action: () => insertSnippet('\n<hr />\n'),
    },
  ];

  const charCount = value.length;

  return (
    <div className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-lowest overflow-hidden focus-within:ring-2 focus-within:ring-[var(--brand-primary)]">
      {/* Toolbar & Mode Switcher */}
      <div className="px-2.5 py-2 border-b border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-low flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {mode === 'write' &&
            tools.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.label}
                  type="button"
                  onClick={tool.action}
                  title={tool.label}
                  aria-label={tool.label}
                  className="h-7 w-7 rounded-[7px] border border-transparent hover:border-slate-200 dark:hover:border-outline-variant hover:bg-white dark:hover:bg-surface-high text-slate-600 dark:text-on-surface-variant inline-flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          {mode === 'preview' && (
            <span className="text-[11px] font-medium text-slate-500 dark:text-outline px-1.5">
              Safe live preview as shown to students
            </span>
          )}
        </div>

        <div className="inline-flex rounded-[9px] border border-slate-200 dark:border-outline-variant p-0.5 bg-white dark:bg-surface-lowest shrink-0">
          <button
            type="button"
            onClick={() => setMode('write')}
            className={`h-6 px-2.5 rounded-[7px] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              mode === 'write'
                ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                : 'text-slate-500 dark:text-outline hover:text-slate-800 dark:hover:text-on-surface'
            }`}
          >
            <Code2 className="w-3 h-3" />
            HTML
          </button>
          <button
            type="button"
            onClick={() => setMode('preview')}
            className={`h-6 px-2.5 rounded-[7px] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              mode === 'preview'
                ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                : 'text-slate-500 dark:text-outline hover:text-slate-800 dark:hover:text-on-surface'
            }`}
          >
            <Eye className="w-3 h-3" />
            Preview
          </button>
        </div>
      </div>

      {/* Write / Preview Area */}
      {mode === 'write' ? (
        <textarea
          ref={textareaRef}
          rows={7}
          maxLength={MAX_COURSE_DESCRIPTION_LENGTH}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="<h2>Course Overview</h2>&#10;<p>Describe syllabus, batch schedule, features, and exam strategy...</p>"
          data-code-editor="true"
          className="w-full p-3 text-xs sm:text-sm leading-relaxed bg-white dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none resize-y min-h-[150px]"
        />
      ) : (
        <div className="p-4 min-h-[150px] max-h-[300px] overflow-y-auto bg-white dark:bg-surface-container">
          <RichCourseDescription
            html={value}
            emptyFallback="Nothing to preview yet. Switch back to HTML to write your course description."
          />
        </div>
      )}

      {/* Footer Info */}
      <div className="px-3 py-1.5 border-t border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-outline">
        <span>Supports headings, paragraphs, bold, italic, lists, quotes &amp; links (sanitized).</span>
        <span className="font-medium tabular-nums shrink-0">
          {charCount.toLocaleString('en-IN')} / {MAX_COURSE_DESCRIPTION_LENGTH.toLocaleString('en-IN')}
        </span>
      </div>
    </div>
  );
}
