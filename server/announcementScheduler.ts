import type { Announcement } from '../src/shared/types.ts';
import {
  describeAnnouncementAudience,
  getDueScheduledAnnouncements,
  resolveAnnouncementRecipients,
} from '../src/utils/announcementTargeting.ts';
import type { PlatformDatabase } from './store.ts';
import { uid } from './store.ts';
import { sendTelegramAnnouncementToStudent } from './telegram.ts';

export interface AnnouncementDeliverySummary {
  attempted: number;
  sent: number;
  failed: number;
  errors: string[];
  createdNotificationIds: string[];
}

export async function dispatchAnnouncementToRecipients(params: {
  db: PlatformDatabase;
  announcement: Announcement;
}): Promise<AnnouncementDeliverySummary> {
  const { db, announcement } = params;
  const scope =
    announcement.recipientScope ||
    (announcement.targetType === 'course_group'
      ? 'course_group'
      : announcement.targetStudentId
        ? 'single_student'
        : announcement.courseId
          ? 'course_students'
          : 'all_students');

  const courseName = announcement.courseId
    ? db.courses.find((c) => c.id === announcement.courseId)?.name
    : undefined;

  if (scope === 'course_group') {
    if (!announcement.courseId) {
      announcement.status = 'failed';
      announcement.recipientCount = 0;
      announcement.attemptedCount = 0;
      announcement.error = 'No course selected for this Telegram group announcement.';
      return { attempted: 0, sent: 0, failed: 0, errors: [announcement.error], createdNotificationIds: [] };
    }
    const community = db.communities.find((c) => c.courseId === announcement.courseId && c.isEnabled);
    if (!community || !community.telegramGroupId) {
      announcement.status = 'failed';
      announcement.recipientCount = 0;
      announcement.attemptedCount = 0;
      announcement.error = `No enabled Telegram group is linked to ${courseName || 'this course'}. Link a group first or send to enrolled students instead.`;
      return { attempted: 0, sent: 0, failed: 0, errors: [announcement.error], createdNotificationIds: [] };
    }

    const sendRes = await sendTelegramAnnouncementToStudent({
      chatId: community.telegramGroupId,
      title: announcement.title,
      body: announcement.body,
      courseLabel: courseName || community.groupName,
      imageUrl: announcement.imageUrl,
    });

    announcement.attemptedCount = 1;
    announcement.sentAt = new Date().toISOString();
    if (sendRes.sent) {
      announcement.status = 'sent';
      announcement.recipientCount = 1;
      announcement.error = undefined;
      return {
        attempted: 1,
        sent: 1,
        failed: 0,
        errors: [],
        createdNotificationIds: [],
      };
    }

    const errMsg = `${community.groupName}: ${sendRes.detail || 'Could not post to Telegram group. Ensure the bot is an admin with send permission.'}`;
    announcement.status = 'failed';
    announcement.recipientCount = 0;
    announcement.error = errMsg;
    return {
      attempted: 1,
      sent: 0,
      failed: 1,
      errors: [errMsg],
      createdNotificationIds: [],
    };
  }

  const resolved = resolveAnnouncementRecipients({
    students: db.students,
    enrollments: db.enrollments,
    recipientScope: scope,
    courseId: announcement.courseId,
    studentId: announcement.targetStudentId,
  });

  if (resolved.recipients.length === 0) {
    announcement.status = 'failed';
    announcement.recipientCount = 0;
    announcement.attemptedCount = 0;
    announcement.error = resolved.reasonIfEmpty || 'No matching active students found.';
    return {
      attempted: 0,
      sent: 0,
      failed: 0,
      errors: [announcement.error],
      createdNotificationIds: [],
    };
  }

  const courseLabel =
    courseName ||
    (scope === 'not_enrolled_students'
      ? 'Course Recommendations'
      : scope === 'enrolled_any_students'
        ? 'Enrolled Students Update'
        : undefined);

  let sentCount = 0;
  let failedCount = 0;
  const errors: string[] = [];
  const createdNotificationIds: string[] = [];

  for (const student of resolved.recipients) {
    const sendRes = await sendTelegramAnnouncementToStudent({
      chatId: student.telegramId,
      title: announcement.title,
      body: announcement.body,
      courseLabel,
      imageUrl: announcement.imageUrl,
    });
    const notifId = uid('ntf');
    createdNotificationIds.push(notifId);
    if (sendRes.sent) {
      sentCount += 1;
    } else {
      failedCount += 1;
      if (errors.length < 5) {
        errors.push(`${student.name}: ${sendRes.detail || 'Could not deliver via Telegram bot'}`);
      }
    }
    db.notifications.unshift({
      id: notifId,
      studentId: student.id,
      type: 'announcement',
      title: announcement.title,
      body: announcement.body,
      channel: 'telegram_bot',
      status: sendRes.sent ? 'sent' : 'queued',
      createdAt: new Date().toISOString(),
    });
  }

  announcement.status = sentCount > 0 ? 'sent' : 'failed';
  announcement.sentAt = new Date().toISOString();
  announcement.attemptedCount = resolved.recipients.length;
  announcement.recipientCount = sentCount;
  announcement.error = failedCount > 0 ? errors.join(' · ') : undefined;

  return {
    attempted: resolved.recipients.length,
    sent: sentCount,
    failed: failedCount,
    errors,
    createdNotificationIds,
  };
}

let announcementSchedulerTimer: ReturnType<typeof setInterval> | null = null;
let announcementSchedulerRunning = false;

export interface AnnouncementSchedulerDeps {
  getDb: () => PlatformDatabase;
  addAudit: (adminName: string, action: string, entityType: string, entityId: string, details: string) => void;
  onSave: () => Promise<void>;
  onBroadcast?: (event: string, payload?: unknown) => void;
}

export async function runScheduledAnnouncementsTick(deps: AnnouncementSchedulerDeps): Promise<number> {
  if (announcementSchedulerRunning) return 0;
  announcementSchedulerRunning = true;
  let processed = 0;
  try {
    const db = deps.getDb();
    const due = getDueScheduledAnnouncements(db.announcements || []);
    if (due.length === 0) return 0;

    for (const ann of due) {
      const summary = await dispatchAnnouncementToRecipients({ db, announcement: ann });
      const courseName = ann.courseId ? db.courses.find((c) => c.id === ann.courseId)?.name : undefined;
      const groupName = ann.courseId
        ? db.communities.find((c) => c.courseId === ann.courseId && c.isEnabled)?.groupName
        : undefined;
      const studentName = ann.targetStudentId
        ? db.students.find((s) => s.id === ann.targetStudentId)?.name
        : undefined;
      const label = describeAnnouncementAudience({
        recipientScope: ann.recipientScope,
        courseName,
        groupName,
        studentName,
      });
      deps.addAudit(
        'Scheduler',
        'Scheduled Announcement Dispatched',
        'announcement',
        ann.id,
        `${ann.title} → ${label} (${summary.sent}/${summary.attempted} delivered)`,
      );
      processed += 1;
    }

    await deps.onSave();
    deps.onBroadcast?.('announcement:updated', { processed });
    deps.onBroadcast?.('notification:updated', { processed });
    return processed;
  } finally {
    announcementSchedulerRunning = false;
  }
}

export function startAnnouncementScheduler(deps: AnnouncementSchedulerDeps, intervalMs = 15_000): void {
  if (announcementSchedulerTimer) clearInterval(announcementSchedulerTimer);
  setTimeout(() => {
    void runScheduledAnnouncementsTick(deps);
  }, 5_000);
  announcementSchedulerTimer = setInterval(() => {
    void runScheduledAnnouncementsTick(deps);
  }, intervalMs);
}
