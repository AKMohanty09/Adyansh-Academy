import { useEffect, useState, type FormEvent } from 'react';
import { Upload, Download, History, Plus, ListChecks, X } from 'lucide-react';
import { adminApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { MathText } from '../MathText';
import { CustomSelect } from '../CustomSelect';
import type { Course, DifficultyLevel, McqSet, Question } from '../../shared/types';
import type { ParsedCsvRow } from '../../utils/examEngine';

interface CurriculumData {
  courses: Course[];
  mcqSets: McqSet[];
  questions: Question[];
}

interface McqManagerViewProps {
  initialSetId?: string;
  lockToInitialSet?: boolean;
}

export function McqManagerView({ initialSetId, lockToInitialSet = false }: McqManagerViewProps) {
  const [data, setData] = useState<CurriculumData | null>(null);
  const [selectedSetId, setSelectedSetId] = useState(initialSetId || '');
  const [mode, setMode] = useState<'editor' | 'import'>('editor');
  const [editingId, setEditingId] = useState<string | null>(null);

  const [questionText, setQuestionText] = useState('');
  const [options, setOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [correctIndex, setCorrectIndex] = useState(0);
  const [explanation, setExplanation] = useState('');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('medium');
  const [topicTag, setTopicTag] = useState('General');

  const [csvText, setCsvText] = useState('');
  const [previewRows, setPreviewRows] = useState<ParsedCsvRow[] | null>(null);
  const [importSummary, setImportSummary] = useState('');
  const [historyQuestion, setHistoryQuestion] = useState<Question | null>(null);

  useEffect(() => {
    if (initialSetId) {
      setSelectedSetId(initialSetId);
      setEditingId(null);
    }
  }, [initialSetId]);

  const load = async () => {
    const res = await adminApi.get<CurriculumData>('/api/admin/curriculum');
    setData(res);
    if (!selectedSetId && res.mcqSets.length > 0) {
      setSelectedSetId(initialSetId || res.mcqSets[0].id);
    }
  };

  useEffect(() => {
    load().catch(() => {});
  }, []);

  if (!data) {
    return <AppPreloader variant="admin_mcq_manager" fullScreen={false} message="Loading question bank..." />;
  }

  const effectiveSetId = lockToInitialSet && initialSetId ? initialSetId : selectedSetId;
  const questions = data.questions.filter((q) => q.mcqSetId === effectiveSetId);
  const activeSet = data.mcqSets.find((m) => m.id === effectiveSetId);

  const resetForm = () => {
    setEditingId(null);
    setQuestionText('');
    setOptions(['', '', '', '']);
    setCorrectIndex(0);
    setExplanation('');
    setDifficulty('medium');
    setTopicTag('General');
  };

  const startEdit = (q: Question) => {
    setMode('editor');
    setEditingId(q.id);
    setQuestionText(q.questionText);
    setOptions([...q.options] as [string, string, string, string]);
    setCorrectIndex(q.correctOptionIndex);
    setExplanation(q.explanation);
    setDifficulty(q.difficulty);
    setTopicTag(q.topicTag);
  };

  const saveQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!effectiveSetId) return;
    try {
      if (editingId) {
        await adminApi.patch(`/api/admin/questions/${editingId}`, {
          questionText,
          options,
          correctOptionIndex: correctIndex,
          explanation,
          difficulty,
          topicTag,
        });
        toast.success('Question updated (new version saved; past exam snapshots unchanged).');
      } else {
        await adminApi.post('/api/admin/questions', {
          mcqSetId: effectiveSetId,
          questionText,
          options,
          correctOptionIndex: correctIndex,
          explanation,
          difficulty,
          topicTag,
        });
        toast.success('Question added to MCQ set.');
      }
      resetForm();
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save question.');
    }
  };

  const downloadTemplate = () => {
    const csv = [
      'question,option_a,option_b,option_c,option_d,correct,explanation,difficulty,topic',
      '"If $x^2 - 9 = 0$, the positive root is:",1,2,3,4,C,"Square root of 9 is 3.",easy,Algebra',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'examsphere-mcq-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const validateCsv = async () => {
    setImportSummary('');
    const res = await adminApi.post<{ rows: ParsedCsvRow[]; validCount: number; errorCount: number }>(
      '/api/admin/questions/bulk-import',
      { mcqSetId: effectiveSetId, csvText, dryRun: true },
    );
    setPreviewRows(res.rows);
    setImportSummary(`${res.validCount} valid ready to import · ${res.errorCount} with errors/duplicates.`);
  };

  const confirmImport = async () => {
    try {
      const res = await adminApi.post<{ importedCount: number; skippedCount: number }>(
        '/api/admin/questions/bulk-import',
        { mcqSetId: effectiveSetId, csvText, dryRun: false },
      );
      toast.success(`Imported ${res.importedCount} valid questions (${res.skippedCount} skipped).`);
      setCsvText('');
      setPreviewRows(null);
      setImportSummary('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to import questions.');
    }
  };

  return (
    <div className="space-y-6 animate-surface-enter">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
        {lockToInitialSet && activeSet ? (
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
              <ListChecks className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-bold text-slate-900 dark:text-on-surface truncate">
                {activeSet.title}
              </p>
              <p className="text-xs text-slate-500 dark:text-outline font-mono tabular-nums">
                {questions.length} {questions.length === 1 ? 'question' : 'questions'} · +{activeSet.marksPerCorrect} / -{activeSet.negativeMarking} · {activeSet.durationMinutes || 30} min
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="mcq-set-select" className="text-xs font-medium text-slate-600 dark:text-outline">
              Active MCQ Set:
            </label>
            <CustomSelect
              id="mcq-set-select"
              size="sm"
              value={effectiveSetId}
              onChange={(val) => {
                setSelectedSetId(val);
                resetForm();
              }}
              options={data.mcqSets.map((m) => ({ value: m.id, label: m.title }))}
              searchable={data.mcqSets.length >= 6}
              placeholder="Select MCQ set"
              ariaLabel="Active MCQ set"
              className="min-w-[240px] flex-1 sm:flex-none"
            />
            {activeSet && (
              <span className="text-xs text-slate-500 dark:text-outline font-mono tabular-nums">
                {questions.length} questions · +{activeSet.marksPerCorrect} / -{activeSet.negativeMarking}
              </span>
            )}
          </div>
        )}

        <div className="inline-flex items-center p-1 rounded-[11px] border border-slate-200 dark:border-outline-variant bg-slate-100 dark:bg-surface-low">
          <button
            type="button"
            onClick={() => setMode('editor')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer ${
              mode === 'editor'
                ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                : 'text-slate-600 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface'
            }`}
          >
            <Plus className="w-3.5 h-3.5" /> Question Editor
          </button>
          <button
            type="button"
            onClick={() => setMode('import')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors cursor-pointer ${
              mode === 'import'
                ? 'bg-white dark:bg-surface-container text-slate-900 dark:text-on-surface shadow-xs'
                : 'text-slate-600 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface'
            }`}
          >
            <Upload className="w-3.5 h-3.5" /> Bulk CSV Import
          </button>
        </div>
      </div>

      {mode === 'editor' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={saveQuestion}
            className="xl:col-span-6 p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                {editingId ? 'Edit Question (Creates New Version)' : 'Add New Question'}
              </h3>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-medium text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface cursor-pointer"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div>
              <label htmlFor="q-text" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Question Prompt (LaTeX supported)
              </label>
              <textarea
                id="q-text"
                rows={3}
                required
                value={questionText}
                onChange={(e) => setQuestionText(e.target.value)}
                placeholder="e.g., Evaluate $\\sin^2 30^\\circ + \\cos^2 30^\\circ$."
                className="w-full p-3 text-sm rounded-[11px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
              {questionText && (
                <div className="mt-2 p-3 rounded-[10px] border border-slate-200/70 dark:border-outline-variant bg-slate-50 dark:bg-surface-low text-sm text-slate-900 dark:text-on-surface">
                  <span className="block text-[10px] font-semibold text-slate-500 dark:text-outline mb-1">
                    Equation Preview
                  </span>
                  <MathText text={questionText} />
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-on-surface-variant">
                Answer Options (Select Correct Answer)
              </p>
              {([0, 1, 2, 3] as const).map((i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="correctOption"
                    aria-label={`Mark option ${String.fromCharCode(65 + i)} correct`}
                    checked={correctIndex === i}
                    onChange={() => setCorrectIndex(i)}
                    className="accent-[var(--brand-primary)] w-4 h-4 shrink-0 cursor-pointer"
                  />
                  <span className="text-xs font-mono font-semibold w-5 text-slate-600 dark:text-on-surface-variant">
                    {String.fromCharCode(65 + i)}.
                  </span>
                  <input
                    required
                    value={options[i]}
                    onChange={(e) => {
                      const next = [...options] as [string, string, string, string];
                      next[i] = e.target.value;
                      setOptions(next);
                    }}
                    placeholder={`Option ${String.fromCharCode(65 + i)}`}
                    className="flex-1 h-9 px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                  />
                </div>
              ))}
            </div>

            <div>
              <label htmlFor="q-exp" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                Explanation
              </label>
              <textarea
                id="q-exp"
                rows={2}
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
                className="w-full p-2.5 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="q-diff" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Difficulty
                </label>
                <CustomSelect
                  id="q-diff"
                  size="sm"
                  value={difficulty}
                  onChange={(val) => setDifficulty(val as DifficultyLevel)}
                  options={[
                    { value: 'easy', label: 'Easy' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'hard', label: 'Hard' },
                  ]}
                  ariaLabel="Question difficulty"
                />
              </div>
              <div>
                <label htmlFor="q-topic" className="block text-xs font-semibold text-slate-700 dark:text-on-surface-variant mb-1.5">
                  Topic Tag
                </label>
                <input
                  id="q-topic"
                  value={topicTag}
                  onChange={(e) => setTopicTag(e.target.value)}
                  className="w-full h-9 px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full h-10 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-semibold transition-colors cursor-pointer"
            >
              {editingId ? 'Save New Version' : 'Add Question'}
            </button>
          </form>

          <div className="xl:col-span-6 space-y-3">
            {questions.length === 0 ? (
              <div className="p-8 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center text-sm text-slate-500 dark:text-outline">
                No questions in this set yet. Use the editor or CSV Bulk Import.
              </div>
            ) : (
              questions.map((q, idx) => (
                <article
                  key={q.id}
                  className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs font-mono text-slate-500 dark:text-outline tabular-nums">
                      Q{idx + 1} · {q.topicTag} · {q.difficulty} · v{q.version}
                    </p>
                    <div className="flex items-center gap-2 text-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => setHistoryQuestion(q)}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" /> Versions
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(q)}
                        className="h-7 px-2.5 rounded-[8px] border border-[var(--brand-border)] bg-[var(--brand-soft)] font-semibold text-[var(--brand-text)] cursor-pointer"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                  <div className="text-sm font-medium leading-relaxed text-slate-900 dark:text-on-surface">
                    <MathText text={q.questionText} />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                    {q.options.map((opt, oi) => (
                      <div
                        key={oi}
                        className={`px-2.5 py-1.5 rounded-[8px] border ${
                          oi === q.correctOptionIndex
                            ? 'border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200 font-medium'
                            : 'border-slate-200 dark:border-outline-variant text-slate-600 dark:text-on-surface-variant'
                        }`}
                      >
                        {String.fromCharCode(65 + oi)}. <MathText text={opt} />
                      </div>
                    ))}
                  </div>
                </article>
              ))
            )}
          </div>
        </div>
      ) : (
        <section className="p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                Bulk Import Questions via CSV
              </h3>
              <p className="text-xs text-slate-500 dark:text-outline">
                Invalid rows and duplicates are blocked automatically before import.
              </p>
            </div>
            <button
              type="button"
              onClick={downloadTemplate}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-700 dark:text-on-surface-variant hover:bg-slate-50 dark:hover:bg-surface-high self-start cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Download Template
            </button>
          </div>
          <textarea
            rows={7}
            aria-label="CSV questions input"
            placeholder="question,option_a,option_b,option_c,option_d,correct,explanation,difficulty,topic"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full p-3 font-mono text-xs rounded-[11px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={validateCsv}
              disabled={!csvText.trim()}
              className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-slate-900 dark:bg-surface-high text-white dark:text-on-surface text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              Validate &amp; Preview
            </button>
            {previewRows && previewRows.some((r) => r.errors.length === 0) && (
              <button
                type="button"
                onClick={confirmImport}
                className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
              >
                Confirm Import Valid Rows
              </button>
            )}
            {importSummary && <span className="text-xs text-slate-600 dark:text-on-surface-variant">{importSummary}</span>}
          </div>

          {previewRows && (
            <div className="overflow-x-auto border border-slate-200 dark:border-outline-variant rounded-[12px]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-surface-low text-slate-500 dark:text-outline">
                  <tr>
                    <th className="text-left px-3 py-2.5">Row</th>
                    <th className="text-left px-3 py-2.5">Question</th>
                    <th className="text-left px-3 py-2.5">Answer</th>
                    <th className="text-left px-3 py-2.5">Validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                  {previewRows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2 tabular-nums font-mono">{r.rowNumber}</td>
                      <td className="px-3 py-2 max-w-md truncate">{r.questionText || '(empty)'}</td>
                      <td className="px-3 py-2 font-mono">{String.fromCharCode(65 + r.correctOptionIndex)}</td>
                      <td className={`px-3 py-2 font-medium ${r.errors.length === 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                        {r.errors.length === 0 ? 'Valid' : r.errors.join('; ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {historyQuestion && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Question version history"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#02060A]/75 backdrop-blur-xs p-4"
          onClick={() => setHistoryQuestion(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-[18px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant shadow-2xl overflow-hidden animate-surface-enter"
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-low flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-[9px] bg-[var(--brand-soft)] text-[var(--brand-text)] inline-flex items-center justify-center">
                  <History className="w-4 h-4" />
                </span>
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
                  Version History
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close version history"
                onClick={() => setHistoryQuestion(null)}
                className="w-8 h-8 rounded-[9px] border border-slate-200 dark:border-outline-variant text-slate-500 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 divide-y divide-slate-100 dark:divide-outline-variant max-h-80 overflow-y-auto">
              {[...historyQuestion.versions].reverse().map((v) => (
                <div key={v.version} className="py-3 first:pt-0 last:pb-0 text-xs space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-on-surface font-mono tabular-nums">
                    Version {v.version} · {v.editedBy} · {new Date(v.editedAt).toLocaleString('en-IN')}
                  </p>
                  <p className="text-slate-600 dark:text-on-surface-variant">{v.questionText}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
