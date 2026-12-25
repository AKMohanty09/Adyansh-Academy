export function CheckoutTrustBadge() {
  return (
    <section
      aria-label="Why students trust Adyansh Academy"
      className="relative overflow-hidden rounded-[18px] border border-slate-200 dark:border-outline-variant bg-white dark:bg-surface-container px-3 py-5 sm:px-6 sm:py-6"
    >
      {/* Subtle top hairline accent sheen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--brand-primary)]/40 to-transparent"
      />

      <div className="grid grid-cols-3 items-stretch gap-2 sm:gap-5 text-center">
        {/* Pillar 1: Trusted By 20K+ Students In Telegram */}
        <div className="relative flex flex-col items-center justify-start gap-2.5 px-1 sm:px-2">
          <div className="w-12 h-12 sm:w-[54px] sm:h-[54px] rounded-[14px] bg-amber-50/90 dark:bg-[#191510] border border-amber-200/80 dark:border-[var(--brand-border)]/70 flex items-center justify-center text-[#9A5B00] dark:text-[#FFC880]">
            <svg
              aria-hidden="true"
              viewBox="0 0 48 48"
              fill="none"
              className="w-7 h-7 sm:w-8 sm:h-8"
            >
              {/* Subtle heart above handshake */}
              <path
                d="M24 17.5c-2.6-2.2-5.4-4-5.4-6.4 0-1.6 1.2-2.8 2.8-2.8 1.1 0 2 .6 2.6 1.5.6-.9 1.5-1.5 2.6-1.5 1.6 0 2.8 1.2 2.8 2.8 0 2.4-2.8 4.2-5.4 6.4Z"
                fill="currentColor"
                fillOpacity="0.22"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
              {/* Left & right rays */}
              <path
                d="M14.5 9.5 13 7.5M33.5 9.5 35 7.5M12 14.5h-2M38 14.5h-2"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeOpacity="0.65"
              />
              {/* Clean handshake silhouette */}
              <path
                d="M7 25.5 13 20h6.5l4.5 3.2L29.5 20H35l6 5.5"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M11 29.5 18.5 36a2.4 2.4 0 0 0 3.2 0l.8-.7 2 1.7a2.1 2.1 0 0 0 2.8-.1l1.2-1.1 1.6 1.3a2 2 0 0 0 2.7-.2L37 32"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M21 26.5 26 23l5 3.8a2.2 2.2 0 0 1-2.6 3.5L24.5 27"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div className="space-y-0.5">
            <p className="font-display text-[11px] sm:text-[13px] font-bold leading-snug text-slate-900 dark:text-on-surface text-balance">
              Trusted By 20K+ Students
            </p>
            <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-outline leading-tight">
              In Telegram
            </p>
          </div>

          <span
            aria-hidden="true"
            className="absolute right-0 top-2.5 bottom-2.5 w-px bg-slate-200 dark:bg-outline-variant"
          />
        </div>

        {/* Pillar 2: Secured Payments */}
        <div className="relative flex flex-col items-center justify-start gap-2.5 px-1 sm:px-2">
          <div className="w-12 h-12 sm:w-[54px] sm:h-[54px] rounded-[14px] bg-emerald-50/90 dark:bg-[#0B2216] border border-emerald-200/80 dark:border-emerald-500/30 flex items-center justify-center text-emerald-700 dark:text-success">
            <svg
              aria-hidden="true"
              viewBox="0 0 48 48"
              fill="none"
              className="w-7 h-7 sm:w-8 sm:h-8"
            >
              {/* Shield frame */}
              <path
                d="M24 6 38 11.5v11.2c0 9-5.9 15.8-14 19.3-8.1-3.5-14-10.3-14-19.3V11.5L24 6Z"
                fill="currentColor"
                fillOpacity="0.14"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinejoin="round"
              />
              {/* Clean INR Rupee mark inside shield */}
              <path
                d="M19 18h10M19 22.5h10M21.5 18c2.8 0 4.5 1.4 4.5 4.2 0 2.7-1.9 4.5-5.2 4.5H19l6.8 6.8"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div className="space-y-0.5">
            <p className="font-display text-[11px] sm:text-[13px] font-bold leading-snug text-slate-900 dark:text-on-surface text-balance">
              Secured Payments
            </p>
            <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-outline leading-tight">
              Verified via Razorpay
            </p>
          </div>

          <span
            aria-hidden="true"
            className="absolute right-0 top-2.5 bottom-2.5 w-px bg-slate-200 dark:bg-outline-variant"
          />
        </div>

        {/* Pillar 3: Affordable Education For Students */}
        <div className="flex flex-col items-center justify-start gap-2.5 px-1 sm:px-2">
          <div className="w-12 h-12 sm:w-[54px] sm:h-[54px] rounded-[14px] bg-sky-50/90 dark:bg-[#101824] border border-sky-200/80 dark:border-sky-400/25 flex items-center justify-center text-sky-800 dark:text-secondary">
            <svg
              aria-hidden="true"
              viewBox="0 0 48 48"
              fill="none"
              className="w-7 h-7 sm:w-8 sm:h-8"
            >
              {/* Graduation cap */}
              <path
                d="M24 8 8 15l16 7 16-7L24 8Z"
                fill="currentColor"
                fillOpacity="0.18"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M36 17v8"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M15 18.5v4.5c0 2 4 4 9 4s9-2 9-4v-4.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Stacked books below */}
              <path
                d="M11 31.5h22a3 3 0 0 1 0 6H11"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M11 31.5c-1.5 0-2.5 1.2-2.5 3s1 3 2.5 3h22"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M14 34.5h17"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeOpacity="0.6"
              />
            </svg>
          </div>

          <div className="space-y-0.5">
            <p className="font-display text-[11px] sm:text-[13px] font-bold leading-snug text-slate-900 dark:text-on-surface text-balance">
              Affordable Education
            </p>
            <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-outline leading-tight">
              Built for Students
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
