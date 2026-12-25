export type MenuTab = 'home' | 'courses' | 'support' | 'profile';

export interface TelegramInlineButton {
  text: string;
  web_app?: { url: string };
  callback_data?: string;
  url?: string;
}

export interface TelegramReplyMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

export function escapeTelegramHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function isPrivateDevPreviewUrl(raw?: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') return true;
    // AI Studio private development preview host redirects unauthenticated requests to Google Sign-In
    if (/^ais-dev-.*\.run\.app$/i.test(host)) return true;
    return false;
  } catch {
    return /^https?:\/\/(localhost|127\.0\.0\.1|ais-dev-)/i.test(trimmed);
  }
}

export function isPublicMiniAppUrl(raw?: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('https://')) return false;
  if (isPrivateDevPreviewUrl(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function buildMainMenuKeyboard(baseUrl: string, supportBotUrl?: string): TelegramReplyMarkup {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '').replace(/\/miniapp$/i, '');
  const cleanSupportUrl =
    supportBotUrl && /^https:\/\/(t\.me|telegram\.me)\/[A-Za-z0-9_]+/i.test(supportBotUrl.trim())
      ? supportBotUrl.trim()
      : '';

  if (isPublicMiniAppUrl(cleanBase)) {
    const secondRow: TelegramInlineButton[] = [];
    if (cleanSupportUrl) {
      secondRow.push({ text: '💬 Customer Support', url: cleanSupportUrl });
    }
    secondRow.push({ text: '👤 My Account', web_app: { url: `${cleanBase}/miniapp?tab=profile` } });
    return {
      inline_keyboard: [
        [
          { text: '🛍 Browse Courses', web_app: { url: `${cleanBase}/miniapp?tab=home` } },
          { text: '📚 My Courses', web_app: { url: `${cleanBase}/miniapp?tab=courses` } },
        ],
        secondRow,
      ],
    };
  }

  // Never send private ais-dev URLs as web_app buttons — they trap Telegram students on Google Login!
  const fallbackRow: TelegramInlineButton[] = [];
  if (cleanSupportUrl) {
    fallbackRow.push({ text: '💬 Customer Support', url: cleanSupportUrl });
  }
  fallbackRow.push({ text: '👤 My Account', callback_data: 'profile' });
  return {
    inline_keyboard: [
      [
        { text: '🛍 Browse Courses', callback_data: 'home' },
        { text: '📚 My Courses', callback_data: 'my_courses' },
      ],
      fallbackRow,
    ],
  };
}

export function buildSubmenuKeyboard(baseUrl: string, tab: MenuTab): TelegramReplyMarkup {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '').replace(/\/miniapp$/i, '');
  const labels: Record<MenuTab, string> = {
    home: '🚀 Open Courses Store',
    courses: '🚀 Open My Courses',
    support: '🚀 Open Help & Support',
    profile: '🚀 Open My Profile',
  };

  const rows: TelegramInlineButton[][] = [];
  if (isPublicMiniAppUrl(cleanBase)) {
    rows.push([{ text: labels[tab], web_app: { url: `${cleanBase}/miniapp?tab=${tab}` } }]);
  }
  rows.push([{ text: '⬅️ Back to Menu', callback_data: 'menu' }]);
  return { inline_keyboard: rows };
}

export function formatStartWelcomeHtml(params: {
  platformName: string;
  brandTagline?: string;
  studentName: string;
  publishedCoursesCount?: number;
  enrolledCoursesCount?: number;
  isPublicUrl: boolean;
}): string {
  const brand = escapeTelegramHtml(params.platformName || 'Adyansh Academy');
  const name = escapeTelegramHtml(params.studentName || 'Student');
  const tagline = params.brandTagline?.trim()
    ? `\n<i>${escapeTelegramHtml(params.brandTagline.trim())}</i>`
    : '';

  const actionNote = params.isPublicUrl
    ? `👇 <i>Choose an option below to open your student portal:</i>`
    : `👇 <i>Choose an option below to continue right here in Telegram:</i>`;

  return [
    `🎓 <b>${brand}</b>${tagline}`,
    `━━━━━━━━━━━━━━━━━━━━`,
    ``,
    `👋 Hello, <b>${name}</b>!`,
    `Welcome to your personal learning hub.`,
    ``,
    `<blockquote>`,
    `🛍 <b>Browse Courses</b> — Explore &amp; unlock new batches`,
    `📚 <b>My Courses</b> — Study chapters &amp; attempt MCQs`,
    `👤 <b>My Account</b> — Purchase history &amp; Telegram receipts`,
    `</blockquote>`,
    ``,
    actionNote,
  ].join('\n');
}

export function formatBrowseCoursesHtml(params: {
  platformName: string;
  courses: Array<{ name: string; isFree: boolean; priceInr: number; validityDays: number; hasAccess: boolean }>;
  isPublicUrl: boolean;
}): string {
  const brand = escapeTelegramHtml(params.platformName || 'Adyansh Academy');
  const lines = [`🛍 <b>Browse Courses — ${brand}</b>`, `━━━━━━━━━━━━━━━━━━━━`, ``];

  if (params.courses.length === 0) {
    lines.push(`No courses are published right now. Please check back soon!`);
  } else {
    const shown = params.courses.slice(0, 8);
    for (const c of shown) {
      const price = c.hasAccess ? '✅ Enrolled' : c.isFree ? '🆓 Free' : `₹${c.priceInr}`;
      lines.push(`• <b>${escapeTelegramHtml(c.name)}</b>\n   ${price}  •  ${c.validityDays} days validity`);
    }
    if (params.courses.length > shown.length) {
      lines.push(`\n<i>+${params.courses.length - shown.length} more courses available.</i>`);
    }
  }

  lines.push(``);
  lines.push(
    params.isPublicUrl
      ? `Tap below to enroll and unlock instant access.`
      : `<i>Tip: Ask the admin to set the published public URL in Bot Settings to open full course checkout inside Telegram.</i>`,
  );
  return lines.join('\n');
}

export function formatMyCoursesHtml(params: {
  platformName: string;
  enrollments: Array<{ courseName: string; expiresAt: string; daysLeft: number }>;
  isPublicUrl: boolean;
}): string {
  const brand = escapeTelegramHtml(params.platformName || 'Adyansh Academy');
  const lines = [`📚 <b>My Courses — ${brand}</b>`, `━━━━━━━━━━━━━━━━━━━━`, ``];

  if (params.enrollments.length === 0) {
    lines.push(`You haven't enrolled in any courses yet.`);
    lines.push(`Open <b>Browse Courses</b> to pick your first batch!`);
  } else {
    for (const enr of params.enrollments.slice(0, 8)) {
      const dateStr = new Date(enr.expiresAt).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      const badge = enr.daysLeft <= 0 ? '🔴 Expires today' : enr.daysLeft <= 7 ? `🟠 ${enr.daysLeft}d left` : `🟢 ${enr.daysLeft}d left`;
      lines.push(`• <b>${escapeTelegramHtml(enr.courseName)}</b>\n   📅 Expires ${dateStr}  •  ${badge}`);
    }
  }

  if (!params.isPublicUrl) {
    lines.push(``, `<i>Full subject &amp; MCQ practice opens here once the admin saves the published public App URL.</i>`);
  }
  return lines.join('\n');
}

export function formatSupportHtml(params: {
  platformName: string;
  supportContact?: string;
  openTickets: Array<{ ticketNumber: string; subject: string; status: string }>;
  isPublicUrl: boolean;
}): string {
  const brand = escapeTelegramHtml(params.platformName || 'Adyansh Academy');
  const lines = [`💬 <b>Help &amp; Support — ${brand}</b>`, `━━━━━━━━━━━━━━━━━━━━`, ``];

  if (params.supportContact?.trim()) {
    lines.push(`📩 Contact: <b>${escapeTelegramHtml(params.supportContact.trim())}</b>`);
    lines.push(``);
  }

  if (params.openTickets.length > 0) {
    lines.push(`<b>Your Recent Tickets:</b>`);
    for (const t of params.openTickets.slice(0, 4)) {
      lines.push(`• <code>${escapeTelegramHtml(t.ticketNumber)}</code> — ${escapeTelegramHtml(t.subject)} (${escapeTelegramHtml(t.status.replace(/_/g, ' '))})`);
    }
    lines.push(``);
  } else {
    lines.push(`Need help with a course, payment, or live exam? Our team replies quickly right here in Telegram.`);
    lines.push(``);
  }

  if (!params.isPublicUrl) {
    lines.push(`<i>Interactive support tickets open inside the Mini App once the published public URL is configured.</i>`);
  }
  return lines.join('\n');
}

export function formatProfileHtml(params: {
  platformName: string;
  studentName: string;
  telegramUsername: string;
  telegramId: string;
  enrolledCount: number;
  recentOrders: Array<{ courseName: string; amount: number; status: string }>;
  isPublicUrl: boolean;
}): string {
  const brand = escapeTelegramHtml(params.platformName || 'Adyansh Academy');
  const lines = [
    `👤 <b>My Profile — ${brand}</b>`,
    `━━━━━━━━━━━━━━━━━━━━`,
    ``,
    `<b>Name:</b> ${escapeTelegramHtml(params.studentName)}`,
    `<b>Telegram:</b> @${escapeTelegramHtml(params.telegramUsername)}`,
    `<b>User ID:</b> <code>${escapeTelegramHtml(params.telegramId)}</code>`,
    `<b>Active Courses:</b> ${params.enrolledCount}`,
  ];

  if (params.recentOrders.length > 0) {
    lines.push(``, `<b>Recent Purchases:</b>`);
    for (const o of params.recentOrders.slice(0, 5)) {
      lines.push(`• ${escapeTelegramHtml(o.courseName)} — ₹${o.amount} (${escapeTelegramHtml(o.status.replace(/_/g, ' '))})`);
    }
  }

  if (!params.isPublicUrl) {
    lines.push(``, `<i>Receipts &amp; full purchase history open in the Mini App once the published public URL is configured.</i>`);
  }
  return lines.join('\n');
}
