import { BrandLogo } from './BrandLogo';
import type { PublicBrandInfo } from '../shared/types';

export type ShimmerVariant =
  | 'app'
  | 'storefront'
  | 'courses'
  | 'hierarchy'
  | 'mcq'
  | 'leaderboard'
  | 'profile'
  | 'admin_dashboard'
  | 'admin_list'
  | 'admin_settings';

interface AppPreloaderProps {
  brand?: Pick<PublicBrandInfo, 'platformName' | 'logoUrl' | 'brandTagline'>;
  message?: string;
  fullScreen?: boolean;
  variant?: ShimmerVariant;
}

function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`shimmer rounded-[10px] ${className}`} />;
}

export function AppPreloader({
  brand,
  message = 'Loading...',
  fullScreen = true,
  variant = 'app',
}: AppPreloaderProps) {
  if (variant === 'storefront') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={message}
        className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
      >
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden flex flex-col"
          >
            <SkeletonBlock className="aspect-[16/9] w-full rounded-none" />
            <div className="p-4 sm:p-5 space-y-3.5">
              <div className="space-y-2">
                <SkeletonBlock className="h-5 w-4/5" />
                <SkeletonBlock className="h-3.5 w-full" />
                <SkeletonBlock className="h-3.5 w-2/3" />
              </div>
              <div className="grid grid-cols-3 gap-2 p-2.5 rounded-[12px] bg-slate-50 dark:bg-surface-low border border-slate-200/70 dark:border-outline-variant/70">
                <SkeletonBlock className="h-7 w-full rounded-[8px]" />
                <SkeletonBlock className="h-7 w-full rounded-[8px]" />
                <SkeletonBlock className="h-7 w-full rounded-[8px]" />
              </div>
              <div className="pt-3 border-t border-slate-100 dark:border-outline-variant flex items-center justify-between gap-3">
                <div className="space-y-1.5">
                  <SkeletonBlock className="h-2.5 w-14" />
                  <SkeletonBlock className="h-6 w-20" />
                </div>
                <SkeletonBlock className="h-11 w-32 rounded-[12px]" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'courses') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container p-3 sm:p-3.5 flex items-center gap-3.5 sm:gap-4"
          >
            <SkeletonBlock className="w-32 sm:w-40 aspect-[16/9] shrink-0" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <SkeletonBlock className="h-4 w-4/5" />
              <div className="flex items-center justify-between gap-2">
                <SkeletonBlock className="h-3.5 w-28" />
                <SkeletonBlock className="h-5 w-14 rounded-full" />
              </div>
              <SkeletonBlock className="h-1.5 w-full rounded-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'hierarchy') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="p-4 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center gap-3.5"
            >
              <SkeletonBlock className="w-11 h-11 rounded-[12px] shrink-0" />
              <div className="flex-1 space-y-2 min-w-0">
                <SkeletonBlock className="h-4 w-3/4" />
                <SkeletonBlock className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'profile') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-6">
        <div className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0 flex-1">
            <SkeletonBlock className="w-14 h-14 rounded-full shrink-0" />
            <div className="space-y-2 flex-1 max-w-xs">
              <SkeletonBlock className="h-3 w-36" />
              <SkeletonBlock className="h-5 w-44" />
              <SkeletonBlock className="h-3 w-32" />
            </div>
          </div>
          <SkeletonBlock className="h-9 w-28 rounded-[12px] shrink-0" />
        </div>
        <div className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3">
          <SkeletonBlock className="h-4 w-36" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="py-3 flex items-center justify-between gap-3 border-t border-slate-100 dark:border-outline-variant">
              <div className="space-y-1.5 flex-1">
                <SkeletonBlock className="h-4 w-48" />
                <SkeletonBlock className="h-3 w-32" />
              </div>
              <SkeletonBlock className="h-7 w-20 rounded-[8px]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'mcq') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="max-w-4xl mx-auto p-4 sm:p-6 space-y-5">
        <div className="h-1.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-surface-highest">
          <SkeletonBlock className="h-full w-1/3 rounded-full" />
        </div>
        <div className="flex items-center justify-between gap-3">
          <SkeletonBlock className="h-8 w-36 rounded-[10px]" />
          <div className="flex gap-2">
            <SkeletonBlock className="h-10 w-28 rounded-[12px]" />
            <SkeletonBlock className="h-10 w-20 rounded-[12px]" />
          </div>
        </div>
        <div className="space-y-2">
          <SkeletonBlock className="h-6 w-2/3" />
          <SkeletonBlock className="h-3.5 w-1/2" />
        </div>
        <div className="p-5 sm:p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
          <SkeletonBlock className="h-3.5 w-40" />
          <div className="space-y-2">
            <SkeletonBlock className="h-5 w-full" />
            <SkeletonBlock className="h-5 w-4/5" />
          </div>
          <div className="space-y-2.5 pt-2">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="p-3.5 rounded-[12px] border border-slate-200 dark:border-outline-variant flex items-center gap-3"
              >
                <SkeletonBlock className="w-6 h-6 rounded-full shrink-0" />
                <SkeletonBlock className="h-4 flex-1 max-w-[75%]" />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-outline-variant">
            <div className="flex gap-2">
              <SkeletonBlock className="h-10 w-28 rounded-[10px]" />
              <SkeletonBlock className="h-10 w-16 rounded-[10px]" />
            </div>
            <div className="flex gap-2">
              <SkeletonBlock className="h-10 w-20 rounded-[10px]" />
              <SkeletonBlock className="h-10 w-28 rounded-[12px]" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'leaderboard') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-5">
        <div className="space-y-2 text-center">
          <SkeletonBlock className="h-5 w-48 mx-auto" />
          <SkeletonBlock className="h-3.5 w-64 mx-auto" />
        </div>
        <div className="rounded-[16px] p-6 bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant">
          <div className="grid grid-cols-3 items-end gap-3 max-w-md mx-auto pt-4">
            <div className="flex flex-col items-center gap-2">
              <SkeletonBlock className="w-12 h-12 rounded-full" />
              <SkeletonBlock className="h-3 w-16" />
              <SkeletonBlock className="w-full h-24 rounded-t-[16px] rounded-b-none" />
            </div>
            <div className="flex flex-col items-center gap-2">
              <SkeletonBlock className="w-16 h-16 rounded-full" />
              <SkeletonBlock className="h-3 w-20" />
              <SkeletonBlock className="w-full h-32 rounded-t-[16px] rounded-b-none" />
            </div>
            <div className="flex flex-col items-center gap-2">
              <SkeletonBlock className="w-12 h-12 rounded-full" />
              <SkeletonBlock className="h-3 w-16" />
              <SkeletonBlock className="w-full h-20 rounded-t-[16px] rounded-b-none" />
            </div>
          </div>
        </div>
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-[16px] bg-white dark:bg-surface-container border border-slate-200 dark:border-outline-variant flex items-center gap-3"
            >
              <SkeletonBlock className="w-7 h-5 shrink-0" />
              <SkeletonBlock className="w-10 h-10 rounded-full shrink-0" />
              <div className="flex-1 space-y-2">
                <SkeletonBlock className="h-4 w-36" />
                <SkeletonBlock className="h-3 w-24" />
              </div>
              <div className="space-y-1.5 text-right">
                <SkeletonBlock className="h-4 w-16 ml-auto" />
                <SkeletonBlock className="h-3 w-12 ml-auto" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'admin_dashboard') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <SkeletonBlock className="h-8 w-52" />
          <SkeletonBlock className="h-10 w-36 rounded-[12px]" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="p-3.5 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-2.5"
            >
              <SkeletonBlock className="h-3.5 w-24 sm:w-28" />
              <SkeletonBlock className="h-7 w-20 sm:w-24" />
              <SkeletonBlock className="h-3 w-28 sm:w-36" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
            >
              <SkeletonBlock className="h-4 w-48" />
              <SkeletonBlock className="h-60 w-full rounded-[12px]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'admin_list') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3.5 min-w-0 flex-1">
              <SkeletonBlock className="w-10 h-10 rounded-[12px] shrink-0" />
              <div className="space-y-2 flex-1 min-w-0">
                <SkeletonBlock className="h-4 w-2/5 max-w-[220px]" />
                <SkeletonBlock className="h-3 w-3/5 max-w-[340px]" />
              </div>
            </div>
            <SkeletonBlock className="h-8 w-24 rounded-[10px] shrink-0" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'admin_settings') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-5 max-w-4xl">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-56" />
          <SkeletonBlock className="h-4 w-80 max-w-full" />
        </div>
        {[0, 1].map((i) => (
          <div
            key={i}
            className="p-6 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
          >
            <SkeletonBlock className="h-5 w-44" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <SkeletonBlock className="h-11 w-full rounded-[12px]" />
              <SkeletonBlock className="h-11 w-full rounded-[12px]" />
              <SkeletonBlock className="h-11 w-full rounded-[12px]" />
              <SkeletonBlock className="h-11 w-full rounded-[12px]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  // Branded Full-Screen Preloader (app boot & session verification)
  const platformName = brand?.platformName || 'Adyansh Academy';
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`${platformName} — ${message}`}
      className={
        fullScreen
          ? 'min-h-screen w-full relative overflow-hidden bg-slate-50 dark:bg-surface text-slate-900 dark:text-on-surface flex items-center justify-center p-6'
          : 'w-full py-12 flex items-center justify-center p-4'
      }
    >
      {/* Subtle architectural ambient glow */}
      {fullScreen && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60 dark:opacity-100"
        >
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[520px] rounded-full bg-[var(--brand-primary)]/10 blur-[110px]" />
        </div>
      )}

      <div className="relative z-10 w-full max-w-sm rounded-[24px] border border-slate-200/90 dark:border-outline-variant bg-white/95 dark:bg-surface-container/95 backdrop-blur-md p-8 text-center shadow-[0_24px_60px_-24px_rgba(5,21,31,0.22)] dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.75)] space-y-5 animate-surface-enter">
        <div className="mx-auto w-16 h-16 rounded-[18px] border border-[var(--brand-border)] bg-[var(--brand-soft)] flex items-center justify-center relative overflow-hidden">
          <div aria-hidden="true" className="shimmer absolute inset-0 opacity-60" />
          <div className="relative z-10">
            <BrandLogo name={platformName} logoUrl={brand?.logoUrl} size="lg" />
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-on-surface">
            {platformName}
          </p>
          <p className="text-xs font-medium text-slate-600 dark:text-on-surface-variant">
            {message}
          </p>
        </div>

        {/* Sleek indeterminate shimmer progress rail */}
        <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-surface-highest overflow-hidden">
          <div className="h-full w-1/3 rounded-full bg-[var(--brand-primary)] animate-preloader-rail" />
        </div>
      </div>
    </div>
  );
}
