import type {
  LiveClass,
  LiveClassPoll,
  LiveClassPollResponse,
  LivePollLeaderboardRow,
  OverallClassLeaderboardRow,
  RecordedVideoProvider,
} from '../shared/types.ts';

const S3_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;

/**
 * Validates and normalizes an internal AWS S3 object key.
 * Prevents path traversal (`..`), backslashes, and access outside `pdfs/`, `videos/`, `media/`, or `ivs/`.
 */
export function sanitizeS3ObjectKey(
  rawKey: string,
  expectedFolder?: 'pdfs' | 'videos' | 'media' | 'ivs',
): string | null {
  const cleaned = (rawKey || '').trim().replace(/^\/+/, '');
  if (!cleaned || cleaned.length > 420) return null;
  if (cleaned.includes('\\') || cleaned.includes('..') || /[\x00-\x1f\x7f]/.test(cleaned)) {
    return null;
  }
  const parts = cleaned.split('/');
  if (parts.length < 3) return null;
  const folder = parts[0];
  if (folder !== 'pdfs' && folder !== 'videos' && folder !== 'media' && folder !== 'ivs') return null;
  if (expectedFolder && folder !== expectedFolder) return null;
  if (!parts.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..' && S3_SEGMENT_RE.test(seg))) {
    return null;
  }
  return cleaned;
}

export function buildS3ObjectKey(params: {
  folder: 'pdfs' | 'videos' | 'media';
  courseId: string;
  chapterId: string;
  id: string;
  filename: string;
}): string {
  const safeSeg = (s: string, fallback: string) =>
    (s || '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.+/g, '.').slice(0, 64) || fallback;
  const defaultName =
    params.folder === 'pdfs' ? 'document.pdf' : params.folder === 'videos' ? 'lecture.mp4' : 'asset.webp';
  const baseName = safeSeg(params.filename, defaultName);
  return `${params.folder}/${safeSeg(params.courseId, 'course')}/${safeSeg(params.chapterId, 'chapter')}/${safeSeg(params.id, 'item')}-${baseName}`;
}

/**
 * Extracts the channel ID from an AWS IVS Channel ARN (e.g. `arn:aws:ivs:ap-south-1:123456789012:channel/AbCdEf123456`).
 */
export function extractAwsIvsChannelIdFromArn(channelArn: string): string | null {
  const m = /:channel\/([a-zA-Z0-9_-]{6,64})$/.exec((channelArn || '').trim());
  return m ? m[1] : null;
}

/**
 * Validates an HTTPS AWS IVS playback URL (e.g. `https://<id>.playback.live-video.net/api/video/v1/...m3u8`).
 */
export function isAwsIvsPlaybackUrl(rawInput: string): boolean {
  try {
    const parsed = new URL((rawInput || '').trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'playback.live-video.net' || host.endsWith('.playback.live-video.net');
  } catch {
    return false;
  }
}

export interface ParsedRecordedVideo {
  provider: RecordedVideoProvider;
  normalizedUrl: string;
  embedUrl: string;
  isDirectVideo: boolean;
  isHls: boolean;
}

/**
 * Validates and converts an external recorded video link (AWS IVS HLS, AWS S3/CloudFront, YouTube,
 * Vimeo, Bunny Stream, direct HTTPS MP4/HLS, or HTTPS custom embed) into a safe playback descriptor.
 */
export function parseRecordedVideoInput(rawUrl: string): ParsedRecordedVideo | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

  // Block loopback/private literals
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    return null;
  }

  // AWS IVS playback URLs
  if (host === 'playback.live-video.net' || host.endsWith('.playback.live-video.net')) {
    return {
      provider: 'aws_ivs',
      normalizedUrl: trimmed,
      embedUrl: trimmed,
      isDirectVideo: true,
      isHls: true,
    };
  }

  // YouTube
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
    } else if (parsed.pathname.startsWith('/embed/')) {
      videoId = parsed.pathname.slice('/embed/'.length).split('/')[0] || '';
    } else if (parsed.pathname.startsWith('/live/')) {
      videoId = parsed.pathname.slice('/live/'.length).split('/')[0] || '';
    } else if (parsed.pathname.startsWith('/shorts/')) {
      videoId = parsed.pathname.slice('/shorts/'.length).split('/')[0] || '';
    } else {
      videoId = parsed.searchParams.get('v') || '';
    }
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1`;
    return {
      provider: 'youtube',
      normalizedUrl: trimmed,
      embedUrl,
      isDirectVideo: false,
      isHls: false,
    };
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = parsed.pathname.match(/\/(?:video\/)?(\d{5,15})/);
    if (!m?.[1]) return null;
    const hParam = parsed.searchParams.get('h');
    const qs = hParam ? `?h=${encodeURIComponent(hParam)}&dnt=1` : '?dnt=1';
    return {
      provider: 'vimeo',
      normalizedUrl: trimmed,
      embedUrl: `https://player.vimeo.com/video/${m[1]}${qs}`,
      isDirectVideo: false,
      isHls: false,
    };
  }

  // Bunny Stream (iframe.mediadelivery.net or video.bunnycdn.com)
  if (host === 'iframe.mediadelivery.net' || host.endsWith('.b-cdn.net') || host === 'video.bunnycdn.com') {
    const isHls = parsed.pathname.toLowerCase().endsWith('.m3u8');
    const isMp4 = parsed.pathname.toLowerCase().endsWith('.mp4');
    return {
      provider: isHls ? 'direct_hls' : isMp4 ? 'direct_mp4' : 'bunny',
      normalizedUrl: trimmed,
      embedUrl: trimmed,
      isDirectVideo: isMp4 || isHls,
      isHls,
    };
  }

  // Direct HLS / MP4
  const lowerPath = parsed.pathname.toLowerCase();
  if (lowerPath.endsWith('.m3u8')) {
    return {
      provider: 'direct_hls',
      normalizedUrl: trimmed,
      embedUrl: trimmed,
      isDirectVideo: true,
      isHls: true,
    };
  }
  if (lowerPath.endsWith('.mp4') || lowerPath.endsWith('.webm')) {
    return {
      provider: 'direct_mp4',
      normalizedUrl: trimmed,
      embedUrl: trimmed,
      isDirectVideo: true,
      isHls: false,
    };
  }

  return {
    provider: 'custom_embed',
    normalizedUrl: trimmed,
    embedUrl: trimmed,
    isDirectVideo: false,
    isHls: false,
  };
}

/**
 * Deterministic server-side poll scoring.
 */
export function computePollScore(
  selectedOptionIndex: number,
  correctOptionIndex: number,
  positiveMarks: number,
  negativeMarks: number,
): { isCorrect: boolean; marksAwarded: number } {
  const pos = Math.max(0, Number(positiveMarks) || 0);
  const neg = Math.max(0, Number(negativeMarks) || 0);
  const isCorrect = selectedOptionIndex === correctOptionIndex;
  const raw = isCorrect ? pos : -neg;
  const marksAwarded = Math.round(raw * 100) / 100;
  return { isCorrect, marksAwarded };
}

function comparePollBoardRows(
  a: Omit<LivePollLeaderboardRow, 'rank'>,
  b: Omit<LivePollLeaderboardRow, 'rank'>,
): number {
  if (b.marksAwarded !== a.marksAwarded) return b.marksAwarded - a.marksAwarded;
  if (a.isCorrect !== b.isCorrect) return a.isCorrect ? -1 : 1;
  if (a.responseTimeMs !== b.responseTimeMs) return a.responseTimeMs - b.responseTimeMs;
  return a.submittedAt.localeCompare(b.submittedAt);
}

/**
 * Builds the complete ranked leaderboard for a single poll.
 * Ties in marks are broken by faster responseTimeMs; identical (marks, responseTimeMs) share a rank.
 */
export function buildPollLeaderboard(
  responses: LiveClassPollResponse[],
  studentsById: Map<string, { name: string; avatarUrl: string }>,
): LivePollLeaderboardRow[] {
  const base = responses.map((r) => {
    const stu = studentsById.get(r.studentId);
    return {
      studentId: r.studentId,
      studentName: stu?.name || 'Student',
      avatarUrl: stu?.avatarUrl || '',
      selectedOptionIndex: r.selectedOptionIndex,
      isCorrect: r.isCorrect,
      marksAwarded: Number(r.marksAwarded),
      responseTimeMs: Math.max(0, Math.round(Number(r.responseTimeMs) || 0)),
      submittedAt: r.submittedAt,
    };
  });
  base.sort(comparePollBoardRows);

  const ranked: LivePollLeaderboardRow[] = [];
  for (let i = 0; i < base.length; i++) {
    const row = base[i];
    const prev = ranked[i - 1];
    const rank =
      prev && prev.marksAwarded === row.marksAwarded && prev.responseTimeMs === row.responseTimeMs
        ? prev.rank
        : i + 1;
    ranked.push({ rank, ...row });
  }
  return ranked;
}

export interface StudentPollLeaderboardProjection {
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
    /** Only populated when the student answered correctly per spec */
    responseTimeMs: number | null;
  };
}

/**
 * Strict student projection for a closed poll leaderboard:
 * - Only top 3 students (name, avatar, response time)
 * - Student's own rank (never other non-top-3 ranks)
 * - Student's own response time ONLY if they answered correctly
 */
export function buildStudentPollLeaderboardView(
  fullBoard: LivePollLeaderboardRow[],
  studentId: string,
): StudentPollLeaderboardProjection {
  const topThree = fullBoard.slice(0, 3).map((r) => ({
    rank: r.rank,
    studentName: r.studentName,
    avatarUrl: r.avatarUrl,
    responseTimeMs: r.responseTimeMs,
  }));
  const mine = fullBoard.find((r) => r.studentId === studentId);
  return {
    totalResponses: fullBoard.length,
    topThree,
    myResult: mine
      ? {
          attempted: true,
          rank: mine.rank,
          isCorrect: mine.isCorrect,
          marksAwarded: mine.marksAwarded,
          selectedOptionIndex: mine.selectedOptionIndex,
          responseTimeMs: mine.isCorrect ? mine.responseTimeMs : null,
        }
      : {
          attempted: false,
          rank: null,
          isCorrect: null,
          marksAwarded: null,
          selectedOptionIndex: null,
          responseTimeMs: null,
        },
  };
}

/**
 * Builds the cumulative Overall Class Leaderboard across all non-voided closed polls
 * (excluding draft/live/voided polls so voided polls never corrupt final standings).
 */
export function buildOverallClassLeaderboard(
  polls: LiveClassPoll[],
  responses: LiveClassPollResponse[],
  studentsById: Map<string, { name: string; avatarUrl: string }>,
): OverallClassLeaderboardRow[] {
  const eligiblePollIds = new Set(
    polls.filter((p) => p.status === 'closed').map((p) => p.id),
  );

  const agg = new Map<
    string,
    {
      studentId: string;
      totalPollsAttempted: number;
      correctAnswers: number;
      incorrectAnswers: number;
      totalSecuredMarks: number;
      responseTimeSum: number;
    }
  >();

  for (const r of responses) {
    if (!eligiblePollIds.has(r.pollId)) continue;
    const prev = agg.get(r.studentId) || {
      studentId: r.studentId,
      totalPollsAttempted: 0,
      correctAnswers: 0,
      incorrectAnswers: 0,
      totalSecuredMarks: 0,
      responseTimeSum: 0,
    };
    prev.totalPollsAttempted += 1;
    if (r.isCorrect) prev.correctAnswers += 1;
    else prev.incorrectAnswers += 1;
    prev.totalSecuredMarks = Math.round((prev.totalSecuredMarks + Number(r.marksAwarded || 0)) * 100) / 100;
    prev.responseTimeSum += Math.max(0, Math.round(Number(r.responseTimeMs) || 0));
    agg.set(r.studentId, prev);
  }

  const rows = Array.from(agg.values()).map((entry) => {
    const stu = studentsById.get(entry.studentId);
    const avgResponseTimeMs =
      entry.totalPollsAttempted > 0
        ? Math.round(entry.responseTimeSum / entry.totalPollsAttempted)
        : null;
    return {
      studentId: entry.studentId,
      studentName: stu?.name || 'Student',
      avatarUrl: stu?.avatarUrl || '',
      totalPollsAttempted: entry.totalPollsAttempted,
      correctAnswers: entry.correctAnswers,
      incorrectAnswers: entry.incorrectAnswers,
      totalSecuredMarks: entry.totalSecuredMarks,
      avgResponseTimeMs,
    };
  });

  rows.sort((a, b) => {
    if (b.totalSecuredMarks !== a.totalSecuredMarks) return b.totalSecuredMarks - a.totalSecuredMarks;
    if (b.correctAnswers !== a.correctAnswers) return b.correctAnswers - a.correctAnswers;
    const aTime = a.avgResponseTimeMs ?? Number.MAX_SAFE_INTEGER;
    const bTime = b.avgResponseTimeMs ?? Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    return a.studentName.localeCompare(b.studentName);
  });

  const ranked: OverallClassLeaderboardRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prev = ranked[i - 1];
    const rank =
      prev &&
      prev.totalSecuredMarks === row.totalSecuredMarks &&
      prev.avgResponseTimeMs === row.avgResponseTimeMs &&
      prev.correctAnswers === row.correctAnswers
        ? prev.rank
        : i + 1;
    ranked.push({ rank, ...row });
  }
  return ranked;
}

/**
 * Enforces starting permissions:
 * - Admin can start Admin-created classes and join any ongoing live class.
 * - Teacher who created the class can start it.
 * - Another teacher can start only if Admin explicitly enabled `allowOtherTeachersStart`
 *   AND the teacher owns/is assigned to the course (verified by caller).
 */
export function canActorStartLiveClass(
  cls: Pick<LiveClass, 'createdByRole' | 'createdById' | 'teacherId' | 'allowOtherTeachersStart' | 'liveStatus'>,
  actor: { role: 'admin' | 'teacher'; id: string; ownsCourse?: boolean },
): boolean {
  if (cls.liveStatus === 'ended' || cls.liveStatus === 'cancelled') return false;
  if (actor.role === 'admin') {
    if (cls.createdByRole === 'admin') return true;
    // Admin can enter any ongoing live class; for scheduled teacher classes, Admin can also start only if needed via explicit flag
    return cls.liveStatus === 'live';
  }
  // Teacher
  if (actor.ownsCourse === false) return false;
  if (cls.createdByRole === 'teacher' && cls.createdById === actor.id) return true;
  if (cls.teacherId && cls.teacherId === actor.id && cls.allowOtherTeachersStart) return true;
  if (cls.allowOtherTeachersStart && actor.ownsCourse) return true;
  return false;
}

export function formatResponseTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const clamped = Math.max(0, ms);
  if (clamped < 1000) return `${Math.round(clamped)} ms`;
  return `${(clamped / 1000).toFixed(2)} s`;
}

export function formatClassDateAndTime(isoStart: string, isoEnd?: string): {
  dateLabel: string;
  timeLabel: string;
} {
  const start = new Date(isoStart);
  if (Number.isNaN(start.getTime())) {
    return { dateLabel: '—', timeLabel: '—' };
  }
  const dateLabel = start.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  const startTime = start.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
  if (!isoEnd) {
    return { dateLabel, timeLabel: startTime };
  }
  const end = new Date(isoEnd);
  if (Number.isNaN(end.getTime())) {
    return { dateLabel, timeLabel: startTime };
  }
  const endTime = end.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
  return { dateLabel, timeLabel: `${startTime} – ${endTime}` };
}

export function formatRecordedVideoMeta(rv: {
  liveClassId?: string | null;
  classStartedAt?: string;
  classEndedAt?: string;
  createdAt?: string;
}): {
  isLiveRecording: boolean;
  badgeLabel: string;
  dateLabel: string;
  timeLabel: string;
} {
  const isLive = Boolean(rv.liveClassId);
  if (isLive) {
    const dt = formatClassDateAndTime(rv.classStartedAt || rv.createdAt || '', rv.classEndedAt || undefined);
    return {
      isLiveRecording: true,
      badgeLabel: 'Live Class Recording',
      dateLabel: dt.dateLabel,
      timeLabel: dt.timeLabel,
    };
  }
  const dt = formatClassDateAndTime(rv.classStartedAt || rv.createdAt || '');
  return {
    isLiveRecording: false,
    badgeLabel: 'Recorded Video',
    dateLabel: dt.dateLabel,
    timeLabel: '',
  };
}

export function pickAwsIvsAutoRecording<T extends { s3Key: string; lastModified: string }>(
  items: T[],
  classStartedAt: string | undefined,
  alreadyClaimedKeys: Set<string>,
): T | null {
  if (!items.length) return null;
  const available = items.filter((item) => !alreadyClaimedKeys.has(item.s3Key));
  if (!available.length) return null;
  const sorted = [...available].sort((a, b) => b.lastModified.localeCompare(a.lastModified));
  if (classStartedAt) {
    const startMs = new Date(classStartedAt).getTime();
    if (Number.isFinite(startMs)) {
      const windowStartMs = startMs - 5 * 60_000;
      const inWindow = sorted.find((item) => {
        const modMs = new Date(item.lastModified).getTime();
        return Number.isFinite(modMs) && modMs >= windowStartMs;
      });
      if (inWindow) return inWindow;
    }
  }
  return sorted[0];
}
