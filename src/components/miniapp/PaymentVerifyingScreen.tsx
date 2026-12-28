import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { getVerificationStepStates } from '../../utils/checkoutFlow';

interface PaymentVerifyingScreenProps {
  courseName: string;
  amountLabel: string;
  brandName?: string;
}

const VERIFICATION_STEPS = [
  {
    title: 'Verifying payment signature',
    detail: 'Matching cryptographic proof with our server',
  },
  {
    title: 'Confirming bank capture',
    detail: 'Checking live settlement directly with Razorpay',
  },
  {
    title: 'Unlocking course & receipt',
    detail: 'Activating batch access and preparing your PDF receipt',
  },
];

export function PaymentVerifyingScreen({
  courseName,
  amountLabel,
  brandName = 'Adyansh Academy',
}: PaymentVerifyingScreenProps) {
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    const t1 = window.setTimeout(() => setActiveStep(1), 950);
    const t2 = window.setTimeout(() => setActiveStep(2), 2100);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  const states = getVerificationStepStates(activeStep, VERIFICATION_STEPS.length);
  const progressPercent = activeStep === 0 ? 32 : activeStep === 1 ? 66 : 92;

  const content = (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-0 sm:p-4 animate-action-overlay"
    >
      <div className="relative w-full h-full sm:h-auto sm:max-w-[430px] sm:max-h-[92vh] sm:rounded-[28px] overflow-y-auto bg-slate-50 dark:bg-surface-lowest text-slate-900 dark:text-on-surface sm:border sm:border-slate-200/80 dark:sm:border-outline-variant shadow-[0_32px_90px_-20px_rgba(0,0,0,0.65)] flex flex-col justify-center">
        {/* Subtle ambient glow backdrop */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute left-1/2 top-[22%] -translate-x-1/2 -translate-y-1/2 w-[360px] h-[360px] rounded-full blur-3xl opacity-45 dark:opacity-30 animate-pulse-glow"
            style={{
              background:
                'radial-gradient(circle, rgba(245,166,35,0.34) 0%, rgba(16,185,129,0.16) 46%, transparent 74%)',
            }}
          />
          <div
            className="absolute inset-0 opacity-[0.03] dark:opacity-[0.04]"
            style={{
              backgroundImage:
                'linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)',
              backgroundSize: '36px 36px',
            }}
          />
        </div>

        <div className="relative p-6 sm:p-7 space-y-6 my-auto">
          {/* Top bar */}
          <div className="flex items-center justify-between gap-3">
            <span className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-outline truncate">
              {brandName}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-success shrink-0">
              <Lock className="w-3 h-3" />
              256-bit Encrypted
            </span>
          </div>

          {/* Orbital Radar Shield Core */}
          <div className="flex flex-col items-center text-center space-y-4">
            <div className="relative w-32 h-32 flex items-center justify-center">
              {/* Breathing amber/emerald glow */}
              <div
                aria-hidden="true"
                className="absolute inset-3 rounded-full bg-gradient-to-tr from-[var(--brand-primary)]/20 to-emerald-500/20 blur-lg animate-pulse-glow"
              />
              {/* Expanding radar pulse rings */}
              <div
                aria-hidden="true"
                className="absolute inset-2 rounded-full border border-emerald-500/40 dark:border-success/40 animate-success-ring"
              />
              <div
                aria-hidden="true"
                className="absolute inset-2 rounded-full border border-[var(--brand-primary)]/40 animate-status-ring"
              />

              {/* Dual counter-rotating SVG precision rings */}
              <svg
                aria-hidden="true"
                viewBox="0 0 128 128"
                className="absolute inset-0 w-full h-full"
              >
                <defs>
                  <linearGradient id="verifyAmberOuter" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#F5A623" stopOpacity="1" />
                    <stop offset="100%" stopColor="#F5A623" stopOpacity="0.06" />
                  </linearGradient>
                  <linearGradient id="verifyEmeraldInner" x1="1" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10B981" stopOpacity="1" />
                    <stop offset="100%" stopColor="#10B981" stopOpacity="0.06" />
                  </linearGradient>
                  <radialGradient id="verifyRadarCone" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#10B981" stopOpacity="0.16" />
                    <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
                  </radialGradient>
                </defs>

                {/* Base track */}
                <circle
                  cx="64"
                  cy="64"
                  r="58"
                  fill="url(#verifyRadarCone)"
                  stroke="currentColor"
                  strokeWidth="1"
                  className="text-slate-200/90 dark:text-outline-variant"
                />

                {/* Dashed tick ring */}
                <circle
                  cx="64"
                  cy="64"
                  r="51"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1"
                  strokeDasharray="2 7"
                  className="text-slate-300 dark:text-surface-variant"
                />

                {/* Fast outer amber arc */}
                <g className="animate-verify-radar">
                  <circle
                    cx="64"
                    cy="64"
                    r="58"
                    fill="none"
                    stroke="url(#verifyAmberOuter)"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray="106 260"
                  />
                  <circle cx="64" cy="6" r="3" fill="#F5A623" />
                </g>

                {/* Counter-rotating inner emerald arc */}
                <g className="animate-orbit-reverse">
                  <circle
                    cx="64"
                    cy="64"
                    r="44"
                    fill="none"
                    stroke="url(#verifyEmeraldInner)"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeDasharray="68 220"
                  />
                </g>
              </svg>

              {/* Floating Core Shield Emblem */}
              <div className="relative w-16 h-16 rounded-full bg-white dark:bg-surface-container border border-amber-300/80 dark:border-[var(--brand-border)] shadow-[0_10px_30px_-8px_rgba(245,166,35,0.35)] dark:shadow-[0_12px_32px_-8px_rgba(0,0,0,0.85)] flex items-center justify-center text-amber-600 dark:text-[var(--brand-primary-light)] animate-verify-shield overflow-hidden">
                <ShieldCheck className="w-8 h-8 stroke-[2]" />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/40 dark:via-white/10 to-transparent opacity-60"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <h1 className="font-display text-[22px] font-extrabold tracking-[-0.025em] text-slate-900 dark:text-on-surface leading-tight text-balance">
                Verifying Payment
              </h1>
              <p className="text-[13px] text-slate-600 dark:text-on-surface-variant leading-relaxed max-w-[290px] mx-auto">
                Confirming your transaction directly with Razorpay before unlocking access.
              </p>
            </div>
          </div>

          {/* Order Snapshot */}
          <div className="rounded-[16px] border border-slate-200 dark:border-outline-variant bg-white/95 dark:bg-surface-container px-4 py-3.5 flex items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0 flex-1">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-outline">
                Enrolling In
              </p>
              <p className="font-display text-[13.5px] font-bold text-slate-900 dark:text-on-surface leading-snug line-clamp-2 mt-0.5">
                {courseName}
              </p>
            </div>
            <span className="font-display text-[19px] font-extrabold text-slate-900 dark:text-on-surface tabular-nums shrink-0">
              {amountLabel}
            </span>
          </div>

          {/* Live 3-Stage Verification Pipeline */}
          <div className="rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white/95 dark:bg-surface-container p-4 space-y-0 shadow-xs">
            {VERIFICATION_STEPS.map((step, index) => {
              const state = states[index];
              const isLast = index === VERIFICATION_STEPS.length - 1;
              return (
                <div key={step.title} className="relative flex items-start gap-3">
                  {/* Connector line */}
                  {!isLast && (
                    <span
                      aria-hidden="true"
                      className={`absolute left-[13px] top-[28px] bottom-[-6px] w-[2px] rounded-full transition-colors duration-300 ${
                        state === 'done'
                          ? 'bg-emerald-500/70 dark:bg-success/70'
                          : 'bg-slate-200 dark:bg-surface-variant'
                      }`}
                    />
                  )}

                  {/* Stage indicator node */}
                  <span
                    className={`relative z-10 mt-0.5 w-7 h-7 rounded-full inline-flex items-center justify-center shrink-0 border transition-all duration-300 ${
                      state === 'done'
                        ? 'bg-emerald-500 border-emerald-500 text-white dark:bg-success dark:border-success dark:text-on-success shadow-[0_0_0_4px_rgba(16,185,129,0.14)] animate-step-check-pop'
                        : state === 'active'
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-amber-700 dark:text-[var(--brand-text)] shadow-[0_0_0_4px_rgba(245,166,35,0.14)]'
                          : 'bg-slate-100 dark:bg-surface-high border-slate-200 dark:border-outline-variant text-slate-400 dark:text-outline'
                    }`}
                  >
                    {state === 'done' ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                    ) : state === 'active' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <span className="text-[10.5px] font-bold tabular-nums">{index + 1}</span>
                    )}
                  </span>

                  <div
                    className={`min-w-0 flex-1 ${isLast ? 'pb-0.5' : 'pb-4'} transition-opacity duration-300 ${
                      state === 'pending' ? 'opacity-45' : 'opacity-100'
                    }`}
                  >
                    <p className="text-[13px] font-bold text-slate-900 dark:text-on-surface leading-snug">
                      {step.title}
                    </p>
                    <p className="text-[11.5px] text-slate-500 dark:text-outline mt-0.5 leading-snug">
                      {step.detail}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Smooth progress bar */}
          <div className="space-y-2">
            <div className="relative h-1.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-surface-highest">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[var(--brand-primary)] via-amber-400 to-emerald-500 transition-[width] duration-700 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
              <div
                aria-hidden="true"
                className="h-full w-1/3 rounded-full bg-white/40 dark:bg-white/25 animate-preloader-rail"
              />
            </div>
            <p className="text-[11.5px] text-center text-slate-500 dark:text-outline leading-relaxed">
              Please don&apos;t close this window or press back. This completes in a few seconds.
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
}
