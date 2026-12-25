import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSupportOptions } from './checkoutSupport';

test('resolveSupportOptions builds safe Telegram, email, and phone channels from brand info', () => {
  const result = resolveSupportOptions({
    platformName: 'ADYANSH ACADEMY',
    logoUrl: '',
    brandColor: '#F5A623',
    themeMode: 'dark',
    brandTagline: 'Learn. Practice. Achieve.',
    botUsername: '@adyansh_bot',
    supportBotUrl: 'https://t.me/adyansh_support',
    businessIdentity: {
      ownerName: 'Arman Kumar Mohanty',
      supportEmail: 'support@adyansh.academy',
      supportPhone: '+91 98765 43210',
      businessAddress: 'Odisha, India',
      supportAvailability: 'Mon–Sat, 9 AM – 7 PM IST',
    },
  });

  assert.equal(result.channels.length, 3);
  assert.equal(result.channels[0].kind, 'telegram');
  assert.equal(result.channels[0].href, 'https://t.me/adyansh_support');
  assert.equal(result.channels[1].kind, 'email');
  assert.equal(result.channels[1].href, 'mailto:support@adyansh.academy');
  assert.equal(result.channels[2].kind, 'phone');
  assert.equal(result.channels[2].href, 'tel:+919876543210');
  assert.equal(result.availability, 'Mon–Sat, 9 AM – 7 PM IST');
});

test('resolveSupportOptions blocks unsafe URL schemes and derives t.me link from botUsername fallback', () => {
  const result = resolveSupportOptions({
    platformName: 'ADYANSH ACADEMY',
    logoUrl: '',
    brandColor: '#F5A623',
    themeMode: 'dark',
    brandTagline: '',
    botUsername: 'adyansh_help',
    supportBotUrl: 'javascript:alert(1)',
  });

  assert.equal(result.channels.length, 1);
  assert.equal(result.channels[0].href, 'https://t.me/adyansh_help');
});
