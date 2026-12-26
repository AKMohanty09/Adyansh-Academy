import { BrandLogo } from './BrandLogo';
import type { PublicBrandInfo } from '../shared/types';

export type ShimmerVariant =
  | 'app'
  | 'storefront'
  | 'checkout'
  | 'payment_status'
  | 'courses'
  | 'hierarchy'
  | 'mcq'
  | 'leaderboard'
  | 'profile'
  | 'admin_dashboard'
  | 'admin_courses'
  | 'admin_payments'
  | 'admin_students'
  | 'admin_student_profile'
  | 'admin_coupons'
  | 'admin_groups'
  | 'admin_live_quizzes'
  | 'admin_mcq_manager'
  | 'admin_analytics_table'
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
            <div className="px-4 pt-3.5 pb-4 space-y-3">
              <div className="flex items-center justify-between gap-2.5">
                <SkeletonBlock className="h-3.5 w-28 rounded-[6px]" />
                <SkeletonBlock className="h-5 w-16 rounded-[7px]" />
              </div>
              <div className="space-y-2">
                <SkeletonBlock className="h-5 w-4/5" />
                <SkeletonBlock className="h-3.5 w-3/5" />
              </div>
              <div className="pt-1 flex items-end justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-baseline gap-2">
                    <SkeletonBlock className="h-6 w-20" />
                    <SkeletonBlock className="h-3.5 w-12" />
                  </div>
                  <SkeletonBlock className="h-3 w-14" />
                </div>
                <div className="flex items-center gap-2">
                  <SkeletonBlock className="h-11 w-24 rounded-[12px]" />
                  <SkeletonBlock className="h-11 w-11 rounded-[12px]" />
                </div>
              </div>
              <SkeletonBlock className="h-9 w-full rounded-[10px]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'checkout') {
    return (
      <>
        <div
          role="status"
          aria-live="polite"
          aria-label={message}
          className="max-w-2xl mx-auto space-y-4 pb-28"
        >
          {/* Course Summary Horizontal Card Skeleton */}
          <div className="p-3.5 sm:p-4 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center gap-3.5 sm:gap-4">
            <SkeletonBlock className="w-[116px] sm:w-[140px] aspect-[16/9] rounded-[12px] shrink-0" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <SkeletonBlock className="h-4 w-4/5" />
              <SkeletonBlock className="h-4 w-1/2" />
              <div className="flex items-center gap-2 pt-0.5">
                <SkeletonBlock className="h-5 w-16" />
                <SkeletonBlock className="h-3.5 w-12" />
                <SkeletonBlock className="h-3.5 w-14" />
              </div>
            </div>
          </div>

          {/* Coupon Trigger Card Skeleton */}
          <div className="px-4 py-3.5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-1">
              <SkeletonBlock className="w-9 h-9 rounded-[10px] shrink-0" />
              <div className="space-y-2 flex-1 max-w-[200px]">
                <SkeletonBlock className="h-4 w-full" />
                <SkeletonBlock className="h-3 w-2/3" />
              </div>
            </div>
            <SkeletonBlock className="w-5 h-5 rounded-[6px] shrink-0" />
          </div>

          {/* Order Summary Skeleton */}
          <div className="p-4 sm:p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <SkeletonBlock className="h-5 w-36" />
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <SkeletonBlock className="h-3.5 w-44" />
                <SkeletonBlock className="h-3.5 w-16" />
              </div>
              <div className="flex items-center justify-between gap-4">
                <SkeletonBlock className="h-3.5 w-24" />
                <SkeletonBlock className="h-3.5 w-16" />
              </div>
              <div className="pt-3.5 border-t border-slate-200 dark:border-outline-variant flex items-center justify-between gap-4">
                <SkeletonBlock className="h-5 w-28" />
                <SkeletonBlock className="h-6 w-20" />
              </div>
            </div>
            <SkeletonBlock className="h-10 w-full rounded-[10px]" />
          </div>

          {/* Receipt Details Skeleton */}
          <div className="px-4 py-3.5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex items-center justify-between gap-3">
            <div className="space-y-2 flex-1 max-w-[220px]">
              <SkeletonBlock className="h-2.5 w-20" />
              <SkeletonBlock className="h-3.5 w-full" />
              <SkeletonBlock className="h-3 w-4/5" />
            </div>
            <SkeletonBlock className="h-8 w-16 rounded-[9px] shrink-0" />
          </div>

          {/* Trust Badge 3-Column Skeleton */}
          <div className="rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container px-4 py-5">
            <div className="grid grid-cols-3 gap-3 items-center">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex flex-col items-center gap-2.5">
                  <SkeletonBlock className="w-11 h-11 rounded-[12px]" />
                  <SkeletonBlock className="h-3 w-4/5" />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Sticky Bottom Slide-to-Pay Skeleton */}
        <div className="fixed bottom-0 inset-x-0 z-30 px-4 pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] bg-white/95 dark:bg-surface-lowest/95 backdrop-blur border-t border-slate-200 dark:border-outline-variant">
          <div className="max-w-2xl mx-auto">
            <SkeletonBlock className="h-[58px] w-full rounded-[16px]" />
          </div>
        </div>
      </>
    );
  }

  if (variant === 'payment_status') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={message}
        className="max-w-xl mx-auto py-6 sm:py-10"
      >
        <div className="p-6 sm:p-8 rounded-[20px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-6">
          <div className="flex flex-col items-center gap-3">
            <SkeletonBlock className="w-16 h-16 rounded-full" />
            <SkeletonBlock className="h-6 w-48" />
            <SkeletonBlock className="h-3.5 w-64 max-w-full" />
          </div>
          <div className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant flex items-center gap-3.5">
            <SkeletonBlock className="w-20 aspect-[16/10] rounded-[10px] shrink-0" />
            <div className="flex-1 space-y-2">
              <SkeletonBlock className="h-4 w-3/4" />
              <SkeletonBlock className="h-3 w-2/5" />
            </div>
          </div>
          <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant divide-y divide-slate-100 dark:divide-outline-variant">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-4 py-3 flex items-center justify-between gap-4">
                <SkeletonBlock className="h-3 w-24" />
                <SkeletonBlock className="h-3.5 w-28" />
              </div>
            ))}
          </div>
          <SkeletonBlock className="h-12 w-full rounded-[12px]" />
        </div>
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

  if (variant === 'admin_courses') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={message}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
      >
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden flex flex-col"
          >
            <SkeletonBlock className="aspect-[16/10] w-full rounded-none" />
            <div className="p-4 flex-1 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <SkeletonBlock className="h-3.5 w-16 rounded-[6px]" />
                <SkeletonBlock className="h-3.5 w-20 rounded-[6px]" />
              </div>
              <div className="space-y-2">
                <SkeletonBlock className="h-5 w-4/5" />
                <SkeletonBlock className="h-3.5 w-full" />
                <SkeletonBlock className="h-3.5 w-2/3" />
              </div>
              <div className="pt-2.5 border-t border-slate-100 dark:border-outline-variant flex items-center justify-between gap-2">
                <SkeletonBlock className="h-5 w-24" />
                <SkeletonBlock className="h-3.5 w-14" />
              </div>
            </div>
            <div className="px-3.5 py-3 border-t border-slate-100 dark:border-outline-variant flex items-center gap-1.5">
              <SkeletonBlock className="h-9 flex-1 rounded-[10px]" />
              <SkeletonBlock className="h-9 w-16 rounded-[10px]" />
              <SkeletonBlock className="h-9 w-9 rounded-[10px]" />
              <SkeletonBlock className="h-9 w-9 rounded-[10px]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'admin_payments') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-4">
        <div className="p-3 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container flex flex-col sm:flex-row gap-2.5">
          <SkeletonBlock className="h-10 flex-1 rounded-[11px]" />
          <SkeletonBlock className="h-10 w-full sm:w-48 rounded-[11px]" />
        </div>
        <div className="flex items-center justify-between gap-2">
          <SkeletonBlock className="h-3.5 w-52" />
          <SkeletonBlock className="h-3.5 w-20" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <SkeletonBlock className="h-4 w-28" />
                <SkeletonBlock className="h-3.5 w-16" />
              </div>
              <div className="flex items-start justify-between gap-2">
                <SkeletonBlock className="h-4 w-3/5" />
                <SkeletonBlock className="h-5 w-16" />
              </div>
              <div className="pt-2.5 border-t border-slate-100 dark:border-outline-variant flex items-center gap-2.5">
                <SkeletonBlock className="w-8 h-8 rounded-full shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <SkeletonBlock className="h-3.5 w-32" />
                  <SkeletonBlock className="h-3 w-40" />
                </div>
              </div>
              <SkeletonBlock className="h-9 w-full rounded-[10px]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'admin_students') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="p-4 sm:p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <SkeletonBlock className="w-11 h-11 rounded-full shrink-0" />
                <div className="space-y-2 flex-1 min-w-0">
                  <SkeletonBlock className="h-4 w-40 max-w-full" />
                  <SkeletonBlock className="h-3 w-28 max-w-full" />
                </div>
              </div>
              <SkeletonBlock className="h-4 w-14 rounded-[6px] shrink-0" />
            </div>
            <div className="pt-3 border-t border-slate-100 dark:border-outline-variant flex items-center justify-between gap-3">
              <SkeletonBlock className="h-3.5 w-44" />
              <SkeletonBlock className="h-8 w-24 rounded-[10px]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'admin_student_profile') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-200 dark:border-outline-variant">
          <div className="space-y-2">
            <SkeletonBlock className="h-3 w-36" />
            <SkeletonBlock className="h-3 w-44" />
          </div>
          <div className="flex items-center gap-2">
            <SkeletonBlock className="h-9 w-24 rounded-[10px]" />
            <SkeletonBlock className="h-9 w-24 rounded-[10px]" />
          </div>
        </div>
        <div className="flex gap-2">
          <SkeletonBlock className="h-9 w-36 rounded-[10px]" />
          <SkeletonBlock className="h-9 w-32 rounded-[10px]" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/70 dark:bg-surface-container space-y-2"
            >
              <SkeletonBlock className="h-3 w-20" />
              <SkeletonBlock className="h-6 w-14" />
            </div>
          ))}
        </div>
        <div className="space-y-2.5">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="p-3.5 rounded-[14px] border border-slate-200 dark:border-outline-variant flex items-center justify-between gap-3"
            >
              <div className="space-y-1.5 flex-1">
                <SkeletonBlock className="h-4 w-48" />
                <SkeletonBlock className="h-3 w-32" />
              </div>
              <SkeletonBlock className="h-5 w-16 rounded-[8px]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'admin_coupons') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={message}
        className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden"
      >
        <div className="px-4 py-3 bg-slate-50 dark:bg-surface-low border-b border-slate-200 dark:border-outline-variant grid grid-cols-6 gap-4">
          <SkeletonBlock className="h-3.5 w-16" />
          <SkeletonBlock className="h-3.5 w-16" />
          <SkeletonBlock className="h-3.5 w-20" />
          <SkeletonBlock className="h-3.5 w-14" />
          <SkeletonBlock className="h-3.5 w-20" />
          <SkeletonBlock className="h-3.5 w-16 ml-auto" />
        </div>
        <div className="divide-y divide-slate-100 dark:divide-outline-variant">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="px-4 py-3.5 grid grid-cols-6 items-center gap-4">
              <SkeletonBlock className="h-4 w-24" />
              <SkeletonBlock className="h-3.5 w-16" />
              <SkeletonBlock className="h-3.5 w-24" />
              <SkeletonBlock className="h-3.5 w-12" />
              <SkeletonBlock className="h-3.5 w-20" />
              <div className="flex justify-end gap-1.5">
                <SkeletonBlock className="h-8 w-8 rounded-[8px]" />
                <SkeletonBlock className="h-8 w-8 rounded-[8px]" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'admin_groups') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4"
          >
            <div className="flex items-start gap-3.5">
              <SkeletonBlock className="w-12 h-12 rounded-[14px] shrink-0" />
              <div className="flex-1 space-y-2 min-w-0">
                <SkeletonBlock className="h-4 w-3/5" />
                <SkeletonBlock className="h-3.5 w-2/5" />
              </div>
              <SkeletonBlock className="h-4 w-20 rounded-[6px] shrink-0" />
            </div>
            <SkeletonBlock className="h-12 w-full rounded-[12px]" />
            <div className="flex flex-wrap gap-2">
              <SkeletonBlock className="h-9 w-28 rounded-[10px]" />
              <SkeletonBlock className="h-9 w-32 rounded-[10px]" />
              <SkeletonBlock className="h-9 w-20 rounded-[10px]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'admin_live_quizzes') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-3.5">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="p-5 rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3.5"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-2 flex-1">
                <SkeletonBlock className="h-3.5 w-44" />
                <SkeletonBlock className="h-5 w-64 max-w-full" />
                <SkeletonBlock className="h-3 w-48" />
              </div>
              <div className="flex flex-wrap gap-2">
                <SkeletonBlock className="h-9 w-28 rounded-[10px]" />
                <SkeletonBlock className="h-9 w-24 rounded-[10px]" />
                <SkeletonBlock className="h-9 w-9 rounded-[10px]" />
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'admin_mcq_manager') {
    return (
      <div role="status" aria-live="polite" aria-label={message} className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SkeletonBlock className="h-9 w-64 rounded-[11px]" />
          <SkeletonBlock className="h-9 w-56 rounded-[11px]" />
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-6 p-5 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-4">
            <SkeletonBlock className="h-5 w-40" />
            <SkeletonBlock className="h-24 w-full rounded-[12px]" />
            <div className="space-y-2.5">
              {[0, 1, 2, 3].map((i) => (
                <SkeletonBlock key={i} className="h-9 w-full rounded-[10px]" />
              ))}
            </div>
            <SkeletonBlock className="h-16 w-full rounded-[10px]" />
            <SkeletonBlock className="h-10 w-full rounded-[12px]" />
          </div>
          <div className="xl:col-span-6 space-y-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="p-4 rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <SkeletonBlock className="h-3.5 w-44" />
                  <SkeletonBlock className="h-3.5 w-20" />
                </div>
                <SkeletonBlock className="h-4 w-5/6" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <SkeletonBlock className="h-8 w-full rounded-[8px]" />
                  <SkeletonBlock className="h-8 w-full rounded-[8px]" />
                  <SkeletonBlock className="h-8 w-full rounded-[8px]" />
                  <SkeletonBlock className="h-8 w-full rounded-[8px]" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'admin_analytics_table') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={message}
        className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container overflow-hidden"
      >
        <div className="px-4 py-3 bg-slate-50 dark:bg-surface-low border-b border-slate-200 dark:border-outline-variant grid grid-cols-5 gap-4">
          <SkeletonBlock className="h-3.5 w-28 col-span-2" />
          <SkeletonBlock className="h-3.5 w-16" />
          <SkeletonBlock className="h-3.5 w-16 ml-auto" />
          <SkeletonBlock className="h-3.5 w-16 ml-auto" />
        </div>
        <div className="divide-y divide-slate-100 dark:divide-outline-variant">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="px-4 py-3.5 grid grid-cols-5 items-center gap-4">
              <div className="col-span-2 space-y-1.5">
                <SkeletonBlock className="h-4 w-4/5" />
                <SkeletonBlock className="h-3 w-3/5" />
              </div>
              <SkeletonBlock className="h-3.5 w-20" />
              <SkeletonBlock className="h-3.5 w-12 ml-auto" />
              <SkeletonBlock className="h-3.5 w-16 ml-auto" />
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
  const tagline = brand?.brandTagline || 'Learn. Practice. Achieve.';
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
      {/* Top edge razor progress rail */}
      {fullScreen && (
        <div
          aria-hidden="true"
          className="fixed top-0 inset-x-0 h-[3px] bg-slate-200/60 dark:bg-white/[0.06] overflow-hidden z-20"
        >
          <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-[var(--brand-primary)] to-amber-300 shadow-[0_0_16px_rgba(245,166,35,0.75)] animate-preloader-rail" />
        </div>
      )}

      {/* Architectural dual ambient glow */}
      {fullScreen && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[540px] h-[540px] rounded-full bg-[var(--brand-primary)]/[0.11] dark:bg-[var(--brand-primary)]/[0.09] blur-[120px] animate-pulse-glow" />
          <div className="absolute top-1/2 left-1/2 -translate-x-[35%] -translate-y-[65%] w-[360px] h-[360px] rounded-full bg-sky-400/[0.08] dark:bg-sky-400/[0.05] blur-[100px]" />
        </div>
      )}

      <div className="relative z-10 w-full max-w-[340px] rounded-[28px] border border-slate-200/85 dark:border-white/[0.08] bg-white/90 dark:bg-surface-container/88 backdrop-blur-2xl px-8 py-9 text-center shadow-[0_28px_70px_-24px_rgba(5,21,31,0.22),0_2px_10px_-2px_rgba(5,21,31,0.06)] dark:shadow-[0_32px_80px_-20px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] space-y-6 animate-surface-enter">
        {/* Precision concentric orbital spinner framing the brand logo */}
        <div className="relative mx-auto w-[104px] h-[104px] flex items-center justify-center">
          <svg
            aria-hidden="true"
            viewBox="0 0 104 104"
            className="w-full h-full absolute inset-0 overflow-visible"
          >
            {/* Outer subtle dashed counter-rotating track */}
            <circle
              cx="52"
              cy="52"
              r="48"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.2"
              strokeDasharray="3 6"
              className="text-slate-300/90 dark:text-white/[0.12] animate-orbit-reverse"
            />
            {/* Base track */}
            <circle
              cx="52"
              cy="52"
              r="41"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              className="text-slate-200/80 dark:text-white/[0.08]"
            />
            {/* Luminous sweeping primary arc */}
            <circle
              cx="52"
              cy="52"
              r="41"
              fill="none"
              stroke="var(--brand-primary)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray="78 180"
              className="animate-orbit-slow origin-center drop-shadow-[0_0_8px_rgba(245,166,35,0.55)]"
            />
          </svg>

          <div className="relative z-10 w-[64px] h-[64px] rounded-[20px] border border-[var(--brand-border)] bg-white dark:bg-surface-high shadow-sm flex items-center justify-center overflow-hidden">
            <div aria-hidden="true" className="shimmer absolute inset-0 opacity-45" />
            <div className="relative z-10">
              <BrandLogo name={platformName} logoUrl={brand?.logoUrl} size="lg" />
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="font-display text-[19px] font-bold tracking-tight text-slate-900 dark:text-on-surface">
            {platformName}
          </p>
          <p className="text-[11px] font-medium tracking-[0.14em] uppercase text-slate-400 dark:text-outline">
            {tagline}
          </p>
        </div>

        {/* Sleek dual-tone shimmer bar + animated loading status */}
        <div className="space-y-2.5 pt-0.5">
          <div className="h-[4px] w-full rounded-full bg-slate-200/80 dark:bg-white/[0.07] overflow-hidden">
            <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-[var(--brand-primary)]/40 via-[var(--brand-primary)] to-amber-300 shadow-[0_0_12px_rgba(245,166,35,0.5)] animate-preloader-rail" />
          </div>
          <div className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-600 dark:text-on-surface-variant">
            <span>{message}</span>
            <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
              <span className="w-1 h-1 rounded-full bg-[var(--brand-primary)] animate-loader-dot" />
              <span className="w-1 h-1 rounded-full bg-[var(--brand-primary)] animate-loader-dot [animation-delay:180ms]" />
              <span className="w-1 h-1 rounded-full bg-[var(--brand-primary)] animate-loader-dot [animation-delay:360ms]" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
