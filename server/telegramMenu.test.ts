import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMainMenuKeyboard,
  buildSubmenuKeyboard,
  formatBrowseCoursesHtml,
  formatMyCoursesHtml,
  formatProfileHtml,
  formatStartWelcomeHtml,
  formatSupportHtml,
  isPrivateDevPreviewUrl,
  isPublicMiniAppUrl,
} from './telegramMenu.ts';

test('isPrivateDevPreviewUrl flags AI Studio ais-dev URLs and localhost', () => {
  assert.equal(isPrivateDevPreviewUrl('https://ais-dev-ygwrreiqqx2ubooajh2uvw-721841306690.asia-east1.run.app'), true);
  assert.equal(isPrivateDevPreviewUrl('http://localhost:3000'), true);
  assert.equal(isPrivateDevPreviewUrl('http://127.0.0.1:3000'), true);
  assert.equal(isPrivateDevPreviewUrl('https://ais-pre-ygwrreiqqx2ubooajh2uvw-721841306690.asia-east1.run.app'), false);
  assert.equal(isPrivateDevPreviewUrl('https://academy.adyansh.com'), false);
});

test('buildMainMenuKeyboard uses callback_data instead of web_app for private ais-dev URLs', () => {
  const devKb = buildMainMenuKeyboard('https://ais-dev-abc123.asia-east1.run.app');
  const flatDev = devKb.inline_keyboard.flat();
  assert.equal(flatDev.length, 3);
  for (const btn of flatDev) {
    assert.equal(btn.web_app, undefined);
    assert.ok(btn.callback_data);
  }

  const pubKb = buildMainMenuKeyboard('https://academy.adyansh.com/', 'https://t.me/adyansh_support_bot');
  const flatPub = pubKb.inline_keyboard.flat();
  assert.equal(flatPub.length, 4);
  assert.equal(flatPub[0].web_app?.url, 'https://academy.adyansh.com/miniapp?tab=home');
  assert.equal(flatPub[1].web_app?.url, 'https://academy.adyansh.com/miniapp?tab=courses');
  assert.equal(flatPub[2].url, 'https://t.me/adyansh_support_bot');
  assert.equal(flatPub[3].web_app?.url, 'https://academy.adyansh.com/miniapp?tab=profile');
});

test('buildSubmenuKeyboard omits web_app launch button when base URL is private preview', () => {
  assert.equal(isPublicMiniAppUrl('https://ais-dev-abc.run.app'), false);
  assert.equal(isPublicMiniAppUrl('https://academy.adyansh.com'), true);

  const devSub = buildSubmenuKeyboard('https://ais-dev-abc.run.app', 'courses');
  assert.equal(devSub.inline_keyboard.length, 1);
  assert.equal(devSub.inline_keyboard[0][0].callback_data, 'menu');

  const pubSub = buildSubmenuKeyboard('https://academy.adyansh.com', 'courses');
  assert.equal(pubSub.inline_keyboard.length, 2);
  assert.equal(pubSub.inline_keyboard[0][0].web_app?.url, 'https://academy.adyansh.com/miniapp?tab=courses');
});

test('formatted Telegram HTML cards escape HTML and include key structured details', () => {
  const welcome = formatStartWelcomeHtml({
    platformName: 'Adyansh <Academy>',
    brandTagline: 'NEET & JEE Prep',
    studentName: 'Aarav & Co',
    publishedCoursesCount: 5,
    enrolledCoursesCount: 2,
    isPublicUrl: true,
  });
  assert.match(welcome, /Adyansh &lt;Academy&gt;/);
  assert.match(welcome, /Aarav &amp; Co/);
  assert.match(welcome, /<blockquote>/);
  assert.doesNotMatch(welcome, /5<\/b> Courses/);
  assert.doesNotMatch(welcome, /Enrolled/);

  const browse = formatBrowseCoursesHtml({
    platformName: 'Adyansh Academy',
    courses: [{ name: 'Physics <Class 12>', isFree: false, priceInr: 999, validityDays: 180, hasAccess: false }],
    isPublicUrl: false,
  });
  assert.match(browse, /Physics &lt;Class 12&gt;/);
  assert.match(browse, /₹999/);

  const mine = formatMyCoursesHtml({
    platformName: 'Adyansh Academy',
    enrollments: [{ courseName: 'NEET Batch', expiresAt: '2027-06-01T00:00:00.000Z', daysLeft: 160 }],
    isPublicUrl: false,
  });
  assert.match(mine, /NEET Batch/);
  assert.match(mine, /160d left/);

  const support = formatSupportHtml({
    platformName: 'Adyansh Academy',
    supportContact: '@adyansh_help',
    openTickets: [{ ticketNumber: 'TKT-101', subject: 'Payment <Check>', status: 'in_progress' }],
    isPublicUrl: false,
  });
  assert.match(support, /@adyansh_help/);
  assert.match(support, /Payment &lt;Check&gt;/);

  const profile = formatProfileHtml({
    platformName: 'Adyansh Academy',
    studentName: 'Riya',
    telegramUsername: 'riya_k',
    telegramId: '123456',
    enrolledCount: 1,
    recentOrders: [{ courseName: 'Chemistry', amount: 499, status: 'verified' }],
    isPublicUrl: false,
  });
  assert.match(profile, /@riya_k/);
  assert.match(profile, /123456/);
  assert.match(profile, /Chemistry/);
});
