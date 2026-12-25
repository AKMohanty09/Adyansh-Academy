import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTelegramAddBotToGroupUrl,
  clampInviteExpiryHours,
  computeInviteExpiryUnix,
  countGrantedBotPermissions,
  normalizeTelegramGroupId,
  resolveCommunitySetupStatus,
  shouldAutoRejectUnenrolledJoiner,
} from './telegramGroup';

test('buildTelegramAddBotToGroupUrl builds deep link with pre-checked admin permissions', () => {
  const url = buildTelegramAddBotToGroupUrl('@AdyanshAcademyBot', 'crs_1234');
  assert.ok(url.startsWith('https://t.me/AdyanshAcademyBot?startgroup=crs_1234&admin='));
  assert.ok(url.includes('change_info'));
  assert.ok(url.includes('invite_users'));
  assert.ok(url.includes('restrict_members'));
  assert.ok(url.includes('pin_messages'));
  assert.equal(buildTelegramAddBotToGroupUrl(''), '');
});

test('normalizeTelegramGroupId accepts supergroup IDs and @usernames only', () => {
  assert.equal(normalizeTelegramGroupId('-1002145987199'), '-1002145987199');
  assert.equal(normalizeTelegramGroupId('@my_course_group'), '@my_course_group');
  assert.equal(normalizeTelegramGroupId('invalid!'), '');
});

test('clampInviteExpiryHours and computeInviteExpiryUnix bound expiry cleanly between 1h and 7d', () => {
  assert.equal(clampInviteExpiryHours(0), 1);
  assert.equal(clampInviteExpiryHours(500), 168);
  assert.equal(clampInviteExpiryHours(24), 24);
  const nowMs = 1_700_000_000_000;
  assert.equal(computeInviteExpiryUnix(6, nowMs), 1_700_000_000 + 6 * 3600);
});

test('shouldAutoRejectUnenrolledJoiner enforces strict guard without kicking bots or admins', () => {
  const guarded = { strictEnrollmentGuard: true, isEnabled: true };
  assert.equal(
    shouldAutoRejectUnenrolledJoiner({ community: guarded, hasActiveEnrollment: false, isBot: false }),
    true,
  );
  assert.equal(
    shouldAutoRejectUnenrolledJoiner({ community: guarded, hasActiveEnrollment: true, isBot: false }),
    false,
  );
  assert.equal(
    shouldAutoRejectUnenrolledJoiner({ community: guarded, hasActiveEnrollment: false, isBot: true }),
    false,
  );
  assert.equal(
    shouldAutoRejectUnenrolledJoiner({
      community: guarded,
      hasActiveEnrollment: false,
      isBot: false,
      isAdminOrCreator: true,
    }),
    false,
  );
  assert.equal(
    shouldAutoRejectUnenrolledJoiner({
      community: { strictEnrollmentGuard: false, isEnabled: true },
      hasActiveEnrollment: false,
      isBot: false,
    }),
    false,
  );
});

test('countGrantedBotPermissions and resolveCommunitySetupStatus summarize bot readiness', () => {
  assert.equal(
    countGrantedBotPermissions({
      canChangeInfo: true,
      canDeleteMessages: true,
      canRestrictMembers: true,
      canInviteUsers: true,
      canPinMessages: false,
      canManageChat: true,
    }),
    5,
  );
  assert.equal(resolveCommunitySetupStatus({ telegramGroupId: '', botIsAdmin: false }), 'pending_bot_add');
  assert.equal(
    resolveCommunitySetupStatus({ telegramGroupId: '-100123456', botIsAdmin: true }),
    'connected',
  );
  assert.equal(
    resolveCommunitySetupStatus({ telegramGroupId: '-100123456', botIsAdmin: false, lastError: 'Promote bot' }),
    'error',
  );
});
