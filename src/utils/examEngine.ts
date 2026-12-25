import type {
  DifficultyLevel,
  LeaderboardEntry,
  McqLeaderboardEntry,
  PracticeAnswerRecord,
  ScoredResult,
  TopicBreakdownItem,
} from '../shared/types';

export interface ScoreableQuestion {
  id: string;
  correctOptionIndex: number;
  topicTag: string;
}

/**
 * Pure server-side timer computation.
 * Enforces that late joiners receive only the remaining time until the official deadline
 * (or session duration if started earlier in rolling tests), never exceeding the official close.
 */
export function computeRemainingSeconds(params: {
  officialStartMs: number;
  officialEndMs: number;
  durationMinutes: number;
  nowMs: number;
}): { phase: 'before_start' | 'live' | 'ended'; remainingSeconds: number; startsInSeconds: number; deadlineMs: number } {
  const { officialStartMs, officialEndMs, durationMinutes, nowMs } = params;
  const maxDeadlineMs = Math.min(officialEndMs, officialStartMs + durationMinutes * 60_000);

  if (nowMs < officialStartMs) {
    return {
      phase: 'before_start',
      remainingSeconds: Math.max(0, Math.round((maxDeadlineMs - officialStartMs) / 1000)),
      startsInSeconds: Math.max(0, Math.ceil((officialStartMs - nowMs) / 1000)),
      deadlineMs: maxDeadlineMs,
    };
  }

  if (nowMs >= maxDeadlineMs) {
    return {
      phase: 'ended',
      remainingSeconds: 0,
      startsInSeconds: 0,
      deadlineMs: maxDeadlineMs,
    };
  }

  return {
    phase: 'live',
    remainingSeconds: Math.max(0, Math.floor((maxDeadlineMs - nowMs) / 1000)),
    startsInSeconds: 0,
    deadlineMs: maxDeadlineMs,
  };
}

/**
 * Pure MCQ scoring engine with positive marks, negative marking, accuracy, percentage,
 * and topic-wise performance breakdown.
 */
export function scoreAttempt(params: {
  questions: ScoreableQuestion[];
  answers: Record<string, number | null | undefined>;
  marksPerCorrect: number;
  negativeMarking: number;
  timeTakenSeconds: number;
}): ScoredResult {
  const { questions, answers, marksPerCorrect, negativeMarking, timeTakenSeconds } = params;
  const topicMap = new Map<string, { total: number; correct: number; incorrect: number; unattempted: number }>();

  let correct = 0;
  let incorrect = 0;
  let unattempted = 0;

  for (const q of questions) {
    const topic = q.topicTag || 'General';
    const entry = topicMap.get(topic) ?? { total: 0, correct: 0, incorrect: 0, unattempted: 0 };
    entry.total += 1;

    const selected = answers[q.id];
    if (selected === null || selected === undefined) {
      unattempted += 1;
      entry.unattempted += 1;
    } else if (selected === q.correctOptionIndex) {
      correct += 1;
      entry.correct += 1;
    } else {
      incorrect += 1;
      entry.incorrect += 1;
    }
    topicMap.set(topic, entry);
  }

  const totalQuestions = questions.length;
  const attempted = correct + incorrect;
  const marksObtained = round2(correct * marksPerCorrect);
  const negativeMarks = round2(incorrect * negativeMarking);
  const finalScore = round2(marksObtained - negativeMarks);
  const maxMarks = round2(totalQuestions * marksPerCorrect);
  const percentage = maxMarks > 0 ? round2(Math.max(0, (finalScore / maxMarks) * 100)) : 0;
  const accuracy = attempted > 0 ? round2((correct / attempted) * 100) : 0;

  const topicBreakdown: TopicBreakdownItem[] = Array.from(topicMap.entries())
    .map(([topic, stats]) => {
      const topicAttempted = stats.correct + stats.incorrect;
      return {
        topic,
        total: stats.total,
        correct: stats.correct,
        incorrect: stats.incorrect,
        unattempted: stats.unattempted,
        accuracy: topicAttempted > 0 ? round2((stats.correct / topicAttempted) * 100) : 0,
      };
    })
    .sort((a, b) => a.topic.localeCompare(b.topic));

  return {
    totalQuestions,
    attempted,
    correct,
    incorrect,
    unattempted,
    marksObtained,
    negativeMarks,
    finalScore,
    maxMarks,
    percentage,
    accuracy,
    timeTakenSeconds: Math.max(0, Math.round(timeTakenSeconds)),
    topicBreakdown,
  };
}

/**
 * Deterministic leaderboard ranking with configurable tie-breaking rules.
 */
export function rankResults(
  entries: Array<Omit<LeaderboardEntry, 'rank'>>,
  tieBreaker: 'time_taken' | 'correct_count' = 'time_taken',
): LeaderboardEntry[] {
  const sorted = [...entries].sort((a, b) => {
    if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
    if (tieBreaker === 'time_taken') {
      if (a.timeTakenSeconds !== b.timeTakenSeconds) return a.timeTakenSeconds - b.timeTakenSeconds;
      if (b.correct !== a.correct) return b.correct - a.correct;
    } else {
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (a.timeTakenSeconds !== b.timeTakenSeconds) return a.timeTakenSeconds - b.timeTakenSeconds;
    }
    return a.displayName.localeCompare(b.displayName);
  });

  return sorted.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export function round1(n: number): number {
  return Math.round((n + Number.EPSILON) * 10) / 10;
}

/**
 * Computes average time (in seconds) spent answering attempted questions only,
 * strictly excluding unanswered questions.
 */
export function computeAverageResponseTimeSeconds(params: {
  startedAt: string;
  submittedAt?: string;
  timeTakenSeconds: number;
  attemptedCount: number;
  answers: Record<string, PracticeAnswerRecord>;
}): number | null {
  const { startedAt, submittedAt, timeTakenSeconds, attemptedCount, answers } = params;
  const attemptedRecords = Object.values(answers).filter(
    (a) => a.selectedIndex !== null && a.selectedIndex !== undefined,
  );
  const count = attemptedRecords.length > 0 ? attemptedRecords.length : attemptedCount;
  if (count <= 0) return null;

  // 1. Prefer explicit per-question dwell timers when all attempted questions report them
  const explicitTimes = attemptedRecords
    .map((a) => a.responseTimeSeconds)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  if (explicitTimes.length === attemptedRecords.length && explicitTimes.length > 0) {
    const sum = explicitTimes.reduce((acc, v) => acc + v, 0);
    return round1(sum / explicitTimes.length);
  }

  // 2. Otherwise measure elapsed time from start to the final attempted answer timestamp
  const startMs = new Date(startedAt).getTime();
  const endMs = submittedAt ? new Date(submittedAt).getTime() : startMs + Math.max(0, timeTakenSeconds) * 1000;
  if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
    const answerTimes = attemptedRecords
      .map((a) => new Date(a.updatedAt).getTime())
      .filter((ts) => Number.isFinite(ts) && ts >= startMs && ts <= Math.max(endMs, startMs))
      .sort((a, b) => a - b);
    if (answerTimes.length > 0) {
      const spanSec = (answerTimes[answerTimes.length - 1] - startMs) / 1000;
      if (spanSec > 0) {
        return round1(spanSec / count);
      }
    }
  }

  // 3. Fallback to total duration distributed across attempted questions only
  if (timeTakenSeconds > 0) {
    return round1(timeTakenSeconds / count);
  }
  return 0;
}

/**
 * Unified MCQ Set Leaderboard ranking:
 * 1. Higher secured marks
 * 2. Higher accuracy (%) when marks are equal
 * 3. Lower average response time (s) when marks and accuracy are equal
 */
export function rankMcqLeaderboard(
  entries: Array<Omit<McqLeaderboardEntry, 'rank'>>,
): McqLeaderboardEntry[] {
  const sorted = [...entries].sort((a, b) => {
    if (b.securedMarks !== a.securedMarks) return b.securedMarks - a.securedMarks;
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    const aAvg = a.avgResponseTimeSeconds ?? Number.POSITIVE_INFINITY;
    const bAvg = b.avgResponseTimeSeconds ?? Number.POSITIVE_INFINITY;
    if (aAvg !== bAvg) return aAvg - bAvg;
    if (a.timeTakenSeconds !== b.timeTakenSeconds) return a.timeTakenSeconds - b.timeTakenSeconds;
    const timeCmp = a.submittedAt.localeCompare(b.submittedAt);
    if (timeCmp !== 0) return timeCmp;
    return a.displayName.localeCompare(b.displayName);
  });

  return sorted.map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

export function formatLeaderboardShareText(params: {
  brandName?: string;
  mcqSetTitle: string;
  studentName: string;
  rank: number;
  securedMarks: number;
  totalMarks: number;
  accuracy: number;
}): string {
  const headerBrand =
    params.brandName && params.brandName.trim() && params.brandName.trim().toLowerCase() !== 'examsphere'
      ? params.brandName.trim().toUpperCase()
      : 'ADYANSH';
  return [
    `${headerBrand} – MCQ LEADERBOARD`,
    '',
    `MCQ Set: ${params.mcqSetTitle}`,
    `Student: ${params.studentName}`,
    `My Rank: #${params.rank}`,
    `Secured Marks: ${params.securedMarks} / ${params.totalMarks} Marks`,
    `Accuracy: ${params.accuracy}%`,
  ].join('\n');
}

export interface ParsedCsvRow {
  rowNumber: number;
  questionText: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  explanation: string;
  difficulty: DifficultyLevel;
  topicTag: string;
  errors: string[];
  isDuplicate: boolean;
}

/**
 * Parse RFC-4180 style CSV text safely for bulk MCQ imports with validation & duplicate detection.
 */
export function parseCsvQuestions(
  csvText: string,
  existingQuestionTexts: string[] = [],
): { headers: string[]; rows: ParsedCsvRow[]; validCount: number; errorCount: number } {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) {
    return { headers: [], rows: [], validCount: 0, errorCount: 0 };
  }

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const existingSet = new Set(existingQuestionTexts.map((t) => normalizeText(t)));
  const seenInBatch = new Set<string>();

  const findCol = (aliases: string[], fallback: number): number => {
    const idx = headers.findIndex((h) => aliases.some((a) => h.includes(a)));
    return idx >= 0 ? idx : fallback;
  };

  const qIdx = findCol(['question', 'prompt', 'stem'], 0);
  const aIdx = findCol(['option_a', 'option a', 'opt_a', 'a'], 1);
  const bIdx = findCol(['option_b', 'option b', 'opt_b', 'b'], 2);
  const cIdx = findCol(['option_c', 'option c', 'opt_c', 'c'], 3);
  const dIdx = findCol(['option_d', 'option d', 'opt_d', 'd'], 4);
  const ansIdx = findCol(['correct', 'answer', 'key'], 5);
  const expIdx = findCol(['explanation', 'solution', 'rationale'], 6);
  const diffIdx = findCol(['difficulty', 'level'], 7);
  const topicIdx = findCol(['topic', 'tag'], 8);

  const rows: ParsedCsvRow[] = [];

  for (let i = 1; i < matrix.length; i++) {
    const raw = matrix[i];
    if (raw.every((cell) => cell.trim() === '')) continue;

    const errors: string[] = [];
    const questionText = (raw[qIdx] ?? '').trim();
    const optA = (raw[aIdx] ?? '').trim();
    const optB = (raw[bIdx] ?? '').trim();
    const optC = (raw[cIdx] ?? '').trim();
    const optD = (raw[dIdx] ?? '').trim();
    const rawAns = (raw[ansIdx] ?? '').trim().toUpperCase();
    const explanation = (raw[expIdx] ?? '').trim();
    const rawDiff = (raw[diffIdx] ?? 'medium').trim().toLowerCase();
    const topicTag = (raw[topicIdx] ?? 'General').trim() || 'General';

    if (!questionText) errors.push('Missing question text');
    if (!optA || !optB || !optC || !optD) errors.push('All 4 options are required');

    let correctOptionIndex = -1;
    if (['A', '0', '1'].includes(rawAns)) correctOptionIndex = rawAns === '1' ? 0 : rawAns === '0' ? 0 : 0;
    if (rawAns === 'B' || rawAns === '2') correctOptionIndex = 1;
    if (rawAns === 'C' || rawAns === '3') correctOptionIndex = 2;
    if (rawAns === 'D' || rawAns === '4') correctOptionIndex = 3;
    if (correctOptionIndex === -1) errors.push('Correct answer must be A, B, C, or D (or 1-4)');

    const difficulty: DifficultyLevel =
      rawDiff === 'easy' || rawDiff === 'hard' ? rawDiff : 'medium';

    const norm = normalizeText(questionText);
    const isDuplicate = norm.length > 0 && (existingSet.has(norm) || seenInBatch.has(norm));
    if (isDuplicate) errors.push('Duplicate question detected');
    if (norm.length > 0) seenInBatch.add(norm);

    rows.push({
      rowNumber: i + 1,
      questionText,
      options: [optA, optB, optC, optD],
      correctOptionIndex: Math.max(0, correctOptionIndex),
      explanation,
      difficulty,
      topicTag,
      errors,
      isDuplicate,
    });
  }

  const validCount = rows.filter((r) => r.errors.length === 0).length;
  return { headers, rows, validCount, errorCount: rows.length - validCount };
}

function parseCsvMatrix(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const clean = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  row.push(cell);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function formatDurationClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function escapeHtmlBasic(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatGroupLeaderboardHtml(params: {
  examTitle: string;
  entries: LeaderboardEntry[];
  isFinal?: boolean;
  totalQuestions?: number;
  limit?: number;
}): string {
  const { examTitle, entries, isFinal = false, totalQuestions, limit = 20 } = params;
  const heading = isFinal
    ? `🏁 <b>FINAL OFFICIAL RESULTS &amp; RANKS</b>\n📘 <b>${escapeHtmlBasic(examTitle)}</b>`
    : `🏆 <b>LIVE QUIZ LEADERBOARD</b>\n📘 <b>${escapeHtmlBasic(examTitle)}</b>`;

  if (entries.length === 0) {
    return `${heading}\n\nNo eligible responses recorded yet.`;
  }

  const lines = entries.slice(0, limit).map((row) => {
    const medal = row.rank === 1 ? '🥇' : row.rank === 2 ? '🥈' : row.rank === 3 ? '🥉' : `#${row.rank}`;
    const qInfo = totalQuestions ? ` · ${row.correct}/${totalQuestions} correct` : ` · ${row.correct} correct`;
    return `${medal} <b>${escapeHtmlBasic(row.displayName)}</b> — <b>${row.finalScore}/${row.maxMarks}</b> (${row.accuracy}% acc${qInfo} · ${formatDurationClock(row.timeTakenSeconds)})`;
  });

  const footer = isFinal
    ? `\n\n👥 Total Ranked Participants: <b>${entries.length}</b>`
    : `\n\n👥 Participants so far: <b>${entries.length}</b>`;

  return `${heading}\n\n${lines.join('\n')}${footer}`;
}

