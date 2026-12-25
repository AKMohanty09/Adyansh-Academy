import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Flag,
  LayoutGrid,
  LogOut,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { studentApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { MathText } from '../MathText';
import { AppPreloader } from '../AppPreloader';
import { formatDurationClock } from '../../utils/examEngine';
import type { LeaderboardEntry, PaletteStatus, ScoredResult } from '../../shared/types';

interface CbtQuestion {
  id: string;
  order: number;
  questionText: string;
  options: [string, string, string, string];
  topicTag: string;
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

interface JoinResponse {
  session: {
    id: string;
    state: 'waiting_room' | 'active' | 'submitted' | 'expired';
    deadlineAt: string;
    answers: Record<string, { selectedIndex: number | null; status: PaletteStatus }>;
    result?: ScoredResult;
    rank?: number;
  };
  exam: {
    id: string;
    title: string;
    instructions: string;
    durationMinutes: number;
    marksPerCorrect: number;
    negativeMarking: number;
    status: string;
    totalQuestions: number;
    leaderboardEnabled: boolean;
  };
  serverTimeMs: number;
  timing: { phase: 'before_start' | 'live' | 'ended'; remainingSeconds: number; startsInSeconds: number };
  questions: CbtQuestion[];
}

interface CbtExamRoomProps {
  examId: string;
  studentName: string;
  onExit: () => void;
  wsAnnouncement?: string;
}

const PALETTE_STYLE: Record<PaletteStatus, string> = {
  not_visited: 'bg-slate-50 dark:bg-surface-container text-slate-600 dark:text-on-surface-variant border-slate-200 dark:border-outline-variant',
  not_answered: 'bg-red-50 dark:bg-error/15 text-red-700 dark:text-error border-red-200 dark:border-error/35',
  answered: 'bg-emerald-600 dark:bg-success text-white dark:text-on-success border-emerald-700 dark:border-success',
  marked_for_review: 'bg-amber-500 text-white border-amber-600',
  answered_and_marked: 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] border-[var(--brand-primary)]',
};

export function CbtExamRoom({ examId, studentName, onExit, wsAnnouncement }: CbtExamRoomProps) {
  const [joinData, setJoinData] = useState<JoinResponse | null>(null);
  const [error, setError] = useState('');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, { selectedIndex: number | null; status: PaletteStatus }>>({});
  const [remainingSec, setRemainingSec] = useState(0);
  const [startsInSec, setStartsInSec] = useState(0);
  const [saving, setSaving] = useState(false);
  const [online, setOnline] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [submittedPayload, setSubmittedPayload] = useState<{
    result: ScoredResult;
    rank?: number;
    totalParticipants?: number;
    leaderboard?: LeaderboardEntry[];
    review?: ReviewItem[];
  } | null>(null);
  const autoSubmittedRef = useRef(false);
  const handleSubmitRef = useRef<() => Promise<void>>(async () => {});

  const loadSession = async () => {
    try {
      const res = await studentApi.post<JoinResponse>(`/api/student/exams/${examId}/join`, {});
      setJoinData(res);
      const fallbackSeconds = (res.exam.durationMinutes > 0 ? res.exam.durationMinutes : 30) * 60;
      setRemainingSec(res.timing.remainingSeconds > 0 ? res.timing.remainingSeconds : fallbackSeconds);
      setStartsInSec(res.timing.startsInSeconds);
      autoSubmittedRef.current = false;
      const initial: Record<string, { selectedIndex: number | null; status: PaletteStatus }> = { ...res.session.answers };
      if (res.questions.length > 0 && !initial[res.questions[0].id]) {
        initial[res.questions[0].id] = { selectedIndex: null, status: 'not_answered' };
      }
      setAnswers(initial);
      if (res.session.state === 'submitted' && res.session.result) {
        setSubmittedPayload({ result: res.session.result, rank: res.session.rank });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to enter examination room.');
    }
  };

  useEffect(() => {
    loadSession();
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [examId]);

  // Server-synced countdown tick with reliable auto-submit at 00:00
  useEffect(() => {
    if (!joinData || submittedPayload) return;
    const timer = window.setInterval(() => {
      if (joinData.session.state === 'waiting_room') {
        setStartsInSec((s) => Math.max(0, s - 1));
      } else if (joinData.session.state === 'active') {
        setRemainingSec((s) => {
          if (s <= 1) {
            window.clearInterval(timer);
            if (!autoSubmittedRef.current) {
              autoSubmittedRef.current = true;
              void handleSubmitRef.current();
            }
            return 0;
          }
          return s - 1;
        });
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [joinData?.session.state, submittedPayload]);

  // Desktop keyboard shortcuts
  useEffect(() => {
    if (!joinData || joinData.session.state !== 'active' || submittedPayload) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPaletteOpen(false);
        setShowConfirm(false);
        setShowLeaveConfirm(false);
        return;
      }
      if (paletteOpen || showConfirm || showLeaveConfirm) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const q = joinData.questions[currentIdx];
      if (!q) return;
      const key = e.key.toLowerCase();
      const alphaIdx = ['a', 'b', 'c', 'd'].indexOf(key);
      const numIdx = ['1', '2', '3', '4'].indexOf(key);
      if (alphaIdx >= 0) {
        selectOption(alphaIdx);
      } else if (numIdx >= 0) {
        selectOption(numIdx);
      } else if (e.key === 'ArrowRight' && currentIdx < joinData.questions.length - 1) {
        navigateTo(currentIdx + 1);
      } else if (e.key === 'ArrowLeft' && currentIdx > 0) {
        navigateTo(currentIdx - 1);
      } else if (key === 'm') {
        markForReview();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [joinData, submittedPayload, paletteOpen, showConfirm, showLeaveConfirm, currentIdx, answers]);

  const persistAnswer = async (qId: string, selectedIndex: number | null, status: PaletteStatus) => {
    setAnswers((prev) => ({ ...prev, [qId]: { selectedIndex, status } }));
    setSaving(true);
    try {
      await studentApi.post(`/api/student/exams/${examId}/answer`, {
        snapshotQuestionId: qId,
        selectedIndex,
        status,
        idempotencyKey: `${qId}_${Date.now()}`,
      });
    } catch {
      // Keep local state so student can retry on reconnect
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    setShowConfirm(false);
    setShowLeaveConfirm(false);
    setPaletteOpen(false);
    try {
      const res = await studentApi.post<{
        result: ScoredResult;
        rank?: number;
        totalParticipants?: number;
        leaderboard?: LeaderboardEntry[];
        review?: ReviewItem[];
      }>(`/api/student/exams/${examId}/submit`, {});
      setSubmittedPayload(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Submission failed.');
    }
  };
  handleSubmitRef.current = handleSubmit;

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-surface">
        <div className="max-w-md w-full p-6 rounded-[16px] border border-red-200 dark:border-error/35 bg-white dark:bg-surface-container space-y-4">
          <p className="text-sm text-red-700 dark:text-error">{error}</p>
          <button
            type="button"
            onClick={onExit}
            className="h-9 px-4 rounded-[12px] bg-slate-900 dark:bg-surface-high text-white dark:text-on-surface text-xs font-medium"
          >
            Back to Examinations
          </button>
        </div>
      </div>
    );
  }

  if (!joinData) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-surface py-6">
        <AppPreloader variant="mcq" fullScreen={false} message="Connecting to Examination Room..." />
      </div>
    );
  }

  // ---- Result Analysis View ----
  if (submittedPayload) {
    const r = submittedPayload.result;
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface p-4 sm:p-6 lg:p-10">
        <div className="max-w-4xl mx-auto space-y-6 animate-surface-enter">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[12px] border border-slate-200 dark:border-outline-variant text-xs font-medium text-slate-700 dark:text-on-surface-variant hover:bg-slate-100 dark:hover:bg-surface-high"
          >
            <ArrowLeft className="w-4 h-4" /> Return to Exams
          </button>

          <section className="p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-5">
            <div>
              <p className="text-xs font-medium text-emerald-700 dark:text-success inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> Examination Submitted &amp; Locked
              </p>
              <h2 className="font-display text-2xl font-bold mt-1">{joinData.exam.title}</h2>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-slate-100 dark:border-outline-variant">
              <div><p className="text-xs text-slate-500 dark:text-outline">Final Score</p><p className="font-mono text-2xl font-bold tabular-nums">{r.finalScore}/{r.maxMarks}</p></div>
              <div><p className="text-xs text-slate-500 dark:text-outline">Percentage</p><p className="font-mono text-2xl font-bold tabular-nums">{r.percentage}%</p></div>
              <div><p className="text-xs text-slate-500 dark:text-outline">Accuracy</p><p className="font-mono text-2xl font-bold tabular-nums">{r.accuracy}%</p></div>
              <div><p className="text-xs text-slate-500 dark:text-outline">Rank</p><p className="font-mono text-2xl font-bold tabular-nums">{submittedPayload.rank ? `#${submittedPayload.rank}` : '—'}</p></div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs pt-3 border-t border-slate-100 dark:border-outline-variant">
              <div>Correct: <strong className="font-mono tabular-nums text-emerald-700 dark:text-success">{r.correct}</strong></div>
              <div>Incorrect: <strong className="font-mono tabular-nums text-red-700 dark:text-error">{r.incorrect}</strong></div>
              <div>Unattempted: <strong className="font-mono tabular-nums">{r.unattempted}</strong></div>
              <div>Negative: <strong className="font-mono tabular-nums">-{r.negativeMarks}</strong></div>
              <div>Time: <strong className="font-mono tabular-nums">{formatDurationClock(r.timeTakenSeconds)}</strong></div>
            </div>
          </section>

          {r.topicBreakdown.length > 0 && (
            <section className="p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
              <h3 className="font-display text-sm font-semibold mb-4">Topic-wise Accuracy (%)</h3>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={r.topicBreakdown}>
                    <XAxis dataKey="topic" tick={{ fontSize: 11, fill: '#8B95A3' }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#8B95A3' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0D1014',
                        borderColor: '#252A32',
                        borderRadius: '10px',
                        color: '#F3F5F8',
                      }}
                    />
                    <Bar dataKey="accuracy" fill="#F5A623" radius={[6, 6, 0, 0]} name="Accuracy %" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          {submittedPayload.leaderboard && submittedPayload.leaderboard.length > 0 && (
            <section className="p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container">
              <h3 className="font-display text-sm font-semibold mb-3">Leaderboard</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-surface-high">
                    <tr>
                      <th className="text-left px-3 py-2">Rank</th>
                      <th className="text-left px-3 py-2">Candidate</th>
                      <th className="text-right px-3 py-2">Score</th>
                      <th className="text-right px-3 py-2">Accuracy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                    {submittedPayload.leaderboard.map((row) => (
                      <tr key={row.studentId}>
                        <td className="px-3 py-2 font-mono font-semibold tabular-nums">#{row.rank}</td>
                        <td className="px-3 py-2 font-medium">{row.displayName}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{row.finalScore}/{row.maxMarks}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{row.accuracy}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {submittedPayload.review && submittedPayload.review.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-display text-base font-semibold">Answer Review &amp; Explanations</h3>
              {submittedPayload.review.map((q, i) => {
                const isCorrect = q.selectedIndex === q.correctOptionIndex;
                return (
                  <article key={q.id} className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
                    <p className="text-xs font-mono text-slate-500 dark:text-outline">
                      Q{i + 1} · {q.topicTag} ·{' '}
                      <span className={q.selectedIndex === null ? '' : isCorrect ? 'text-emerald-700 dark:text-success' : 'text-red-700 dark:text-error'}>
                        {q.selectedIndex === null ? 'Unattempted' : isCorrect ? 'Correct' : 'Incorrect'}
                      </span>
                    </p>
                    <div className="text-sm font-medium"><MathText text={q.questionText} /></div>
                    <p className="text-xs text-emerald-700 dark:text-success">
                      Correct Answer: {String.fromCharCode(65 + q.correctOptionIndex)}. <MathText text={q.options[q.correctOptionIndex]} />
                    </p>
                    {q.explanation && (
                      <p className="text-xs text-slate-600 dark:text-on-surface-variant pt-1">
                        <MathText text={q.explanation} />
                      </p>
                    )}
                  </article>
                );
              })}
            </section>
          )}
        </div>
      </div>
    );
  }

  // ---- Waiting Room ----
  if (joinData.session.state === 'waiting_room') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex items-center justify-center p-4">
        <div className="max-w-lg w-full p-8 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-6 text-center animate-surface-enter">
          <div>
            <p className="text-xs font-semibold text-[var(--brand-text)]">Waiting Room</p>
            <h2 className="font-display text-2xl font-bold mt-1 text-balance">{joinData.exam.title}</h2>
            <p className="text-xs font-mono text-slate-500 dark:text-outline mt-1 tabular-nums">
              {joinData.exam.totalQuestions} Questions · {joinData.exam.durationMinutes}m · +{joinData.exam.marksPerCorrect} / -{joinData.exam.negativeMarking}
            </p>
          </div>
          <div className="py-5 rounded-[12px] bg-slate-50 dark:bg-surface-low border border-slate-200 dark:border-outline-variant">
            <p className="text-xs text-slate-500 dark:text-outline mb-1">Official Start Countdown (Server Synced)</p>
            <p className="font-mono text-4xl font-bold tabular-nums text-slate-900 dark:text-on-surface">
              {formatDurationClock(startsInSec)}
            </p>
          </div>
          <p className="text-xs text-slate-600 dark:text-on-surface-variant leading-relaxed text-left">
            {joinData.exam.instructions} Questions remain strictly locked on the server until the official start time arrives.
          </p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <button
              type="button"
              onClick={loadSession}
              className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-sm font-semibold"
            >
              Check Start Status
            </button>
            <button
              type="button"
              onClick={onExit}
              className="h-10 px-5 rounded-[12px] border border-slate-300 dark:border-outline-variant text-sm font-medium"
            >
              Leave Waiting Room
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---- Active Live CBT Examination Interface ----
  const questions = joinData.questions;
  const currentQ = questions[currentIdx];
  const currentAns = currentQ ? answers[currentQ.id] : undefined;

  const counts = questions.reduce(
    (acc, q) => {
      const st = answers[q.id]?.status || 'not_visited';
      acc[st] += 1;
      return acc;
    },
    { not_visited: 0, not_answered: 0, answered: 0, marked_for_review: 0, answered_and_marked: 0 } as Record<PaletteStatus, number>,
  );
  const totalAnswered = counts.answered + counts.answered_and_marked;
  const totalMarked = counts.marked_for_review + counts.answered_and_marked;
  const totalUnanswered = questions.length - totalAnswered;
  const progressPct = questions.length > 0 ? Math.round((totalAnswered / questions.length) * 100) : 0;

  const navigateTo = (idx: number) => {
    setCurrentIdx(idx);
    const target = questions[idx];
    if (target && !answers[target.id]) {
      persistAnswer(target.id, null, 'not_answered');
    }
  };

  const selectOption = (optIdx: number) => {
    if (!currentQ) return;
    const curStatus = answers[currentQ.id]?.status;
    const nextStatus: PaletteStatus =
      curStatus === 'marked_for_review' || curStatus === 'answered_and_marked'
        ? 'answered_and_marked'
        : 'answered';
    persistAnswer(currentQ.id, optIdx, nextStatus);
  };

  const clearResponse = () => {
    if (!currentQ) return;
    persistAnswer(currentQ.id, null, 'not_answered');
  };

  const markForReview = () => {
    if (!currentQ) return;
    const sel = answers[currentQ.id]?.selectedIndex ?? null;
    persistAnswer(currentQ.id, sel, sel !== null ? 'answered_and_marked' : 'marked_for_review');
    if (currentIdx < questions.length - 1) navigateTo(currentIdx + 1);
  };

  const saveAndNext = () => {
    if (currentQ && !answers[currentQ.id]) {
      persistAnswer(currentQ.id, null, 'not_answered');
    }
    if (currentIdx < questions.length - 1) navigateTo(currentIdx + 1);
  };

  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface">
      {/* Slim Top CBT Progress Bar */}
      <div className="shrink-0 h-1 bg-slate-200 dark:bg-surface-highest">
        <div
          className="h-full w-full bg-[var(--brand-primary)] origin-left transition-transform duration-300"
          style={{ transform: `scaleX(${progressPct / 100})` }}
        />
      </div>

      {/* Compact CBT Header */}
      <header className="shrink-0 h-14 px-3 sm:px-6 bg-white dark:bg-surface-low border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2 sm:gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-sm sm:text-base font-bold truncate leading-tight">{joinData.exam.title}</h1>
          <p className="text-[10px] sm:text-[11px] font-mono text-slate-500 dark:text-outline truncate tabular-nums">
            {studentName} · {totalAnswered}/{questions.length} answered
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <div className={`hidden md:flex items-center gap-1 text-xs font-medium ${online ? 'text-emerald-700 dark:text-success' : 'text-red-600 dark:text-error'}`}>
            {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{saving ? 'Saving' : online ? 'Saved' : 'Offline'}</span>
          </div>

          <div
            aria-label={`Time remaining: ${formatDurationClock(remainingSec)}`}
            className={`inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-[10px] font-mono text-xs sm:text-sm font-bold tabular-nums border ${
              remainingSec < 300
                ? 'bg-red-50 border-red-200 text-red-700 dark:bg-error/15 dark:border-error/40 dark:text-error'
                : 'bg-slate-100 border-slate-200 dark:bg-surface-high dark:border-outline-variant'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            {formatDurationClock(remainingSec)}
          </div>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-expanded={paletteOpen}
            aria-controls="cbt-questions-sidebar"
            className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-container hover:border-[var(--brand-primary)] text-xs font-semibold transition-colors"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
            <span className="hidden sm:inline">Questions</span>
            <span className="font-mono text-[11px] tabular-nums">{currentIdx + 1}/{questions.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLeaveConfirm(true)}
            aria-label="Leave examination"
            className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-[10px] border border-red-200 dark:border-error/35 text-red-700 dark:text-error hover:bg-red-50 dark:hover:bg-error/10 text-xs font-semibold transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Leave</span>
          </button>
        </div>
      </header>

      {wsAnnouncement && (
        <div className="shrink-0 px-4 py-1.5 bg-[var(--brand-soft)] border-b border-[var(--brand-border)] text-xs font-medium text-[var(--brand-text)]">
          Announcement: {wsAnnouncement}
        </div>
      )}

      {/* Scrollable Main Question Workspace */}
      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-6 py-3 sm:py-5">
        <section className="max-w-3xl w-full mx-auto rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 sm:p-6 space-y-4 animate-surface-enter">
          {currentQ && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs pb-2.5 border-b border-slate-100 dark:border-outline-variant">
                <span className="font-mono font-bold text-slate-900 dark:text-on-surface tabular-nums">
                  Question {currentIdx + 1} of {questions.length}
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-outline tabular-nums">
                  {currentQ.topicTag ? `${currentQ.topicTag} · ` : ''}+{joinData.exam.marksPerCorrect} / -{joinData.exam.negativeMarking}
                </span>
              </div>

              <div className="text-[15px] sm:text-[17px] font-medium leading-relaxed text-slate-900 dark:text-on-surface">
                <MathText text={currentQ.questionText} />
              </div>

              <div className="space-y-2">
                {currentQ.options.map((opt, idx) => {
                  const selected = currentAns?.selectedIndex === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => selectOption(idx)}
                      className={`w-full min-h-[46px] text-left px-3.5 py-2.5 rounded-[12px] border text-sm flex items-start gap-3 transition-colors duration-[120ms] ${
                        selected
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-slate-900 dark:text-on-surface font-semibold'
                          : 'border-slate-200 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high/60'
                      }`}
                    >
                      <span
                        className={`font-mono text-xs font-semibold w-6 h-6 rounded-full border flex items-center justify-center shrink-0 mt-0.5 ${
                          selected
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

              <p className="hidden lg:block text-[11px] font-mono text-slate-400 dark:text-outline pt-1">
                Shortcuts: A–D / 1–4 select · ← → navigate · M mark review · Esc close panel
              </p>
            </>
          )}
        </section>
      </main>

      {/* Pinned Bottom CBT Action Bar */}
      {currentQ && (
        <footer className="shrink-0 bg-white dark:bg-surface-low border-t border-slate-200 dark:border-outline-variant px-3 sm:px-5 py-2.5">
          <div className="max-w-3xl mx-auto grid grid-cols-2 sm:flex sm:items-center sm:justify-between gap-2">
            <div className="contents sm:flex sm:gap-2">
              <button
                type="button"
                onClick={markForReview}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-3 rounded-[10px] border border-amber-300 dark:border-primary/40 text-amber-800 dark:text-primary hover:bg-amber-50 dark:hover:bg-primary/10 text-xs font-semibold whitespace-nowrap"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" /> Mark &amp; Next
              </button>
              <button
                type="button"
                onClick={clearResponse}
                className="inline-flex items-center justify-center h-10 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-medium whitespace-nowrap"
              >
                Clear
              </button>
            </div>
            <div className="contents sm:flex sm:gap-2">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => navigateTo(currentIdx - 1)}
                className="inline-flex items-center justify-center h-10 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-medium disabled:opacity-40 whitespace-nowrap"
              >
                Previous
              </button>
              {currentIdx < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={saveAndNext}
                  className="inline-flex items-center justify-center h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold whitespace-nowrap"
                >
                  Save &amp; Next
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowConfirm(true)}
                  className="inline-flex items-center justify-center h-10 px-5 rounded-[12px] bg-emerald-600 hover:bg-emerald-700 dark:bg-success dark:text-on-success text-white text-xs font-semibold whitespace-nowrap"
                >
                  Submit Exam
                </button>
              )}
            </div>
          </div>
        </footer>
      )}

      {/* 5-State Question Palette Sidebar (completely unmounted when closed — zero peeking box or overflow) */}
      {paletteOpen && (
        <div className="fixed inset-0 z-50 flex justify-end overflow-hidden">
          <div
            aria-hidden="true"
            onClick={() => setPaletteOpen(false)}
            className="fixed inset-0 bg-surface/65 backdrop-blur-xs"
          />
          <aside
            id="cbt-questions-sidebar"
            role="dialog"
            aria-modal="true"
            aria-label="5-State Question Palette"
            className="relative z-10 w-72 sm:w-80 max-w-[85vw] h-full bg-white dark:bg-surface-low border-l border-slate-200 dark:border-outline-variant flex flex-col animate-drawer-in"
          >
            <div className="h-14 px-4 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2 shrink-0">
              <div>
                <h2 className="font-display text-sm font-bold">Question Palette ({questions.length})</h2>
                <p className="text-[11px] font-mono text-slate-500 dark:text-outline tabular-nums">
                  {formatDurationClock(remainingSec)} remaining
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                aria-label="Close questions sidebar"
                className="h-9 w-9 rounded-[10px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 px-4 py-3 border-b border-slate-100 dark:border-outline-variant text-[11px] shrink-0">
              <div className="flex items-center justify-between px-2 py-1 rounded-[8px] bg-slate-50 dark:bg-surface-container">
                <span>Answered</span><strong className="font-mono tabular-nums text-emerald-700 dark:text-success">{counts.answered}</strong>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded-[8px] bg-slate-50 dark:bg-surface-container">
                <span>Not Ans</span><strong className="font-mono tabular-nums text-red-700 dark:text-error">{counts.not_answered}</strong>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded-[8px] bg-slate-50 dark:bg-surface-container">
                <span>Marked</span><strong className="font-mono tabular-nums text-amber-700 dark:text-primary">{counts.marked_for_review}</strong>
              </div>
              <div className="flex items-center justify-between px-2 py-1 rounded-[8px] bg-slate-50 dark:bg-surface-container">
                <span>Ans+Mark</span><strong className="font-mono tabular-nums text-[var(--brand-text)]">{counts.answered_and_marked}</strong>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4">
              <div className="grid grid-cols-5 gap-2">
                {questions.map((q, idx) => {
                  const st: PaletteStatus = answers[q.id]?.status || 'not_visited';
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        navigateTo(idx);
                        setPaletteOpen(false);
                      }}
                      aria-label={`Question ${idx + 1} (${st.replace(/_/g, ' ')})`}
                      className={`h-10 rounded-[10px] border font-mono text-xs font-semibold tabular-nums transition-colors ${PALETTE_STYLE[st]} ${
                        idx === currentIdx ? 'ring-2 ring-[var(--brand-primary)] ring-offset-2 ring-offset-white dark:ring-offset-surface-low' : ''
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
                  setShowConfirm(true);
                }}
                className="w-full h-10 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold"
              >
                Submit Examination
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="w-full h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-medium"
              >
                Close Sidebar
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface/75 backdrop-blur-xs p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 space-y-5">
            <div>
              <h3 className="font-display text-lg font-bold">Submit Examination?</h3>
              <p className="text-xs text-slate-500 dark:text-outline mt-1">
                Once confirmed, your session is permanently locked and scored on the server.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-surface-low p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant">
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-success">{totalAnswered}</p>
                <p className="text-[11px] text-slate-500 dark:text-outline">Answered</p>
              </div>
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-primary">{totalMarked}</p>
                <p className="text-[11px] text-slate-500 dark:text-outline">Marked</p>
              </div>
              <div>
                <p className="font-mono text-lg font-bold tabular-nums text-red-700 dark:text-error">{totalUnanswered}</p>
                <p className="text-[11px] text-slate-500 dark:text-outline">Left</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowConfirm(false)} className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-medium">
                Keep Attempting
              </button>
              <button type="button" onClick={handleSubmit} className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold">
                Confirm Submit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave Exam Confirmation Modal */}
      {showLeaveConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-surface/75 backdrop-blur-xs p-4">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 space-y-5">
            <div>
              <h3 className="font-display text-lg font-bold">Leave Examination?</h3>
              <p className="text-xs text-slate-500 dark:text-outline mt-1">
                Your saved answers stay synced on the server, and the exam timer keeps running until the deadline.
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
                onClick={handleSubmit}
                className="h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold"
              >
                Submit &amp; Finish
              </button>
              <button
                type="button"
                onClick={onExit}
                className="h-10 px-4 rounded-[12px] border border-red-200 dark:border-error/40 text-red-700 dark:text-error hover:bg-red-50 dark:hover:bg-error/10 text-xs font-semibold"
              >
                Leave Exam
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
