import { useEffect, useState } from 'react';
import {
  subscribeActionLoader,
  type ActionLoaderSnapshot,
} from '../utils/actionLoaderStore';

/**
 * Reusable precision circular spinner for buttons and compact controls.
 */
export function ActionSpinner({
  size = 'sm',
  className = '',
}: {
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const dim = size === 'xs' ? 'w-3 h-3' : size === 'md' ? 'w-5 h-5' : 'w-3.5 h-3.5';
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`${dim} animate-loader-arc shrink-0 ${className}`}
    >
      <circle
        cx="12"
        cy="12"
        r="9.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeOpacity="0.24"
      />
      <path
        d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Global Action Preloader mounted once in App.tsx.
 * Automatically renders a sleek top shimmer progress bar and a crisp frosted-glass
 * preloader card whenever any mutation or wrapped async action is in progress.
 */
export function ActionLoaderViewport() {
  const [snapshot, setSnapshot] = useState<ActionLoaderSnapshot>({
    entries: [],
    activeCount: 0,
    current: null,
  });
  const [showCard, setShowCard] = useState(false);

  useEffect(() => subscribeActionLoader(setSnapshot), []);

  // Avoid jarring flash for ultra-fast (<110ms) responses while keeping instant top-rail feedback
  useEffect(() => {
    if (snapshot.activeCount === 0) {
      setShowCard(false);
      return;
    }
    const timer = window.setTimeout(() => setShowCard(true), 110);
    return () => window.clearTimeout(timer);
  }, [snapshot.activeCount]);

  if (snapshot.activeCount === 0 || !snapshot.current) return null;

  const { current, activeCount } = snapshot;

  return (
    <>
      {/* Instant top-edge luminous shimmer progress bar */}
      <div
        aria-hidden="true"
        className="fixed top-0 inset-x-0 z-[170] h-[3px] bg-slate-900/[0.06] dark:bg-white/[0.06] overflow-hidden pointer-events-none"
      >
        <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-[var(--brand-primary)] to-amber-300 shadow-[0_0_14px_rgba(245,166,35,0.85)] animate-preloader-rail" />
      </div>

      {/* Frosted glass blocking veil + precision Action Preloader card */}
      {showCard && (
        <div
          role="status"
          aria-live="assertive"
          aria-busy="true"
          data-testid="global-action-loader"
          className={`fixed inset-0 z-[165] flex items-center justify-center p-4 animate-action-overlay ${
            current.blocking
              ? 'bg-slate-950/[0.22] dark:bg-black/[0.45] backdrop-blur-[2.5px] pointer-events-auto cursor-wait'
              : 'pointer-events-none'
          }`}
        >
          <div className="relative overflow-hidden w-full max-w-[300px] rounded-[22px] border border-slate-200/90 dark:border-white/[0.1] bg-white/95 dark:bg-surface-container/95 backdrop-blur-2xl px-5 py-5 shadow-[0_28px_70px_-18px_rgba(5,21,31,0.34),0_4px_14px_-4px_rgba(5,21,31,0.12)] dark:shadow-[0_32px_80px_-16px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.06)] flex items-center gap-4 animate-action-card">
            {/* Dual-ring luminous spinner */}
            <div className="relative w-12 h-12 rounded-[14px] bg-[var(--brand-soft)] border border-[var(--brand-border)] flex items-center justify-center shrink-0 overflow-hidden">
              <div aria-hidden="true" className="shimmer absolute inset-0 opacity-45" />
              <svg
                aria-hidden="true"
                viewBox="0 0 36 36"
                className="relative z-10 w-7 h-7 overflow-visible"
              >
                <circle
                  cx="18"
                  cy="18"
                  r="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  className="text-slate-300/80 dark:text-white/[0.14]"
                />
                <circle
                  cx="18"
                  cy="18"
                  r="14"
                  fill="none"
                  stroke="var(--brand-primary)"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeDasharray="28 60"
                  className="animate-loader-arc origin-center drop-shadow-[0_0_6px_rgba(245,166,35,0.6)]"
                />
              </svg>
            </div>

            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5">
                <p className="font-display text-[14px] font-bold text-slate-900 dark:text-on-surface truncate">
                  {current.label}
                </p>
                <span className="inline-flex items-center gap-[2px] pt-0.5 shrink-0" aria-hidden="true">
                  <span className="w-1 h-1 rounded-full bg-[var(--brand-primary)] animate-loader-dot" />
                  <span className="w-1 h-1 rounded-full bg-[var(--brand-primary)] animate-loader-dot [animation-delay:180ms]" />
                  <span className="w-1 h-1 rounded-full bg-[var(--brand-primary)] animate-loader-dot [animation-delay:360ms]" />
                </span>
              </div>
              <p className="text-[11.5px] leading-snug text-slate-500 dark:text-on-surface-variant truncate">
                {activeCount > 1 ? `${current.detail} (${activeCount} tasks)` : current.detail}
              </p>
            </div>

            {/* Bottom shimmer progress rail */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] bg-slate-900/[0.05] dark:bg-white/[0.06] overflow-hidden"
            >
              <div className="h-full w-2/5 bg-gradient-to-r from-transparent via-[var(--brand-primary)] to-amber-300 animate-preloader-rail" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
