import { computeCircularTimerMetrics } from '../../utils/liveExamTimer';

interface CircularCountdownTimerProps {
  remainingSeconds: number;
  totalSeconds: number;
  isActive?: boolean;
  size?: number;
  className?: string;
}

/**
 * Top-right corner circular boundary countdown ring whose outer stroke shrinks
 * proportionally as the question's allotted seconds count down toward zero.
 */
export function CircularCountdownTimer({
  remainingSeconds,
  totalSeconds,
  isActive = false,
  size = 64,
  className = '',
}: CircularCountdownTimerProps) {
  const strokeWidth = 4;
  const center = size / 2;
  const radius = center - strokeWidth - 2;
  const metrics = computeCircularTimerMetrics({ remainingSeconds, totalSeconds, radius });

  const strokeToneClass =
    metrics.tone === 'critical'
      ? 'text-red-500 dark:text-red-400'
      : metrics.tone === 'warning'
        ? 'text-amber-500 dark:text-amber-400'
        : 'text-[var(--brand-primary)]';

  const textToneClass =
    metrics.tone === 'critical'
      ? 'text-red-600 dark:text-red-400'
      : metrics.tone === 'warning'
        ? 'text-amber-700 dark:text-amber-300'
        : 'text-slate-900 dark:text-on-surface';

  return (
    <div
      role="timer"
      aria-live={isActive ? 'polite' : 'off'}
      aria-label={`${metrics.displaySeconds} seconds remaining out of ${Math.max(1, Math.round(totalSeconds))} seconds`}
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          className="text-slate-200 dark:text-outline-variant/50"
          stroke="currentColor"
        />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={metrics.circumference}
          strokeDashoffset={metrics.strokeDashoffset}
          className={`${strokeToneClass} transition-[stroke-dashoffset,color] duration-150 ease-linear`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none pointer-events-none">
        <span className={`font-display text-sm font-bold tabular-nums ${textToneClass}`}>
          {metrics.displaySeconds}s
        </span>
        <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-400 dark:text-outline mt-0.5">
          {isActive ? 'left' : 'sec'}
        </span>
      </div>
    </div>
  );
}
