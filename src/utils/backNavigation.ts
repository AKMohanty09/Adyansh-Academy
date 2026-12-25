import { useEffect, useRef, useState } from 'react';
import type { AdminSection } from '../components/admin/AdminLayout';

export type AdminBackResolution = 'close_drawer' | 'header_back' | 'go_dashboard' | 'exit';

export function resolveAdminBackAction(params: {
  drawerOpen: boolean;
  hasHeaderBack: boolean;
  section: AdminSection;
}): AdminBackResolution {
  if (params.drawerOpen) return 'close_drawer';
  if (params.hasHeaderBack) return 'header_back';
  if (params.section !== 'dashboard') return 'go_dashboard';
  return 'exit';
}

export type PracticeBackResolution =
  | 'exit_to_chapter'
  | 'close_leaderboard'
  | 'close_palette'
  | 'close_submit_confirm'
  | 'keep_leave_confirm'
  | 'show_leave_confirm';

export function resolvePracticeBackAction(params: {
  hasError: boolean;
  hasSet: boolean;
  isResultScreen: boolean;
  isLeaderboardScreen: boolean;
  paletteOpen: boolean;
  showSubmitConfirm: boolean;
  showLeaveConfirm: boolean;
}): PracticeBackResolution {
  if (params.hasError || !params.hasSet) return 'exit_to_chapter';
  if (params.isLeaderboardScreen) return 'close_leaderboard';
  if (params.isResultScreen) return 'exit_to_chapter';
  if (params.paletteOpen) return 'close_palette';
  if (params.showSubmitConfirm) return 'close_submit_confirm';
  if (params.showLeaveConfirm) return 'keep_leave_confirm';
  return 'show_leave_confirm';
}

export type MiniAppBackResolution =
  | 'noop'
  | 'close_refund'
  | 'close_checkout'
  | 'close_leaderboard'
  | 'content_back'
  | 'go_home'
  | 'exit';

export function resolveMiniAppBackAction(params: {
  studentLoggedIn: boolean;
  practiceActive: boolean;
  hasRefundModal: boolean;
  hasCheckoutModal: boolean;
  hasLeaderboard: boolean;
  hasContentBack: boolean;
  tab: 'home' | 'courses' | 'profile';
}): MiniAppBackResolution {
  if (!params.studentLoggedIn || params.practiceActive) return 'noop';
  if (params.hasRefundModal) return 'close_refund';
  if (params.hasCheckoutModal) return 'close_checkout';
  if (params.hasLeaderboard) return 'close_leaderboard';
  if (params.hasContentBack) return 'content_back';
  if (params.tab !== 'home') return 'go_home';
  return 'exit';
}

interface TelegramBackButtonApi {
  show?: () => void;
  hide?: () => void;
  onClick?: (cb: () => void) => void;
  offClick?: (cb: () => void) => void;
}

const activeGuardTokens = new Set<symbol>();

function hasHistoryGuard(): boolean {
  try {
    const state = window.history.state as { adyanshGuard?: boolean } | null;
    return Boolean(state && state.adyanshGuard === true);
  } catch {
    return false;
  }
}

function pushHistoryGuard(): void {
  try {
    if (!hasHistoryGuard()) {
      window.history.pushState({ adyanshGuard: true }, '');
    }
  } catch {
    // Ignore history API restrictions in embedded contexts
  }
}

/**
 * Intercepts Android hardware/gesture Back (browser popstate) and optional Telegram
 * Mini App BackButton whenever `enabled` is true so users step backward inside
 * the app (or trigger a CBT exit confirmation dialog) instead of closing the app.
 */
export function useHardwareBackNavigation({
  enabled,
  onBack,
  syncTelegramBackButton = false,
}: {
  enabled: boolean;
  onBack: () => void;
  syncTelegramBackButton?: boolean;
}) {
  const [popVersion, setPopVersion] = useState(0);
  const enabledRef = useRef(enabled);
  const onBackRef = useRef(onBack);
  const tokenRef = useRef<symbol | null>(null);
  if (!tokenRef.current) {
    tokenRef.current = Symbol('backGuard');
  }

  enabledRef.current = enabled;
  onBackRef.current = onBack;

  // Register/unregister this active guard and ensure sentinel history entry exists
  useEffect(() => {
    const token = tokenRef.current!;
    if (enabled) {
      activeGuardTokens.add(token);
      pushHistoryGuard();
    } else {
      activeGuardTokens.delete(token);
      window.setTimeout(() => {
        if (activeGuardTokens.size === 0 && hasHistoryGuard()) {
          try {
            window.history.back();
          } catch {
            // ignore
          }
        }
      }, 0);
    }

    return () => {
      activeGuardTokens.delete(token);
    };
  }, [enabled, popVersion]);

  // Listen for browser/Android hardware back button (popstate)
  useEffect(() => {
    if (!enabled) return;

    const handlePopState = () => {
      if (!enabledRef.current) return;
      onBackRef.current();
      setPopVersion((v) => v + 1);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [enabled]);

  // Sync native Telegram Mini App BackButton if inside Telegram
  useEffect(() => {
    if (!syncTelegramBackButton) return;
    const backBtn = (
      window as unknown as {
        Telegram?: { WebApp?: { BackButton?: TelegramBackButtonApi } };
      }
    ).Telegram?.WebApp?.BackButton;
    if (!backBtn) return;

    if (!enabled) {
      try {
        backBtn.hide?.();
      } catch {
        // ignore
      }
      return;
    }

    const handleTgBack = () => {
      if (enabledRef.current) {
        onBackRef.current();
      }
    };

    try {
      backBtn.show?.();
      backBtn.onClick?.(handleTgBack);
    } catch {
      // ignore
    }

    return () => {
      try {
        backBtn.offClick?.(handleTgBack);
        if (activeGuardTokens.size === 0) {
          backBtn.hide?.();
        }
      } catch {
        // ignore
      }
    };
  }, [enabled, syncTelegramBackButton]);
}
