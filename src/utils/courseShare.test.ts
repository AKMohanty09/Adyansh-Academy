import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCourseSharePayload, buildCourseShareUrl } from './courseShare';

test('buildCourseShareUrl builds encoded share preview path', () => {
  assert.equal(
    buildCourseShareUrl('crs 123', 'https://adyansh.academy/'),
    'https://adyansh.academy/share/course/crs%20123',
  );
});

test('buildCourseSharePayload includes course title, dual price, discount, validity, offer, and link', () => {
  const payload = buildCourseSharePayload(
    {
      id: 'crs-nda-1',
      name: 'NDA (I) Shaurya 2.0 2027',
      description: '<h2>Complete Batch</h2><p>Daily live quizzes and ranked tests.</p>',
      isFree: false,
      priceInr: 2999,
      originalPriceInr: 4599,
      validityDays: 365,
      startDate: '2026-12-14',
      offerBannerHeading: 'New Year',
      offerBannerSubheading: 'Limited time offer valid till 31st Dec',
    },
    'ADYANSH ACADEMY',
    'https://adyansh.academy',
  );

  assert.equal(payload.url, 'https://adyansh.academy/share/course/crs-nda-1');
  assert.ok(payload.text.includes('NDA (I) Shaurya 2.0 2027'));
  assert.ok(payload.text.includes('₹2,999'));
  assert.ok(payload.text.includes('₹4,599'));
  assert.ok(payload.text.includes('35% OFF'));
  assert.ok(payload.text.includes('365 Days'));
  assert.ok(payload.text.includes('New Year'));
  assert.ok(payload.text.includes('Complete Batch Daily live quizzes'));
  assert.ok(payload.whatsappUrl.startsWith('https://wa.me/?text='));
  assert.ok(payload.telegramUrl.startsWith('https://t.me/share/url?url='));
});

test('buildCourseSharePayload formats free course cleanly', () => {
  const payload = buildCourseSharePayload(
    {
      id: 'crs-free',
      name: 'Free Starter Pack',
      isFree: true,
      priceInr: 0,
      validityDays: 90,
    },
    'ADYANSH ACADEMY',
    'https://adyansh.academy',
  );
  assert.ok(payload.text.includes('Price: *Free*'));
  assert.ok(!payload.text.includes('% OFF'));
});
