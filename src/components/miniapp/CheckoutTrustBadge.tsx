export function CheckoutTrustBadge() {
  return (
    <section
      aria-label="Why students trust us"
      className="relative overflow-hidden rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container px-2.5 py-4"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--brand-primary)]/40 to-transparent"
      />

      <div className="grid grid-cols-3 items-stretch gap-1.5 text-center">
        {/* Pillar 1: Trusted Students */}
        <div className="relative flex flex-col items-center justify-start gap-2 px-1">
          <div className="w-11 h-11 rounded-[13px] bg-amber-50/90 dark:bg-[#191510] border border-amber-200/80 dark:border-[var(--brand-border)]/70 flex items-center justify-center text-[#9A5B00] dark:text-[#FFC880]">
            <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" className="w-6 h-6">
              <path
                d="M24 17.5c-2.6-2.2-5.4-4-5.4-6.4 0-1.6 1.2-2.8 2.8-2.8 1.1 0 2 .6 2.6 1.5.6-.9 1.5-1.5 2.6-1.5 1.6 0 2.8 1.2 2.8 2.8 0 2.4-2.8 4.2-5.4 6.4Z"
                fill="currentColor"
                fillOpacity="0.22"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M7 25.5 13 20h6.5l4.5 3.2L29.5 20H35l6 5.5"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M11 29.5 18.5 36a2.4 2.4 0 0 0 3.2 0l.8-.7 2 1.7a2.1 2.1 0 0 0 2.8-.1l1.2-1.1 1.6 1.3a2 2 0 0 0 2.7-.2L37 32"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="space-y-0.5">
            <p className="font-display text-[11px] font-bold leading-tight text-slate-900 dark:text-on-surface text-balance">
              20K+ Students
            </p>
            <p className="text-[10px] font-medium text-slate-500 dark:text-outline leading-tight">
              In Telegram
            </p>
          </div>
          <span
            aria-hidden="true"
            className="absolute right-0 top-2 bottom-2 w-px bg-slate-200/80 dark:bg-outline-variant"
          />
        </div>

        {/* Pillar 2: Secured Payments */}
        <div className="relative flex flex-col items-center justify-start gap-2 px-1">
          <div className="w-11 h-11 rounded-[13px] bg-emerald-50/90 dark:bg-[#0B2216] border border-emerald-200/80 dark:border-emerald-500/30 flex items-center justify-center text-emerald-700 dark:text-success">
            <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" className="w-6 h-6">
              <path
                d="M24 6 38 11.5v11.2c0 9-5.9 15.8-14 19.3-8.1-3.5-14-10.3-14-19.3V11.5L24 6Z"
                fill="currentColor"
                fillOpacity="0.14"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <path
                d="M19 18h10M19 22.5h10M21.5 18c2.8 0 4.5 1.4 4.5 4.2 0 2.7-1.9 4.5-5.2 4.5H19l6.8 6.8"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="space-y-0.5">
            <p className="font-display text-[11px] font-bold leading-tight text-slate-900 dark:text-on-surface text-balance">
              100% Secure
            </p>
            <p className="text-[10px] font-medium text-slate-500 dark:text-outline leading-tight">
              Via Razorpay
            </p>
          </div>
          <span
            aria-hidden="true"
            className="absolute right-0 top-2 bottom-2 w-px bg-slate-200/80 dark:bg-outline-variant"
          />
        </div>

        {/* Pillar 3: Instant Access */}
        <div className="flex flex-col items-center justify-start gap-2 px-1">
          <div className="w-11 h-11 rounded-[13px] bg-sky-50/90 dark:bg-[#101824] border border-sky-200/80 dark:border-sky-400/25 flex items-center justify-center text-sky-800 dark:text-secondary">
            <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" className="w-6 h-6">
              <path
                d="M24 8 8 15l16 7 16-7L24 8Z"
                fill="currentColor"
                fillOpacity="0.18"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinejoin="round"
              />
              <path d="M36 17v8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
              <path
                d="M15 18.5v4.5c0 2 4 4 9 4s9-2 9-4v-4.5"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M11 32h22a3 3 0 0 1 0 6H11a2.5 2.5 0 0 1 0-6Z"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="space-y-0.5">
            <p className="font-display text-[11px] font-bold leading-tight text-slate-900 dark:text-on-surface text-balance">
              Instant Access
            </p>
            <p className="text-[10px] font-medium text-slate-500 dark:text-outline leading-tight">
              Digital Delivery
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
