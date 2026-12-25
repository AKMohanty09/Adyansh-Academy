import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAdminBackAction,
  resolveMiniAppBackAction,
  resolvePracticeBackAction,
} from './backNavigation.ts';

describe('Android hardware back navigation resolvers', () => {
  it('resolves Admin back steps in strict priority order', () => {
    assert.equal(
      resolveAdminBackAction({ drawerOpen: true, hasHeaderBack: true, section: 'communities' }),
      'close_drawer',
    );
    assert.equal(
      resolveAdminBackAction({ drawerOpen: false, hasHeaderBack: true, section: 'communities' }),
      'header_back',
    );
    assert.equal(
      resolveAdminBackAction({ drawerOpen: false, hasHeaderBack: false, section: 'communities' }),
      'go_dashboard',
    );
    assert.equal(
      resolveAdminBackAction({ drawerOpen: false, hasHeaderBack: false, section: 'dashboard' }),
      'exit',
    );
  });

  it('intercepts CBT exam back press with leave confirmation modal rather than exiting', () => {
    assert.equal(
      resolvePracticeBackAction({
        hasError: false,
        hasSet: true,
        isResultScreen: false,
        isLeaderboardScreen: false,
        paletteOpen: true,
        showSubmitConfirm: false,
        showLeaveConfirm: false,
      }),
      'close_palette',
    );
    assert.equal(
      resolvePracticeBackAction({
        hasError: false,
        hasSet: true,
        isResultScreen: false,
        isLeaderboardScreen: false,
        paletteOpen: false,
        showSubmitConfirm: true,
        showLeaveConfirm: false,
      }),
      'close_submit_confirm',
    );
    assert.equal(
      resolvePracticeBackAction({
        hasError: false,
        hasSet: true,
        isResultScreen: false,
        isLeaderboardScreen: false,
        paletteOpen: false,
        showSubmitConfirm: false,
        showLeaveConfirm: false,
      }),
      'show_leave_confirm',
    );
    assert.equal(
      resolvePracticeBackAction({
        hasError: false,
        hasSet: true,
        isResultScreen: false,
        isLeaderboardScreen: false,
        paletteOpen: false,
        showSubmitConfirm: false,
        showLeaveConfirm: true,
      }),
      'keep_leave_confirm',
    );
    assert.equal(
      resolvePracticeBackAction({
        hasError: false,
        hasSet: true,
        isResultScreen: true,
        isLeaderboardScreen: false,
        paletteOpen: false,
        showSubmitConfirm: false,
        showLeaveConfirm: false,
      }),
      'exit_to_chapter',
    );
  });

  it('resolves Student Mini App hierarchical back steps before exiting', () => {
    assert.equal(
      resolveMiniAppBackAction({
        studentLoggedIn: true,
        practiceActive: true,
        hasRefundModal: false,
        hasCheckoutModal: false,
        hasLeaderboard: false,
        hasContentBack: true,
        tab: 'courses',
      }),
      'noop',
    );
    assert.equal(
      resolveMiniAppBackAction({
        studentLoggedIn: true,
        practiceActive: false,
        hasRefundModal: false,
        hasCheckoutModal: true,
        hasLeaderboard: false,
        hasContentBack: false,
        tab: 'home',
      }),
      'close_checkout',
    );
    assert.equal(
      resolveMiniAppBackAction({
        studentLoggedIn: true,
        practiceActive: false,
        hasRefundModal: false,
        hasCheckoutModal: false,
        hasLeaderboard: false,
        hasContentBack: true,
        tab: 'courses',
      }),
      'content_back',
    );
    assert.equal(
      resolveMiniAppBackAction({
        studentLoggedIn: true,
        practiceActive: false,
        hasRefundModal: false,
        hasCheckoutModal: false,
        hasLeaderboard: false,
        hasContentBack: false,
        tab: 'courses',
      }),
      'go_home',
    );
    assert.equal(
      resolveMiniAppBackAction({
        studentLoggedIn: true,
        practiceActive: false,
        hasRefundModal: false,
        hasCheckoutModal: false,
        hasLeaderboard: false,
        hasContentBack: false,
        tab: 'home',
      }),
      'exit',
    );
  });
});
