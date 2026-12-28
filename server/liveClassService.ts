import { store, uid } from './store.ts';
import { isAwsS3Configured, listAwsIvsS3Recordings } from './awsS3.ts';
import {
  buildOverallClassLeaderboard,
  buildPollLeaderboard,
  buildStudentPollLeaderboardView,
  pickAwsIvsAutoRecording,
} from '../src/utils/liveClassroom.ts';
import type {
  LiveClass,
  LiveClassAttendanceRecord,
  LiveClassChatMessage,
  LiveClassPoll,
  RecordedVideo,
} from '../src/shared/types.ts';

const HEARTBEAT_STALE_MS = 55_000;
const pendingIvsSyncClasses = new Set<string>();

/**
 * Closes any live poll whose server-side `closesAt` timestamp has elapsed.
 * Returns true if any poll changed state.
 */
export function sweepExpiredLivePolls(
  targetClassId?: string,
  broadcast?: (event: string, payload?: unknown) => void,
): boolean {
  const db = store.read();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let changed = false;

  for (const poll of db.liveClassPolls || []) {
    if (targetClassId && poll.liveClassId !== targetClassId) continue;
    if (poll.status !== 'live' || !poll.closesAt) continue;
    const closeMs = new Date(poll.closesAt).getTime();
    if (Number.isFinite(closeMs) && closeMs <= nowMs) {
      poll.status = 'closed';
      poll.closedAt = nowIso;
      poll.updatedAt = nowIso;
      changed = true;
      broadcast?.('live_class:poll', {
        classId: poll.liveClassId,
        pollId: poll.id,
        status: 'closed',
      });
    }
  }

  if (changed) store.save();
  return changed;
}

/**
 * Marks students who stopped sending heartbeats (e.g. closed tab abruptly or network dropped
 * without webhook firing yet) as offline/reconnecting so green live counts stay accurate.
 */
export function sweepStaleAttendanceHeartbeats(
  broadcast?: (event: string, payload?: unknown) => void,
): number {
  const db = store.read();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const changedClassIds = new Set<string>();
  let updated = 0;

  for (const rec of db.liveClassAttendance || []) {
    if (!rec.isCurrentlyLive) continue;
    const cls = (db.liveClasses || []).find((c) => c.id === rec.liveClassId);
    if (!cls || cls.liveStatus !== 'live') {
      rec.isCurrentlyLive = false;
      rec.status = 'left';
      rec.lastLeftAt = rec.lastLeftAt || nowIso;
      rec.updatedAt = nowIso;
      changedClassIds.add(rec.liveClassId);
      updated += 1;
      continue;
    }
    const lastSeen = new Date(rec.lastHeartbeatAt || rec.lastJoinedAt).getTime();
    if (Number.isFinite(lastSeen) && nowMs - lastSeen > HEARTBEAT_STALE_MS) {
      const joinedMs = new Date(rec.lastJoinedAt).getTime();
      const deltaSec = Number.isFinite(joinedMs)
        ? Math.max(0, Math.round((lastSeen - joinedMs) / 1000))
        : 0;
      rec.totalDurationSeconds = (rec.totalDurationSeconds || 0) + Math.min(deltaSec, 8 * 3600);
      rec.isCurrentlyLive = false;
      rec.status = 'left';
      rec.lastLeftAt = nowIso;
      rec.connectionEvents = [
        ...(rec.connectionEvents || []).slice(-49),
        { type: 'disconnect_grace', at: nowIso, source: 'client_heartbeat' },
      ];
      rec.updatedAt = nowIso;
      changedClassIds.add(rec.liveClassId);
      updated += 1;
    }
  }

  if (updated > 0) {
    store.save();
    for (const classId of changedClassIds) {
      broadcast?.('live_class:attendance', { classId });
    }
  }
  return updated;
}

export function markAllStudentsLeftOnClassEnd(classId: string): void {
  const db = store.read();
  const nowIso = new Date().toISOString();
  for (const rec of db.liveClassAttendance || []) {
    if (rec.liveClassId !== classId || !rec.isCurrentlyLive) continue;
    const joinedMs = new Date(rec.lastJoinedAt).getTime();
    const deltaSec = Number.isFinite(joinedMs)
      ? Math.max(0, Math.round((Date.now() - joinedMs) / 1000))
      : 0;
    rec.totalDurationSeconds = (rec.totalDurationSeconds || 0) + Math.min(deltaSec, 8 * 3600);
    rec.isCurrentlyLive = false;
    rec.status = 'left';
    rec.lastLeftAt = nowIso;
    rec.connectionEvents = [
      ...(rec.connectionEvents || []).slice(-49),
      { type: 'leave', at: nowIso, source: 'class_end' },
    ];
    rec.updatedAt = nowIso;
  }
}

export function recordStudentAttendanceJoin(classId: string, studentId: string): LiveClassAttendanceRecord {
  const db = store.read();
  const nowIso = new Date().toISOString();
  db.liveClassAttendance = db.liveClassAttendance || [];
  let rec = db.liveClassAttendance.find(
    (a) => a.liveClassId === classId && a.studentId === studentId,
  );
  if (!rec) {
    rec = {
      id: uid('att'),
      liveClassId: classId,
      studentId,
      status: 'present',
      isCurrentlyLive: true,
      firstJoinedAt: nowIso,
      lastJoinedAt: nowIso,
      lastHeartbeatAt: nowIso,
      reconnectCount: 0,
      totalDurationSeconds: 0,
      connectionEvents: [{ type: 'join', at: nowIso, source: 'token_issue' }],
      updatedAt: nowIso,
    };
    db.liveClassAttendance.push(rec);
  } else {
    const isReconnect = !rec.isCurrentlyLive;
    if (isReconnect) rec.reconnectCount = (rec.reconnectCount || 0) + 1;
    rec.status = 'present';
    rec.isCurrentlyLive = true;
    rec.lastJoinedAt = nowIso;
    rec.lastHeartbeatAt = nowIso;
    rec.connectionEvents = [
      ...(rec.connectionEvents || []).slice(-49),
      { type: isReconnect ? 'reconnect' : 'join', at: nowIso, source: 'token_issue' },
    ];
    rec.updatedAt = nowIso;
  }
  return rec;
}

export function computeLiveAttendanceSummary(classId: string, courseId: string): {
  liveCount: number;
  offlineCount: number;
  totalEnrolled: number;
  totalJoinedEver: number;
} {
  const db = store.read();
  const course = db.courses.find((c) => c.id === courseId);
  const nowMs = Date.now();
  const activeEnrolledIds = course?.isFree
    ? new Set(db.students.filter((s) => s.status === 'active').map((s) => s.id))
    : new Set(
        db.enrollments
          .filter(
            (e) =>
              e.courseId === courseId &&
              e.status === 'active' &&
              new Date(e.expiresAt).getTime() > nowMs,
          )
          .map((e) => e.studentId),
      );
  const records = (db.liveClassAttendance || []).filter((a) => a.liveClassId === classId);
  const liveCount = records.filter((a) => a.isCurrentlyLive).length;
  const totalEnrolled = Math.max(activeEnrolledIds.size, liveCount);
  return {
    liveCount,
    offlineCount: Math.max(0, totalEnrolled - liveCount),
    totalEnrolled,
    totalJoinedEver: records.length,
  };
}

export function enrichLiveClassSummary(cls: LiveClass, includeHostSecrets = false) {
  const db = store.read();
  const course = db.courses.find((c) => c.id === cls.courseId);
  const subject = db.subjects.find((s) => s.id === cls.subjectId);
  const chapter = db.chapters.find((c) => c.id === cls.chapterId);
  const teacher = cls.teacherId
    ? (db.teachers || []).find((t) => t.id === cls.teacherId)
    : undefined;
  const attendance = computeLiveAttendanceSummary(cls.id, cls.courseId);
  const recordings = (db.recordedVideos || []).filter((v) => v.liveClassId === cls.id);
  const pollsCount = (db.liveClassPolls || []).filter(
    (p) => p.liveClassId === cls.id && p.status !== 'voided',
  ).length;

  const {
    awsIvsChannelArn,
    awsIvsIngestEndpoint,
    awsIvsStreamKey,
    awsIvsPlaybackUrl,
    ...publicBase
  } = cls;

  return {
    ...publicBase,
    streamProvider: 'aws_ivs' as const,
    ...(includeHostSecrets
      ? {
          awsIvsChannelArn,
          awsIvsIngestEndpoint,
          awsIvsStreamKey,
          awsIvsPlaybackUrl,
        }
      : {
          hasAwsIvsChannel: Boolean(awsIvsChannelArn),
        }),
    courseName: course?.name || '',
    subjectName: subject?.name || '',
    chapterName: chapter?.name || '',
    hostName: teacher?.fullName || cls.createdByName || 'Instructor',
    attendance,
    recordingsCount: recordings.length,
    hasPrimaryRecording: recordings.some((r) => r.isPrimary),
    pollsCount,
  };
}

export function buildStudentsMap() {
  const map = new Map<string, { name: string; avatarUrl: string }>();
  for (const s of store.read().students) {
    map.set(s.id, { name: s.name || 'Student', avatarUrl: s.avatarUrl || '' });
  }
  return map;
}

export function serializePollForHost(poll: LiveClassPoll) {
  const db = store.read();
  const responses = (db.liveClassPollResponses || []).filter((r) => r.pollId === poll.id);
  const studentsMap = buildStudentsMap();
  const fullBoard = buildPollLeaderboard(responses, studentsMap);
  const counts = [0, 0, 0, 0];
  let correctCount = 0;
  for (const r of responses) {
    if (r.selectedOptionIndex >= 0 && r.selectedOptionIndex <= 3) {
      counts[r.selectedOptionIndex] += 1;
    }
    if (r.isCorrect) correctCount += 1;
  }
  return {
    ...poll,
    responseCount: responses.length,
    correctCount,
    incorrectCount: responses.length - correctCount,
    optionCounts: counts,
    leaderboard: fullBoard,
  };
}

export function serializePollForStudent(poll: LiveClassPoll, studentId: string) {
  const db = store.read();
  const responses = (db.liveClassPollResponses || []).filter((r) => r.pollId === poll.id);
  const myResponse = responses.find((r) => r.studentId === studentId) || null;
  const studentsMap = buildStudentsMap();
  const revealAnswer = poll.status === 'closed';
  const fullBoard = revealAnswer ? buildPollLeaderboard(responses, studentsMap) : [];

  return {
    id: poll.id,
    liveClassId: poll.liveClassId,
    questionText: poll.questionText,
    optionA: poll.optionA,
    optionB: poll.optionB,
    optionC: poll.optionC,
    optionD: poll.optionD,
    // Strictly NEVER expose the correct answer before the poll closes!
    correctOptionIndex: revealAnswer ? poll.correctOptionIndex : undefined,
    positiveMarks: poll.positiveMarks,
    negativeMarks: poll.negativeMarks,
    timerSeconds: poll.timerSeconds,
    status: poll.status,
    publishedAt: poll.publishedAt,
    closesAt: poll.closesAt,
    closedAt: poll.closedAt,
    myResponse: myResponse
      ? {
          selectedOptionIndex: myResponse.selectedOptionIndex,
          submittedAt: myResponse.submittedAt,
          // Reveal correctness/marks/response time only after poll closes
          isCorrect: revealAnswer ? myResponse.isCorrect : undefined,
          marksAwarded: revealAnswer ? myResponse.marksAwarded : undefined,
          responseTimeMs: revealAnswer && myResponse.isCorrect ? myResponse.responseTimeMs : null,
        }
      : null,
    leaderboardView: revealAnswer
      ? buildStudentPollLeaderboardView(fullBoard, studentId)
      : null,
  };
}

export function getOverallClassLeaderboardPayload(classId: string) {
  const db = store.read();
  const polls = (db.liveClassPolls || []).filter((p) => p.liveClassId === classId);
  const responses = (db.liveClassPollResponses || []).filter((r) => r.liveClassId === classId);
  return {
    classId,
    countedPolls: polls.filter((p) => p.status === 'closed').length,
    leaderboard: buildOverallClassLeaderboard(polls, responses, buildStudentsMap()),
  };
}

export function getVisibleChatMessages(classId: string, includeDeleted: boolean): LiveClassChatMessage[] {
  return (store.read().liveClassChatMessages || [])
    .filter((m) => m.liveClassId === classId && (includeDeleted || !m.isDeleted))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-250);
}

export function sanitizeRecordingForStudent(v: RecordedVideo) {
  return {
    id: v.id,
    liveClassId: v.liveClassId || null,
    courseId: v.courseId,
    subjectId: v.subjectId,
    chapterId: v.chapterId,
    title: v.title,
    thumbnailUrl: v.thumbnailUrl,
    videoProvider: v.videoProvider,
    classStartedAt: v.classStartedAt,
    classEndedAt: v.classEndedAt || '',
    isPrimary: v.isPrimary,
  };
}

/**
 * Automatically checks AWS S3 for an AWS IVS recording of an ended live class
 * and links it as a published RecordedVideo inside the class's chapter.
 */
export async function syncAwsIvsAutoRecordingForClass(
  classId: string,
  broadcast?: (event: string, payload?: unknown) => void,
): Promise<RecordedVideo | null> {
  if (!isAwsS3Configured() || pendingIvsSyncClasses.has(classId)) return null;
  const db = store.read();
  const cls = (db.liveClasses || []).find((c) => c.id === classId);
  if (!cls || cls.liveStatus !== 'ended' || !cls.awsIvsChannelArn) return null;

  db.recordedVideos = db.recordedVideos || [];
  const existingAuto = db.recordedVideos.find(
    (v) => v.liveClassId === cls.id && v.videoProvider === 'aws_ivs' && Boolean(v.s3Key),
  );
  if (existingAuto) return existingAuto;

  pendingIvsSyncClasses.add(classId);
  try {
    const listed = await listAwsIvsS3Recordings(cls.awsIvsChannelArn);
    if (!listed.ok || listed.videos.length === 0) return null;

    const claimedKeys = new Set(
      db.recordedVideos
        .filter((v) => v.s3Key && v.videoProvider === 'aws_ivs')
        .map((v) => String(v.s3Key)),
    );
    const chosen = pickAwsIvsAutoRecording(listed.videos, cls.startedAt || cls.scheduledAt, claimedKeys);
    if (!chosen) return null;

    const hasPrimary = db.recordedVideos.some((v) => v.liveClassId === cls.id && v.isPrimary);
    const nowIso = new Date().toISOString();
    const rec: RecordedVideo = {
      id: uid('rec'),
      liveClassId: cls.id,
      courseId: cls.courseId,
      subjectId: cls.subjectId,
      chapterId: cls.chapterId,
      title: cls.title,
      thumbnailUrl: cls.thumbnailUrl || '',
      videoProvider: 'aws_ivs',
      videoUrl: '',
      s3Key: chosen.s3Key,
      ivsRecordingPrefix: chosen.s3Key.slice(0, chosen.s3Key.lastIndexOf('/') + 1),
      classStartedAt: cls.startedAt || cls.scheduledAt || nowIso,
      classEndedAt: cls.endedAt || nowIso,
      isPublished: true,
      isPrimary: !hasPrimary,
      allowDuplicateOverride: false,
      createdByRole: cls.endedByRole || cls.createdByRole,
      createdById: cls.endedById || cls.createdById,
      createdByName: cls.createdByName || 'Instructor',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.recordedVideos.unshift(rec);
    store.addAudit(
      cls.createdByName || 'System',
      'Live Stream Auto-Recorded to AWS S3',
      'recorded_video',
      rec.id,
      `Automatically linked AWS IVS recording in S3 for "${cls.title}"`,
    );
    await store.saveNow();
    broadcast?.('recording:updated', {
      classId: cls.id,
      courseId: cls.courseId,
      recordingId: rec.id,
      autoSynced: true,
    });
    return rec;
  } catch (err) {
    console.warn(
      '[AWS IVS Auto Recording Sync] Non-fatal error:',
      err instanceof Error ? err.message : err,
    );
    return null;
  } finally {
    pendingIvsSyncClasses.delete(classId);
  }
}

/**
 * AWS IVS finishes flushing `master.m3u8` and final segments to S3 a few seconds after stream stop.
 * Schedules short-lived non-blocking checks so live classes appear automatically in Recorded Videos.
 */
export function scheduleAwsIvsAutoRecordingSync(
  classId: string,
  broadcast?: (event: string, payload?: unknown) => void,
): void {
  if (!isAwsS3Configured()) return;
  const delaysMs = [2000, 10_000, 28_000, 60_000];
  for (const delay of delaysMs) {
    const timer = setTimeout(() => {
      const db = store.read();
      const alreadySynced = (db.recordedVideos || []).some(
        (v) => v.liveClassId === classId && v.videoProvider === 'aws_ivs' && Boolean(v.s3Key),
      );
      if (alreadySynced) return;
      void syncAwsIvsAutoRecordingForClass(classId, broadcast);
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
  }
}
