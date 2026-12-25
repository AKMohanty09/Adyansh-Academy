import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_REALTIME_CHANNELS,
  bumpRealtimeChannels,
  createInitialRealtimeSignals,
  mapRealtimeEventToChannels,
} from './realtimeChannels';

test('mapRealtimeEventToChannels maps every core event to relevant views', () => {
  assert.deepEqual(mapRealtimeEventToChannels('payment:updated'), [
    'dashboard',
    'payments',
    'students',
    'courses',
    'notifications',
  ]);
  assert.ok(mapRealtimeEventToChannels('student:updated').includes('students'));
  assert.ok(mapRealtimeEventToChannels('student:updated').includes('announcements'));
  assert.ok(mapRealtimeEventToChannels('course:updated').includes('announcements'));
  assert.ok(mapRealtimeEventToChannels('community:updated').includes('communities'));
  assert.ok(mapRealtimeEventToChannels('announcement:created').includes('announcements'));
  assert.ok(mapRealtimeEventToChannels('scheduled_posts:updated').includes('communities'));
  assert.ok(mapRealtimeEventToChannels('exam:session_update').includes('results'));
  assert.ok(mapRealtimeEventToChannels('settings:updated').includes('settings'));
  assert.deepEqual(mapRealtimeEventToChannels('realtime:reconnected'), ALL_REALTIME_CHANNELS);
  assert.deepEqual(mapRealtimeEventToChannels('unknown:event'), []);
});

test('bumpRealtimeChannels increments only targeted channels immutably', () => {
  const initial = createInitialRealtimeSignals();
  const next = bumpRealtimeChannels(initial, ['payments', 'dashboard']);
  assert.equal(initial.payments, 0);
  assert.equal(next.payments, 1);
  assert.equal(next.dashboard, 1);
  assert.equal(next.exams, 0);
  assert.equal(next.settings, 0);

  const unchanged = bumpRealtimeChannels(next, []);
  assert.equal(unchanged, next);
});
