import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Flag,
  LayoutGrid,
  LogOut,
  Trophy,
  X,
} from 'lucide-react';
import { studentApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { MathText } from '../MathText';
import { AppPreloader } from '../AppPreloader';
import { McqLeaderboardView } from '../McqLeaderboardView';
import { formatDurationClock } from '../../utils/examEngine';
import { resolvePracticeBackAction, useHardwareBackNavigation } from '../../utils/backNavigation';
import type { McqSet, PublicBrandInfo, ScoredResult } from '../../shared/types';

interface PracticeQ {
  id: string;
  questionText: string;
  options: [string, string, string, string];
  topicTag: string;
  difficulty: string;
}

interface ReviewItem {
  id: string;
  questionText: string;
  options: [string, string, string, string];
  selectedIndex: number | null;
  correctOptionIndex: number;
  explanation: string;
  topicTag: string;
}

const PRACTICE_DURATION_SECONDS = 30 * 60;

export function PracticeRoom({
  mcqSetId,
  brand,
  onExit,
  onLoadedTitle,
  onOpenLeaderboard,
  hideTopBack,
}: {
  mcqSetId: string;
  brand?: Pick<PublicBrandInfo, 'platformName' | 'logoUrl' | 'logoUrlLight' | 'logoUrlDark' | 'brandTagline'>;
  onExit: () => void;
  onLoadedTitle?: (title: string) => void;
  onOpenLeaderboard?: (mcqSetId: string) => void;
  hideTopBack?: boolean;
}) {
  const [attemptId, setAttemptId] = useState('');
  const [attemptNumber, setAttemptNumber] = useState(1);
  const [isOfficial, setIsOfficial] = useState(true);
  const [mcqSet, setMcqSet] = useState<McqSet | null>(null);
  const [questions, setQuestions] = useState<PracticeQ[]>([]);
  const [answers, setAnswers] = useState<Record<string, { selectedIndex: number | null; marked: boolean }>>({});
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSec, setRemainingSec] = useState(PRACTICE_DURATION_SECONDS);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [autoSubmitting, setAutoSubmitting] = useState(false);
  const [result, setResult] = useState<ScoredResult | null>(null);
  const [review, setReview] = useState<ReviewItem[]>([]);
  const [rank, setRank] = useState<number | null>(null);
  const [totalParticipants, setTotalParticipants] = useState<number>(0);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [error, setError] = useState('');
  const questionEnteredAtRef = useRef<number>(Date.now());
  const autoSubmittedRef = useRef(false);
  const submitRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    questionEnteredAtRef.current = Date.now();
    const cur = questions[currentIdx];
    if (cur) {
      setVisited((prev) => (prev[cur.id] ? prev : { ...prev, [cur.id]: true }));
    }
  }, [currentIdx, attemptId, questions]);

  // 30-minute countdown timer with automatic submission at 00:00
  useEffect(() => {
    if (!mcqSet || !attemptId || result || questions.length === 0) return;
    const t = window.setInterval(() => {
      setRemainingSec((s) => {
        if (s <= 1) {
          window.clearInterval(t);
          if (!autoSubmittedRef.current) {
            autoSubmittedRef.current = true;
            setAutoSubmitting(true);
            void submitRef.current();
          }
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [mcqSet, attemptId, result, questions.length]);

  // Keyboard shortcuts for desktop CBT speed
  useEffect(() => {
    if (!mcqSet || result) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setShowLeaveConfirm(false);
        setShowSubmitConfirm(false);
        return;
      }
      if (paletteOpen || showLeaveConfirm || showSubmitConfirm) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const q = questions[currentIdx];
      if (!q) return;
      const key = e.key.toLowerCase();
      const optionIdx = ['a', 'b', 'c', 'd'].indexOf(key);
      const numIdx = ['1', '2', '3', '4'].indexOf(key);
      if (optionIdx >= 0) {
        updateAnswer(q.id, optionIdx, Boolean(answers[q.id]?.marked));
      } else if (numIdx >= 0) {
        updateAnswer(q.id, numIdx, Boolean(answers[q.id]?.marked));
      } else if (e.key === 'ArrowRight' && currentIdx < questions.length - 1) {
        setCurrentIdx((i) => i + 1);
      } else if (e.key === 'ArrowLeft' && currentIdx > 0) {
        setCurrentIdx((i) => i - 1);
      } else if (key === 'm') {
        updateAnswer(q.id, answers[q.id]?.selectedIndex ?? null, !answers[q.id]?.marked);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mcqSet, result, paletteOpen, showLeaveConfirm, showSubmitConfirm, questions, currentIdx, answers]);

  const practiceBackAction = resolvePracticeBackAction({
    hasError: Boolean(error),
    hasSet: Boolean(mcqSet),
    isResultScreen: Boolean(result),
    isLeaderboardScreen: showLeaderboard,
    paletteOpen,
    showSubmitConfirm,
    showLeaveConfirm,
  });

  useHardwareBackNavigation({
    enabled: Boolean(error || mcqSet),
    syncTelegramBackButton: true,
    onBack: () => {
      if (practiceBackAction === 'exit_to_chapter') {
        onExit();
      } else if (practiceBackAction === 'close_leaderboard') {
        setShowLeaderboard(false);
      } else if (practiceBackAction === 'close_palette') {
        setPaletteOpen(false);
      } else if (practiceBackAction === 'close_submit_confirm') {
        setShowSubmitConfirm(false);
      } else {
        setShowLeaveConfirm(true);
      }
    },
  });

  useEffect(() => {
    if (!mcqSet || result || error || questions.length === 0) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [mcqSet, result, error, questions.length]);

  useEffect(() => {
    studentApi
      .post<{
        attemptId: string;
        attemptNumber: number;
        isOfficial: boolean;
        mcqSet: McqSet;
        questions: PracticeQ[];
      }>('/api/student/practice/start', { mcqSetId })
      .then((res) => {
        setAttemptId(res.attemptId);
        setAttemptNumber(res.attemptNumber || 1);
        setIsOfficial(res.isOfficial ?? true);
        setMcqSet(res.mcqSet);
        setQuestions(res.questions);
        const durationMin =
          typeof res.mcqSet.durationMinutes === 'number' && res.mcqSet.durationMinutes > 0
            ? res.mcqSet.durationMinutes
            : 30;
        setRemainingSec(durationMin * 60);
        autoSubmittedRef.current = false;
        setAutoSubmitting(false);
        if (res.questions[0]) {
          setVisited({ [res.questions[0].id]: true });
        }
        onLoadedTitle?.(res.mcqSet.title);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to start test.'));
  }, [mcqSetId]);

  const updateAnswer = async (qId: string, selectedIndex: number | null, marked: boolean) => {
    const responseTimeSeconds =
      selectedIndex !== null
        ? Math.max(0.5, Math.round(((Date.now() - questionEnteredAtRef.current) / 1000) * 10) / 10)
        : undefined;
    setAnswers((prev) => ({ ...prev, [qId]: { selectedIndex, marked } }));
    if (attemptId) {
      await studentApi.post(
        `/api/student/practice/${attemptId}/answer`,
        {
          questionId: qId,
          selectedIndex,
          isMarkedForReview: marked,
          responseTimeSeconds,
        },
        { silent: true },
      ).catch(() => {});
    }
  };

  const submit = async () => {
    if (!attemptId || submitting) return;
    setSubmitting(true);
    setPaletteOpen(false);
    setShowSubmitConfirm(false);
    setShowLeaveConfirm(false);
    try {
      const res = await studentApi.post<{
        result: ScoredResult;
        review: ReviewItem[];
        isOfficial: boolean;
        attemptNumber: number;
        rank: number | null;
        totalParticipants?: number;
      }>(`/api/student/practice/${attemptId}/submit`, {});
      setResult(res.result);
      setReview(res.review);
      setIsOfficial(res.isOfficial);
      setAttemptNumber(res.attemptNumber);
      setRank(res.rank);
      setTotalParticipants(res.totalParticipants || 0);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to submit test.');
    } finally {
      setSubmitting(false);
      setAutoSubmitting(false);
    }
  };
  submitRef.current = submit;

  const openLeaderboardView = () => {
    if (onOpenLeaderboard) {
      onOpenLeaderboard(mcqSetId);
      return;
    }
    setShowLeaderboard(true);
  };

  if (error) {
    return (
      <div className="p-6 max-w-lg mx-auto">
        <div className="p-5 rounded-[16px] border border-red-200 dark:border-error/30 bg-white dark:bg-surface-container space-y-3">
          <p className="text-sm text-red-700 dark:text-error">{error}</p>
          <button
            type="button"
            onClick={onExit}
            className="h-9 px-4 rounded-[12px] bg-slate-900 dark:bg-surface-high text-white dark:text-on-surface text-xs font-medium"
          >
            Back
          </button>
        </div>
      </div>
    );
  }

  if (!mcqSet) {
    return <AppPreloader brand={brand} variant="mcq" fullScreen={false} message="Loading MCQ questions..." />;
  }

  if (showLeaderboard) {
    return (
      <div className="max-w-3xl mx-auto p-0 sm:p-6">
        <McqLeaderboardView
          mcqSetId={mcqSetId}
          mode="student"
          brandName={brand?.platformName}
          onBack={() => setShowLeaderboard(false)}
        />
      </div>
    );
  }

  if (result) {
    return (
      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-6 animate-surface-enter">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[12px] border border-slate-200 dark:border-outline-variant text-xs font-medium text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Chapter
          </button>
          <button
            type="button"
            onClick={openLeaderboardView}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] border border-[var(--brand-border)] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] text-xs font-semibold transition-colors"
          >
            <Trophy className="w-3.5 h-3.5" /> View Leaderboard
          </button>
        </div>

        <section className="p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-success">
              <CheckCircle2 className="w-4 h-4" />
              {isOfficial ? 'Official 1st Attempt Recorded' : `Practice Reattempt #${attemptNumber}`}
            </span>
            {!isOfficial && (
              <span className="text-slate-500 dark:text-outline">· Does not change your official leaderboard score</span>
            )}
          </div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface">{mcqSet.title}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-outline-variant">
            <div>
              <p className="text-xs text-slate-500 dark:text-outline">Score</p>
              <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-on-surface">
                {result.finalScore}/{result.maxMarks}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-outline">Accuracy</p>
              <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-on-surface">
                {result.accuracy}%
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-outline">Official Rank</p>
              <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-on-surface">
                {rank ? `#${rank}/${totalParticipants || rank}` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-outline">Time Taken</p>
              <p className="font-display text-xl font-bold tabular-nums text-slate-900 dark:text-on-surface">
                {formatDurationClock(result.timeTakenSeconds)}
              </p>
            </div>
          </div>
          <p className="text-xs font-medium text-slate-500 dark:text-outline tabular-nums">
            Total {result.totalQuestions} · Attempted {result.attempted} · Correct {result.correct} · Incorrect {result.incorrect} · Unattempted {result.unattempted} · Negative -{result.negativeMarks}
          </p>
        </section>

        {review.length > 0 && (
          <div className="space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-on-surface">Detailed Review</h3>
            {review.map((q, idx) => (
              <article key={q.id} className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                <p className="text-xs font-medium text-slate-500 dark:text-outline tabular-nums">
                  Q{idx + 1} · {q.topicTag} ·{' '}
                  <span
                    className={
                      q.selectedIndex === null
                        ? ''
                        : q.selectedIndex === q.correctOptionIndex
                          ? 'text-emerald-700 dark:text-success font-medium'
                          : 'text-red-700 dark:text-error font-medium'
                    }
                  >
                    {q.selectedIndex === null ? 'Skipped' : q.selectedIndex === q.correctOptionIndex ? 'Correct' : 'Incorrect'}
                  </span>
                </p>
                <div className="text-sm font-medium text-slate-900 dark:text-on-surface"><MathText text={q.questionText} /></div>
                <p className="text-xs text-emerald-700 dark:text-success">
                  Answer: {String.fromCharCode(65 + q.correctOptionIndex)}. <MathText text={q.options[q.correctOptionIndex]} />
                </p>
                {q.explanation && (
                  <p className="text-xs text-slate-600 dark:text-on-surface-variant">
                    <MathText text={q.explanation} />
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    );
  }

  const q = questions[currentIdx];
  const ans = q ? answers[q.id] : undefined;

  const answeredCount = questions.filter((item) => {
    const st = answers[item.id];
    return !st?.marked && st?.selectedIndex !== null && st?.selectedIndex !== undefined;
  }).length;
  const markedAndAnsweredCount = questions.filter((item) => {
    const st = answers[item.id];
    return Boolean(st?.marked) && st?.selectedIndex !== null && st?.selectedIndex !== undefined;
  }).length;
  const markedOnlyCount = questions.filter((item) => {
    const st = answers[item.id];
    return Boolean(st?.marked) && (st?.selectedIndex === null || st?.selectedIndex === undefined);
  }).length;
  const totalAnswered = answeredCount + markedAndAnsweredCount;
  const totalMarked = markedOnlyCount + markedAndAnsweredCount;
  const remainingCount = Math.max(0, questions.length - totalAnswered);
  const progressPct = questions.length > 0 ? Math.round((totalAnswered / questions.length) * 100) : 0;

  const isTimeLow = remainingSec < 300;

  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface animate-surface-enter">
      {/* Slim Top CBT Progress Track */}
      <div
        aria-label={`Test progress: ${progressPct}% answered`}
        className="h-1 w-full bg-slate-200 dark:bg-surface-highest shrink-0"
      >
        <div
          className="h-full w-full bg-[var(--brand-primary)] origin-left transition-transform duration-300"
          style={{ transform: `scaleX(${progressPct / 100})` }}
        />
      </div>

      {/* Compact CBT Header Bar */}
      <header className="shrink-0 h-14 px-3 sm:px-5 bg-white dark:bg-surface-low border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {!hideTopBack && (
            <button
              type="button"
              onClick={() => setShowLeaveConfirm(true)}
              aria-label="Leave test"
              className="h-9 w-9 inline-flex items-center justify-center rounded-[10px] border border-slate-200 dark:border-outline-variant text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold truncate leading-tight">
              {mcqSet.title}
            </h1>
            <p className="text-[11px] font-medium text-slate-500 dark:text-outline truncate tabular-nums">
              {isOfficial ? 'Official Attempt' : `Reattempt #${attemptNumber}`} · +{mcqSet.marksPerCorrect}/-{mcqSet.negativeMarking}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div
            aria-label={`Time remaining: ${formatDurationClock(remainingSec)}`}
            className={`inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-[10px] font-display text-xs sm:text-sm font-bold tabular-nums border ${
              isTimeLow
                ? 'bg-red-50 border-red-200 text-red-700 dark:bg-error/15 dark:border-error/40 dark:text-error'
                : 'bg-slate-100 border-slate-200 text-slate-900 dark:bg-surface-high dark:border-outline-variant dark:text-on-surface'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            {formatDurationClock(remainingSec)}
          </div>
          {questions.length > 0 && (
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-expanded={paletteOpen}
              aria-controls="mcq-questions-sidebar"
              className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-container hover:border-[var(--brand-primary)] text-xs font-semibold text-slate-900 dark:text-on-surface transition-colors"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
              <span className="hidden sm:inline">Questions</span>
              <span className="text-[11px] font-bold tabular-nums">
                {currentIdx + 1}/{questions.length}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowLeaveConfirm(true)}
            aria-label="Close exam"
            className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-[10px] border border-red-200 dark:border-error/35 text-red-700 dark:text-error hover:bg-red-50 dark:hover:bg-error/10 text-xs font-semibold transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Leave</span>
          </button>
        </div>
      </header>

      {/* Auto-Submit Notice Banner */}
      {autoSubmitting && (
        <div className="shrink-0 px-4 py-2 bg-red-50 dark:bg-error/15 border-b border-red-200 dark:border-error/35 text-center text-xs font-semibold text-red-700 dark:text-error">
          Time is up! Submitting your exam automatically...
        </div>
      )}

      {/* Scrollable Question Workspace (fills remaining viewport height cleanly) */}
      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-6 py-3 sm:py-5">
        <div className="max-w-3xl mx-auto">
          {questions.length === 0 ? (
            <div className="p-8 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-outline">No questions have been added to this MCQ set yet.</p>
              <button
                type="button"
                onClick={onExit}
                className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-medium"
              >
                Return to Chapter
              </button>
            </div>
          ) : q && (
            <section className="p-4 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-outline-variant">
                <span className="font-display text-xs font-bold text-slate-900 dark:text-on-surface tabular-nums">
                  Question {currentIdx + 1} of {questions.length}
                </span>
                <div className="flex items-center gap-2 text-[11.5px] font-medium text-slate-500 dark:text-outline tabular-nums">
                  <span>{totalAnswered}/{questions.length} answered</span>
                  {q.topicTag && <span className="hidden sm:inline">· {q.topicTag}</span>}
                  {q.difficulty && (
                    <span className="px-2 py-0.5 rounded-[6px] bg-slate-100 dark:bg-surface-high text-slate-600 dark:text-on-surface-variant capitalize">
                      {q.difficulty}
                    </span>
                  )}
                </div>
              </div>

              <div className="text-[15px] sm:text-[17px] font-medium leading-relaxed text-slate-900 dark:text-on-surface">
                <MathText text={q.questionText} />
              </div>

              <div className="space-y-2">
                {q.options.map((opt, idx) => {
                  const sel = ans?.selectedIndex === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => updateAnswer(q.id, idx, Boolean(ans?.marked))}
                      className={`w-full min-h-[46px] text-left px-3.5 py-2.5 rounded-[12px] border text-sm flex items-start gap-3 transition-colors duration-[120ms] ${
                        sel
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] font-semibold text-slate-900 dark:text-on-surface'
                          : 'border-slate-200 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high/60 text-slate-800 dark:text-on-surface'
                      }`}
                    >
                      <span
                        className={`font-display text-xs font-bold w-6 h-6 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                          sel
                            ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] border-[var(--brand-primary)]'
                            : 'border-slate-300 dark:border-outline'
                        }`}
                      >
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <span className="flex-1"><MathText text={opt} /></span>
                    </button>
                  );
                })}
              </div>

              <p className="hidden lg:block text-[11px] text-slate-400 dark:text-outline pt-1">
                Shortcuts: A–D / 1–4 select · ← → navigate · M mark review · Esc close panel
              </p>
            </section>
          )}
        </div>
      </main>

      {/* Pinned Bottom CBT Action Bar */}
      {questions.length > 0 && q && (
        <footer className="shrink-0 bg-white dark:bg-surface-low border-t border-slate-200 dark:border-outline-variant px-3 sm:px-5 py-2.5">
          <div className="max-w-3xl mx-auto grid grid-cols-2 sm:flex sm:items-center sm:justify-between gap-2">
            <div className="contents sm:flex sm:gap-2">
              <button
                type="button"
                onClick={() => {
                  updateAnswer(q.id, ans?.selectedIndex ?? null, !ans?.marked);
                  if (!ans?.marked && currentIdx < questions.length - 1) {
                    setCurrentIdx((i) => i + 1);
                  }
                }}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-[10px] border border-amber-300 dark:border-primary/40 text-amber-800 dark:text-primary hover:bg-amber-50 dark:hover:bg-primary/10 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                {ans?.marked ? 'Unmark' : 'Mark & Next'}
              </button>
              <button
                type="button"
                onClick={() => updateAnswer(q.id, null, false)}
                className="inline-flex items-center justify-center h-10 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-medium transition-colors whitespace-nowrap"
              >
                Clear
              </button>
            </div>
            <div className="contents sm:flex sm:gap-2">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx((i) => i - 1)}
                className="inline-flex items-center justify-center h-10 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-medium disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                Previous
              </button>
              {currentIdx < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIdx((i) => i + 1)}
                  className="inline-flex items-center justify-center h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  Save &amp; Next
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSubmitConfirm(true)}
                  className="inline-flex items-center justify-center h-10 px-5 rounded-[12px] bg-emerald-600 hover:bg-emerald-700 dark:bg-success dark:text-on-success text-white text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  Submit Test
                </button>
              )}
            </div>
          </div>
        </footer>
      )}

      {/* Questions Sidebar Drawer (completely unmounted when closed — zero peeking box or overflow) */}
      {questions.length > 0 && paletteOpen && (
        <div className="fixed inset-0 z-50 flex justify-end overflow-hidden">
          <div
            aria-hidden="true"
            onClick={() => setPaletteOpen(false)}
            className="fixed inset-0 bg-surface/65 backdrop-blur-xs"
          />
          <aside
            id="mcq-questions-sidebar"
            role="dialog"
            aria-modal="true"
            aria-label="Total Questions Sidebar"
            className="relative z-10 w-72 sm:w-80 max-w-[85vw] h-full bg-white dark:bg-surface-low border-l border-slate-200 dark:border-outline-variant flex flex-col animate-drawer-in"
          >
            <div className="h-14 px-4 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2 shrink-0">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-on-surface">
                  Question Palette ({questions.length})
                </h3>
                <p className="text-[11px] font-medium text-slate-500 dark:text-outline tabular-nums">
                  {totalAnswered} answered · {formatDurationClock(remainingSec)} left
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                aria-label="Close questions sidebar"
                className="h-9 w-9 rounded-[10px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center text-slate-700 dark:text-on-surface transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 px-4 py-3 border-b border-slate-100 dark:border-outline-variant shrink-0 text-center">
              <div className="py-1.5 rounded-[10px] bg-emerald-50 dark:bg-success/10 border border-emerald-200/70 dark:border-success/25">
                <p className="font-display text-sm font-bold tabular-nums text-emerald-700 dark:text-success">{totalAnswered}</p>
                <p className="text-[10px] font-medium text-emerald-800/80 dark:text-success/80">Answered</p>
              </div>
              <div className="py-1.5 rounded-[10px] bg-amber-50 dark:bg-primary/10 border border-amber-200/70 dark:border-primary/25">
                <p className="font-display text-sm font-bold tabular-nums text-amber-700 dark:text-primary">{totalMarked}</p>
                <p className="text-[10px] font-medium text-amber-800/80 dark:text-primary/80">Review</p>
              </div>
              <div className="py-1.5 rounded-[10px] bg-slate-50 dark:bg-surface-container border border-slate-200 dark:border-outline-variant">
                <p className="font-display text-sm font-bold tabular-nums text-slate-700 dark:text-on-surface">{remainingCount}</p>
                <p className="text-[10px] font-medium text-slate-500 dark:text-outline">Left</p>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4">
              <div className="grid grid-cols-5 gap-2">
                {questions.map((item, idx) => {
                  const st = answers[item.id];
                  const isCurrent = idx === currentIdx;
                  const isVisited = Boolean(visited[item.id]);
                  const hasSel = st?.selectedIndex !== null && st?.selectedIndex !== undefined;
                  const cls = st?.marked && hasSel
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] border-[var(--brand-primary)]'
                    : st?.marked
                      ? 'bg-amber-500 text-white border-amber-600'
                      : hasSel
                        ? 'bg-emerald-600 text-white border-emerald-700 dark:bg-success dark:text-on-success dark:border-success'
                        : isVisited
                          ? 'bg-red-50 dark:bg-error/15 border-red-200 dark:border-error/35 text-red-700 dark:text-error'
                          : 'bg-slate-50 dark:bg-surface-container border-slate-200 dark:border-outline-variant text-slate-700 dark:text-on-surface hover:border-slate-300 dark:hover:border-outline';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setCurrentIdx(idx);
                        setPaletteOpen(false);
                      }}
                      aria-label={`Go to question ${idx + 1}`}
                      className={`h-10 rounded-[10px] border font-display text-xs font-bold tabular-nums transition-colors ${cls} ${
                        isCurrent ? 'ring-2 ring-[var(--brand-primary)] ring-offset-2 ring-offset-white dark:ring-offset-surface-low' : ''
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-outline-variant space-y-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setPaletteOpen(false);
                  setShowSubmitConfirm(true);
                }}
                className="w-full h-10 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold transition-colors"
              >
                Submit Test
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="w-full h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-medium text-slate-700 dark:text-on-surface-variant transition-colors"
              >
                Close Sidebar
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showSubmitConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface/75 backdrop-blur-xs p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 space-y-5">
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">Submit Test?</h3>
              <p className="text-xs text-slate-500 dark:text-outline mt-1">
                {isOfficial
                  ? 'Your 1st attempt will be scored and ranked on the official leaderboard.'
                  : 'Your reattempt will be scored for practice without changing your official rank.'}
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-surface-low p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant">
              <div>
                <p className="font-display text-lg font-bold tabular-nums text-emerald-700 dark:text-success">{totalAnswered}</p>
                <p className="text-[11px] text-slate-500 dark:text-outline">Answered</p>
              </div>
              <div>
                <p className="font-display text-lg font-bold tabular-nums text-amber-700 dark:text-primary">{totalMarked}</p>
                <p className="text-[11px] text-slate-500 dark:text-outline">Review</p>
              </div>
              <div>
                <p className="font-display text-lg font-bold tabular-nums text-slate-700 dark:text-on-surface">{remainingCount}</p>
                <p className="text-[11px] text-slate-500 dark:text-outline">Left</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(false)}
                className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-medium"
              >
                Keep Going
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={submit}
                className="h-10 px-5 rounded-[12px] bg-emerald-600 hover:bg-emerald-700 dark:bg-success dark:text-on-success text-white text-xs font-semibold disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : 'Confirm Submit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave / Close Exam Confirmation Modal */}
      {showLeaveConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface/75 backdrop-blur-xs p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 space-y-5">
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900 dark:text-on-surface">Leave this Exam?</h3>
              <p className="text-xs text-slate-500 dark:text-outline mt-1">
                You have answered <strong className="font-semibold tabular-nums">{totalAnswered}</strong> of <strong className="font-semibold tabular-nums">{questions.length}</strong> questions. Submit now to save your score, or leave without submitting.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowLeaveConfirm(false)}
                className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-medium"
              >
                Continue Exam
              </button>
              <button
                type="button"
                onClick={submit}
                className="h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold"
              >
                Submit &amp; Finish
              </button>
              <button
                type="button"
                onClick={onExit}
                className="h-10 px-4 rounded-[12px] border border-red-200 dark:border-error/40 text-red-700 dark:text-error hover:bg-red-50 dark:hover:bg-error/10 text-xs font-semibold"
              >
                Leave Without Submitting
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
