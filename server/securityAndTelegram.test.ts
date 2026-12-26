import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateOrReservedIp, validateExternalHttpsUrlSyntax } from './urlSafety.ts';
import { LoginLockoutTracker } from './loginLockout.ts';
import { isValidTelegramInviteUrl } from './telegram.ts';
import {
  getTelegramPlainTextLength,
  htmlToTelegramPlainText,
  parseTelegramHtmlForPreview,
  sanitizeTelegramHtml,
} from '../src/utils/telegramHtml.ts';

test('isPrivateOrReservedIp blocks loopback, private, link-local, metadata, and IPv4-mapped IPv6', () => {
  const blocked = [
    '127.0.0.1',
    '127.0.0.9',
    '10.0.0.1',
    '172.16.0.5',
    '192.168.1.10',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
  }

  const allowed = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'];
  for (const ip of allowed) {
    assert.equal(isPrivateOrReservedIp(ip), false, `Expected ${ip} to be allowed`);
  }
});

test('validateExternalHttpsUrlSyntax rejects non-https, embedded creds, local/internal hosts, and literal private IPs', () => {
  const badUrls = [
    'http://example.com/a.png',
    'file:///etc/passwd',
    'https://user:pass@example.com/a.png',
    'https://localhost/image.png',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://api.internal/secret.png',
    'https://printer.local/a.png',
    'https://127.0.0.1/a.png',
    'https://169.254.169.254/latest/meta-data/',
    'https://192.168.1.1/avatar.jpg',
    'not-a-url',
  ];
  for (const url of badUrls) {
    const res = validateExternalHttpsUrlSyntax(url);
    assert.equal(res.ok, false, `Expected ${url} to be rejected`);
  }

  const good = validateExternalHttpsUrlSyntax('https://cdn.example.com/images/avatar.jpg');
  assert.equal(good.ok, true);
});

test('LoginLockoutTracker locks after maxAttempts, resets on success, and expires after lockoutMs', () => {
  const tracker = new LoginLockoutTracker({
    maxAttempts: 5,
    windowMs: 60_000,
    lockoutMs: 120_000,
  });
  const t0 = 1_000_000;
  const keys = ['admin:user@example.com', 'ip:203.0.113.5'];

  for (let i = 1; i <= 4; i++) {
    const st = tracker.recordFailure(keys, t0 + i * 100);
    assert.equal(st.locked, false);
    assert.equal(st.remainingAttempts, 5 - i);
  }

  const fifth = tracker.recordFailure(keys, t0 + 500);
  assert.equal(fifth.locked, true);
  assert.ok(fifth.retryAfterSeconds > 0);
  assert.equal(tracker.check(['admin:user@example.com'], t0 + 1000).locked, true);
  assert.equal(tracker.check(['ip:203.0.113.5'], t0 + 1000).locked, true);

  // After lockout elapses, account is unlocked again
  assert.equal(tracker.check(keys, t0 + 500 + 120_001).locked, false);

  // Reset clears accumulated failures
  tracker.recordFailure(keys, t0 + 200_000);
  tracker.recordFailure(keys, t0 + 200_100);
  tracker.reset(keys);
  assert.equal(tracker.check(keys, t0 + 200_200).remainingAttempts, 5);
});

test('isValidTelegramInviteUrl accepts real t.me HTTPS links and rejects placeholders or non-Telegram URLs', () => {
  assert.equal(isValidTelegramInviteUrl('https://t.me/+AbCdEfGh123456'), true);
  assert.equal(isValidTelegramInviteUrl('https://t.me/joinchat/AbCdEf123'), true);
  assert.equal(isValidTelegramInviteUrl('https://t.me/adyansh_academy'), true);

  assert.equal(isValidTelegramInviteUrl(''), false);
  assert.equal(isValidTelegramInviteUrl(undefined), false);
  assert.equal(isValidTelegramInviteUrl('http://t.me/+abc'), false);
  assert.equal(isValidTelegramInviteUrl('https://evil.example/t.me/+abc'), false);
  assert.equal(isValidTelegramInviteUrl('https://t.me/PendingBotSetup_123'), false);
});

test('sanitizeTelegramHtml preserves valid Telegram tags, strips unsafe markup/schemes, and balances unclosed tags', () => {
  const rich = '<b>Hello</b> <i>World</i> <a href="https://example.com" onclick="alert(1)">Link</a><br><script>alert(9)</script><u>Open';
  const safe = sanitizeTelegramHtml(rich);
  assert.equal(safe, '<b>Hello</b> <i>World</i> <a href="https://example.com">Link</a>\n<u>Open</u>');

  const badLink = sanitizeTelegramHtml('<a href="javascript:alert(1)">Click</a> <a href="tg://resolve?domain=test">TG</a>');
  assert.equal(badLink, 'Click <a href="tg://resolve?domain=test">TG</a>');

  const spoilerAndQuote = sanitizeTelegramHtml('<blockquote expandable>Note</blockquote> <span class="tg-spoiler" style="color:red">Secret</span>');
  assert.equal(spoilerAndQuote, '<blockquote expandable>Note</blockquote> <span class="tg-spoiler">Secret</span>');

  const strayClose = sanitizeTelegramHtml('</b>Text<b>Bold');
  assert.equal(strayClose, 'Text<b>Bold</b>');

  // Idempotent on already-sanitized HTML with entities
  const withAmp = sanitizeTelegramHtml('<b>Q &amp; A</b> & 2 < 5');
  assert.equal(withAmp, '<b>Q &amp; A</b> &amp; 2 &lt; 5');
  assert.equal(sanitizeTelegramHtml(withAmp), withAmp);
});

test('htmlToTelegramPlainText converts HTML to clean plain text and enforces maxLength', () => {
  const input = '<b>Official Group</b><br><p>Timings: 6 &amp; 8 PM</p><script>bad()</script><div>Welcome &quot;Batch A&quot;</div>';
  assert.equal(
    htmlToTelegramPlainText(input),
    'Official Group\nTimings: 6 & 8 PM\nWelcome "Batch A"',
  );

  const longHtml = `<b>${'A'.repeat(300)}</b>`;
  const truncated = htmlToTelegramPlainText(longHtml, 255);
  assert.equal(truncated.length, 255);
  assert.ok(!truncated.includes('<b>'));
});

test('getTelegramPlainTextLength measures parsed plain-text length for caption limits', () => {
  assert.equal(getTelegramPlainTextLength('<b>Hi</b> &amp; <i>Bye</i>'), 8); // "Hi & Bye"
  const nodes = parseTelegramHtmlForPreview('<b>Title</b> <a href="https://example.com">Go</a>');
  assert.equal(nodes.length, 3);
  assert.equal(nodes[0].type, 'element');
  if (nodes[0].type === 'element') assert.equal(nodes[0].tag, 'b');
  assert.equal(nodes[2].type, 'element');
  if (nodes[2].type === 'element') {
    assert.equal(nodes[2].tag, 'a');
    assert.equal(nodes[2].href, 'https://example.com');
  }
});
