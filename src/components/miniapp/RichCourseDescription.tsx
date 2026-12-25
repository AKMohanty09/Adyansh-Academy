import type { ReactNode } from 'react';
import { parseCourseHtmlToAst, type CourseHtmlNode } from '../../utils/courseHtml';

interface RichCourseDescriptionProps {
  html: string;
  emptyFallback?: string;
  className?: string;
}

function renderNode(node: CourseHtmlNode, key: string): ReactNode {
  if (node.type === 'text') {
    return node.text;
  }

  const children = node.children.map((child, idx) => renderNode(child, `${key}-${idx}`));

  switch (node.tag) {
    case 'h1':
      return (
        <h2
          key={key}
          className="font-display text-xl font-bold tracking-[-0.015em] text-slate-900 dark:text-on-surface pt-3 first:pt-0 leading-snug"
        >
          {children}
        </h2>
      );
    case 'h2':
      return (
        <h3
          key={key}
          className="font-display text-lg font-bold tracking-[-0.01em] text-slate-900 dark:text-on-surface pt-2.5 first:pt-0 leading-snug"
        >
          {children}
        </h3>
      );
    case 'h3':
      return (
        <h4
          key={key}
          className="font-display text-[15px] font-bold text-slate-900 dark:text-on-surface pt-2 first:pt-0 leading-snug"
        >
          {children}
        </h4>
      );
    case 'h4':
      return (
        <h5
          key={key}
          className="font-display text-sm font-semibold text-slate-900 dark:text-on-surface pt-1.5 first:pt-0"
        >
          {children}
        </h5>
      );
    case 'p':
      return (
        <p key={key} className="text-sm leading-[1.65] text-slate-700 dark:text-on-surface-variant break-words">
          {children}
        </p>
      );
    case 'br':
      return <br key={key} />;
    case 'strong':
      return (
        <strong key={key} className="font-semibold text-slate-900 dark:text-on-surface">
          {children}
        </strong>
      );
    case 'em':
      return (
        <em key={key} className="italic">
          {children}
        </em>
      );
    case 'u':
      return (
        <u key={key} className="underline underline-offset-2 decoration-slate-400 dark:decoration-slate-500">
          {children}
        </u>
      );
    case 'ul':
      return (
        <ul key={key} className="list-disc pl-5 space-y-1.5 text-sm leading-[1.6] text-slate-700 dark:text-on-surface-variant">
          {children}
        </ul>
      );
    case 'ol':
      return (
        <ol key={key} className="list-decimal pl-5 space-y-1.5 text-sm leading-[1.6] text-slate-700 dark:text-on-surface-variant">
          {children}
        </ol>
      );
    case 'li':
      return (
        <li key={key} className="pl-0.5 marker:text-[var(--brand-text)]">
          {children}
        </li>
      );
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="border-l-2 border-[var(--brand-primary)] pl-3.5 py-1 text-sm italic text-slate-600 dark:text-on-surface-variant bg-[var(--brand-soft)]/50 rounded-r-lg"
        >
          {children}
        </blockquote>
      );
    case 'hr':
      return <hr key={key} className="border-slate-200 dark:border-outline-variant my-3" />;
    case 'a':
      return (
        <a
          key={key}
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[var(--brand-text)] underline underline-offset-2 hover:opacity-80 break-words"
        >
          {children}
        </a>
      );
    default:
      return <span key={key}>{children}</span>;
  }
}

export function RichCourseDescription({
  html,
  emptyFallback = 'Complete structured learning batch with subjects, chapters, and MCQ practice tests.',
  className = '',
}: RichCourseDescriptionProps) {
  const ast = parseCourseHtmlToAst(html?.trim() ? html : emptyFallback);

  return (
    <div className={`space-y-2.5 ${className}`}>
      {ast.map((node, idx) => renderNode(node, `rcd-${idx}`))}
    </div>
  );
}
