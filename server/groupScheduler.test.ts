import test from 'node:test';
import assert from 'node:assert/strict';
import { getDueScheduledMessages, normalizeTelegramSupportUrl } from './groupScheduler.ts';
import type { ScheduledGroupMessage } from '../src/shared/types.ts';

test('normalizeTelegramSupportUrl handles @handles and t.me links safely', () => {
  assert.equal(normalizeTelegramSupportUrl('@adyansh_support_bot'), 'https://t.me/adyansh_support_bot');
  assert.equal(normalizeTelegramSupportUrl('adyansh_help_bot'), 'https://t.me/adyansh_help_bot');
  assert.equal(normalizeTelegramSupportUrl('https://t.me/adyansh_support_bot'), 'https://t.me/adyansh_support_bot');
  assert.equal(normalizeTelegramSupportUrl('http://telegram.me/adyansh_support_bot'), 'https://telegram.me/adyansh_support_bot');
  assert.equal(normalizeTelegramSupportUrl('javascript:alert(1)'), '');
  assert.equal(normalizeTelegramSupportUrl('https://evil.example.com/phish'), '');
  assert.equal(normalizeTelegramSupportUrl(''), '');
});

test('getDueScheduledMessages selects only pending messages whose scheduledAt has passed', () => {
  const now = new Date('2026-12-23T10:00:00.000Z').getTime();
  const list: ScheduledGroupMessage[] = [
    {
      id: '1',
      chatId: '-1001',
      chatTitle: 'Batch A',
      messageText: 'Due now',
      scheduledAt: '2026-12-23T09:59:00.000Z',
      status: 'pending',
      createdAt: '2026-12-23T08:00:00.000Z',
    },
    {
      id: '2',
      chatId: '-1001',
      chatTitle: 'Batch A',
      messageText: 'Already sent',
      scheduledAt: '2026-12-23T09:00:00.000Z',
      status: 'sent',
      createdAt: '2026-12-23T08:00:00.000Z',
    },
    {
      id: '3',
      chatId: '-1002',
      chatTitle: 'Batch B',
      messageText: 'Future post',
      scheduledAt: '2026-12-23T11:00:00.000Z',
      status: 'pending',
      createdAt: '2026-12-23T08:00:00.000Z',
    },
    {
      id: '4',
      chatId: '-1002',
      chatTitle: 'Batch B',
      messageText: 'Failed earlier',
      scheduledAt: '2026-12-23T09:00:00.000Z',
      status: 'failed',
      createdAt: '2026-12-23T08:00:00.000Z',
    },
  ];
  const due = getDueScheduledMessages(list, now);
  assert.deepEqual(due.map((m) => m.id), ['1']);
});
