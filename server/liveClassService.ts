import { store, uid } from './store.ts';
import type {
  LiveClass,
  LiveClassAttendanceRecord,
  LiveClassPoll,
  LivePollLeaderboardRow,
  OverallClassLeaderboardRow,
} from '../src/shared/types.ts';

type Broadcaster = (event: string, payload: unknown) => void;

const HEARTBEAT_GRACE_SECONDS = 40;

export function sanitizeLiveClassForStudent(lc: LiveClass, hostName: string) {
  return {
    id: lc.id,
    courseId: lc.courseId,
    subjectId: lc.subjectId,
    chapterId: lc.chapterId,
    title: lc.title,
    description: lc.description,
    thumbnailUrl: lc.thumbnailUrl,
    scheduledDate: lc.scheduledDate,
    scheduledTime: lc.scheduledTime,
    scheduledAt: lc.scheduledAt,
    publishStatus: lc.publishStatus,
    liveStatus: lc.liveStatus,
    streamProvider: lc.streamProvider,
    awsIvsPlaybackUrl: lc.awsIvsPlaybackUrl,
    hostName,
    startedAt: lc.startedAt,
    endedAt: lc.endedAt,
  };
}

export function sanitizePollForRole(
  poll: LiveClassPoll,
  role: 'admin' | 'teacher' | 'student',
): LiveClassPoll {
  if (role === 'student' && (poll.status === 'live' || poll.status === 'draft')) {
    return {
      ...poll,
      correctOptionIndex: -1,
    };
  }
  return poll;
}

export function sweepExpiredLivePolls(liveClassId?: string, broadcast?: Broadcaster): number {
  const db = store.read();
  const polls = db.liveClassPolls || [];
  if (polls.length === 0) return 0;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let closedCount = 0;

  for (const poll of polls) {
    if (liveClassId && poll.liveClassId !== liveClassId) continue;
    if (poll.status !== 'live' || !poll.closesAt) continue;
    const closesMs = new Date(poll.closesAt).getTime();
    if (!Number.isFinite(closesMs) || nowMs < closesMs) continue;

    poll.status = 'closed';
    poll.closedAt = nowIso;
    poll.updatedAt = nowIso;
    closedCount += 1;
    broadcast?.('live_class:poll', {
      liveClassId: poll.liveClassId,
      pollId: poll.id,
      status: 'closed',
    });
  }

  if (closedCount > 0) {
    store.save();
  }
  return closedCount;
}

export function sweepStaleAttendanceHeartbeats(broadcast?: Broadcaster): number {
  const db = store.read();
  const records = db.liveClassAttendance || [];
  if (records.length === 0) return 0;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let changed = 0;

  for (const rec of records) {
    if (!rec.isCurrentlyLive) continue;
    const lastSeen = rec.lastHeartbeatAt || rec.lastJoinedAt;
    const lastMs = new Date(lastSeen).getTime();
    if (!Number.isFinite(lastMs)) continue;
    if (nowMs - lastMs < HEARTBEAT_GRACE_SECONDS * 1000) continue;

    rec.isCurrentlyLive = false;
    rec.status = 'left';
    rec.lastLeftAt = nowIso;
    rec.updatedAt = nowIso;
    rec.connectionEvents = [
      ...(rec.connectionEvents || []).slice(-48),
      {
        type: 'disconnect_grace',
        at: nowIso,
        source: 'client_heartbeat',
      },
    ];
    changed += 1;
    broadcast?.('live_class:attendance', {
      liveClassId: rec.liveClassId,
      studentId: rec.studentId,
      status: 'left',
    });
  }

  if (changed > 0) {
    store.save();
  }
  return changed;
}

export function recordStudentAttendanceHeartbeat(input: {
  liveClassId: string;
  studentId: string;
  isLeaving?: boolean;
}): LiveClassAttendanceRecord {
  const db = store.read();
  db.liveClassAttendance = db.liveClassAttendance || [];
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  let rec = db.liveClassAttendance.find(
    (a) => a.liveClassId === input.liveClassId && a.studentId === input.studentId,
  );

  if (!rec) {
    rec = {
      id: uid('att'),
      liveClassId: input.liveClassId,
      studentId: input.studentId,
      status: input.isLeaving ? 'left' : 'present',
      isCurrentlyLive: !input.isLeaving,
      firstJoinedAt: nowIso,
      lastJoinedAt: nowIso,
      lastHeartbeatAt: nowIso,
      ...(input.isLeaving ? { lastLeftAt: nowIso } : {}),
      reconnectCount: 0,
      totalDurationSeconds: 0,
      connectionEvents: [
        {
          type: input.isLeaving ? 'leave' : 'join',
          at: nowIso,
          source: 'client_heartbeat',
        },
      ],
      updatedAt: nowIso,
    };
    db.liveClassAttendance.push(rec);
    store.save();
    return rec;
  }

  const prevMs = new Date(rec.lastHeartbeatAt || rec.lastJoinedAt || nowIso).getTime();
  if (rec.isCurrentlyLive && Number.isFinite(prevMs) && nowMs > prevMs) {
    const delta = Math.min(60, Math.round((nowMs - prevMs) / 1000));
    rec.totalDurationSeconds = Math.max(0, (rec.totalDurationSeconds || 0) + delta);
  }

  if (input.isLeaving) {
    rec.isCurrentlyLive = false;
    rec.status = 'left';
    rec.lastLeftAt = nowIso;
    rec.connectionEvents = [
      ...(rec.connectionEvents || []).slice(-48),
      { type: 'leave', at: nowIso, source: 'client_heartbeat' },
    ];
  } else {
    const wasOffline = !rec.isCurrentlyLive;
    if (wasOffline) {
      rec.reconnectCount = (rec.reconnectCount || 0) + 1;
      rec.lastJoinedAt = nowIso;
      rec.connectionEvents = [
        ...(rec.connectionEvents || []).slice(-48),
        { type: 'reconnect', at: nowIso, source: 'client_heartbeat' },
      ];
    }
    rec.isCurrentlyLive = true;
    rec.status = 'present';
  }

  rec.lastHeartbeatAt = nowIso;
  rec.updatedAt = nowIso;
  store.save();
  return rec;
}

export function finalizeAttendanceOnClassEnd(liveClassId: string): void {
  const db = store.read();
  const nowIso = new Date().toISOString();
  for (const rec of db.liveClassAttendance || []) {
    if (rec.liveClassId !== liveClassId || !rec.isCurrentlyLive) continue;
    rec.isCurrentlyLive = false;
    rec.status = 'present';
    rec.lastLeftAt = nowIso;
    rec.updatedAt = nowIso;
    rec.connectionEvents = [
      ...(rec.connectionEvents || []).slice(-48),
      { type: 'leave', at: nowIso, source: 'class_end' },
    ];
  }
}

export function computeLivePollLeaderboard(pollId: string): LivePollLeaderboardRow[] {
  const db = store.read();
  const studentMap = new Map(db.students.map((s) => [s.id, s]));
  const rows = (db.liveClassPollResponses || [])
    .filter((r) => r.pollId === pollId)
    .sort((a, b) => {
      if (b.marksAwarded !== a.marksAwarded) return b.marksAwarded - a.marksAwarded;
      return a.responseTimeMs - b.responseTimeMs;
    });

  return rows.map((r, idx) => {
    const stu = studentMap.get(r.studentId);
    return {
      rank: idx + 1,
      studentId: r.studentId,
      studentName: stu?.name || 'Student',
      avatarUrl: stu?.avatarUrl || '',
      selectedOptionIndex: r.selectedOptionIndex,
      isCorrect: r.isCorrect,
      marksAwarded: r.marksAwarded,
      responseTimeMs: r.responseTimeMs,
      submittedAt: r.submittedAt,
    };
  });
}

export function computeOverallClassLeaderboard(liveClassId: string): OverallClassLeaderboardRow[] {
  const db = store.read();
  const validPollIds = new Set(
    (db.liveClassPolls || [])
      .filter((p) => p.liveClassId === liveClassId && p.status !== 'voided')
      .map((p) => p.id),
  );
  const studentMap = new Map(db.students.map((s) => [s.id, s]));

  const agg = new Map<
    string,
    {
      totalPollsAttempted: number;
      correctAnswers: number;
      incorrectAnswers: number;
      totalSecuredMarks: number;
      totalTimeMs: number;
    }
  >();

  for (const r of db.liveClassPollResponses || []) {
    if (r.liveClassId !== liveClassId || !validPollIds.has(r.pollId)) continue;
    const cur = agg.get(r.studentId) || {
      totalPollsAttempted: 0,
      correctAnswers: 0,
      incorrectAnswers: 0,
      totalSecuredMarks: 0,
      totalTimeMs: 0,
    };
    cur.totalPollsAttempted += 1;
    if (r.isCorrect) cur.correctAnswers += 1;
    else cur.incorrectAnswers += 1;
    cur.totalSecuredMarks = Math.round((cur.totalSecuredMarks + r.marksAwarded) * 100) / 100;
    cur.totalTimeMs += Math.max(0, r.responseTimeMs || 0);
    agg.set(r.studentId, cur);
  }

  return Array.from(agg.entries())
    .sort(([, a], [, b]) => {
      if (b.totalSecuredMarks !== a.totalSecuredMarks) {
        return b.totalSecuredMarks - a.totalSecuredMarks;
      }
      const avgA = a.totalPollsAttempted > 0 ? a.totalTimeMs / a.totalPollsAttempted : Number.MAX_SAFE_INTEGER;
      const avgB = b.totalPollsAttempted > 0 ? b.totalTimeMs / b.totalPollsAttempted : Number.MAX_SAFE_INTEGER;
      return avgA - avgB;
    })
    .map(([studentId, stats], idx) => {
      const stu = studentMap.get(studentId);
      return {
        rank: idx + 1,
        studentId,
        studentName: stu?.name || 'Student',
        avatarUrl: stu?.avatarUrl || '',
        totalPollsAttempted: stats.totalPollsAttempted,
        correctAnswers: stats.correctAnswers,
        incorrectAnswers: stats.incorrectAnswers,
        totalSecuredMarks: stats.totalSecuredMarks,
        avgResponseTimeMs:
          stats.totalPollsAttempted > 0
            ? Math.round(stats.totalTimeMs / stats.totalPollsAttempted)
            : null,
      };
    });
}
