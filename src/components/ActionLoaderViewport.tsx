import { useEffect, useState } from 'react';
import {
  subscribeActionLoader,
  type ActionLoaderSnapshot,
} from '../utils/actionLoaderStore';

/**
 * Minimal hairline spinner for buttons and inline controls.
 */
export function ActionSpinner({
  size = 'sm',
  className = '',
}: {
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const dim = size === 'xs' ? 'w-3 h-3 border-[1.5px]' : size === 'md' ? 'w-5 h-5 border-2' : 'w-3.5 h-3.5 border-[1.75px]';
  return (
    <span
      aria-hidden="true"
      className={`${dim} rounded-full border-current/25 border-t-current animate-spin shrink-0 ${className}`}
    />
  );
}

/**
 * Calm, institutional global Action Preloader.
 * Zero glow, zero neon effects — solid matte surfaces, razor-thin top reading bar,
 * and a crisp status card whenever any save/create/update/delete action is running.
 */
export function ActionLoaderViewport() {
  const [snapshot, setSnapshot] = useState<ActionLoaderSnapshot>({
    entries: [],
    activeCount: 0,
    current: null,
  });
  const [showCard, setShowCard] = useState(false);

  useEffect(() => subscribeActionLoader(setSnapshot), []);

  useEffect(() => {
    if (snapshot.activeCount === 0) {
      setShowCard(false);
      return;
    }
    const timer = window.setTimeout(() => setShowCard(true), 100);
    return () => window.clearTimeout(timer);
  }, [snapshot.activeCount]);

  if (snapshot.activeCount === 0 || !snapshot.current) return null;

  const { current, activeCount } = snapshot;

  return (
    <>
      {/* Calm top-edge 2px hairline progress bar */}
      <div
        aria-hidden="true"
        className="fixed top-0 inset-x-0 z-[170] h-[2px] bg-slate-200/80 dark:bg-white/[0.08] overflow-hidden pointer-events-none"
      >
        <div className="h-full w-1/3 bg-[#18324D] dark:bg-slate-200 animate-preloader-rail" />
      </div>

      {/* Subtle matte backdrop + understated institutional status card */}
      {showCard && (
        <div
          role="status"
          aria-live="assertive"
          aria-busy="true"
          data-testid="global-action-loader"
          className={`fixed inset-0 z-[165] flex items-center justify-center p-4 animate-action-overlay ${
            current.blocking
              ? 'bg-slate-950/[0.16] dark:bg-black/[0.38] pointer-events-auto cursor-wait'
              : 'pointer-events-none'
          }`}
        >
          <div className="relative overflow-hidden w-full max-w-[288px] rounded-[12px] border border-slate-200 dark:border-[#2A303A] bg-white dark:bg-[#14171C] px-4 py-3.5 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.18)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.72)] flex items-center gap-3.5 animate-surface-enter">
            <span
              aria-hidden="true"
              className="w-4 h-4 rounded-full border-2 border-slate-200 border-t-[#18324D] dark:border-white/15 dark:border-t-slate-100 animate-spin shrink-0"
            />

            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-slate-100 truncate">
                {current.label}
              </p>
              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {activeCount > 1 ? `${current.detail} (${activeCount})` : current.detail}
              </p>
            </div>

            {/* Quiet bottom hairline bar */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-slate-100 dark:bg-white/[0.06] overflow-hidden"
            >
              <div className="h-full w-2/5 bg-[#18324D] dark:bg-slate-300 animate-preloader-rail" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
