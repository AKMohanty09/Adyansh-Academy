import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Award,
  BarChart3,
  CheckCircle2,
  Clock,
  Lock,
  Pin,
  Plus,
  Radio,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Trophy,
  UserCheck,
  UserMinus,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { createClassroomApi } from '../../lib/api';
import { StudentAvatar } from '../StudentAvatar';
import { CustomSelect } from '../CustomSelect';
import { toast } from '../../utils/toastStore';
import { formatClassDateAndTime, formatResponseTime } from '../../utils/liveClassroom';
import { AwsLiveStage } from './AwsLiveStage';
import type {
  LiveClassChatMessage,
  LivePollLeaderboardRow,
  OverallClassLeaderboardRow,
} from '../../shared/types';

interface LiveClassroomPageProps {
  classId: string;
  role: 'admin' | 'teacher' | 'student';
  onBack: () => void;
  refreshSignal?: number;
}

interface ClassroomDetailPayload {
  liveClass: {
    id: string;
    courseId: string;
    subjectId: string;
    chapterId: string;
    title: string;
    description: string;
    thumbnailUrl: string;
    courseName: string;
    subjectName: string;
    chapterName: string;
    hostName: string;
    scheduledDate: string;
    scheduledTime: string;
    scheduledAt: string;
    liveStatus: 'scheduled' | 'live' | 'ended' | 'cancelled';
    streamProvider?: 'aws_ivs';
    awsIvsIngestEndpoint?: string;
    awsIvsStreamKey?: string;
    hasAwsIvsChannel?: boolean;
    startedAt?: string;
    endedAt?: string;
    attendance: {
      liveCount: number;
      offlineCount: number;
      totalEnrolled: number;
      totalJoinedEver: number;
    };
  };
  role: 'admin' | 'teacher' | 'student';
  actorId: string;
  awsIvsStatus?: { configured: boolean; playbackAuthConfigured?: boolean; detail?: string };
  ivsStreamState?: { connected: boolean; state: string };
  chatMessages: LiveClassChatMessage[];
  mutedStudentIds?: string[];
  isMuted?: boolean;
  polls: PollView[];
  overallLeaderboard: {
    classId: string;
    countedPolls: number;
    leaderboard: OverallClassLeaderboardRow[];
  };
  serverTimeMs: number;
}

interface PollView {
  id: string;
  questionText: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOptionIndex?: number;
  positiveMarks: number;
  negativeMarks: number;
  timerSeconds: number;
  status: 'draft' | 'live' | 'closed' | 'voided';
  publishedAt?: string;
  closesAt?: string;
  closedAt?: string;
  voidedAt?: string;
  voidReason?: string;
  // Host-only fields
  responseCount?: number;
  correctCount?: number;
  incorrectCount?: number;
  optionCounts?: number[];
  leaderboard?: LivePollLeaderboardRow[];
  // Student-only fields
  myResponse?: {
    selectedOptionIndex: number;
    submittedAt: string;
    isCorrect?: boolean;
    marksAwarded?: number;
    responseTimeMs: number | null;
  } | null;
  leaderboardView?: {
    totalResponses: number;
    topThree: Array<{
      rank: number;
      studentName: string;
      avatarUrl: string;
      responseTimeMs: number;
    }>;
    myResult: {
      attempted: boolean;
      rank: number | null;
      isCorrect: boolean | null;
      marksAwarded: number | null;
      selectedOptionIndex: number | null;
      responseTimeMs: number | null;
    };
  } | null;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export function LiveClassroomPage({
  classId,
  role,
  onBack,
  refreshSignal = 0,
}: LiveClassroomPageProps) {
  const api = useMemo(() => createClassroomApi(role), [role]);
  const isHost = role === 'admin' || role === 'teacher';

  const [data, setData] = useState<ClassroomDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [ivsCreds, setIvsCreds] = useState<{
    playbackUrl: string;
    ingestEndpoint?: string;
    rtmpsUrl?: string;
    streamKey?: string;
  } | null>(null);
  const [tokenError, setTokenError] = useState('');
  const [endingClass, setEndingClass] = useState(false);

  // Chat state
  const [chatInput, setChatInput] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // Bottom 3 tabs: Create Poll / Poll Leaderboard / Overall Class Leaderboard
  const [bottomTab, setBottomTab] = useState<'create_poll' | 'poll_leaderboard' | 'overall_leaderboard'>('create_poll');
  const [selectedPollId, setSelectedPollId] = useState('');

  // Poll creation form state (Host)
  const [pollQuestion, setPollQuestion] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctIdx, setCorrectIdx] = useState('0');
  const [posMarks, setPosMarks] = useState('2');
  const [negMarks, setNegMarks] = useState('0.5');
  const [timerSec, setTimerSec] = useState('30');
  const [creatingPoll, setCreatingPoll] = useState(false);

  // Student live poll selection & server-clock skew
  const [serverSkewMs, setServerSkewMs] = useState(0);
  const [nowTickMs, setNowTickMs] = useState(Date.now());
  const [submittingPollId, setSubmittingPollId] = useState<string | null>(null);

  const loadClassroom = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.get<ClassroomDetailPayload>(`/api/classroom/classes/${encodeURIComponent(classId)}`);
      setData(res);
      setServerSkewMs(res.serverTimeMs - Date.now());
      setLoadError('');
      setSelectedPollId((prev) => {
        if (prev && res.polls.some((p) => p.id === prev)) return prev;
        const firstClosed = res.polls.find((p) => p.status === 'closed');
        return firstClosed?.id || res.polls[0]?.id || '';
      });
    } catch (err) {
      if (!silent) setLoadError(err instanceof Error ? err.message : 'Unable to open live classroom.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [api, classId]);

  useEffect(() => {
    void loadClassroom(false);
  }, [loadClassroom, refreshSignal]);

  // Realtime refresh when server broadcasts chat/poll/attendance updates
  useEffect(() => {
    if (refreshSignal === 0) return;
    void loadClassroom(true);
  }, [refreshSignal, loadClassroom]);

  // Smooth server-synced countdown ticker for live polls
  useEffect(() => {
    const id = window.setInterval(() => setNowTickMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  // Periodic background sync + student attendance heartbeat
  useEffect(() => {
    const syncTimer = window.setInterval(() => {
      void loadClassroom(true);
    }, 15_000);

    let heartbeatTimer: number | undefined;
    if (role === 'student') {
      heartbeatTimer = window.setInterval(() => {
        api
          .post(`/api/classroom/classes/${encodeURIComponent(classId)}/heartbeat`, {}, { silent: true })
          .catch(() => {});
      }, 20_000);
    }

    const sendLeave = () => {
      if (role !== 'student') return;
      api
        .post(`/api/classroom/classes/${encodeURIComponent(classId)}/leave`, {}, { silent: true })
        .catch(() => {});
    };
    window.addEventListener('beforeunload', sendLeave);

    return () => {
      window.clearInterval(syncTimer);
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      window.removeEventListener('beforeunload', sendLeave);
      sendLeave();
    };
  }, [api, classId, role, loadClassroom]);

  // Request AWS IVS playback & host broadcast credentials
  useEffect(() => {
    if (!data?.liveClass) return;
    if (role === 'student' && data.liveClass.liveStatus !== 'live') {
      setIvsCreds(null);
      return;
    }
    if (data.liveClass.liveStatus === 'ended') {
      setIvsCreds(null);
      return;
    }
    let cancelled = false;
    api
      .post<{
        provider?: 'aws_ivs';
        playbackUrl?: string;
        ingestEndpoint?: string;
        rtmpsUrl?: string;
        streamKey?: string;
      }>(
        `/api/classroom/classes/${encodeURIComponent(classId)}/token`,
        {},
        { silent: true },
      )
      .then((res) => {
        if (cancelled) return;
        if (res.playbackUrl) {
          setIvsCreds({
            playbackUrl: res.playbackUrl,
            ingestEndpoint: res.ingestEndpoint ?? data.liveClass.awsIvsIngestEndpoint,
            rtmpsUrl: res.rtmpsUrl,
            streamKey: res.streamKey ?? data.liveClass.awsIvsStreamKey,
          });
        }
        setTokenError('');
      })
      .catch((err) => {
        if (!cancelled) {
          setIvsCreds(null);
          setTokenError(err instanceof Error ? err.message : 'Unable to connect to live stream.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [api, classId, data?.liveClass.liveStatus, data?.liveClass.awsIvsIngestEndpoint, data?.liveClass.awsIvsStreamKey, role]);

  // Auto-scroll chat to latest message
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [data?.chatMessages.length]);

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || sendingChat) return;
    setSendingChat(true);
    try {
      const clientMessageId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await api.post(
        `/api/classroom/classes/${encodeURIComponent(classId)}/chat`,
        { messageText: text, clientMessageId },
        { silent: true },
      );
      setChatInput('');
      await loadClassroom(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSendingChat(false);
    }
  };

  const handleCreatePoll = async (e: FormEvent, publishImmediately: boolean) => {
    e.preventDefault();
    if (creatingPoll) return;
    setCreatingPoll(true);
    try {
      const res = await api.post<{ poll: PollView }>(
        `/api/classroom/classes/${encodeURIComponent(classId)}/polls`,
        {
          questionText: pollQuestion.trim(),
          optionA: optA.trim(),
          optionB: optB.trim(),
          optionC: optC.trim(),
          optionD: optD.trim(),
          correctOptionIndex: Number(correctIdx),
          positiveMarks: Number(posMarks) || 0,
          negativeMarks: Number(negMarks) || 0,
          timerSeconds: Math.max(5, Math.min(600, Number(timerSec) || 30)),
          publishImmediately,
        },
        { actionLabel: publishImmediately ? 'Publishing live poll…' : 'Saving draft poll…' },
      );
      setPollQuestion('');
      setOptA('');
      setOptB('');
      setOptC('');
      setOptD('');
      setSelectedPollId(res.poll.id);
      toast.success(publishImmediately ? 'Live poll published to all students.' : 'Poll saved as draft.');
      await loadClassroom(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create poll.');
    } finally {
      setCreatingPoll(false);
    }
  };

  const handlePollAction = async (pollId: string, action: 'publish' | 'close' | 'void' | 'delete') => {
    try {
      if (action === 'delete') {
        await api.del(`/api/classroom/classes/${encodeURIComponent(classId)}/polls/${encodeURIComponent(pollId)}`);
        toast.success('Poll deleted.');
      } else {
        await api.post(
          `/api/classroom/classes/${encodeURIComponent(classId)}/polls/${encodeURIComponent(pollId)}/${action}`,
          {},
        );
        toast.success(
          action === 'publish'
            ? 'Poll published live!'
            : action === 'close'
              ? 'Poll closed. Leaderboards updated.'
              : 'Poll voided and excluded from overall leaderboard.',
        );
      }
      await loadClassroom(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handleSubmitPollAnswer = async (pollId: string, selectedOptionIndex: number) => {
    if (submittingPollId) return;
    setSubmittingPollId(pollId);
    try {
      await api.post(
        `/api/classroom/classes/${encodeURIComponent(classId)}/polls/${encodeURIComponent(pollId)}/submit`,
        { selectedOptionIndex },
        { actionLabel: 'Submitting answer…' },
      );
      toast.success('Answer locked in! Results unlock when the poll closes.');
      await loadClassroom(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit answer.');
    } finally {
      setSubmittingPollId(null);
    }
  };

  const handleEndClass = async () => {
    if (endingClass) return;
    setEndingClass(true);
    try {
      await api.post(`/api/classroom/classes/${encodeURIComponent(classId)}/end`, {}, {
        actionLabel: 'Ending live class…',
      });
      toast.success('Live class ended. Actual start & end timestamps saved for recording.');
      await loadClassroom(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to end live class.');
    } finally {
      setEndingClass(false);
    }
  };

  const handleStartClass = async () => {
    try {
      await api.post(`/api/classroom/classes/${encodeURIComponent(classId)}/start`, {}, {
        actionLabel: 'Starting live class…',
      });
      toast.success('Live class is now live!');
      await loadClassroom(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not start class.');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--app-bg)] text-[var(--app-text)] p-4 sm:p-6 space-y-4">
        <div className="h-12 w-64 rounded-[12px] bg-slate-200/70 dark:bg-surface-high animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4">
          <div className="aspect-video rounded-[16px] bg-slate-200/70 dark:bg-surface-high animate-pulse" />
          <div className="h-[380px] rounded-[16px] bg-slate-200/70 dark:bg-surface-high animate-pulse" />
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="min-h-screen bg-[var(--app-bg)] text-[var(--app-text)] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-6 text-center space-y-3">
          <ShieldAlert className="w-8 h-8 text-red-500 mx-auto" />
          <h2 className="text-base font-bold">Cannot Open Live Classroom</h2>
          <p className="text-sm text-slate-600 dark:text-on-surface-variant">{loadError || 'Class not found.'}</p>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Go Back
          </button>
        </div>
      </div>
    );
  }

  const cls = data.liveClass;
  const pinnedMessage = data.chatMessages.find((m) => m.isPinned && !m.isDeleted);
  const activeLivePoll = data.polls.find((p) => p.status === 'live') || null;
  const closedPolls = data.polls.filter((p) => p.status === 'closed');
  const selectedPoll = data.polls.find((p) => p.id === selectedPollId) || closedPolls[0] || data.polls[0] || null;
  const scheduleFmt = formatClassDateAndTime(cls.startedAt || cls.scheduledAt, cls.endedAt);

  return (
    <div className="min-h-screen bg-[var(--app-bg)] text-[var(--app-text)] flex flex-col">
      {/* Top Sticky Classroom Header */}
      <header className="sticky top-0 z-30 h-14 px-3 sm:px-5 bg-white/95 dark:bg-surface-container/95 backdrop-blur-md border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="w-9 h-9 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high flex items-center justify-center hover:bg-slate-100 dark:hover:bg-surface-highest cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-sm font-bold truncate">{cls.title}</h1>
              {cls.liveStatus === 'live' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold uppercase tracking-wider shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live
                </span>
              )}
              {cls.liveStatus === 'ended' && (
                <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-surface-high text-slate-600 dark:text-outline text-[10px] font-bold uppercase shrink-0">
                  Ended
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-outline truncate">
              {cls.courseName} · {cls.chapterName} · {cls.hostName}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Compact Two-Icon Attendance Indicators (green online, grey offline) */}
          <div className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/80 dark:bg-surface-lowest">
            <span
              title={`${cls.attendance.liveCount} student(s) currently live`}
              className="inline-flex items-center gap-1 text-xs font-bold tabular-nums text-emerald-600 dark:text-emerald-400"
            >
              <UserCheck className="w-3.5 h-3.5" />
              {cls.attendance.liveCount}
            </span>
            <span className="w-px h-3.5 bg-slate-300 dark:bg-outline-variant" />
            <span
              title={`${cls.attendance.offlineCount} student(s) not currently live`}
              className="inline-flex items-center gap-1 text-xs font-bold tabular-nums text-slate-500 dark:text-outline"
            >
              <UserMinus className="w-3.5 h-3.5" />
              {cls.attendance.offlineCount}
            </span>
          </div>

          {isHost && cls.liveStatus === 'scheduled' && (
            <button
              type="button"
              onClick={handleStartClass}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5" /> Start Class
            </button>
          )}
        </div>
      </header>

      {/* Main Layout: Left Live Video + Right Group Chat */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto p-3 sm:p-4 lg:p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-4 items-stretch">
          {/* LEFT: Live Video Stage */}
          <section className="rounded-[16px] overflow-hidden border border-slate-200 dark:border-outline-variant bg-slate-950 min-h-[260px] sm:min-h-[420px] flex flex-col">
            {ivsCreds && data.liveClass.liveStatus !== 'ended' ? (
              <AwsLiveStage
                actorRole={role}
                isHost={isHost}
                liveStatus={cls.liveStatus}
                playbackUrl={ivsCreds.playbackUrl}
                ingestEndpoint={ivsCreds.ingestEndpoint ?? cls.awsIvsIngestEndpoint}
                rtmpsUrl={ivsCreds.rtmpsUrl}
                streamKey={ivsCreds.streamKey ?? cls.awsIvsStreamKey}
                streamConnected={data.ivsStreamState?.connected}
                endingClass={endingClass}
                onEndClass={handleEndClass}
                onStartClass={handleStartClass}
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3 text-slate-300">
                <div className="w-12 h-12 rounded-[14px] bg-white/10 flex items-center justify-center">
                  <Radio className="w-6 h-6 text-[var(--brand-primary)]" />
                </div>
                <div className="space-y-1 max-w-md">
                  <h2 className="text-sm font-bold text-white">
                    {cls.liveStatus === 'ended'
                      ? 'This live class has ended'
                      : data.awsIvsStatus && !data.awsIvsStatus.configured
                        ? 'AWS IVS Live Stream not connected yet'
                        : tokenError
                          ? 'Could not join AWS IVS live stream'
                          : 'Waiting for instructor to start the class'}
                  </h2>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {cls.liveStatus === 'ended'
                      ? `Session timing: ${scheduleFmt.dateLabel} · ${scheduleFmt.timeLabel}`
                      : data.awsIvsStatus && !data.awsIvsStatus.configured
                        ? isHost
                          ? data.awsIvsStatus.detail || 'Configure AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_REGION (or AWS_IVS_REGION) in server secrets.'
                          : 'Live streaming is being configured by the academy. Chat and polls below remain available.'
                        : tokenError || 'Chat, attendance tracking, and live polls are ready below.'}
                  </p>
                </div>
                {isHost && cls.liveStatus === 'scheduled' && (
                  <button
                    type="button"
                    onClick={handleStartClass}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold cursor-pointer"
                  >
                    <Radio className="w-4 h-4" /> Start Class Now
                  </button>
                )}
                {isHost && cls.liveStatus === 'live' && (
                  <button
                    type="button"
                    disabled={endingClass}
                    onClick={handleEndClass}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    {endingClass ? 'Ending…' : 'End Class Manually'}
                  </button>
                )}
              </div>
            )}
          </section>

          {/* RIGHT: Common Group Chat */}
          <aside className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col h-[400px] lg:h-[460px] overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-outline-variant flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-on-surface-variant">
                  Class Chat
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-outline truncate">
                  Common chat for students, teacher &amp; admin
                </p>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums shrink-0">
                <span title="Students currently live" className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  {cls.attendance.liveCount}
                </span>
                <span title="Students not currently live" className="inline-flex items-center gap-1 text-slate-500 dark:text-outline">
                  <span className="w-2 h-2 rounded-full bg-slate-400" />
                  {cls.attendance.offlineCount}
                </span>
              </div>
            </div>

            {pinnedMessage && (
              <div className="px-3 py-2 bg-[var(--brand-soft)] border-b border-[var(--brand-border)] text-xs flex items-start gap-2 shrink-0">
                <Pin className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-[var(--brand-text)]">{pinnedMessage.senderName}: </span>
                  <span className="text-slate-800 dark:text-on-surface">{pinnedMessage.messageText}</span>
                </div>
              </div>
            )}

            <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
              {data.chatMessages.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-outline text-center py-10">
                  No messages yet. Say hello to start the discussion!
                </p>
              ) : (
                data.chatMessages.map((msg) => {
                  const isMutedStudent =
                    msg.senderRole === 'student' &&
                    (data.mutedStudentIds || []).includes(msg.senderId);
                  return (
                    <div
                      key={msg.id}
                      className={`group flex items-start gap-2 text-xs ${msg.isDeleted ? 'opacity-50' : ''}`}
                    >
                      <StudentAvatar name={msg.senderName} avatarUrl={msg.senderAvatarUrl} size="xs" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900 dark:text-on-surface truncate">
                            {msg.senderName}
                          </span>
                          {msg.senderRole !== 'student' && (
                            <span className="px-1.5 py-0.2 rounded bg-[var(--brand-soft)] text-[var(--brand-text)] text-[9.5px] font-bold uppercase">
                              {msg.senderRole}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 dark:text-outline tabular-nums">
                            {new Date(msg.createdAt).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true,
                            })}
                          </span>
                        </div>
                        <p className="text-slate-700 dark:text-on-surface-variant break-words leading-relaxed mt-0.5">
                          {msg.isDeleted ? (
                            <span className="italic">Removed by moderator</span>
                          ) : (
                            msg.messageText
                          )}
                        </p>
                      </div>
                      {isHost && !msg.isDeleted && (
                        <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            title={msg.isPinned ? 'Unpin' : 'Pin message'}
                            onClick={async () => {
                              await api.post(
                                `/api/classroom/classes/${encodeURIComponent(classId)}/chat/${encodeURIComponent(msg.id)}/pin`,
                                {},
                                { silent: true },
                              );
                              void loadClassroom(true);
                            }}
                            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-surface-high text-slate-500 cursor-pointer"
                          >
                            <Pin className="w-3 h-3" />
                          </button>
                          {msg.senderRole === 'student' && (
                            <button
                              type="button"
                              title={isMutedStudent ? 'Unmute student' : 'Mute student'}
                              onClick={async () => {
                                await api.post(
                                  `/api/classroom/classes/${encodeURIComponent(classId)}/mute`,
                                  { studentId: msg.senderId, mute: !isMutedStudent },
                                  { silent: true },
                                );
                                toast.success(isMutedStudent ? 'Student unmuted.' : 'Student muted in chat.');
                                void loadClassroom(true);
                              }}
                              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-surface-high text-slate-500 cursor-pointer"
                            >
                              {isMutedStudent ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
                            </button>
                          )}
                          <button
                            type="button"
                            title="Delete message"
                            onClick={async () => {
                              await api.del(
                                `/api/classroom/classes/${encodeURIComponent(classId)}/chat/${encodeURIComponent(msg.id)}`,
                                { silent: true },
                              );
                              void loadClassroom(true);
                            }}
                            className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <form
              onSubmit={handleSendChat}
              className="p-2.5 border-t border-slate-200 dark:border-outline-variant flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                disabled={Boolean(data.isMuted)}
                maxLength={600}
                placeholder={data.isMuted ? 'You are muted in this chat' : 'Write a message…'}
                className="flex-1 h-9 px-3 text-xs rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={sendingChat || !chatInput.trim() || Boolean(data.isMuted)}
                aria-label="Send message"
                className="w-9 h-9 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </aside>
        </div>

        {/* BOTTOM: 3 Separate Tabs (Create Poll | Poll Leaderboard | Overall Class Leaderboard) */}
        <section className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden">
          <div className="flex border-b border-slate-200 dark:border-outline-variant overflow-x-auto">
            {[
              { id: 'create_poll' as const, label: isHost ? 'Create Poll' : 'Live Poll', icon: Plus },
              { id: 'poll_leaderboard' as const, label: 'Poll Leaderboard', icon: BarChart3 },
              { id: 'overall_leaderboard' as const, label: 'Overall Class Leaderboard', icon: Trophy },
            ].map((t) => {
              const Icon = t.icon;
              const active = bottomTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBottomTab(t.id)}
                  className={`relative px-4 py-3 text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'text-[var(--brand-text)]'
                      : 'text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                  {t.id === 'create_poll' && activeLivePoll && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  )}
                  {active && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--brand-primary)]" />
                  )}
                </button>
              );
            })}
          </div>

          <div className="p-4">
            {/* TAB 1: CREATE POLL (Host) / LIVE POLL ANSWER (Student) */}
            {bottomTab === 'create_poll' && (
              <div className="space-y-5">
                {isHost ? (
                  <>
                    <form
                      onSubmit={(e) => handleCreatePoll(e, true)}
                      className="grid grid-cols-1 md:grid-cols-2 gap-3"
                    >
                      <div className="md:col-span-2">
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-outline mb-1">
                          Question
                        </label>
                        <textarea
                          required
                          rows={2}
                          value={pollQuestion}
                          onChange={(e) => setPollQuestion(e.target.value)}
                          placeholder="Type the live poll question…"
                          className="w-full px-3 py-2 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                        />
                      </div>
                      {[
                        { label: 'Option A', val: optA, set: setOptA },
                        { label: 'Option B', val: optB, set: setOptB },
                        { label: 'Option C', val: optC, set: setOptC },
                        { label: 'Option D', val: optD, set: setOptD },
                      ].map((opt) => (
                        <div key={opt.label}>
                          <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                            {opt.label}
                          </label>
                          <input
                            required
                            type="text"
                            value={opt.val}
                            onChange={(e) => opt.set(e.target.value)}
                            className="w-full h-9 px-3 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest text-slate-900 dark:text-on-surface focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                          />
                        </div>
                      ))}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                          Correct Answer
                        </label>
                        <CustomSelect
                          value={correctIdx}
                          onChange={setCorrectIdx}
                          options={OPTION_LETTERS.map((l, i) => ({ value: String(i), label: `Option ${l}` }))}
                        />
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                            + Marks
                          </label>
                          <input
                            type="number"
                            step="0.25"
                            min="0"
                            value={posMarks}
                            onChange={(e) => setPosMarks(e.target.value)}
                            className="w-full h-9 px-2.5 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                            − Marks
                          </label>
                          <input
                            type="number"
                            step="0.25"
                            min="0"
                            value={negMarks}
                            onChange={(e) => setNegMarks(e.target.value)}
                            className="w-full h-9 px-2.5 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-500 dark:text-outline mb-1">
                            Timer (s)
                          </label>
                          <input
                            type="number"
                            min="5"
                            max="600"
                            value={timerSec}
                            onChange={(e) => setTimerSec(e.target.value)}
                            className="w-full h-9 px-2.5 text-sm rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest tabular-nums"
                          />
                        </div>
                      </div>
                      <div className="md:col-span-2 flex flex-wrap gap-2 pt-1">
                        <button
                          type="submit"
                          disabled={creatingPoll}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          <Radio className="w-3.5 h-3.5" /> Publish Poll Now
                        </button>
                        <button
                          type="button"
                          disabled={creatingPoll}
                          onClick={(e) => void handleCreatePoll(e as unknown as FormEvent, false)}
                          className="px-4 py-2 rounded-[10px] border border-slate-200 dark:border-outline-variant text-xs font-semibold hover:bg-slate-50 dark:hover:bg-surface-high cursor-pointer"
                        >
                          Save as Draft
                        </button>
                      </div>
                    </form>

                    {/* Host Poll Management List */}
                    <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-outline-variant">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-outline">
                        Class Polls ({data.polls.length})
                      </h3>
                      {data.polls.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-outline">No polls created yet.</p>
                      ) : (
                        <div className="space-y-2">
                          {data.polls.map((poll) => {
                            const remainingSec =
                              poll.status === 'live' && poll.closesAt
                                ? Math.max(
                                    0,
                                    Math.ceil(
                                      (new Date(poll.closesAt).getTime() - (nowTickMs + serverSkewMs)) / 1000,
                                    ),
                                  )
                                : null;
                            return (
                              <div
                                key={poll.id}
                                className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/50 dark:bg-surface-lowest p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-bold truncate max-w-[420px]">
                                      {poll.questionText}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                        poll.status === 'live'
                                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                          : poll.status === 'closed'
                                            ? 'bg-slate-200 dark:bg-surface-high text-slate-600 dark:text-outline'
                                            : poll.status === 'voided'
                                              ? 'bg-red-500/15 text-red-500'
                                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                      }`}
                                    >
                                      {poll.status}
                                      {remainingSec !== null ? ` · ${remainingSec}s` : ''}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-500 dark:text-outline mt-0.5 tabular-nums">
                                    +{poll.positiveMarks} / −{poll.negativeMarks} · Answer: {OPTION_LETTERS[poll.correctOptionIndex ?? 0]} · {poll.responseCount || 0} response(s)
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  {poll.status === 'draft' && (
                                    <button
                                      type="button"
                                      onClick={() => void handlePollAction(poll.id, 'publish')}
                                      className="px-2.5 py-1.5 rounded-[8px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[11px] font-bold cursor-pointer"
                                    >
                                      Publish
                                    </button>
                                  )}
                                  {poll.status === 'live' && (
                                    <button
                                      type="button"
                                      onClick={() => void handlePollAction(poll.id, 'close')}
                                      className="px-2.5 py-1.5 rounded-[8px] bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
                                    >
                                      Close
                                    </button>
                                  )}
                                  {poll.status !== 'voided' && (
                                    <button
                                      type="button"
                                      onClick={() => void handlePollAction(poll.id, 'void')}
                                      className="px-2.5 py-1.5 rounded-[8px] border border-red-300 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[11px] font-semibold cursor-pointer"
                                    >
                                      Void
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedPollId(poll.id);
                                      setBottomTab('poll_leaderboard');
                                    }}
                                    className="px-2.5 py-1.5 rounded-[8px] border border-slate-200 dark:border-outline-variant text-[11px] font-semibold cursor-pointer"
                                  >
                                    Results
                                  </button>
                                  <button
                                    type="button"
                                    aria-label="Delete poll"
                                    onClick={() => void handlePollAction(poll.id, 'delete')}
                                    className="p-1.5 rounded-[8px] text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : activeLivePoll ? (
                  (() => {
                    const remainingSec = activeLivePoll.closesAt
                      ? Math.max(
                          0,
                          Math.ceil(
                            (new Date(activeLivePoll.closesAt).getTime() - (nowTickMs + serverSkewMs)) / 1000,
                          ),
                        )
                      : 0;
                    const submitted = Boolean(activeLivePoll.myResponse);
                    const opts = [
                      activeLivePoll.optionA,
                      activeLivePoll.optionB,
                      activeLivePoll.optionC,
                      activeLivePoll.optionD,
                    ];
                    return (
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold uppercase">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              Live Poll
                            </span>
                            <h3 className="text-sm font-bold leading-snug">{activeLivePoll.questionText}</h3>
                            <p className="text-[11px] text-slate-500 dark:text-outline tabular-nums">
                              +{activeLivePoll.positiveMarks} correct · −{activeLivePoll.negativeMarks} wrong
                            </p>
                          </div>
                          <div className="px-3 py-1.5 rounded-[10px] bg-slate-100 dark:bg-surface-high text-xs font-bold tabular-nums inline-flex items-center gap-1 shrink-0">
                            <Clock className="w-3.5 h-3.5 text-[var(--brand-text)]" />
                            {remainingSec}s
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {opts.map((label, idx) => {
                            const isSelected = activeLivePoll.myResponse?.selectedOptionIndex === idx;
                            return (
                              <button
                                key={idx}
                                type="button"
                                disabled={submitted || remainingSec <= 0 || submittingPollId === activeLivePoll.id}
                                onClick={() => void handleSubmitPollAnswer(activeLivePoll.id, idx)}
                                className={`p-3 rounded-[12px] border text-left text-xs font-semibold flex items-center gap-2.5 transition-colors cursor-pointer disabled:cursor-not-allowed ${
                                  isSelected
                                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-text)]'
                                    : 'border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest hover:border-[var(--brand-primary)]'
                                }`}
                              >
                                <span className="w-6 h-6 rounded-[7px] bg-white dark:bg-surface-high border border-slate-200 dark:border-outline-variant flex items-center justify-center text-[11px] font-bold shrink-0">
                                  {OPTION_LETTERS[idx]}
                                </span>
                                <span className="flex-1">{label}</span>
                                {isSelected && <Lock className="w-3.5 h-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                        {submitted && (
                          <p className="text-xs text-slate-500 dark:text-outline flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                            Answer submitted and locked. Correct answer &amp; leaderboard appear after this poll closes.
                          </p>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <p className="text-xs text-slate-500 dark:text-outline py-6 text-center">
                    No active poll right now. New polls from your instructor will appear here automatically.
                  </p>
                )}
              </div>
            )}

            {/* TAB 2: PER-POLL LEADERBOARD */}
            {bottomTab === 'poll_leaderboard' && (
              <div className="space-y-4">
                {data.polls.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-outline text-center py-6">
                    No poll results yet.
                  </p>
                ) : (
                  <>
                    <div className="max-w-sm">
                      <CustomSelect
                        value={selectedPoll?.id || ''}
                        onChange={setSelectedPollId}
                        options={data.polls.map((p, idx) => ({
                          value: p.id,
                          label: `Poll ${data.polls.length - idx}: ${p.questionText.slice(0, 42)}${p.questionText.length > 42 ? '…' : ''} (${p.status})`,
                        }))}
                      />
                    </div>

                    {selectedPoll && isHost && (
                      <div className="space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          {OPTION_LETTERS.map((letter, idx) => {
                            const count = selectedPoll.optionCounts?.[idx] || 0;
                            const total = Math.max(1, selectedPoll.responseCount || 0);
                            const pct = Math.round((count / total) * 100);
                            const isAns = selectedPoll.correctOptionIndex === idx;
                            return (
                              <div
                                key={letter}
                                className={`rounded-[12px] p-3 border text-xs ${
                                  isAns
                                    ? 'border-emerald-500/40 bg-emerald-500/10'
                                    : 'border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest'
                                }`}
                              >
                                <div className="flex justify-between font-bold mb-1">
                                  <span>Option {letter}</span>
                                  <span className="tabular-nums">{count} ({pct}%)</span>
                                </div>
                                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-surface-high overflow-hidden">
                                  <div
                                    className={`h-full ${isAns ? 'bg-emerald-500' : 'bg-[var(--brand-primary)]'}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div className="overflow-x-auto rounded-[12px] border border-slate-200 dark:border-outline-variant">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 dark:bg-surface-lowest text-slate-500 dark:text-outline">
                              <tr>
                                <th className="px-3 py-2 text-left font-bold">Rank</th>
                                <th className="px-3 py-2 text-left font-bold">Student</th>
                                <th className="px-3 py-2 text-left font-bold">Choice</th>
                                <th className="px-3 py-2 text-right font-bold">Marks</th>
                                <th className="px-3 py-2 text-right font-bold">Time</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-outline-variant">
                              {(selectedPoll.leaderboard || []).length === 0 ? (
                                <tr>
                                  <td colSpan={5} className="px-3 py-5 text-center text-slate-500 dark:text-outline">
                                    No responses recorded for this poll.
                                  </td>
                                </tr>
                              ) : (
                                (selectedPoll.leaderboard || []).map((row) => (
                                  <tr key={row.studentId}>
                                    <td className="px-3 py-2 font-bold tabular-nums">#{row.rank}</td>
                                    <td className="px-3 py-2">
                                      <div className="flex items-center gap-2">
                                        <StudentAvatar name={row.studentName} avatarUrl={row.avatarUrl} size="xs" />
                                        <span className="font-semibold">{row.studentName}</span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-2">
                                      <span className={`inline-flex items-center gap-1 font-bold ${row.isCorrect ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                                        {row.isCorrect ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                                        {OPTION_LETTERS[row.selectedOptionIndex]}
                                      </span>
                                    </td>
                                    <td className="px-3 py-2 text-right font-bold tabular-nums">{row.marksAwarded}</td>
                                    <td className="px-3 py-2 text-right tabular-nums text-slate-500 dark:text-outline">
                                      {formatResponseTime(row.responseTimeMs)}
                                    </td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {/* STUDENT STRICT PER-POLL VIEW: Top 3 + own rank + own time ONLY if correct */}
                    {selectedPoll && !isHost && (
                      selectedPoll.status !== 'closed' || !selectedPoll.leaderboardView ? (
                        <p className="text-xs text-slate-500 dark:text-outline py-5 text-center">
                          Results &amp; Top 3 will appear automatically once this poll closes.
                        </p>
                      ) : (
                        <div className="space-y-4">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            {selectedPoll.leaderboardView.topThree.map((top) => (
                              <div
                                key={`${top.rank}-${top.studentName}`}
                                className="rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-lowest p-3 flex items-center gap-2.5"
                              >
                                <div className="w-7 h-7 rounded-full bg-[var(--brand-soft)] text-[var(--brand-text)] flex items-center justify-center text-xs font-extrabold shrink-0">
                                  #{top.rank}
                                </div>
                                <StudentAvatar name={top.studentName} avatarUrl={top.avatarUrl} size="sm" />
                                <div className="min-w-0">
                                  <p className="text-xs font-bold truncate">{top.studentName}</p>
                                  <p className="text-[11px] text-slate-500 dark:text-outline tabular-nums">
                                    {formatResponseTime(top.responseTimeMs)}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-[12px] border border-[var(--brand-border)] bg-[var(--brand-soft)]/50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-bold flex items-center gap-1.5">
                              <Award className="w-4 h-4 text-[var(--brand-text)]" />
                              Your Result:
                              {selectedPoll.leaderboardView.myResult.attempted ? (
                                <span className="ml-1">
                                  Rank #{selectedPoll.leaderboardView.myResult.rank}
                                </span>
                              ) : (
                                <span className="ml-1 text-slate-500">Not attempted</span>
                              )}
                            </span>
                            {selectedPoll.leaderboardView.myResult.attempted && (
                              <span className="tabular-nums font-semibold">
                                {selectedPoll.leaderboardView.myResult.isCorrect
                                  ? `Correct · ${formatResponseTime(selectedPoll.leaderboardView.myResult.responseTimeMs)}`
                                  : 'Incorrect'}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    )}
                  </>
                )}
              </div>
            )}

            {/* TAB 3: OVERALL CUMULATIVE CLASS LEADERBOARD */}
            {bottomTab === 'overall_leaderboard' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-500 dark:text-outline">
                  Cumulative standings across {data.overallLeaderboard.countedPolls} completed poll(s) in this class (voided polls excluded).
                </p>
                <div className="overflow-x-auto rounded-[12px] border border-slate-200 dark:border-outline-variant">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-surface-lowest text-slate-500 dark:text-outline">
                      <tr>
                        <th className="px-3 py-2 text-left font-bold">Rank</th>
                        <th className="px-3 py-2 text-left font-bold">Student</th>
                        <th className="px-3 py-2 text-right font-bold">Attempted</th>
                        <th className="px-3 py-2 text-right font-bold">Correct</th>
                        <th className="px-3 py-2 text-right font-bold">Wrong</th>
                        <th className="px-3 py-2 text-right font-bold">Marks</th>
                        <th className="px-3 py-2 text-right font-bold">Avg Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-outline-variant">
                      {data.overallLeaderboard.leaderboard.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-3 py-6 text-center text-slate-500 dark:text-outline">
                            No completed polls have been scored yet.
                          </td>
                        </tr>
                      ) : (
                        data.overallLeaderboard.leaderboard.map((row) => (
                          <tr
                            key={row.studentId}
                            className={row.studentId === data.actorId ? 'bg-[var(--brand-soft)]/50' : ''}
                          >
                            <td className="px-3 py-2.5 font-bold tabular-nums">#{row.rank}</td>
                            <td className="px-3 py-2.5">
                              <div className="flex items-center gap-2">
                                <StudentAvatar name={row.studentName} avatarUrl={row.avatarUrl} size="xs" />
                                <span className="font-semibold">{row.studentName}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{row.totalPollsAttempted}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                              {row.correctAnswers}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-red-500 font-semibold">
                              {row.incorrectAnswers}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums font-extrabold">
                              {row.totalSecuredMarks}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-slate-500 dark:text-outline">
                              {formatResponseTime(row.avgResponseTimeMs)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
