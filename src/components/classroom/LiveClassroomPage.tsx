import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BarChart2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  MessageSquare,
  Pin,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  Users,
  VolumeX,
} from 'lucide-react';
import { createClassroomApi } from '../../lib/api';
import { formatIvsRtmpsUrl } from '../../utils/liveClassroom';
import { toast } from '../../utils/toastStore';
import type {
  LiveClass,
  LiveClassAttendanceRecord,
  LiveClassChatMessage,
  LiveClassPoll,
  LiveClassPollResponse,
  LivePollLeaderboardRow,
  OverallClassLeaderboardRow,
} from '../../shared/types';

interface LiveClassroomPageProps {
  classId: string;
  role: 'admin' | 'teacher' | 'student';
  refreshSignal: number;
  onBack: () => void;
}

interface ClassroomSnapshot {
  liveClass: LiveClass & { hostName?: string };
  courseName: string;
  subjectName: string;
  chapterName: string;
  messages: LiveClassChatMessage[];
  polls: LiveClassPoll[];
  myPollResponses: LiveClassPollResponse[];
  pollLeaderboards: Record<string, LivePollLeaderboardRow[]>;
  overallLeaderboard: OverallClassLeaderboardRow[];
  liveViewerCount: number;
  isMuted: boolean;
  attendance: Array<LiveClassAttendanceRecord & { studentName?: string }>;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

export function LiveClassroomPage({
  classId,
  role,
  refreshSignal,
  onBack,
}: LiveClassroomPageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<ClassroomSnapshot | null>(null);
  const [sideTab, setSideTab] = useState<'chat' | 'polls' | 'attendance'>('chat');
  const [chatText, setChatText] = useState('');
  const [sendingChat, setSendingChat] = useState(false);

  // Poll composer state (admin/teacher)
  const [pollQuestion, setPollQuestion] = useState('');
  const [optionA, setOptionA] = useState('');
  const [optionB, setOptionB] = useState('');
  const [optionC, setOptionC] = useState('');
  const [optionD, setOptionD] = useState('');
  const [correctIdx, setCorrectIdx] = useState(0);
  const [timerSec, setTimerSec] = useState(45);
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [streamKeyVisible, setStreamKeyVisible] = useState(false);
  const [streamReconnecting, setStreamReconnecting] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  const loadSnapshot = useCallback(async () => {
    const api = createClassroomApi(role);
    try {
      const snap = await api.get<ClassroomSnapshot>(
        `/api/classroom/classes/${encodeURIComponent(classId)}`,
      );
      setData(snap);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load live classroom.');
    } finally {
      setLoading(false);
    }
  }, [classId, role]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, refreshSignal]);

  // Periodic poll + attendance heartbeat
  useEffect(() => {
    const api = createClassroomApi(role);
    const snapTimer = window.setInterval(() => {
      void loadSnapshot();
    }, 15_000);

    let heartbeatTimer: number | null = null;
    if (role === 'student') {
      void api
        .post(`/api/classroom/classes/${encodeURIComponent(classId)}/attendance/heartbeat`, {}, { silent: true })
        .catch(() => {});
      heartbeatTimer = window.setInterval(() => {
        void api
          .post(
            `/api/classroom/classes/${encodeURIComponent(classId)}/attendance/heartbeat`,
            {},
            { silent: true },
          )
          .catch(() => {});
      }, 20_000);
    }

    return () => {
      window.clearInterval(snapTimer);
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      if (role === 'student') {
        void api
          .post(`/api/classroom/classes/${encodeURIComponent(classId)}/attendance/leave`, {}, { silent: true })
          .catch(() => {});
      }
    };
  }, [classId, role, loadSnapshot]);

  // Attach HLS stream with automatic reconnection & media recovery for Amazon IVS
  const playbackUrl = data?.liveClass?.awsIvsPlaybackUrl || '';
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !playbackUrl) return;
    let hls: Hls | null = null;
    let retryCount = 0;
    let mediaRecoveryCount = 0;
    let retryTimer: number | null = null;
    setStreamReconnecting(false);

    if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = playbackUrl;
    } else if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        liveSyncDurationCount: 3,
        manifestLoadingMaxRetry: 6,
        levelLoadingMaxRetry: 6,
        fragLoadingMaxRetry: 6,
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        retryCount = 0;
        setStreamReconnecting(false);
      });
      hls.on(Hls.Events.ERROR, (_evt, errData) => {
        if (!errData.fatal || !hls) return;
        if (errData.type === Hls.ErrorTypes.NETWORK_ERROR && retryCount < 6) {
          retryCount += 1;
          setStreamReconnecting(true);
          const delayMs = Math.min(8000, 1000 * Math.pow(1.5, retryCount - 1));
          if (retryTimer !== null) window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(() => {
            hls?.startLoad();
          }, delayMs);
        } else if (errData.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryCount < 3) {
          mediaRecoveryCount += 1;
          setStreamReconnecting(true);
          hls.recoverMediaError();
        } else {
          setStreamReconnecting(false);
        }
      });
      hls.loadSource(playbackUrl);
      hls.attachMedia(el);
    }
    return () => {
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      hls?.destroy();
    };
  }, [playbackUrl]);

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    setSendingChat(true);
    try {
      const api = createClassroomApi(role);
      await api.post(`/api/classroom/classes/${encodeURIComponent(classId)}/chat`, {
        messageText: text,
        clientMessageId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      });
      setChatText('');
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSendingChat(false);
    }
  };

  const handlePinMessage = async (msgId: string) => {
    try {
      const api = createClassroomApi(role);
      await api.patch(
        `/api/classroom/classes/${encodeURIComponent(classId)}/chat/${encodeURIComponent(msgId)}/pin`,
        {},
      );
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to pin message.');
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    try {
      const api = createClassroomApi(role);
      await api.del(
        `/api/classroom/classes/${encodeURIComponent(classId)}/chat/${encodeURIComponent(msgId)}`,
      );
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete message.');
    }
  };

  const handleMuteStudent = async (studentId: string) => {
    try {
      const api = createClassroomApi(role);
      await api.post(`/api/classroom/classes/${encodeURIComponent(classId)}/mute`, {
        studentId,
      });
      toast.success('Student muted in chat');
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to mute student.');
    }
  };

  const handleCreatePoll = async (e: FormEvent) => {
    e.preventDefault();
    if (!pollQuestion.trim() || !optionA.trim() || !optionB.trim() || !optionC.trim() || !optionD.trim()) {
      toast.error('Fill question and all 4 options.');
      return;
    }
    setCreatingPoll(true);
    try {
      const api = createClassroomApi(role);
      await api.post(`/api/classroom/classes/${encodeURIComponent(classId)}/polls`, {
        questionText: pollQuestion.trim(),
        optionA: optionA.trim(),
        optionB: optionB.trim(),
        optionC: optionC.trim(),
        optionD: optionD.trim(),
        correctOptionIndex: correctIdx,
        timerSeconds: timerSec,
        publishImmediately: true,
      });
      setPollQuestion('');
      setOptionA('');
      setOptionB('');
      setOptionC('');
      setOptionD('');
      toast.success('Live poll launched');
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to launch poll.');
    } finally {
      setCreatingPoll(false);
    }
  };

  const handleRespondPoll = async (pollId: string, selectedOptionIndex: number) => {
    try {
      const api = createClassroomApi(role);
      await api.post(
        `/api/classroom/classes/${encodeURIComponent(classId)}/polls/${encodeURIComponent(pollId)}/respond`,
        { selectedOptionIndex },
      );
      toast.success('Answer submitted');
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit answer.');
    }
  };

  const handlePollLifecycle = async (pollId: string, action: 'close' | 'void') => {
    try {
      const api = createClassroomApi(role);
      await api.post(
        `/api/classroom/classes/${encodeURIComponent(classId)}/polls/${encodeURIComponent(pollId)}/${action}`,
        {},
      );
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update poll.');
    }
  };

  const handleClassControl = async (action: 'start' | 'end') => {
    try {
      const api = createClassroomApi(role);
      await api.post(`/api/classroom/classes/${encodeURIComponent(classId)}/${action}`, {});
      toast.success(action === 'start' ? 'Class started' : 'Class ended');
      await loadSnapshot();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update class state.');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-surface-lowest p-4 sm:p-6 space-y-4 animate-pulse">
        <div className="h-12 rounded-[14px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 aspect-video rounded-[16px] bg-slate-200 dark:bg-surface-high" />
          <div className="h-[460px] rounded-[16px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-surface-lowest flex items-center justify-center p-4">
        <div className="max-w-md w-full p-6 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
          <AlertCircle className="w-10 h-10 mx-auto text-red-500" />
          <p className="font-display text-base font-bold text-slate-900 dark:text-on-surface">
            Unable to enter classroom
          </p>
          <p className="text-xs text-slate-500 dark:text-outline">{error}</p>
          <div className="flex justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={onBack}
              className="h-9 px-4 rounded-[10px] border border-slate-300 dark:border-outline-variant text-xs font-semibold text-slate-700 dark:text-on-surface cursor-pointer"
            >
              Go Back
            </button>
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              className="h-9 px-4 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  const { liveClass, messages, polls, myPollResponses, overallLeaderboard, attendance } = data;
  const pinnedMsg = messages.find((m) => m.isPinned && !m.isDeleted);
  const myResponseMap = new Map(myPollResponses.map((r) => [r.pollId, r]));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-surface-lowest text-slate-900 dark:text-on-surface flex flex-col">
      {/* Top Bar */}
      <header className="shrink-0 px-4 py-3 bg-white dark:bg-surface-container border-b border-slate-200 dark:border-outline-variant flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant hover:bg-slate-100 dark:hover:bg-surface-high text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" /> Back
          </button>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[var(--brand-text)] truncate">
              {data.courseName} · {data.subjectName} · {data.chapterName}
            </p>
            <h1 className="font-display text-sm sm:text-base font-bold truncate">
              {liveClass.title}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`px-2.5 py-1 rounded-[8px] text-[11px] font-bold uppercase inline-flex items-center gap-1.5 ${
              liveClass.liveStatus === 'live'
                ? 'bg-red-600 text-white'
                : 'bg-slate-200 dark:bg-surface-high text-slate-700 dark:text-on-surface-variant'
            }`}
          >
            <Radio className="w-3.5 h-3.5" /> {liveClass.liveStatus}
          </span>
          <span className="px-2.5 py-1 rounded-[8px] bg-slate-100 dark:bg-surface-high text-xs font-semibold tabular-nums inline-flex items-center gap-1">
            <Users className="w-3.5 h-3.5" /> {data.liveViewerCount}
          </span>
          {role !== 'student' && liveClass.liveStatus !== 'live' && (
            <button
              type="button"
              onClick={() => void handleClassControl('start')}
              className="h-8 px-3 rounded-[9px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              Start Live
            </button>
          )}
          {role !== 'student' && liveClass.liveStatus === 'live' && (
            <button
              type="button"
              onClick={() => void handleClassControl('end')}
              className="h-8 px-3 rounded-[9px] bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer"
            >
              End Class
            </button>
          )}
        </div>
      </header>

      {/* Main Grid */}
      <div className="flex-1 p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-3 gap-4 max-w-[1440px] w-full mx-auto">
        {/* Video & Stream Details */}
        <div className="lg:col-span-2 space-y-4">
          <div className="aspect-video rounded-[16px] overflow-hidden bg-slate-950 border border-slate-200 dark:border-outline-variant relative flex items-center justify-center">
            {playbackUrl ? (
              <>
                <video
                  ref={videoRef}
                  controls
                  playsInline
                  autoPlay
                  poster={liveClass.thumbnailUrl || undefined}
                  className="w-full h-full bg-black"
                />
                {streamReconnecting && (
                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-[8px] bg-slate-950/80 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-sm">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Reconnecting stream...
                  </div>
                )}
              </>
            ) : (
              <div className="p-6 text-center text-white/80 space-y-2 max-w-md">
                <Radio className="w-10 h-10 mx-auto text-[var(--brand-primary)]" />
                <p className="font-display text-sm font-bold">
                  {liveClass.liveStatus === 'live'
                    ? 'Connecting to Cloudflare Stream...'
                    : liveClass.liveStatus === 'ended'
                      ? 'Live session has ended'
                      : 'Waiting for instructor to start the stream'}
                </p>
                <p className="text-xs text-white/60">
                  Host: {liveClass.hostName || liveClass.createdByName}
                </p>
              </div>
            )}
          </div>

          {role !== 'student' && (liveClass.awsIvsIngestEndpoint || liveClass.awsIvsStreamKey) && (
            <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-on-surface">
                <KeyRound className="w-4 h-4 text-[var(--brand-text)]" />
                OBS / Encoder Broadcast Credentials
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                {liveClass.awsIvsIngestEndpoint && (
                  <div className="p-2.5 rounded-[10px] bg-slate-50 dark:bg-surface-high flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px]">
                      {formatIvsRtmpsUrl(liveClass.awsIvsIngestEndpoint)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(
                          formatIvsRtmpsUrl(liveClass.awsIvsIngestEndpoint),
                        );
                        toast.success('Ingest URL copied');
                      }}
                      className="text-[var(--brand-text)] hover:underline shrink-0 cursor-pointer"
                      aria-label="Copy ingest URL"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {liveClass.awsIvsStreamKey && (
                  <div className="p-2.5 rounded-[10px] bg-slate-50 dark:bg-surface-high flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-[11px]">
                      {streamKeyVisible ? liveClass.awsIvsStreamKey : '••••••••••••'}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setStreamKeyVisible((v) => !v)}
                        className="text-slate-500 dark:text-outline hover:text-slate-900 dark:hover:text-on-surface cursor-pointer"
                        aria-label={streamKeyVisible ? 'Hide stream key' : 'Reveal stream key'}
                      >
                        {streamKeyVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(liveClass.awsIvsStreamKey || '');
                          toast.success('Stream key copied');
                        }}
                        className="text-[var(--brand-text)] hover:underline cursor-pointer"
                        aria-label="Copy stream key"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Leaderboard Snapshot */}
          {overallLeaderboard.length > 0 && (
            <div className="p-4 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2.5">
              <div className="flex items-center gap-2 font-display text-sm font-bold">
                <Award className="w-4 h-4 text-[var(--brand-text)]" />
                Live Class Leaderboard
              </div>
              <div className="space-y-1.5">
                {overallLeaderboard.slice(0, 5).map((row) => (
                  <div
                    key={row.studentId}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-surface-high text-xs"
                  >
                    <span className="font-semibold truncate">
                      #{row.rank} · {row.studentName}
                    </span>
                    <span className="font-bold text-[var(--brand-text)] tabular-nums shrink-0">
                      {row.totalSecuredMarks} pts ({row.correctAnswers}/{row.totalPollsAttempted})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Panel: Chat, Polls, Attendance */}
        <aside className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col h-[540px] lg:h-[640px] overflow-hidden">
          <div className="grid grid-cols-3 border-b border-slate-200 dark:border-outline-variant shrink-0">
            <button
              type="button"
              onClick={() => setSideTab('chat')}
              className={`h-11 text-xs font-bold inline-flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
                sideTab === 'chat'
                  ? 'border-[var(--brand-primary)] text-[var(--brand-text)]'
                  : 'border-transparent text-slate-500 dark:text-outline'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" /> Chat
            </button>
            <button
              type="button"
              onClick={() => setSideTab('polls')}
              className={`h-11 text-xs font-bold inline-flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
                sideTab === 'polls'
                  ? 'border-[var(--brand-primary)] text-[var(--brand-text)]'
                  : 'border-transparent text-slate-500 dark:text-outline'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5" /> Polls ({polls.length})
            </button>
            <button
              type="button"
              onClick={() => setSideTab('attendance')}
              className={`h-11 text-xs font-bold inline-flex items-center justify-center gap-1.5 border-b-2 cursor-pointer ${
                sideTab === 'attendance'
                  ? 'border-[var(--brand-primary)] text-[var(--brand-text)]'
                  : 'border-transparent text-slate-500 dark:text-outline'
              }`}
            >
              <Users className="w-3.5 h-3.5" /> {role === 'student' ? 'Ranks' : 'Roster'}
            </button>
          </div>

          {sideTab === 'chat' && (
            <>
              {pinnedMsg && (
                <div className="px-3 py-2 bg-[var(--brand-soft)] border-b border-[var(--brand-border)] text-xs flex items-start gap-2 shrink-0">
                  <Pin className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0 mt-0.5" />
                  <p className="min-w-0 flex-1 text-slate-800 dark:text-on-surface line-clamp-2">
                    <span className="font-bold">{pinnedMsg.senderName}:</span> {pinnedMsg.messageText}
                  </p>
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                {messages.length === 0 ? (
                  <p className="text-center text-xs text-slate-400 dark:text-outline py-10">
                    No messages yet. Start the discussion!
                  </p>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-2.5 rounded-[10px] text-xs space-y-1 ${
                        m.isDeleted
                          ? 'opacity-50 bg-slate-100 dark:bg-surface-high'
                          : 'bg-slate-50 dark:bg-surface-high'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-on-surface truncate">
                          {m.senderName}
                          {m.senderRole !== 'student' && (
                            <span className="ml-1.5 px-1.5 py-0.2 rounded bg-[var(--brand-soft)] text-[var(--brand-text)] text-[10px] uppercase">
                              {m.senderRole}
                            </span>
                          )}
                        </span>
                        {role !== 'student' && !m.isDeleted && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label="Pin message"
                              onClick={() => void handlePinMessage(m.id)}
                              className="p-1 text-slate-400 hover:text-[var(--brand-text)] cursor-pointer"
                            >
                              <Pin className="w-3 h-3" />
                            </button>
                            {m.senderRole === 'student' && (
                              <button
                                type="button"
                                aria-label={`Mute ${m.senderName}`}
                                onClick={() => void handleMuteStudent(m.senderId)}
                                className="p-1 text-slate-400 hover:text-amber-600 cursor-pointer"
                              >
                                <VolumeX className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label="Delete message"
                              onClick={() => void handleDeleteMessage(m.id)}
                              className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="text-slate-700 dark:text-on-surface-variant break-words">
                        {m.isDeleted ? '[Message removed by moderator]' : m.messageText}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={handleSendChat}
                className="p-2.5 border-t border-slate-200 dark:border-outline-variant flex items-center gap-2 shrink-0"
              >
                {data.isMuted ? (
                  <div className="w-full py-2 px-3 rounded-[10px] bg-amber-50 dark:bg-surface-high text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0" /> You are muted in chat.
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={chatText}
                      onChange={(e) => setChatText(e.target.value)}
                      placeholder="Ask a doubt or comment..."
                      className="flex-1 h-9 px-3 rounded-[10px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high text-xs text-slate-900 dark:text-on-surface"
                    />
                    <button
                      type="submit"
                      aria-label="Send message"
                      disabled={sendingChat || !chatText.trim()}
                      className="h-9 w-9 rounded-[10px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] flex items-center justify-center disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </>
                )}
              </form>
            </>
          )}

          {sideTab === 'polls' && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {role !== 'student' && (
                <form
                  onSubmit={handleCreatePoll}
                  className="p-3 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50 dark:bg-surface-high space-y-2"
                >
                  <p className="text-xs font-bold">Launch Quick Live Poll</p>
                  <input
                    type="text"
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Poll question..."
                    className="w-full h-8 px-2.5 rounded-[8px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    {[
                      { val: optionA, set: setOptionA, label: 'Option A' },
                      { val: optionB, set: setOptionB, label: 'Option B' },
                      { val: optionC, set: setOptionC, label: 'Option C' },
                      { val: optionD, set: setOptionD, label: 'Option D' },
                    ].map((opt, idx) => (
                      <input
                        key={opt.label}
                        type="text"
                        value={opt.val}
                        onChange={(e) => opt.set(e.target.value)}
                        placeholder={`${OPTION_LABELS[idx]}...`}
                        className="h-8 px-2 rounded-[8px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs"
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <select
                      aria-label="Correct option"
                      value={correctIdx}
                      onChange={(e) => setCorrectIdx(Number(e.target.value))}
                      className="h-8 px-2 rounded-[8px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs"
                    >
                      {OPTION_LABELS.map((lbl, idx) => (
                        <option key={lbl} value={idx}>
                          Correct: {lbl}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={10}
                      max={600}
                      value={timerSec}
                      onChange={(e) => setTimerSec(Number(e.target.value) || 45)}
                      className="w-20 h-8 px-2 rounded-[8px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container text-xs"
                    />
                    <button
                      type="submit"
                      disabled={creatingPoll}
                      className="ml-auto h-8 px-3 rounded-[8px] bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-xs font-bold cursor-pointer"
                    >
                      Launch
                    </button>
                  </div>
                </form>
              )}

              {polls.length === 0 ? (
                <p className="text-center text-xs text-slate-400 dark:text-outline py-10">
                  No polls launched in this class yet.
                </p>
              ) : (
                polls.map((poll) => {
                  const myResp = myResponseMap.get(poll.id);
                  const opts = [poll.optionA, poll.optionB, poll.optionC, poll.optionD];
                  return (
                    <div
                      key={poll.id}
                      className="p-3 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-high/60 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-bold leading-snug">{poll.questionText}</p>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-[var(--brand-soft)] text-[var(--brand-text)] shrink-0">
                          {poll.status}
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        {opts.map((optText, idx) => {
                          const picked = myResp?.selectedOptionIndex === idx;
                          const isCorrect =
                            poll.status === 'closed' && poll.correctOptionIndex === idx;
                          return (
                            <button
                              key={OPTION_LABELS[idx]}
                              type="button"
                              disabled={role !== 'student' || poll.status !== 'live' || Boolean(myResp)}
                              onClick={() => void handleRespondPoll(poll.id, idx)}
                              className={`w-full px-2.5 py-1.5 rounded-[8px] border text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                                isCorrect
                                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-success font-semibold'
                                  : picked
                                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] font-semibold'
                                    : 'border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container'
                              }`}
                            >
                              <span>
                                <strong>{OPTION_LABELS[idx]}.</strong> {optText}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {role !== 'student' && poll.status === 'live' && (
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void handlePollLifecycle(poll.id, 'close')}
                            className="h-7 px-2.5 rounded-[7px] bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Close Poll
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePollLifecycle(poll.id, 'void')}
                            className="h-7 px-2.5 rounded-[7px] border border-red-300 text-red-600 text-[11px] font-semibold cursor-pointer"
                          >
                            Void
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {sideTab === 'attendance' && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {role === 'student' ? (
                overallLeaderboard.length === 0 ? (
                  <p className="text-center text-xs text-slate-400 dark:text-outline py-10">
                    Answer live polls to appear on the class leaderboard.
                  </p>
                ) : (
                  overallLeaderboard.map((row) => (
                    <div
                      key={row.studentId}
                      className="p-2.5 rounded-[10px] bg-slate-50 dark:bg-surface-high flex items-center justify-between text-xs"
                    >
                      <span className="font-semibold">
                        #{row.rank} {row.studentName}
                      </span>
                      <span className="font-bold text-[var(--brand-text)] tabular-nums">
                        {row.totalSecuredMarks} pts
                      </span>
                    </div>
                  ))
                )
              ) : attendance.length === 0 ? (
                <p className="text-center text-xs text-slate-400 dark:text-outline py-10">
                  No students have joined yet.
                </p>
              ) : (
                attendance.map((rec) => (
                  <div
                    key={rec.id}
                    className="p-2.5 rounded-[10px] bg-slate-50 dark:bg-surface-high flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold truncate">{rec.studentName || rec.studentId}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        rec.isCurrentlyLive
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-success-container dark:text-success'
                          : 'bg-slate-200 text-slate-600 dark:bg-surface-container dark:text-outline'
                      }`}
                    >
                      {rec.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
