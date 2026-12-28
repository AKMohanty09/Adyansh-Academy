import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOverallClassLeaderboard,
  buildPollLeaderboard,
  buildS3ObjectKey,
  buildStudentPollLeaderboardView,
  canActorStartLiveClass,
  computePollScore,
  extractAwsIvsChannelIdFromArn,
  formatClassDateAndTime,
  formatRecordedVideoMeta,
  formatResponseTime,
  isAwsIvsPlaybackUrl,
  parseRecordedVideoInput,
  pickAwsIvsAutoRecording,
  sanitizeS3ObjectKey,
} from './liveClassroom';
import type { LiveClassPoll, LiveClassPollResponse } from '../shared/types';

test('parseRecordedVideoInput classifies YouTube, Vimeo, Bunny, AWS IVS, MP4/HLS, and rejects private hosts', () => {
  const yt = parseRecordedVideoInput('https://youtu.be/dQw4w9WgXcQ');
  assert.ok(yt);
  assert.equal(yt.provider, 'youtube');
  assert.equal(yt.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&modestbranding=1');
  assert.equal(yt.isDirectVideo, false);

  const ytWatch = parseRecordedVideoInput('https://www.youtube.com/watch?v=abcDEF12345');
  assert.ok(ytWatch);
  assert.equal(ytWatch.provider, 'youtube');

  const vimeo = parseRecordedVideoInput('https://vimeo.com/123456789');
  assert.ok(vimeo);
  assert.equal(vimeo.provider, 'vimeo');
  assert.match(vimeo.embedUrl, /player\.vimeo\.com\/video\/123456789/);

  const bunny = parseRecordedVideoInput('https://iframe.mediadelivery.net/embed/12345/abcd-efgh');
  assert.ok(bunny);
  assert.equal(bunny.provider, 'bunny');

  const ivs = parseRecordedVideoInput(
    'https://abc123def456.playback.live-video.net/api/video/v1/ap-south-1.123456789012.channel.ChAnNeL123.m3u8',
  );
  assert.ok(ivs);
  assert.equal(ivs.provider, 'aws_ivs');
  assert.equal(ivs.isDirectVideo, true);
  assert.equal(ivs.isHls, true);

  const hls = parseRecordedVideoInput('https://cdn.example.com/lectures/class-1/index.m3u8');
  assert.ok(hls);
  assert.equal(hls.provider, 'direct_hls');
  assert.equal(hls.isDirectVideo, true);
  assert.equal(hls.isHls, true);

  const mp4 = parseRecordedVideoInput('https://cdn.example.com/lectures/class-1.mp4');
  assert.ok(mp4);
  assert.equal(mp4.provider, 'direct_mp4');
  assert.equal(mp4.isDirectVideo, true);

  assert.equal(parseRecordedVideoInput('http://cdn.example.com/video.mp4'), null);
  assert.equal(parseRecordedVideoInput('https://localhost/video.mp4'), null);
  assert.equal(parseRecordedVideoInput('https://127.0.0.1/video.mp4'), null);
  assert.equal(parseRecordedVideoInput('https://192.168.1.10/video.mp4'), null);
  assert.equal(parseRecordedVideoInput('https://169.254.169.254/latest/meta-data'), null);
});

test('computePollScore awards positive marks for correct answers and deducts negative marks for incorrect', () => {
  assert.deepEqual(computePollScore(1, 1, 2, 0.5), { isCorrect: true, marksAwarded: 2 });
  assert.deepEqual(computePollScore(0, 1, 2, 0.5), { isCorrect: false, marksAwarded: -0.5 });
  assert.deepEqual(computePollScore(2, 2, 1.5, 0), { isCorrect: true, marksAwarded: 1.5 });
  assert.deepEqual(computePollScore(0, 2, 1.5, 0), { isCorrect: false, marksAwarded: -0 });
});

test('buildPollLeaderboard breaks ties by faster responseTimeMs and shares identical rank', () => {
  const students = new Map([
    ['s1', { name: 'Aarav', avatarUrl: '' }],
    ['s2', { name: 'Bhavna', avatarUrl: '' }],
    ['s3', { name: 'Chirag', avatarUrl: '' }],
    ['s4', { name: 'Diya', avatarUrl: '' }],
    ['s5', { name: 'Eshan', avatarUrl: '' }],
  ]);

  const responses: LiveClassPollResponse[] = [
    { id: 'r1', pollId: 'p1', liveClassId: 'c1', studentId: 's1', selectedOptionIndex: 0, isCorrect: true, marksAwarded: 2, responseTimeMs: 4200, submittedAt: '2026-01-01T10:00:04.200Z' },
    { id: 'r2', pollId: 'p1', liveClassId: 'c1', studentId: 's2', selectedOptionIndex: 0, isCorrect: true, marksAwarded: 2, responseTimeMs: 2100, submittedAt: '2026-01-01T10:00:02.100Z' },
    { id: 'r3', pollId: 'p1', liveClassId: 'c1', studentId: 's3', selectedOptionIndex: 0, isCorrect: true, marksAwarded: 2, responseTimeMs: 2100, submittedAt: '2026-01-01T10:00:02.150Z' },
    { id: 'r4', pollId: 'p1', liveClassId: 'c1', studentId: 's4', selectedOptionIndex: 1, isCorrect: false, marksAwarded: -0.5, responseTimeMs: 1800, submittedAt: '2026-01-01T10:00:01.800Z' },
    { id: 'r5', pollId: 'p1', liveClassId: 'c1', studentId: 's5', selectedOptionIndex: 0, isCorrect: true, marksAwarded: 2, responseTimeMs: 6000, submittedAt: '2026-01-01T10:00:06.000Z' },
  ];

  const board = buildPollLeaderboard(responses, students);
  assert.deepEqual(
    board.map((r) => ({ id: r.studentId, rank: r.rank, ms: r.responseTimeMs })),
    [
      { id: 's2', rank: 1, ms: 2100 },
      { id: 's3', rank: 1, ms: 2100 },
      { id: 's1', rank: 3, ms: 4200 },
      { id: 's5', rank: 4, ms: 6000 },
      { id: 's4', rank: 5, ms: 1800 },
    ],
  );

  // Student projection for correct non-top-3 student includes own rank & own time
  const viewS5 = buildStudentPollLeaderboardView(board, 's5');
  assert.equal(viewS5.topThree.length, 3);
  assert.equal(viewS5.myResult.rank, 4);
  assert.equal(viewS5.myResult.responseTimeMs, 6000);
  assert.equal(viewS5.myResult.isCorrect, true);

  // Student projection for incorrect student hides own response time
  const viewS4 = buildStudentPollLeaderboardView(board, 's4');
  assert.equal(viewS4.myResult.rank, 5);
  assert.equal(viewS4.myResult.isCorrect, false);
  assert.equal(viewS4.myResult.responseTimeMs, null);
});

test('buildOverallClassLeaderboard excludes voided, draft, and live polls', () => {
  const students = new Map([
    ['s1', { name: 'Aarav', avatarUrl: '' }],
    ['s2', { name: 'Bhavna', avatarUrl: '' }],
  ]);
  const polls: LiveClassPoll[] = [
    {
      id: 'p_closed_1', liveClassId: 'c1', questionText: 'Q1', optionA: 'A', optionB: 'B', optionC: 'C', optionD: 'D',
      correctOptionIndex: 0, positiveMarks: 2, negativeMarks: 0.5, timerSeconds: 30, status: 'closed',
      createdByRole: 'admin', createdById: 'a1', createdByName: 'Admin', createdAt: '2026-01-01T10:00:00Z', updatedAt: '2026-01-01T10:00:00Z',
    },
    {
      id: 'p_voided', liveClassId: 'c1', questionText: 'Q2', optionA: 'A', optionB: 'B', optionC: 'C', optionD: 'D',
      correctOptionIndex: 1, positiveMarks: 10, negativeMarks: 5, timerSeconds: 30, status: 'voided',
      createdByRole: 'admin', createdById: 'a1', createdByName: 'Admin', createdAt: '2026-01-01T10:01:00Z', updatedAt: '2026-01-01T10:01:00Z',
    },
    {
      id: 'p_live', liveClassId: 'c1', questionText: 'Q3', optionA: 'A', optionB: 'B', optionC: 'C', optionD: 'D',
      correctOptionIndex: 2, positiveMarks: 5, negativeMarks: 0, timerSeconds: 30, status: 'live',
      createdByRole: 'admin', createdById: 'a1', createdByName: 'Admin', createdAt: '2026-01-01T10:02:00Z', updatedAt: '2026-01-01T10:02:00Z',
    },
  ];
  const responses: LiveClassPollResponse[] = [
    { id: 'r1', pollId: 'p_closed_1', liveClassId: 'c1', studentId: 's1', selectedOptionIndex: 0, isCorrect: true, marksAwarded: 2, responseTimeMs: 3000, submittedAt: '2026-01-01T10:00:03Z' },
    { id: 'r2', pollId: 'p_closed_1', liveClassId: 'c1', studentId: 's2', selectedOptionIndex: 1, isCorrect: false, marksAwarded: -0.5, responseTimeMs: 1500, submittedAt: '2026-01-01T10:00:01Z' },
    { id: 'r3', pollId: 'p_voided', liveClassId: 'c1', studentId: 's2', selectedOptionIndex: 1, isCorrect: true, marksAwarded: 10, responseTimeMs: 1000, submittedAt: '2026-01-01T10:01:01Z' },
    { id: 'r4', pollId: 'p_live', liveClassId: 'c1', studentId: 's2', selectedOptionIndex: 2, isCorrect: true, marksAwarded: 5, responseTimeMs: 1000, submittedAt: '2026-01-01T10:02:01Z' },
  ];

  const overall = buildOverallClassLeaderboard(polls, responses, students);
  assert.equal(overall.length, 2);
  assert.equal(overall[0].studentId, 's1');
  assert.equal(overall[0].totalSecuredMarks, 2);
  assert.equal(overall[0].totalPollsAttempted, 1);
  assert.equal(overall[1].studentId, 's2');
  assert.equal(overall[1].totalSecuredMarks, -0.5);
  assert.equal(overall[1].totalPollsAttempted, 1);
});

test('canActorStartLiveClass enforces creator, admin, and explicit delegation rules', () => {
  const adminScheduled = {
    createdByRole: 'admin' as const,
    createdById: 'a1',
    teacherId: '',
    allowOtherTeachersStart: false,
    liveStatus: 'scheduled' as const,
  };
  const teacherScheduled = {
    createdByRole: 'teacher' as const,
    createdById: 't1',
    teacherId: 't1',
    allowOtherTeachersStart: false,
    liveStatus: 'scheduled' as const,
  };
  const teacherLive = { ...teacherScheduled, liveStatus: 'live' as const };
  const teacherEnded = { ...teacherScheduled, liveStatus: 'ended' as const };
  const delegated = { ...teacherScheduled, allowOtherTeachersStart: true };

  assert.equal(canActorStartLiveClass(adminScheduled, { role: 'admin', id: 'a1' }), true);
  assert.equal(canActorStartLiveClass(teacherScheduled, { role: 'teacher', id: 't1', ownsCourse: true }), true);
  assert.equal(canActorStartLiveClass(teacherScheduled, { role: 'teacher', id: 't2', ownsCourse: true }), false);
  assert.equal(canActorStartLiveClass(teacherScheduled, { role: 'admin', id: 'a1' }), false);
  assert.equal(canActorStartLiveClass(teacherLive, { role: 'admin', id: 'a1' }), true);
  assert.equal(canActorStartLiveClass(teacherEnded, { role: 'teacher', id: 't1', ownsCourse: true }), false);
  assert.equal(canActorStartLiveClass(delegated, { role: 'teacher', id: 't2', ownsCourse: true }), true);
  assert.equal(canActorStartLiveClass(delegated, { role: 'teacher', id: 't2', ownsCourse: false }), false);
});

test('formatResponseTime and formatClassDateAndTime format cleanly', () => {
  assert.equal(formatResponseTime(null), '—');
  assert.equal(formatResponseTime(450), '450 ms');
  assert.equal(formatResponseTime(2345), '2.35 s');

  const dt = formatClassDateAndTime('2026-06-15T12:30:00.000Z', '2026-06-15T14:00:00.000Z');
  assert.match(dt.dateLabel, /2026/);
  assert.match(dt.timeLabel, /–/);
});

test('sanitizeS3ObjectKey & buildS3ObjectKey enforce pdfs/, videos/, media/, and ivs/ prefix confinement', () => {
  const key = buildS3ObjectKey({
    folder: 'pdfs',
    courseId: 'course-1',
    chapterId: 'chap-2',
    id: 'mat-99',
    filename: 'Polity Notes (Final).pdf',
  });
  assert.equal(key.startsWith('pdfs/course-1/chap-2/mat-99-'), true);
  assert.equal(sanitizeS3ObjectKey(key, 'pdfs'), key);
  assert.equal(sanitizeS3ObjectKey(`/${key}`, 'pdfs'), key);
  assert.equal(sanitizeS3ObjectKey(key, 'videos'), null);
  assert.equal(sanitizeS3ObjectKey('ivs/v1/123456789012/ChAnNeL123/2026/12/27/1234/media/hls/master.m3u8', 'ivs'), 'ivs/v1/123456789012/ChAnNeL123/2026/12/27/1234/media/hls/master.m3u8');
  assert.equal(sanitizeS3ObjectKey('pdfs/course-1/../secret.pdf', 'pdfs'), null);
  assert.equal(sanitizeS3ObjectKey('pdfs\\course-1\\doc.pdf', 'pdfs'), null);
  assert.equal(sanitizeS3ObjectKey('other/course-1/chap-1/doc.pdf'), null);
  assert.equal(sanitizeS3ObjectKey('pdfs/onlytwo'), null);
  assert.equal(sanitizeS3ObjectKey(`pdfs/c/ch/${'a'.repeat(450)}.pdf`, 'pdfs'), null);
});

test('extractAwsIvsChannelIdFromArn and isAwsIvsPlaybackUrl validate AWS IVS ARNs & URLs strictly', () => {
  assert.equal(
    extractAwsIvsChannelIdFromArn('arn:aws:ivs:ap-south-1:123456789012:channel/AbCdEf123456'),
    'AbCdEf123456',
  );
  assert.equal(extractAwsIvsChannelIdFromArn('invalid-arn'), null);
  assert.equal(
    isAwsIvsPlaybackUrl('https://1a2b3c4d5e6f.ap-south-1.playback.live-video.net/api/video/v1/playlist.m3u8'),
    true,
  );
  assert.equal(
    isAwsIvsPlaybackUrl('https://evil.example.com/playback.live-video.net/playlist.m3u8'),
    false,
  );
});

test('formatRecordedVideoMeta distinguishes live recordings from standalone direct videos', () => {
  const liveMeta = formatRecordedVideoMeta({
    liveClassId: 'live_1',
    classStartedAt: '2026-06-15T12:30:00.000Z',
    classEndedAt: '2026-06-15T14:00:00.000Z',
  });
  assert.equal(liveMeta.isLiveRecording, true);
  assert.equal(liveMeta.badgeLabel, 'Live Class Recording');
  assert.match(liveMeta.timeLabel, /–/);

  const directMeta = formatRecordedVideoMeta({
    liveClassId: null,
    classStartedAt: '2026-06-15T12:30:00.000Z',
  });
  assert.equal(directMeta.isLiveRecording, false);
  assert.equal(directMeta.badgeLabel, 'Recorded Video');
  assert.equal(directMeta.timeLabel, '');
  assert.match(directMeta.dateLabel, /2026/);
});

test('pickAwsIvsAutoRecording matches unclaimed S3 playlists created during or after class start', () => {
  const items = [
    { s3Key: 'ivs/v1/acc/ch1/2026/06/14/old/media/hls/master.m3u8', lastModified: '2026-06-14T10:00:00.000Z' },
    { s3Key: 'ivs/v1/acc/ch1/2026/06/15/live/media/hls/master.m3u8', lastModified: '2026-06-15T12:45:00.000Z' },
    { s3Key: 'ivs/v1/acc/ch1/2026/06/15/newer/media/hls/master.m3u8', lastModified: '2026-06-15T13:30:00.000Z' },
  ];
  const claimed = new Set(['ivs/v1/acc/ch1/2026/06/15/newer/media/hls/master.m3u8']);
  const picked = pickAwsIvsAutoRecording(items, '2026-06-15T12:30:00.000Z', claimed);
  assert.equal(picked?.s3Key, 'ivs/v1/acc/ch1/2026/06/15/live/media/hls/master.m3u8');
});
