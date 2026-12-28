import test from 'node:test';
import assert from 'node:assert/strict';
import { formatClassDateAndTime, formatRecordedVideoMeta } from './liveClassroom';

test('formatClassDateAndTime converts ISO timestamps to IST labels and handles empty inputs', () => {
  assert.deepEqual(formatClassDateAndTime(undefined), {
    dateLabel: 'TBA',
    timeLabel: 'Scheduled',
  });

  const formatted = formatClassDateAndTime('2026-06-15T10:30:00.000Z');
  assert.match(formatted.dateLabel, /15/);
  assert.match(formatted.dateLabel, /Jun/);
  assert.match(formatted.timeLabel, /4:00/i);
});

test('formatRecordedVideoMeta computes duration and date/time labels', () => {
  const meta = formatRecordedVideoMeta({
    classStartedAt: '2026-06-15T10:00:00.000Z',
    classEndedAt: '2026-06-15T11:35:00.000Z',
    videoProvider: 'aws_s3',
  });
  assert.equal(meta.durationLabel, '1h 35m');
  assert.ok(meta.dateLabel.includes('2026'));
  assert.ok(meta.timeLabel);

  const shortMeta = formatRecordedVideoMeta({
    createdAt: '2026-06-15T10:00:00.000Z',
  });
  assert.equal(shortMeta.durationLabel, undefined);
  assert.ok(shortMeta.dateLabel);
});
