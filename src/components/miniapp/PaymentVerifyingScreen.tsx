import { useEffect, useState } from 'react';
import { Check, Loader2, Lock, ShieldCheck } from 'lucide-react';

interface PaymentVerifyingScreenProps {
  courseName: string;
  amountLabel: string;
  brandName?: string;
}

const VERIFICATION_STEPS = [
  {
    title: 'Confirming Razorpay signature',
    detail: 'Matching cryptographic payment proof with our server',
  },
  {
    title: 'Verifying payment capture status',
    detail: 'Checking real-time settlement directly with Razorpay',
  },
  {
    title: 'Activating course & preparing receipt',
    detail: 'Unlocking your batch and generating official PDF receipt',
  },
];

export function PaymentVerifyingScreen({
  courseName,
  amountLabel,
  brandName = 'ADYANSH ACADEMY',
}: PaymentVerifyingScreenProps) {
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    const t1 = window.setTimeout(() => setActiveStep(1), 1100);
    const t2 = window.setTimeout(() => setActiveStep(2), 2400);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-50 dark:bg-surface-lowest text-slate-900 dark:text-on-surface overflow-y-auto"
    >
      {/* Subtle architectural background ambiance */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div
          className="absolute left-1/2 top-1/3 -translate-x-1/2 -translate-y-1/2 w-[520px] h-[520px] rounded-full blur-3xl opacity-35 dark:opacity-25 animate-pulse-glow"
          style={{
            background:
              'radial-gradient(circle, rgba(245,166,35,0.28) 0%, rgba(16,185,129,0.12) 45%, transparent 72%)',
          }}
        />
        <div
          className="absolute inset-0 opacity-[0.035] dark:opacity-[0.045]"
          style={{
            backgroundImage:
              'linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)',
            backgroundSize: '40px 40px',
          }}
        />
      </div>

      <div className="relative w-full max-w-md rounded-[26px] border border-slate-200/90 dark:border-outline-variant bg-white/95 dark:bg-surface-container/95 backdrop-blur-md p-6 sm:p-8 shadow-[0_28px_70px_-24px_rgba(15,23,42,0.18)] dark:shadow-[0_32px_80px_-24px_rgba(0,0,0,0.9)] space-y-6 animate-surface-enter">
        {/* Top brand mark hairline */}
        <div className="flex items-center justify-between gap-3">
          <span className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-outline truncate">
            {brandName}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-emerald-700 dark:text-success shrink-0">
            <Lock className="w-3 h-3" />
            256-bit Encrypted
          </span>
        </div>

        {/* Animated Orbital Shield Core */}
        <div className="flex flex-col items-center text-center space-y-4">
          <div className="relative w-28 h-28 flex items-center justify-center">
            {/* Soft radial halo */}
            <div
              aria-hidden="true"
              className="absolute inset-2 rounded-full bg-amber-400/15 dark:bg-[var(--brand-primary)]/15 blur-md animate-pulse-glow"
            />
            {/* Expanding radar ring */}
            <div
              aria-hidden="true"
              className="absolute inset-1 rounded-full border border-emerald-500/35 dark:border-success/35 animate-status-ring"
            />
            {/* Dual orbital precision rings */}
            <svg
              aria-hidden="true"
              viewBox="0 0 112 112"
              className="absolute inset-0 w-full h-full"
            >
              <circle
                cx="56"
                cy="56"
                r="50"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
                className="text-slate-200 dark:text-outline-variant"
              />
              <g className="animate-orbit-slow">
                <circle
                  cx="56"
                  cy="56"
                  r="50"
                  fill="none"
                  stroke="url(#verifyAmberArc)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray="88 230"
                />
              </g>
              <g className="animate-orbit-reverse">
                <circle
                  cx="56"
                  cy="56"
                  r="41"
                  fill="none"
                  stroke="url(#verifyEmeraldArc)"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeDasharray="52 210"
                />
              </g>
              <defs>
                <linearGradient id="verifyAmberArc" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#F5A623" stopOpacity="1" />
                  <stop offset="100%" stopColor="#F5A623" stopOpacity="0.08" />
                </linearGradient>
                <linearGradient id="verifyEmeraldArc" x1="1" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10B981" stopOpacity="0.95" />
                  <stop offset="100%" stopColor="#10B981" stopOpacity="0.05" />
                </linearGradient>
              </defs>
            </svg>

            {/* Center Shield Emblem */}
            <div className="relative w-16 h-16 rounded-full bg-gradient-to-br from-amber-50 to-white dark:from-surface-high dark:to-surface-lowest border border-amber-300/70 dark:border-[var(--brand-border)] shadow-inner flex items-center justify-center text-amber-600 dark:text-[var(--brand-primary-light)]">
              <ShieldCheck className="w-8 h-8 stroke-[2]" />
            </div>
          </div>

          <div className="space-y-1.5">
            <h1 className="font-display text-[21px] sm:text-[23px] font-bold tracking-[-0.02em] text-slate-900 dark:text-on-surface leading-tight text-balance">
              Verifying Your Payment Securely
            </h1>
            <p className="text-[13px] text-slate-600 dark:text-on-surface-variant leading-relaxed max-w-[300px] mx-auto">
              Confirming your transaction directly with Razorpay before unlocking course access.
            </p>
          </div>
        </div>

        {/* Preserved Order Snapshot */}
        <div className="rounded-[14px] border border-slate-200 dark:border-outline-variant bg-slate-50/90 dark:bg-surface-lowest px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-outline">
              Enrolling In
            </p>
            <p className="font-display text-[13.5px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2 mt-0.5">
              {courseName}
            </p>
          </div>
          <span className="font-display text-[18px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
            {amountLabel}
          </span>
        </div>

        {/* Live Verification Progress Steps */}
        <div className="space-y-3">
          {VERIFICATION_STEPS.map((step, index) => {
            const done = index < activeStep;
            const current = index === activeStep;
            return (
              <div
                key={step.title}
                className={`flex items-start gap-3 transition-opacity duration-300 ${
                  done || current ? 'opacity-100' : 'opacity-45'
                }`}
              >
                <span
                  className={`mt-0.5 w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 border transition-colors ${
                    done
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-success'
                      : current
                        ? 'bg-[var(--brand-soft)] border-[var(--brand-border)] text-amber-700 dark:text-[var(--brand-text)]'
                        : 'bg-slate-100 dark:bg-surface-high border-slate-200 dark:border-outline-variant text-slate-400 dark:text-outline'
                  }`}
                >
                  {done ? (
                    <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                  ) : current ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                  )}
                </span>
                <div className="min-w-0 leading-snug">
                  <p className="text-[13px] font-semibold text-slate-900 dark:text-on-surface">
                    {step.title}
                  </p>
                  <p className="text-[11.5px] text-slate-500 dark:text-outline mt-0.5">
                    {step.detail}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Progress rail */}
        <div className="h-1.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-surface-highest">
          <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-[var(--brand-primary)] via-amber-400 to-emerald-500 animate-preloader-rail" />
        </div>

        {/* Reassuring safety note */}
        <p className="text-[11.5px] text-center text-slate-500 dark:text-outline leading-relaxed">
          Please don&apos;t close this window or press back. This usually completes in a few seconds.
        </p>
      </div>
    </div>
  );
}
