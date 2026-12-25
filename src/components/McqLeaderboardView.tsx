import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  Check,
  Crown,
  ListChecks,
  Medal,
  RefreshCw,
  Search,
  Share2,
  Target,
  Trophy,
  Users,
} from 'lucide-react';
import { toBlob } from 'html-to-image';
import { adminApi, studentApi } from '../lib/api';
import { formatLeaderboardShareText } from '../utils/examEngine';
import { StudentAvatar } from './StudentAvatar';
import { AppPreloader } from './AppPreloader';
import type { McqLeaderboardEntry, McqLeaderboardPayload } from '../shared/types';

interface McqLeaderboardViewProps {
  mcqSetId: string;
  mode: 'student' | 'admin';
  brandName?: string;
  refreshSignal?: number;
  hideHeader?: boolean;
  onBack: () => void;
}

function formatResponseTime(seconds: number | null): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return '—';
  }
  const rounded = Math.round(seconds * 10) / 10;
  return `${rounded.toFixed(1)} seconds`;
}

export function McqLeaderboardView({
  mcqSetId,
  mode,
  brandName,
  refreshSignal = 0,
  hideHeader = false,
  onBack,
}: McqLeaderboardViewProps) {
  const [data, setData] = useState<McqLeaderboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [shareFeedback, setShareFeedback] = useState('');
  const [isCapturing, setIsCapturing] = useState(false);

  const hasLoadedOnceRef = useRef(false);
  const myRowRef = useRef<HTMLDivElement | null>(null);
  const shareCaptureRef = useRef<HTMLDivElement | null>(null);

  const fetchLeaderboard = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
      }
      setError('');
      try {
        const res =
          mode === 'admin'
            ? await adminApi.get<McqLeaderboardPayload>(`/api/admin/mcq-sets/${mcqSetId}/leaderboard`)
            : await studentApi.get<McqLeaderboardPayload>(`/api/student/practice/${mcqSetId}/leaderboard`);
        setData(res);
        hasLoadedOnceRef.current = true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load leaderboard right now.');
      } finally {
        setLoading(false);
      }
    },
    [mcqSetId, mode],
  );

  useEffect(() => {
    hasLoadedOnceRef.current = false;
    setData(null);
    setSearch('');
    fetchLeaderboard(false);
  }, [fetchLeaderboard]);

  useEffect(() => {
    if (refreshSignal > 0 && hasLoadedOnceRef.current) {
      fetchLeaderboard(true);
    }
  }, [refreshSignal, fetchLeaderboard]);

  const myEntry = useMemo(() => {
    if (!data || !data.currentStudentId) return null;
    return data.leaderboard.find((e) => e.studentId === data.currentStudentId) || null;
  }, [data]);

  const filteredEntries = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    if (!q || mode !== 'admin') return data.leaderboard;
    return data.leaderboard.filter((row) => {
      const rankToken = `#${row.rank}`;
      return (
        row.displayName.toLowerCase().includes(q) ||
        (row.telegramUsername || '').toLowerCase().includes(q) ||
        rankToken.includes(q)
      );
    });
  }, [data, search, mode]);

  const handleShare = async () => {
    if (!data || isCapturing) return;
    const shareText = myEntry
      ? formatLeaderboardShareText({
          brandName,
          mcqSetTitle: data.mcqSetTitle,
          studentName: myEntry.displayName,
          rank: myEntry.rank,
          securedMarks: myEntry.securedMarks,
          totalMarks: myEntry.totalMarks,
          accuracy: myEntry.accuracy,
        })
      : `${(brandName || 'Adyansh Academy').trim()} — ${data.mcqSetTitle} Leaderboard (${data.totalParticipants} participants)`;

    const target = shareCaptureRef.current;
    if (target) {
      setIsCapturing(true);
      setShareFeedback('Capturing...');
      try {
        // Wait two frames so overflow expansion and brand watermark paint cleanly
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const isDark = document.documentElement.classList.contains('dark');
        const blob = await toBlob(target, {
          pixelRatio: 2,
          cacheBust: true,
          backgroundColor: isDark ? '#07090C' : '#F4F7FA',
          filter: (node) => {
            if (node instanceof HTMLElement && node.dataset.shareExclude === 'true') {
              return false;
            }
            return true;
          },
        });

        if (blob) {
          const safeSlug = data.mcqSetTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'mcq';
          const fileName = `${safeSlug}_leaderboard.png`;
          const file = new File([blob], fileName, { type: 'image/png' });

          if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: `${data.mcqSetTitle} — Leaderboard`,
              text: shareText,
            });
            setShareFeedback('Shared');
            setTimeout(() => setShareFeedback(''), 2500);
            return;
          }

          // Fallback: save screenshot PNG directly so user can share it anywhere
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = fileName;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          setShareFeedback('Screenshot saved');
          setTimeout(() => setShareFeedback(''), 2800);
          return;
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          setShareFeedback('');
          return;
        }
      } finally {
        setIsCapturing(false);
      }
    }

    // Secondary fallback if image capture is unavailable
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: `${data.mcqSetTitle} — Leaderboard`, text: shareText });
        setShareFeedback('Shared');
        setTimeout(() => setShareFeedback(''), 2500);
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setShareFeedback('');
        return;
      }
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText);
        setShareFeedback('Copied');
        setTimeout(() => setShareFeedback(''), 2500);
      }
    } catch {
      setShareFeedback('Share unavailable');
      setTimeout(() => setShareFeedback(''), 2500);
    }
  };

  const scrollToMyRank = () => {
    myRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const topOne = data?.leaderboard[0] || null;
  const topTwo = data?.leaderboard[1] || null;
  const topThree = data?.leaderboard[2] || null;

  const renderPodiumSlot = (
    entry: McqLeaderboardEntry | null,
    place: 1 | 2 | 3,
  ) => {
    const isFirst = place === 1;
    const isSecond = place === 2;

    const pedestalHeight = isFirst
      ? 'h-32 sm:h-36'
      : isSecond
        ? 'h-24 sm:h-28'
        : 'h-20 sm:h-24';

    const pedestalGradient = isFirst
      ? 'bg-gradient-to-b from-[#F5A623] via-[#C97B0E] to-[#324B67] dark:from-[#F5A623]/90 dark:via-[#9E6208]/85 dark:to-[#0D1014]'
      : isSecond
        ? 'bg-gradient-to-b from-[#AFC9EA] via-[#6B8FB5] to-[#283642] dark:from-[#AFC9EA]/70 dark:via-[#2B3646]/85 dark:to-[#0A0D11]'
        : 'bg-gradient-to-b from-[#FF98B1] via-[#C25E7C] to-[#283642] dark:from-[#FF98B1]/70 dark:via-[#5E2437]/85 dark:to-[#0A0D11]';

    const ringStyle = isFirst
      ? 'ring-4 ring-primary-container dark:ring-primary'
      : isSecond
        ? 'ring-[3px] ring-[#AFC9EA]'
        : 'ring-[3px] ring-[#FF98B1]';

    const rankBadgeStyle = isFirst
      ? 'bg-primary-container text-on-primary-container'
      : isSecond
        ? 'bg-secondary text-on-secondary'
        : 'bg-tertiary-container text-on-tertiary-container';

    return (
      <div
        className={`flex flex-col items-center text-center animate-podium-rise ${
          isFirst ? 'z-10' : ''
        }`}
      >
        {/* Crown / Medal indicator above avatar */}
        <div className="h-7 flex items-center justify-center mb-1">
          {isFirst && entry ? (
            <Crown
              className="w-7 h-7 text-primary-container fill-primary/80 animate-crown-float"
              aria-label="1st Place Crown"
            />
          ) : entry ? (
            <Medal
              className={`w-5 h-5 ${isSecond ? 'text-slate-500 dark:text-secondary' : 'text-[#BE4E6C] dark:text-tertiary'}`}
              aria-label={isSecond ? 'Silver Medal' : 'Bronze Medal'}
            />
          ) : null}
        </div>

        {entry ? (
          <>
            <div className="relative mb-2">
              <StudentAvatar
                name={entry.displayName}
                avatarUrl={entry.avatarUrl}
                size={isFirst ? 'xl' : 'lg'}
                className={ringStyle}
              />
              <span
                className={`absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full text-[11px] font-bold font-mono inline-flex items-center justify-center tabular-nums ${rankBadgeStyle}`}
              >
                {place}
              </span>
            </div>
            <p className="font-display text-xs sm:text-sm font-bold text-slate-900 dark:text-on-surface truncate max-w-[100px] sm:max-w-[140px]">
              {entry.displayName}
            </p>
            <p className="font-mono text-[11px] text-[var(--brand-text)] font-semibold tabular-nums mb-2">
              {entry.securedMarks} / {entry.totalMarks}
            </p>
          </>
        ) : (
          <div className="flex flex-col items-center mb-2 opacity-45">
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full border-2 border-dashed border-slate-400/50 dark:border-outline/50 flex items-center justify-center text-xs font-mono font-semibold text-slate-500 dark:text-on-surface-variant">
              #{place}
            </div>
            <p className="text-xs text-slate-400 dark:text-outline mt-1.5">—</p>
          </div>
        )}

        {/* Podium Pedestal */}
        <div
          className={`w-full ${pedestalHeight} rounded-t-[16px] ${pedestalGradient} flex items-center justify-center relative overflow-hidden border-t border-white/25`}
        >
          <span className="font-display font-extrabold text-3xl sm:text-5xl text-white tabular-nums">
            {place}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div
      className={
        hideHeader
          ? 'space-y-5'
          : 'min-h-screen sm:min-h-[70vh] rounded-none sm:rounded-[16px] bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface border-0 sm:border sm:border-slate-200 sm:dark:border-outline-variant'
      }
    >
      {/* Header (omitted when AdminLayout owns the sticky header; excluded from shared screenshots) */}
      {!hideHeader && (
        <header className="sticky top-0 z-20 h-14 px-3 sm:px-5 sm:rounded-t-[16px] bg-white/95 dark:bg-surface-low/95 backdrop-blur-md border-b border-slate-200 dark:border-outline-variant grid grid-cols-3 items-center">
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="min-w-[44px] h-10 px-2.5 -ml-1.5 rounded-[12px] inline-flex items-center justify-center gap-1.5 text-slate-700 dark:text-on-surface hover:bg-slate-100 dark:hover:bg-surface-high transition-colors duration-[120ms]"
            >
              <ArrowLeft className="w-5 h-5" />
              <span className="hidden sm:inline text-xs font-semibold">Back</span>
            </button>
          </div>

          <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-center truncate">
            Leaderboard
          </h1>

          <div className="flex items-center justify-end gap-2">
            {mode === 'student' ? (
              <button
                type="button"
                onClick={handleShare}
                disabled={loading || !!error || !data || isCapturing}
                aria-label="Share leaderboard screenshot"
                className="min-w-[44px] h-10 px-3 rounded-[12px] inline-flex items-center justify-center gap-1.5 text-[var(--brand-text)] hover:bg-[var(--brand-soft)] disabled:opacity-40 text-xs font-semibold transition-colors duration-[120ms]"
              >
                {isCapturing ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : shareFeedback ? (
                  <Check className="w-4 h-4 text-emerald-500 dark:text-success" />
                ) : (
                  <Share2 className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">{shareFeedback || 'Share'}</span>
              </button>
            ) : (
              <span className="text-[11px] font-semibold text-slate-500 dark:text-outline whitespace-nowrap">
                Read-only
              </span>
            )}
          </div>
        </header>
      )}

      <div className={hideHeader ? 'max-w-3xl mx-auto space-y-5' : 'max-w-3xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5'}>
        {shareFeedback && (
          <p className="text-center text-xs font-semibold text-emerald-700 dark:text-emerald-400">
            {shareFeedback}
          </p>
        )}

        {/* Shimmer Skeleton Loading */}
        {loading && <AppPreloader variant="leaderboard" fullScreen={false} message="Loading leaderboard..." />}

        {/* Error State with Retry */}
        {!loading && error && (
          <div className="p-8 rounded-[16px] border border-red-200 dark:border-error-container bg-white dark:bg-surface-container text-center space-y-4">
            <p className="font-display text-base font-bold text-red-700 dark:text-error">
              Unable to load leaderboard
            </p>
            <p className="text-sm text-slate-600 dark:text-on-surface-variant max-w-md mx-auto">
              {error}
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fetchLeaderboard(false)}
                className="h-10 px-4 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
              <button
                type="button"
                onClick={onBack}
                className="h-10 px-4 rounded-[12px] border border-slate-300 dark:border-outline-variant text-xs font-semibold"
              >
                Go Back
              </button>
            </div>
          </div>
        )}

        {/* Loaded State (captured cleanly without header, back, or share buttons) */}
        {!loading && !error && data && (
          <div ref={shareCaptureRef} className="space-y-5 bg-slate-50 dark:bg-surface rounded-[16px] p-1">
            {/* Test Summary Card */}
            <section
              aria-label="Test details"
              className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--brand-soft)] border border-[var(--brand-border)] text-[var(--brand-text)] inline-flex items-center justify-center shrink-0">
                  <Trophy className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  {(data.courseName || data.chapterName) && (
                    <p className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-medium text-slate-500 dark:text-on-surface-variant max-w-full">
                      <BookOpen className="w-3.5 h-3.5 shrink-0 text-[var(--brand-text)]" />
                      <span className="truncate">
                        {[data.courseName, data.chapterName].filter(Boolean).join(' · ')}
                      </span>
                    </p>
                  )}
                  <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-on-surface leading-snug break-words">
                    {data.mcqSetTitle}
                  </h2>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-outline-variant/80">
                <div className="rounded-[12px] bg-slate-50 dark:bg-surface-low border border-slate-200/70 dark:border-outline-variant px-2.5 py-2 flex flex-col items-center text-center gap-0.5">
                  <div className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-outline">
                    <ListChecks className="w-3.5 h-3.5 text-secondary shrink-0" />
                    <span>Questions</span>
                  </div>
                  <p className="font-mono text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-on-surface">
                    {data.totalQuestions}
                  </p>
                </div>

                <div className="rounded-[12px] bg-slate-50 dark:bg-surface-low border border-slate-200/70 dark:border-outline-variant px-2.5 py-2 flex flex-col items-center text-center gap-0.5">
                  <div className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-outline">
                    <Award className="w-3.5 h-3.5 text-[var(--brand-text)] shrink-0" />
                    <span>Marks</span>
                  </div>
                  <p className="font-mono text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-on-surface">
                    {data.totalMarks}
                  </p>
                </div>

                <div className="rounded-[12px] bg-slate-50 dark:bg-surface-low border border-slate-200/70 dark:border-outline-variant px-2.5 py-2 flex flex-col items-center text-center gap-0.5">
                  <div className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-outline">
                    <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-success shrink-0" />
                    <span>Students</span>
                  </div>
                  <p className="font-mono text-sm sm:text-base font-bold tabular-nums text-slate-900 dark:text-on-surface">
                    {data.totalParticipants}
                  </p>
                </div>
              </div>
            </section>

            {data.leaderboard.length === 0 ? (
              <div className="p-10 rounded-[16px] border border-dashed border-slate-300 dark:border-outline-variant bg-white dark:bg-surface-container text-center space-y-3">
                <Trophy className="w-10 h-10 text-primary-container mx-auto" />
                <p className="font-display text-base font-bold">No participants yet</p>
                <p className="text-xs text-slate-500 dark:text-on-surface-variant max-w-sm mx-auto">
                  No student has submitted an official attempt for this MCQ set yet. Rankings update automatically once results are submitted.
                </p>
              </div>
            ) : (
              <>
                {/* Top 3 Podium Stage */}
                <section
                  aria-label="Top three podium"
                  className="rounded-[16px] px-3 sm:px-6 pt-5 pb-0 border border-slate-200 dark:border-outline-variant bg-gradient-to-b from-[#EEF3F8] via-[#E7EEF5] to-white dark:from-[#161B22] dark:via-[#0D1014] dark:to-[#0A0D11] overflow-hidden"
                >
                  <div className="grid grid-cols-3 items-end gap-2 sm:gap-4 max-w-lg mx-auto">
                    {renderPodiumSlot(topTwo, 2)}
                    {renderPodiumSlot(topOne, 1)}
                    {renderPodiumSlot(topThree, 3)}
                  </div>
                </section>

                {/* Student Own Position Quick-Jump Highlight */}
                {mode === 'student' && myEntry && (
                  <div className="p-3.5 sm:p-4 rounded-[16px] border border-[var(--brand-border)] bg-[var(--brand-soft)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <StudentAvatar
                        name={myEntry.displayName}
                        avatarUrl={myEntry.avatarUrl}
                        size="sm"
                        className="ring-2 ring-[var(--brand-primary)]"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[var(--brand-text)] font-mono tabular-nums">
                          Your Position: Rank #{myEntry.rank} of {data.totalParticipants}
                        </p>
                        <p className="text-xs text-slate-700 dark:text-on-surface-variant font-mono tabular-nums leading-snug">
                          {myEntry.securedMarks}/{myEntry.totalMarks} Marks · {myEntry.accuracy}% acc · Avg {formatResponseTime(myEntry.avgResponseTimeSeconds)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-share-exclude="true"
                      onClick={scrollToMyRank}
                      className="h-9 px-3.5 rounded-[12px] bg-[var(--brand-primary)] hover:bg-[var(--brand-primary-hover)] text-[var(--brand-on-primary)] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors duration-[120ms]"
                    >
                      <Target className="w-3.5 h-3.5" />
                      Locate Me
                    </button>
                  </div>
                )}

                {/* Admin Student Search Bar */}
                {mode === 'admin' && (
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 dark:text-outline absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      aria-label="Search participating students"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search student name, @username, or #rank..."
                      className="w-full h-11 pl-10 pr-4 rounded-[12px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-lowest text-sm text-slate-900 dark:text-on-surface placeholder:text-outline focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                    />
                  </div>
                )}

                {/* Complete Scrollable Student Ranking List */}
                <section
                  aria-label="Complete student ranking"
                  className={`rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-3 sm:p-4 space-y-2.5 ${
                    isCapturing ? '' : 'max-h-[62vh] overflow-y-auto'
                  }`}
                >
                  {filteredEntries.length === 0 ? (
                    <p className="py-8 text-center text-xs text-slate-500 dark:text-outline">
                      No participating students match &ldquo;{search}&rdquo;.
                    </p>
                  ) : (
                    filteredEntries.map((row) => {
                      const isMe = mode === 'student' && row.studentId === data.currentStudentId;
                      return (
                        <div
                          key={row.studentId}
                          ref={isMe ? myRowRef : undefined}
                          className={`p-3.5 sm:p-4 rounded-[12px] border transition-colors duration-[120ms] ${
                            isMe
                              ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]'
                              : 'border-slate-200/80 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-high/60 hover:border-[var(--brand-border)]'
                          }`}
                        >
                          <div className="flex items-start sm:items-center justify-between gap-2.5 sm:gap-3">
                            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                              <div className="w-7 sm:w-8 shrink-0 flex items-center justify-center font-mono font-semibold text-xs sm:text-sm tabular-nums">
                                {row.rank === 1 ? (
                                  <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-primary-container/20 text-[#9A5B00] dark:text-primary inline-flex items-center justify-center">
                                    <Medal className="w-4 h-4" />
                                  </span>
                                ) : row.rank === 2 ? (
                                  <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-secondary-container/25 dark:bg-secondary-container text-slate-700 dark:text-secondary inline-flex items-center justify-center">
                                    <Medal className="w-4 h-4" />
                                  </span>
                                ) : row.rank === 3 ? (
                                  <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-tertiary-container/25 text-[#9D174D] dark:text-tertiary inline-flex items-center justify-center">
                                    <Medal className="w-4 h-4" />
                                  </span>
                                ) : (
                                  <span className="text-slate-600 dark:text-on-surface-variant">#{row.rank}</span>
                                )}
                              </div>

                              <StudentAvatar
                                name={row.displayName}
                                avatarUrl={row.avatarUrl}
                                size="sm"
                                className={`sm:w-11 sm:h-11 ${
                                  isMe
                                    ? 'ring-2 ring-[var(--brand-primary)]'
                                    : row.rank <= 3
                                      ? 'ring-2 ring-secondary/50'
                                      : ''
                                }`}
                              />

                              <div className="min-w-0 space-y-0.5">
                                <p className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-on-surface leading-tight break-words">
                                  {row.displayName}
                                  {isMe && (
                                    <span className="ml-1.5 text-xs font-semibold text-[var(--brand-text)]">
                                      (You)
                                    </span>
                                  )}
                                </p>
                                <p className="text-xs font-mono text-slate-600 dark:text-on-surface-variant tabular-nums">
                                  Rank #{row.rank}
                                  {mode === 'admin' && row.telegramUsername ? ` · @${row.telegramUsername}` : ''}
                                </p>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <p className="font-mono text-xs sm:text-base font-semibold text-[var(--brand-text)] tabular-nums whitespace-nowrap">
                                {row.securedMarks} / {row.totalMarks}
                              </p>
                              <p className="text-[11px] sm:text-xs font-mono text-slate-600 dark:text-secondary tabular-nums whitespace-nowrap">
                                Accuracy: {row.accuracy}%
                              </p>
                            </div>
                          </div>

                          {/* Secondary Metrics Line */}
                          <div className="mt-2.5 pt-2.5 border-t border-slate-200/70 dark:border-outline-variant/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-on-surface-variant tabular-nums">
                            <span>
                              Avg Response: <strong className="font-mono text-slate-900 dark:text-on-surface">{formatResponseTime(row.avgResponseTimeSeconds)}</strong>
                            </span>
                            {mode === 'admin' && (
                              <span className="text-[11px] font-mono text-slate-600 dark:text-on-surface-variant">
                                Correct: <strong className="text-emerald-700 dark:text-success">{row.correct}</strong> · Incorrect:{' '}
                                <strong className="text-red-700 dark:text-error">{row.incorrect}</strong> · Unanswered:{' '}
                                <strong>{row.unattempted}</strong> · Attempted: <strong>{row.attempted}</strong>
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </section>
              </>
            )}
            {isCapturing && (
              <p className="text-center font-display text-xs font-semibold text-slate-500 dark:text-outline pt-1">
                {brandName || 'Adyansh Academy'}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
