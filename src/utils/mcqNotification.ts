import type { CourseStatus } from '../shared/types';

export const DEFAULT_MCQ_PUBLISH_TEMPLATE =
  'New Practice Test Published!\n\nSet: {setTitle}\nCourse: {courseName} ({chapterName})\nQuestions: {questionCount} | Duration: {durationMinutes} min | Marks: +{marksPerCorrect} / -{negativeMarking}\n\nStart the exam quickly to lock in your Official 1st Attempt and achieve your best rank on the leaderboard!';

export interface McqPublishTemplateVars {
  studentName: string;
  courseName: string;
  subjectName: string;
  chapterName: string;
  setTitle: string;
  durationMinutes: number;
  marksPerCorrect: number;
  negativeMarking: number;
  questionCount: number;
  platformName: string;
}

export function renderMcqPublishMessage(
  template: string | undefined | null,
  vars: McqPublishTemplateVars,
): string {
  const base = (template && template.trim()) || DEFAULT_MCQ_PUBLISH_TEMPLATE;
  const replacements: Record<string, string> = {
    '{studentName}': vars.studentName || 'Student',
    '{courseName}': vars.courseName || 'Course',
    '{subjectName}': vars.subjectName || 'Subject',
    '{chapterName}': vars.chapterName || 'Chapter',
    '{setTitle}': vars.setTitle || 'MCQ Set',
    '{durationMinutes}': String(vars.durationMinutes || 30),
    '{marksPerCorrect}': String(vars.marksPerCorrect ?? 2),
    '{negativeMarking}': String(vars.negativeMarking ?? 0.66),
    '{questionCount}': String(vars.questionCount ?? 0),
    '{platformName}': vars.platformName || 'Adyansh Academy',
  };
  let output = base;
  for (const [token, val] of Object.entries(replacements)) {
    output = output.split(token).join(val);
  }
  return output.trim();
}

export function escapeHtmlForTelegram(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatMcqPublishTelegramHtml(
  template: string | undefined | null,
  vars: McqPublishTemplateVars,
): string {
  const rendered = renderMcqPublishMessage(template, vars);
  const safeBody = escapeHtmlForTelegram(rendered);
  const safeTitle = escapeHtmlForTelegram(vars.setTitle || 'New MCQ Set');
  const safeCourse = escapeHtmlForTelegram(vars.courseName || 'Course');
  return `<b>📝 ${safeTitle} — Now Live!</b>\n<i>${safeCourse}</i>\n\n${safeBody}`;
}

export function shouldAutoNotifyOnMcqSetSave(params: {
  mode: 'create' | 'edit';
  previousStatus?: CourseStatus;
  nextStatus: CourseStatus;
  notifyStudents?: boolean;
}): boolean {
  if (params.nextStatus !== 'published') return false;
  if (params.mode === 'create') {
    return params.notifyStudents === true;
  }
  if (params.notifyStudents === false) return false;
  if (params.notifyStudents === true) return true;
  return params.previousStatus !== 'published';
}
