import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Download,
  Flag,
  Lock,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Timer,
  Trash2,
  Trophy,
  Unlock,
  Upload,
} from 'lucide-react';
import { adminApi, getAdminToken, getTeacherToken, teacherApi } from '../../lib/api';
import { toast } from '../../utils/toastStore';
import { AppPreloader } from '../AppPreloader';
import { CustomSelect } from '../CustomSelect';
import { DateTimePicker } from '../DateTimePickers';
import { CircularCountdownTimer } from './CircularCountdownTimer';
import type { AdminHeaderOverride } from './AdminLayout';
import type {
  DifficultyLevel,
  LeaderboardEntry,
  LiveExamination,
  LiveExamSession,
  LiveQuizGlobalLock,
} from '../../shared/types';

type RunnerPhase =
  | 'idle'
  | 'locking_chat'
  | 'begin_banner'
  | 'dice_countdown'
  | 'polling'
  | 'awaiting_next'
  | 'paused'
  | 'completed_polls'
  | 'finished';

interface RunnerCurrentQuestion {
  id: string;
  order: number;
  questionText: string;
  options: [string, string, string, string];
  topicTag: string;
  difficulty: string;
}

interface RunnerState {
  running: boolean;
  paused: boolean;
  autoAdvance: boolean;
  phase: RunnerPhase;
  chatLocked: boolean;
  openPeriodSeconds: number;
  currentQuestionOrder: number | null;
  nextQuestionOrder: number | null;
  activePollClosesAt: string | null;
  currentQuestion?: RunnerCurrentQuestion | null;
  lastError?: string;
  lockWarning?: string;
}

interface EnrichedExam extends LiveExamination {
  courseName: string;
  community?: {
    id: string;
    groupName: string;
    telegramGroupId: string;
    inviteUrl?: string;
  } | null;
  runner?: RunnerState;
  sessionsCount?: number;
  latestSession?: LiveExamSession | null;
  avgPercentage?: number;
  highestScore?: number;
  counts: {
    eligible: number;
    groupMembers?: number;
    enrolledCount?: number;
    waiting: number;
    active: number;
    submitted: number;
    expired: number;
    sentPolls?: number;
    totalPolls?: number;
    totalAnswers?: number;
  };
}

interface MonitorData {
  exam: LiveExamination;
  runner?: RunnerState;
  transport?: {
    mode: 'webhook' | 'polling' | 'idle' | 'error';
    detail: string;
    pollAnswersReceived: number;
    lastUpdateAt?: string;
    lastPollAnswerAt?: string;
    lastError?: string;
  };
  community?: { groupName: string; telegramGroupId: string; inviteUrl?: string } | null;
  groupMemberCount?: number;
  enrolledCount?: number;
  liveSessions?: LiveExamSession[];
  activeSessionId?: string | null;
  selectedSession?: LiveExamSession | null;
  sentPolls?: Array<{
    id: string;
    questionOrder: number;
    questionText: string;
    openPeriodSeconds: number;
    sentAt: string;
    closesAt?: string;
  }>;
  sessions: Array<{
    id: string;
    studentName: string;
    telegramId: string;
    state: string;
    answeredCount: number;
    totalQuestions: number;
    finalScore?: number;
    percentage?: number;
    rank?: number;
  }>;
  leaderboard: LeaderboardEntry[];
}

export interface GroupLiveQuizzesPageProps {
  courseId: string;
  courseName: string;
  groupName: string;
  hasLinkedGroup: boolean;
  refreshSignal: number;
  onBackToGroupHub: () => void;
  onHeaderChange?: (override: AdminHeaderOverride | null) => void;
  initialAction?: { examId?: string; scheduleNew?: boolean } | null;
  onConsumeInitialAction?: () => void;
  role?: 'admin' | 'teacher';
}

type QuizSubPage = 'list' | 'schedule' | 'studio';

const SAMPLE_CSV = `question,option_a,option_b,option_c,option_d,correct,explanation,difficulty,topic
"Which planet is known as the Red Planet?",Venus,Mars,Jupiter,Saturn,B,"Mars appears red due to iron oxide on its surface.",easy,Astronomy`;

const PHASE_LABEL: Record<RunnerPhase, string> = {
  idle: 'Ready to Start',
  locking_chat: 'Muting group chat...',
  begin_banner: "Posting \"Let's begin the exam!\"...",
  dice_countdown: 'Rolling dice & 3-2-1 countdown...',
  polling: 'Live Question Active',
  awaiting_next: 'Timer Ended — Ready for Next Question',
  paused: 'Paused',
  completed_polls: 'All Polls Completed — Ready to Finish',
  finished: 'Finished · Results Saved & Questions Purged',
};

function defaultScheduledLocalValue(): string {
  const d = new Date(Date.now() + 15 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function GroupLiveQuizzesPage({
  courseId,
  courseName,
  groupName,
  hasLinkedGroup,
  refreshSignal,
  onBackToGroupHub,
  onHeaderChange,
  initialAction,
  onConsumeInitialAction,
  role = 'admin',
}: GroupLiveQuizzesPageProps) {
  const api = role === 'teacher' ? teacherApi : adminApi;
  const apiPrefix = role === 'teacher' ? '/api/teacher' : '/api/admin';
  const getToken = role === 'teacher' ? getTeacherToken : getAdminToken;
  const isTeacherMode = role === 'teacher';
  const [page, setPage] = useState<QuizSubPage>('list');
  const [exams, setExams] = useState<EnrichedExam[]>([]);
  const [monitor, setMonitor] = useState<MonitorData | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busyExamId, setBusyExamId] = useState('');
  const [downloadingId, setDownloadingId] = useState('');
  const [finishConfirmId, setFinishConfirmId] = useState<string | null>(null);
  const [globalLock, setGlobalLock] = useState<LiveQuizGlobalLock | null>(null);
  const [releasingLock, setReleasingLock] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const onBackToGroupHubRef = useRef(onBackToGroupHub);
  onBackToGroupHubRef.current = onBackToGroupHub;
  const onHeaderChangeRef = useRef(onHeaderChange);
  onHeaderChangeRef.current = onHeaderChange;
  const onConsumeInitialActionRef = useRef(onConsumeInitialAction);
  onConsumeInitialActionRef.current = onConsumeInitialAction;

  // Schedule form (strictly manual/CSV questions added AFTER scheduling)
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [scheduledStartLocal, setScheduledStartLocal] = useState(defaultScheduledLocalValue);
  const [timePerQuestionSeconds, setTimePerQuestionSeconds] = useState(30);
  const [marksPerCorrect, setMarksPerCorrect] = useState(2);
  const [negativeMarking, setNegativeMarking] = useState(0.66);
  const [scheduling, setScheduling] = useState(false);

  // Runner studio controls
  const [studioSecondsPerQ, setStudioSecondsPerQ] = useState(30);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const [announceText, setAnnounceText] = useState('');

  // Manual & CSV Question Authoring (post-schedule)
  const [questionTab, setQuestionTab] = useState<'list' | 'single' | 'csv'>('list');
  const [qText, setQText] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctIdx, setCorrectIdx] = useState(0);
  const [qExplanation, setQExplanation] = useState('');
  const [qDifficulty, setQDifficulty] = useState<DifficultyLevel>('medium');
  const [qTopic, setQTopic] = useState('General');
  const [csvText, setCsvText] = useState('');

  const courseExams = useMemo(
    () => exams.filter((ex) => ex.courseId === courseId),
    [exams, courseId],
  );

  const load = async () => {
    try {
      const qs = courseId ? `?courseId=${encodeURIComponent(courseId)}` : '';
      const [res, lockRes] = await Promise.all([
        api.get<{ examinations: EnrichedExam[] }>(`${apiPrefix}/exams${qs}`),
        api.get<{ lock: LiveQuizGlobalLock }>(`${apiPrefix}/live-quiz/lock`).catch(() => ({ lock: null })),
      ]);
      setExams(Array.isArray(res.examinations) ? res.examinations : []);
      if (lockRes && 'lock' in lockRes) setGlobalLock(lockRes.lock);
      setLoadError('');
      return Array.isArray(res.examinations) ? res.examinations : [];
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load live quizzes.';
      setLoadError(msg);
      throw err;
    }
  };

  const fetchMonitor = async (examId: string, sessionId?: string) => {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
    const res = await api.get<MonitorData>(`${apiPrefix}/exams/${examId}/monitor${qs}`);
    setMonitor(res);
    setStudioSecondsPerQ(res.exam.timePerQuestionSeconds ?? res.runner?.openPeriodSeconds ?? 30);
    if (!sessionId) {
      setSelectedSessionId(res.activeSessionId || '');
    }
    return res;
  };

  const openStudio = async (examId: string, sessionId?: string, preferredTab?: 'list' | 'single' | 'csv') => {
    try {
      const res = await fetchMonitor(examId, sessionId);
      setFinishConfirmId(null);
      if (preferredTab) {
        setQuestionTab(preferredTab);
      } else if (res.exam.status !== 'results_published' && res.exam.snapshotQuestions.length === 0) {
        setQuestionTab('single');
      } else {
        setQuestionTab('list');
      }
      setPage('studio');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to open live exam studio.');
    }
  };

  useEffect(() => {
    setLoading(true);
    load()
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed loading live quizzes.');
      })
      .finally(() => setLoading(false));
  }, [refreshSignal, courseId]);

  useEffect(() => {
    if (!initialAction) return;
    if (initialAction.scheduleNew) {
      setScheduledStartLocal(defaultScheduledLocalValue());
      setPage('schedule');
      onConsumeInitialActionRef.current?.();
    } else if (initialAction.examId) {
      openStudio(initialAction.examId).finally(() => onConsumeInitialActionRef.current?.());
    }
  }, [initialAction]);

  // Dynamic Header Breadcrumb + Single Back Button
  useEffect(() => {
    const updateHeader = onHeaderChangeRef.current;
    if (!updateHeader) return;
    if (page === 'list') {
      updateHeader({
        parent: groupName,
        title: 'Live Quizzes',
        onBack: () => onBackToGroupHubRef.current(),
        actions: (
          <button
            type="button"
            onClick={() => {
              setScheduledStartLocal(defaultScheduledLocalValue());
              setPage('schedule');
            }}
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-[11px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold shrink-0 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Schedule Live Exam</span>
          </button>
        ),
      });
    } else if (page === 'schedule') {
      updateHeader({
        parent: 'Live Quizzes',
        title: 'Schedule Live Exam',
        onBack: () => setPage('list'),
      });
    } else {
      updateHeader({
        parent: 'Live Quizzes',
        title: monitor?.exam.title || 'Live Exam Studio',
        onBack: () => {
          setMonitor(null);
          setFinishConfirmId(null);
          setPage('list');
        },
      });
    }
  }, [page, groupName, monitor?.exam.title]);

  useEffect(() => {
    if (page === 'studio' && monitor) {
      fetchMonitor(monitor.exam.id, selectedSessionId || undefined).catch(() => {});
    }
  }, [refreshSignal]);

  // Live refresh during polling or awaiting next
  useEffect(() => {
    if (page !== 'studio' || !monitor) return;
    const shouldPoll =
      Boolean(monitor.runner?.running) ||
      monitor.exam.status === 'live' ||
      monitor.runner?.phase === 'awaiting_next' ||
      monitor.runner?.phase === 'completed_polls';
    if (!shouldPoll) return;
    const timer = window.setInterval(() => {
      fetchMonitor(monitor.exam.id, selectedSessionId || undefined).catch(() => {});
      load().catch(() => {});
    }, 1800);
    return () => window.clearInterval(timer);
  }, [page, monitor?.exam.id, monitor?.runner?.running, monitor?.runner?.phase, monitor?.exam.status, selectedSessionId]);

  // Smooth high-frequency timer tick for circular boundary ring shrinking
  useEffect(() => {
    const closesAt = monitor?.runner?.activePollClosesAt;
    if (page !== 'studio' || !monitor || monitor.runner?.phase !== 'polling' || !closesAt) return;
    setNowMs(Date.now());
    const tick = window.setInterval(() => setNowMs(Date.now()), 150);
    const remainingMs = new Date(closesAt).getTime() - Date.now();
    const syncTimer = window.setTimeout(() => {
      fetchMonitor(monitor.exam.id, selectedSessionId || undefined).catch(() => {});
      load().catch(() => {});
    }, Math.max(500, remainingMs + 2500));
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(syncTimer);
    };
  }, [page, monitor?.exam.id, monitor?.runner?.phase, monitor?.runner?.activePollClosesAt, selectedSessionId]);

  const runAction = async (examId: string, fn: () => Promise<void>) => {
    setBusyExamId(examId);
    try {
      await fn();
      await load();
      if (monitor?.exam.id === examId) {
        await fetchMonitor(examId, selectedSessionId || undefined);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyExamId('');
    }
  };

  const handleScheduleExam = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('Enter an exam title.');
      return;
    }
    setScheduling(true);
    try {
      const startDate = scheduledStartLocal ? new Date(scheduledStartLocal) : new Date();
      const startMs = Number.isNaN(startDate.getTime()) ? Date.now() : startDate.getTime();
      const secPerQ = Math.max(5, Math.min(600, Math.round(Number(timePerQuestionSeconds) || 30)));
      const created = await api.post<{
        examination: LiveExamination;
        scheduleNotified?: boolean;
        scheduleNoticeDetail?: string;
      }>(`${apiPrefix}/exams`, {
        title: title.trim(),
        description: description.trim(),
        instructions: 'Group chat locks during the live exam. Answer timed Telegram polls one by one.',
        courseId,
        durationMinutes: 15,
        timePerQuestionSeconds: secPerQ,
        marksPerCorrect: Number(marksPerCorrect),
        negativeMarking: Number(negativeMarking),
        scheduledStartAt: new Date(startMs).toISOString(),
        status: 'scheduled',
        leaderboardEnabled: true,
        provisionalLeaderboard: true,
        resultReleasePolicy: 'immediate',
        tieBreaker: 'time_taken',
      });
      setTitle('');
      setDescription('');
      setScheduledStartLocal(defaultScheduledLocalValue());
      toast.success(
        created.scheduleNotified
          ? 'Live exam scheduled & announced in Telegram group! Add or upload questions below.'
          : 'Live exam scheduled! Create or upload questions manually below.',
      );
      await load();
      await openStudio(created.examination.id, undefined, 'single');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to schedule live quiz.');
    } finally {
      setScheduling(false);
    }
  };

  const announceSchedule = (examId: string) =>
    runAction(examId, async () => {
      await api.post(`${apiPrefix}/exams/${examId}/announce-schedule`, {});
      toast.success('Scheduled exam announcement sent to the Telegram group!');
    });

  const startLiveExam = (examId: string, startNewSession = false) =>
    runAction(examId, async () => {
      const res = await api.post<{ ok: boolean; warning?: string; runner: RunnerState; sessionId?: string }>(
        `${apiPrefix}/exams/${examId}/start-live`,
        { openPeriodSeconds: Number(studioSecondsPerQ), autoAdvance, startNewSession },
      );
      toast.success(
        res.warning
          ? `Live exam started! Note: ${res.warning}`
          : startNewSession
            ? 'Fresh live session started!'
            : "Live exam started! Running intro + timed polls in Telegram group.",
      );
      const nextSessionId = res.sessionId || '';
      setSelectedSessionId(nextSessionId);
      await fetchMonitor(examId, nextSessionId || undefined);
    });

  const pauseLiveExam = (examId: string) =>
    runAction(examId, async () => {
      await api.post(`${apiPrefix}/exams/${examId}/pause-live`, {});
      toast.success('Runner paused. Activate the next question when ready.');
    });

  const activateNextQuestion = (examId: string, expectedOrder?: number | null) =>
    runAction(examId, async () => {
      await api.post<{ ok: boolean; runner: RunnerState }>(`${apiPrefix}/exams/${examId}/send-next-poll`, {
        openPeriodSeconds: Number(studioSecondsPerQ),
      });
      toast.success(`Question ${expectedOrder ?? ''} activated (${studioSecondsPerQ}s timer).`);
    });

  const toggleChatLock = (examId: string, locked: boolean) =>
    runAction(examId, async () => {
      await api.post(`${apiPrefix}/exams/${examId}/lock-chat`, { locked });
      toast.success(locked ? 'Group chat muted (admin & bot only).' : 'Group chat unlocked.');
    });

  const publishLeaderboardAnytime = (examId: string, sessionId?: string) =>
    runAction(examId, async () => {
      await api.post(`${apiPrefix}/exams/${examId}/publish-group-leaderboard`, {
        sessionId: sessionId || undefined,
      });
      toast.success('Current leaderboard posted to the Telegram group.');
    });

  const finishExam = (examId: string) =>
    runAction(examId, async () => {
      const res = await api.post<{
        sentToTelegram: boolean;
        pdfsSent: number;
        pdfsFailed: number;
        pdfErrors?: string[];
        unlockWarning?: string;
      }>(`${apiPrefix}/exams/${examId}/finish`, {});
      setFinishConfirmId(null);
      const pdfSummary =
        res.pdfsSent > 0 || res.pdfsFailed > 0
          ? ` Sent ${res.pdfsSent} student scorecard PDF(s)${res.pdfsFailed ? ` (${res.pdfsFailed} failed)` : ''}.`
          : '';
      toast.success(
        `Exam finished! Student results saved & questions purged.${pdfSummary}${res.unlockWarning ? ` Note: ${res.unlockWarning}` : ''}`,
      );
      setQuestionTab('list');
    });

  const downloadStudentPdf = async (examId: string, studentId: string, studentName: string, sessionId?: string) => {
    const key = `${examId}:${studentId}`;
    setDownloadingId(key);
    try {
      const token = getToken();
      const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
      const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${apiPrefix}/exams/${examId}/students/${studentId}/pdf${qs}`, {
        credentials: 'same-origin',
        headers,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error || `Failed generating PDF (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = studentName.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Student';
      a.href = url;
      a.download = `${safeName}_Result_Scorecard.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to download PDF scorecard.');
    } finally {
      setDownloadingId('');
    }
  };

  const addSingleQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!monitor) return;
    await runAction(monitor.exam.id, async () => {
      await api.post(`${apiPrefix}/exams/${monitor.exam.id}/questions`, {
        questionText: qText,
        options: [optA, optB, optC, optD],
        correctOptionIndex: Number(correctIdx),
        explanation: qExplanation,
        difficulty: qDifficulty,
        topicTag: qTopic || 'General',
      });
      setQText('');
      setOptA('');
      setOptB('');
      setOptC('');
      setOptD('');
      setCorrectIdx(0);
      setQExplanation('');
      setQuestionTab('list');
      toast.success('Question added to live exam queue.');
    });
  };

  const handleCsvFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setCsvText(reader.result);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const uploadCsvQuestions = async (e: FormEvent) => {
    e.preventDefault();
    if (!monitor || !csvText.trim()) return;
    await runAction(monitor.exam.id, async () => {
      const res = await api.post<{ importedCount: number; skippedCount: number }>(
        `${apiPrefix}/exams/${monitor.exam.id}/questions/bulk`,
        { csvText },
      );
      setCsvText('');
      setQuestionTab('list');
      toast.success(`Uploaded ${res.importedCount} question(s) directly to this live exam${res.skippedCount ? ` (${res.skippedCount} skipped)` : ''}.`);
    });
  };

  const deleteSnapshotQuestion = (questionId: string) => {
    if (!monitor) return;
    return runAction(monitor.exam.id, async () => {
      await api.del(`${apiPrefix}/exams/${monitor.exam.id}/questions/${questionId}`);
      toast.success('Question removed from quiz queue.');
    });
  };

  const sendAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    if (!monitor || !announceText.trim()) return;
    try {
      await api.post(`${apiPrefix}/exams/${monitor.exam.id}/announce`, { message: announceText.trim() });
      setAnnounceText('');
      toast.success('Live update posted to the Telegram group.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to post update.');
    }
  };

  // ---------------- PAGE: SCHEDULE LIVE EXAM ----------------
  if (page === 'schedule') {
    return (
      <div className="max-w-3xl mx-auto space-y-5">
        <form
          onSubmit={handleScheduleExam}
          className="rounded-[20px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant p-5 sm:p-6 space-y-5"
        >
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-on-surface">
              Schedule Live Exam in {groupName}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-on-surface-variant mt-0.5">
              Set timing per question and marking rules. Questions are added manually or via CSV right after scheduling — never pulled from external MCQ sets — and are purged once the exam finishes.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="grp-ex-title" className="block text-xs font-semibold mb-1.5">
                Live Exam Title
              </label>
              <input
                id="grp-ex-title"
                required
                minLength={3}
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Polity Marathon Live Quiz #01"
                className="w-full h-10 px-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="grp-ex-sched" className="block text-xs font-semibold mb-1.5">
                Scheduled Date &amp; Time
              </label>
              <DateTimePicker
                id="grp-ex-sched"
                required
                value={scheduledStartLocal}
                onChange={setScheduledStartLocal}
                placeholder="Select scheduled date & time"
                ariaLabel="Scheduled date and time"
              />
            </div>

            <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="grp-ex-sec" className="block text-xs font-semibold mb-1.5">
                  Time per Question (seconds)
                </label>
                <input
                  id="grp-ex-sec"
                  type="number"
                  min={5}
                  max={600}
                  required
                  value={timePerQuestionSeconds}
                  onChange={(e) => setTimePerQuestionSeconds(Math.max(5, Math.min(600, Number(e.target.value) || 30)))}
                  className="w-full h-10 px-3 text-sm tabular-nums rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                />
              </div>
              <div>
                <label htmlFor="grp-ex-pos" className="block text-xs font-semibold mb-1.5">
                  Positive Marking (+)
                </label>
                <input
                  id="grp-ex-pos"
                  type="number"
                  step="0.25"
                  min={0.25}
                  max={20}
                  required
                  value={marksPerCorrect}
                  onChange={(e) => setMarksPerCorrect(Number(e.target.value))}
                  className="w-full h-10 px-3 text-sm tabular-nums rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                />
              </div>
              <div>
                <label htmlFor="grp-ex-neg" className="block text-xs font-semibold mb-1.5">
                  Negative Marking (-)
                </label>
                <input
                  id="grp-ex-neg"
                  type="number"
                  step="0.01"
                  min={0}
                  max={10}
                  required
                  value={negativeMarking}
                  onChange={(e) => setNegativeMarking(Number(e.target.value))}
                  className="w-full h-10 px-3 text-sm tabular-nums rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="grp-ex-notes" className="block text-xs font-semibold mb-1.5">
                Syllabus / Rules Note (optional)
              </label>
              <textarea
                id="grp-ex-notes"
                rows={2}
                maxLength={600}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Topics covered or instructions for students"
                className="w-full p-3 text-sm rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-[12px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-xs text-slate-700 dark:text-slate-300 space-y-1">
            <p>
              All verified students who have joined <strong>{groupName}</strong> are automatically eligible to participate and appear on the leaderboard.
            </p>
            <p>
              Questions are <strong>created manually or uploaded via CSV</strong> in the next step after scheduling, and are automatically cleared after exam completion while retaining student results.
            </p>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-outline-variant">
            <button
              type="button"
              onClick={() => setPage('list')}
              className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-semibold w-full sm:w-auto cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={scheduling}
              className="h-10 px-5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] disabled:opacity-60 text-[var(--brand-on-primary)] text-xs font-semibold w-full sm:w-auto cursor-pointer"
            >
              {scheduling ? 'Scheduling...' : 'Schedule Exam & Add Questions'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ---------------- PAGE: LIVE EXAM STUDIO & CONTROL ROOM ----------------
  if (page === 'studio' && monitor) {
    const isFinished = monitor.exam.status === 'results_published' || monitor.exam.status === 'completed';
    const sentOrderSet = new Set(monitor.sentPolls?.map((p) => p.questionOrder) || []);
    const totalQuestions = Math.max(
      monitor.exam.snapshotQuestions.length,
      monitor.exam.questionCount || 0,
    );
    const orderedQuestions = [...monitor.exam.snapshotQuestions].sort((a, b) => a.order - b.order);
    const activeQuestion =
      monitor.runner?.currentQuestion ||
      (monitor.runner?.nextQuestionOrder
        ? orderedQuestions.find((q) => q.order === monitor.runner?.nextQuestionOrder) || null
        : null) ||
      orderedQuestions[0] ||
      null;

    const totalTimerSec =
      monitor.runner?.openPeriodSeconds ||
      monitor.exam.timePerQuestionSeconds ||
      studioSecondsPerQ ||
      30;

    const isPollActive =
      monitor.runner?.phase === 'polling' && Boolean(monitor.runner.activePollClosesAt);

    const exactRemainingSec = isPollActive && monitor.runner?.activePollClosesAt
      ? Math.max(0, (new Date(monitor.runner.activePollClosesAt).getTime() - nowMs) / 1000)
      : totalTimerSec;

    const isLockedByOther = Boolean(
      globalLock?.isLocked &&
        globalLock.activeExamId &&
        globalLock.activeExamId !== monitor.exam.id
    );

    const canActivateNext =
      Boolean(monitor.community) &&
      !monitor.runner?.running &&
      !isFinished &&
      !isLockedByOther &&
      typeof monitor.runner?.nextQuestionOrder === 'number';

    return (
      <div className="space-y-5">
        {isLockedByOther && globalLock && (
          <div className="p-4 rounded-[14px] border border-amber-300 dark:border-amber-700/70 bg-amber-50/85 dark:bg-amber-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 min-w-0">
              <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold text-amber-900 dark:text-amber-200">
                  Another Live Quiz Is Currently Running
                </p>
                <p className="text-amber-800 dark:text-amber-300/90 mt-0.5">
                  {globalLock.activeExamTitle || 'Active Quiz'}
                  {globalLock.courseName ? ` · ${globalLock.courseName}` : ''}
                  {globalLock.ownerName ? ` (host: ${globalLock.ownerName})` : ''}. Wait until that test finishes before starting this live exam.
                </p>
              </div>
            </div>
            {!isTeacherMode && (
              <button
                type="button"
                disabled={releasingLock}
                onClick={async () => {
                  setReleasingLock(true);
                  try {
                    await api.post('/api/admin/live-quiz/lock/release', {});
                    toast.success('Global live quiz lock released.');
                    await Promise.all([load(), fetchMonitor(monitor.exam.id, selectedSessionId || undefined)]);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Could not release lock.');
                  } finally {
                    setReleasingLock(false);
                  }
                }}
                className="h-8 px-3 rounded-[9px] bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{releasingLock ? 'Releasing...' : 'Force Release Lock'}</span>
              </button>
            )}
          </div>
        )}

        {/* Top Live Status & Controls Card */}
        <section className="p-5 sm:p-6 rounded-[20px] border border-[var(--brand-border)] bg-white dark:bg-surface-container space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-semibold text-[var(--brand-text)]">
                  {monitor.community ? monitor.community.groupName : groupName}
                </span>
                {monitor.runner && (
                  <span className="font-medium text-slate-600 dark:text-slate-300">
                    {PHASE_LABEL[monitor.runner.phase]}
                    {monitor.runner.currentQuestionOrder ? ` (Q${monitor.runner.currentQuestionOrder})` : ''}
                  </span>
                )}
                <span className={`inline-flex items-center gap-1 font-medium ${monitor.runner?.chatLocked ? 'text-amber-700 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {monitor.runner?.chatLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {monitor.runner?.chatLocked ? 'Chat Locked' : 'Chat Open'}
                </span>
                {monitor.transport && (
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      monitor.transport.mode === 'polling' || monitor.transport.mode === 'webhook'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    <Radio className="w-3 h-3" />
                    {monitor.transport.mode === 'polling' || monitor.transport.mode === 'webhook'
                      ? `${monitor.transport.pollAnswersReceived} vote(s) synced`
                      : 'Poll Listener Idle'}
                  </span>
                )}
              </div>

              <h2 className="font-display text-xl font-bold text-slate-900 dark:text-on-surface truncate">
                {monitor.exam.title}
              </h2>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-outline">
                <span>
                  Scheduled: {new Date(monitor.exam.scheduledStartAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
                <span className="tabular-nums font-medium">
                  {totalQuestions} Qs · {totalTimerSec}s/Q · +{monitor.exam.marksPerCorrect}/-{monitor.exam.negativeMarking}
                </span>
                {monitor.liveSessions && monitor.liveSessions.length > 0 && (
                  <div className="inline-flex items-center gap-1.5">
                    <span className="font-medium text-slate-600 dark:text-slate-300">Session:</span>
                    <CustomSelect
                      size="xs"
                      value={selectedSessionId || monitor.activeSessionId || ''}
                      onChange={(nextId) => {
                        setSelectedSessionId(nextId);
                        fetchMonitor(monitor.exam.id, nextId).catch(() => {});
                      }}
                      options={monitor.liveSessions.map((s) => ({
                        value: s.id,
                        label: `Session #${s.sessionNumber} (${s.status})`,
                      }))}
                      ariaLabel="Select live exam session"
                      className="w-48"
                    />
                  </div>
                )}
              </div>

              {monitor.runner?.lastError && (
                <p className="text-xs text-red-600 dark:text-red-400">{monitor.runner.lastError}</p>
              )}
              {monitor.runner?.lockWarning && (
                <p className="text-xs text-amber-700 dark:text-amber-400">{monitor.runner.lockWarning}</p>
              )}
            </div>

            {!isFinished && (
              <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
                <label className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                  <span>Seconds/Q:</span>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={studioSecondsPerQ}
                    onChange={(e) => setStudioSecondsPerQ(Math.max(5, Math.min(600, Number(e.target.value) || 30)))}
                    className="w-16 h-8 px-2 tabular-nums rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={autoAdvance}
                    onChange={(e) => setAutoAdvance(e.target.checked)}
                    className="accent-[var(--brand-primary)]"
                  />
                  Auto-advance
                </label>
              </div>
            )}
          </div>

          {!isFinished && (
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-outline-variant">
              {monitor.exam.status === 'scheduled' && (
                <button
                  type="button"
                  disabled={busyExamId === monitor.exam.id || !monitor.community}
                  onClick={() => announceSchedule(monitor.exam.id)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] border border-[var(--brand-border)] text-[var(--brand-text)] hover:bg-[var(--brand-soft)] text-xs font-semibold disabled:opacity-45 cursor-pointer"
                >
                  <CalendarClock className="w-3.5 h-3.5" /> Post Schedule Notice
                </button>
              )}

              {monitor.runner?.running ? (
                <button
                  type="button"
                  disabled={busyExamId === monitor.exam.id}
                  onClick={() => pauseLiveExam(monitor.exam.id)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" /> Pause Runner
                </button>
              ) : (monitor.sentPolls?.length || 0) === 0 ? (
                <button
                  type="button"
                  disabled={busyExamId === monitor.exam.id || !monitor.community || monitor.exam.snapshotQuestions.length === 0 || isLockedByOther}
                  title={isLockedByOther ? 'Another live quiz is running right now.' : undefined}
                  onClick={() => startLiveExam(monitor.exam.id, false)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[12px] bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Start Live Exam (Begin + Dice + 3-2-1)
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyExamId === monitor.exam.id || !monitor.community || monitor.exam.snapshotQuestions.length === 0 || isLockedByOther}
                  title={isLockedByOther ? 'Another live quiz is running right now.' : undefined}
                  onClick={() => startLiveExam(monitor.exam.id, true)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-45 text-xs font-semibold cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Start New Session
                </button>
              )}

              <button
                type="button"
                disabled={busyExamId === monitor.exam.id || !monitor.community}
                onClick={() => toggleChatLock(monitor.exam.id, !monitor.runner?.chatLocked)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] border border-slate-300 dark:border-outline-variant hover:bg-slate-50 dark:hover:bg-surface-high text-xs font-semibold disabled:opacity-45 cursor-pointer"
              >
                {monitor.runner?.chatLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                {monitor.runner?.chatLocked ? 'Unlock Chat' : 'Lock Chat'}
              </button>

              <button
                type="button"
                disabled={busyExamId === monitor.exam.id || !monitor.community}
                onClick={() => publishLeaderboardAnytime(monitor.exam.id, selectedSessionId || monitor.activeSessionId || undefined)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 text-xs font-semibold disabled:opacity-45 cursor-pointer"
              >
                <Trophy className="w-3.5 h-3.5" /> Post Leaderboard
              </button>

              {finishConfirmId === monitor.exam.id ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyExamId === monitor.exam.id}
                    onClick={() => finishExam(monitor.exam.id)}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" /> Confirm Finish &amp; Purge Questions
                  </button>
                  <button
                    type="button"
                    onClick={() => setFinishConfirmId(null)}
                    className="h-9 px-3 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busyExamId === monitor.exam.id || !monitor.community}
                  onClick={() => setFinishConfirmId(monitor.exam.id)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-[12px] bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 text-xs font-semibold disabled:opacity-45 cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5" /> Finish Exam &amp; Save Results
                </button>
              )}
            </div>
          )}
        </section>

        {/* Active / Queued Question Stage with Top-Right Circular Shrinking Boundary Timer */}
        {!isFinished && activeQuestion && (
          <section className="p-5 sm:p-6 rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="tabular-nums font-bold text-[var(--brand-text)]">
                    Question {activeQuestion.order} of {totalQuestions}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500 dark:text-outline">
                    {activeQuestion.topicTag} · {activeQuestion.difficulty}
                  </span>
                  {isPollActive && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                      <Radio className="w-3 h-3" /> Live in Group
                    </span>
                  )}
                </div>
                <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-on-surface leading-snug">
                  {activeQuestion.questionText}
                </h3>
              </div>

              {/* Circular shrinking boundary timer anchored strictly at top-right */}
              <CircularCountdownTimer
                remainingSeconds={exactRemainingSec}
                totalSeconds={totalTimerSec}
                isActive={isPollActive}
                size={68}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeQuestion.options.map((opt, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-xs sm:text-sm"
                >
                  <span className="w-6 h-6 rounded-[8px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant font-display font-bold text-xs flex items-center justify-center shrink-0">
                    {String.fromCharCode(65 + idx)}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 break-words">{opt}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Next-Question Activation Bar */}
        {canActivateNext && (monitor.sentPolls?.length || 0) > 0 && (
          <div className="p-4 sm:p-5 rounded-[16px] border border-emerald-300 dark:border-emerald-700 bg-emerald-50/80 dark:bg-emerald-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                {monitor.runner?.phase === 'awaiting_next'
                  ? 'Question Timer Completed · Responses Saved'
                  : 'Next Question Ready'}
              </p>
              <p className="text-xs text-slate-700 dark:text-slate-300">
                {monitor.sentPolls?.length || 0} of {totalQuestions} polled · {monitor.sessions.length} participant(s).
              </p>
            </div>
            <button
              type="button"
              disabled={busyExamId === monitor.exam.id}
              onClick={() => activateNextQuestion(monitor.exam.id, monitor.runner?.nextQuestionOrder)}
              className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-[12px] bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4" /> Activate Question {monitor.runner?.nextQuestionOrder} ({studioSecondsPerQ}s)
            </button>
          </div>
        )}

        {/* Question Builder (Manual + CSV ONLY — removed once finished) */}
        {isFinished ? (
          <section className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-start gap-3 text-xs">
            <ShieldAlert className="w-4 h-4 text-[var(--brand-text)] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-on-surface">
                Quiz Completed — Questions Purged, Student Results Retained
              </p>
              <p className="text-slate-500 dark:text-outline mt-0.5">
                All {totalQuestions} quiz questions and live Telegram polls were automatically cleared upon completion. Verified student ranks, scores, and downloadable PDF scorecards remain preserved below.
              </p>
            </div>
          </section>
        ) : (
          <section className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold">
                  Quiz Questions ({monitor.exam.snapshotQuestions.length} added · {monitor.sentPolls?.length || 0} polled)
                </h3>
                <p className="text-xs text-slate-500 dark:text-outline">
                  Create questions manually or upload via CSV. Questions are deleted automatically when the exam finishes.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setQuestionTab('list')}
                  className={`h-8 px-3 rounded-[10px] font-semibold cursor-pointer ${
                    questionTab === 'list'
                      ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                      : 'border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest'
                  }`}
                >
                  Queue ({monitor.exam.snapshotQuestions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setQuestionTab('single')}
                  className={`h-8 px-3 rounded-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    questionTab === 'single'
                      ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                      : 'border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" /> Add Question
                </button>
                <button
                  type="button"
                  onClick={() => setQuestionTab('csv')}
                  className={`h-8 px-3 rounded-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    questionTab === 'csv'
                      ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                      : 'border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-lowest'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" /> Upload CSV
                </button>
              </div>
            </div>

            {questionTab === 'single' && (
              <form onSubmit={addSingleQuestion} className="space-y-3 p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-lowest">
                <div>
                  <label className="block text-xs font-semibold mb-1">Question Text</label>
                  <textarea
                    required
                    rows={2}
                    value={qText}
                    onChange={(e) => setQText(e.target.value)}
                    placeholder="Type your MCQ question..."
                    className="w-full p-2.5 text-sm rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input required value={optA} onChange={(e) => setOptA(e.target.value)} placeholder="Option A" className="h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container" />
                  <input required value={optB} onChange={(e) => setOptB(e.target.value)} placeholder="Option B" className="h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container" />
                  <input required value={optC} onChange={(e) => setOptC(e.target.value)} placeholder="Option C" className="h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container" />
                  <input required value={optD} onChange={(e) => setOptD(e.target.value)} placeholder="Option D" className="h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Correct Option</label>
                    <CustomSelect
                      size="sm"
                      value={String(correctIdx)}
                      onChange={(val) => setCorrectIdx(Number(val))}
                      options={[
                        { value: '0', label: 'Option A' },
                        { value: '1', label: 'Option B' },
                        { value: '2', label: 'Option C' },
                        { value: '3', label: 'Option D' },
                      ]}
                      ariaLabel="Correct option"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Difficulty</label>
                    <CustomSelect
                      size="sm"
                      value={qDifficulty}
                      onChange={(val) => setQDifficulty(val as DifficultyLevel)}
                      options={[
                        { value: 'easy', label: 'Easy' },
                        { value: 'medium', label: 'Medium' },
                        { value: 'hard', label: 'Hard' },
                      ]}
                      ariaLabel="Question difficulty"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Topic Tag</label>
                    <input value={qTopic} onChange={(e) => setQTopic(e.target.value)} className="w-full h-9 px-2.5 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container" />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Explanation (sent in student PDF scorecard)</label>
                  <input value={qExplanation} onChange={(e) => setQExplanation(e.target.value)} placeholder="Clear explanation shown in student scorecard PDF" className="w-full h-9 px-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container" />
                </div>
                <button
                  type="submit"
                  disabled={busyExamId === monitor.exam.id}
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                >
                  Save Question to Live Exam
                </button>
              </form>
            )}

            {questionTab === 'csv' && (
              <form onSubmit={uploadCsvQuestions} className="space-y-3 p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/60 dark:bg-surface-lowest">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Upload a <code>.csv</code> file or paste CSV rows below:
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container cursor-pointer font-medium">
                      <Upload className="w-3.5 h-3.5" /> Choose CSV File
                      <input type="file" accept=".csv,text/csv" onChange={handleCsvFile} className="sr-only" />
                    </label>
                    <button
                      type="button"
                      onClick={() => setCsvText(SAMPLE_CSV)}
                      className="h-8 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-xs cursor-pointer"
                    >
                      Load Sample
                    </button>
                  </div>
                </div>
                <textarea
                  required
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder={SAMPLE_CSV}
                  data-code-editor="true"
                  className="w-full p-3 text-xs rounded-[10px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container"
                />
                <button
                  type="submit"
                  disabled={busyExamId === monitor.exam.id}
                  className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
                >
                  Upload Questions to Live Exam
                </button>
              </form>
            )}

            {questionTab === 'list' && (
              orderedQuestions.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  No questions added yet. Use <strong>Add Question</strong> or <strong>Upload CSV</strong> above before starting.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto divide-y divide-slate-200 dark:divide-outline-variant rounded-[12px] border border-slate-200 dark:border-outline-variant">
                  {orderedQuestions.map((q) => {
                    const isSent = sentOrderSet.has(q.order);
                    return (
                      <div key={q.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs bg-white dark:bg-surface-lowest">
                        <div className="min-w-0">
                          <p className="font-medium truncate">
                            <span className="tabular-nums font-semibold text-slate-500 mr-1.5">Q{q.order}.</span>
                            {q.questionText}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            Correct: {String.fromCharCode(65 + q.correctOptionIndex)} ({q.options[q.correctOptionIndex]})
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {isSent ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Polled
                            </span>
                          ) : (
                            <>
                              <span className="text-[11px] text-slate-500">Queued</span>
                              <button
                                type="button"
                                aria-label={`Remove Q${q.order}`}
                                disabled={busyExamId === monitor.exam.id}
                                onClick={() => deleteSnapshotQuestion(q.id)}
                                className="p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </section>
        )}

        {/* Group Live Update & Leaderboard Results */}
        {!isFinished && (
          <form onSubmit={sendAnnouncement} className="flex flex-col sm:flex-row gap-2">
            <input
              value={announceText}
              onChange={(e) => setAnnounceText(e.target.value)}
              placeholder="Post a live update message straight into the Telegram group..."
              className="flex-1 h-10 px-3 text-xs rounded-[12px] border border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-[12px] bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" /> Post to Group
            </button>
          </form>
        )}

        <section className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm sm:text-base font-bold">
              {isFinished ? 'Saved Student Results & Ranks' : 'Live Leaderboard & Student Responses'}
            </h3>
            <button
              type="button"
              onClick={() => fetchMonitor(monitor.exam.id, selectedSessionId || undefined).catch(() => {})}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh Board
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="overflow-x-auto">
              <h4 className="text-xs font-semibold text-slate-500 dark:text-outline mb-2">
                Leaderboard ({monitor.leaderboard.length})
              </h4>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-surface-high/60">
                  <tr>
                    <th className="text-left px-2 sm:px-3 py-2 whitespace-nowrap">Rank</th>
                    <th className="text-left px-2 sm:px-3 py-2">Student</th>
                    <th className="text-right px-2 sm:px-3 py-2 whitespace-nowrap">Score</th>
                    <th className="hidden sm:table-cell text-right px-3 py-2 whitespace-nowrap">Accuracy</th>
                    <th className="text-right px-2 sm:px-3 py-2 whitespace-nowrap">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                  {monitor.leaderboard.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-slate-500">
                        No student responses recorded yet.
                      </td>
                    </tr>
                  ) : (
                    monitor.leaderboard.map((row) => {
                      const dlKey = `${monitor.exam.id}:${row.studentId}`;
                      return (
                        <tr key={row.studentId}>
                          <td className="px-2 sm:px-3 py-2 font-semibold tabular-nums whitespace-nowrap">#{row.rank}</td>
                          <td className="px-2 sm:px-3 py-2 font-medium max-w-[120px] sm:max-w-none truncate">{row.displayName}</td>
                          <td className="px-2 sm:px-3 py-2 text-right tabular-nums whitespace-nowrap">
                            <span>{row.finalScore}/{row.maxMarks}</span>
                            <span className="block sm:hidden text-[10px] text-slate-500 dark:text-outline">{row.accuracy}%</span>
                          </td>
                          <td className="hidden sm:table-cell px-3 py-2 text-right tabular-nums whitespace-nowrap">{row.accuracy}%</td>
                          <td className="px-2 sm:px-3 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={downloadingId === dlKey}
                              onClick={() => downloadStudentPdf(monitor.exam.id, row.studentId, row.displayName, selectedSessionId || monitor.activeSessionId || undefined)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-[11px] font-medium disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Download className="w-3 h-3 shrink-0" /> PDF
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto">
              <h4 className="text-xs font-semibold text-slate-500 dark:text-outline mb-2">
                Student Participation ({monitor.sessions.length})
              </h4>
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-surface-high/60">
                  <tr>
                    <th className="text-left px-2 sm:px-3 py-2">Student</th>
                    <th className="hidden sm:table-cell text-left px-3 py-2 whitespace-nowrap">Telegram ID</th>
                    <th className="text-right px-2 sm:px-3 py-2 whitespace-nowrap">Attempted</th>
                    <th className="text-right px-2 sm:px-3 py-2 whitespace-nowrap">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-outline-variant">
                  {monitor.sessions.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-4 text-slate-500">
                        Waiting for students to answer Telegram polls...
                      </td>
                    </tr>
                  ) : (
                    monitor.sessions.map((s) => {
                      const dlKey = `${monitor.exam.id}:${s.id}`;
                      return (
                        <tr key={s.id}>
                          <td className="px-2 sm:px-3 py-2 font-medium max-w-[140px] sm:max-w-none truncate">
                            <span className="block truncate">{s.studentName}</span>
                            <span className="block sm:hidden tabular-nums text-[10px] text-slate-500 dark:text-outline truncate">{s.telegramId}</span>
                          </td>
                          <td className="hidden sm:table-cell px-3 py-2 tabular-nums text-slate-500 whitespace-nowrap">{s.telegramId}</td>
                          <td className="px-2 sm:px-3 py-2 text-right tabular-nums whitespace-nowrap">
                            {s.answeredCount}/{s.totalQuestions}{s.finalScore !== undefined ? ` · ${s.finalScore}m` : ''}
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              disabled={downloadingId === dlKey}
                              onClick={() => downloadStudentPdf(monitor.exam.id, s.id, s.studentName, selectedSessionId || monitor.activeSessionId || undefined)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-[11px] font-medium disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Download className="w-3 h-3 shrink-0" /> PDF
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // ---------------- PAGE: LIVE QUIZZES LIST FOR THIS GROUP ----------------
  return (
    <div className="space-y-5">
      {globalLock?.isLocked && (
        <div className="p-4 rounded-[14px] border border-amber-300 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 min-w-0">
            <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-bold text-amber-900 dark:text-amber-200">
                Global Live MCQ Lock Active
              </p>
              <p className="text-amber-800 dark:text-amber-300/90 mt-0.5">
                {globalLock.activeExamTitle || 'Active Quiz'}
                {globalLock.courseName ? ` · ${globalLock.courseName}` : ''}
                {globalLock.ownerName ? ` (host: ${globalLock.ownerName})` : ''}.
              </p>
            </div>
          </div>
          {!isTeacherMode && (
            <button
              type="button"
              disabled={releasingLock}
              onClick={async () => {
                setReleasingLock(true);
                try {
                  await api.post('/api/admin/live-quiz/lock/release', {});
                  toast.success('Global live quiz lock released.');
                  await load();
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Could not release lock.');
                } finally {
                  setReleasingLock(false);
                }
              }}
              className="h-8 px-3 rounded-[9px] bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{releasingLock ? 'Releasing...' : 'Force Release Lock'}</span>
            </button>
          )}
        </div>
      )}

      {!hasLinkedGroup && (
        <div className="p-4 rounded-[14px] border border-amber-300/70 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
          Connect your bot to <strong>{groupName}</strong> in Telegram first before starting a live exam in the group. You can still schedule and prepare questions right now.
        </div>
      )}

      {loadError && (
        <div className="p-4 rounded-[14px] border border-red-300/70 dark:border-red-800/70 bg-red-50/80 dark:bg-red-950/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              load().catch(() => {}).finally(() => setLoading(false));
            }}
            className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[10px] border border-red-300 dark:border-red-700 bg-white dark:bg-surface-container font-semibold cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      )}

      {loading && courseExams.length === 0 ? (
        <AppPreloader variant="admin_live_quizzes" fullScreen={false} message="Loading live quizzes..." />
      ) : courseExams.length === 0 ? (
        <div className="p-8 text-center rounded-[18px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center mx-auto">
            <Timer className="w-5 h-5" />
          </div>
          <h3 className="font-display text-base font-bold">No live quizzes scheduled yet</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Schedule a live quiz with per-question timer &amp; marking rules, then add or upload questions directly inside this group workspace.
          </p>
          <button
            type="button"
            onClick={() => {
              setScheduledStartLocal(defaultScheduledLocalValue());
              setPage('schedule');
            }}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Schedule First Live Exam
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {courseExams.map((ex) => {
            const totalQ = ex.counts?.totalPolls ?? ex.questionCount ?? ex.snapshotQuestions.length ?? 0;
            const sentPolls = ex.counts?.sentPolls ?? 0;
            const isFinished = ex.status === 'results_published' || ex.status === 'completed';
            const secPerQ = ex.timePerQuestionSeconds ?? 30;
            const isLive = ex.status === 'live';

            return (
              <article
                key={ex.id}
                className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                      <span
                        className={`font-semibold capitalize ${
                          isLive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : isFinished
                              ? 'text-slate-600 dark:text-slate-300'
                              : 'text-[var(--brand-text)]'
                        }`}
                      >
                        {ex.status.replace('_', ' ')}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="tabular-nums text-slate-500 dark:text-outline">
                        {secPerQ}s/Q · +{ex.marksPerCorrect}/-{ex.negativeMarking}
                      </span>
                    </div>
                    <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-on-surface truncate">
                      {ex.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-outline">
                      Scheduled: {new Date(ex.scheduledStartAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => openStudio(ex.id)}
                    className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold shrink-0 w-full sm:w-auto cursor-pointer"
                  >
                    <Radio className="w-3.5 h-3.5" />
                    {isFinished ? 'View Saved Results' : 'Open Live Studio'}
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-outline-variant/60 text-xs">
                  <div>
                    <p className="text-slate-500 dark:text-outline">Questions</p>
                    <p className="font-display font-bold tabular-nums mt-0.5">
                      {isFinished ? `${totalQ} (purged)` : `${sentPolls}/${totalQ}`}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-outline">Participants</p>
                    <p className="font-display font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {ex.counts?.submitted ?? 0}
                      {(ex.counts?.submitted ?? 0) > 0 && typeof ex.avgPercentage === 'number' ? (
                        <span className="text-[11px] font-medium text-slate-500 dark:text-outline ml-1">
                          · {ex.avgPercentage}% avg
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500 dark:text-outline">
                      {ex.community ? 'Group Members' : 'Enrolled'}
                    </p>
                    <p className="font-display font-bold tabular-nums mt-0.5">
                      {ex.community ? (ex.counts?.groupMembers ?? ex.counts?.eligible ?? 0) : (ex.counts?.enrolledCount ?? ex.counts?.eligible ?? 0)}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
