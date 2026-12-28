export interface CircularTimerMetrics {
  totalSeconds: number;
  remainingSeconds: number;
  displaySeconds: number;
  progress: number;
  radius: number;
  circumference: number;
  strokeDashoffset: number;
  tone: 'normal' | 'warning' | 'critical';
}

/**
 * Computes geometry for a circular SVG boundary countdown ring whose stroke
 * continuously shrinks as remainingSeconds counts down to zero.
 */
export function computeCircularTimerMetrics(params: {
  remainingSeconds: number;
  totalSeconds: number;
  radius?: number;
}): CircularTimerMetrics {
  const safeTotal = Math.max(1, Number.isFinite(params.totalSeconds) ? params.totalSeconds : 30);
  const clampedRemaining = Math.max(
    0,
    Math.min(safeTotal, Number.isFinite(params.remainingSeconds) ? params.remainingSeconds : 0),
  );
  const radius = Math.max(8, params.radius ?? 26);
  const circumference = 2 * Math.PI * radius;
  const progress = clampedRemaining / safeTotal;
  const strokeDashoffset = circumference * (1 - progress);
  const displaySeconds = Math.max(0, Math.ceil(clampedRemaining));

  let tone: 'normal' | 'warning' | 'critical' = 'normal';
  if (displaySeconds <= 5 && clampedRemaining > 0) {
    tone = 'critical';
  } else if (progress <= 0.34 && clampedRemaining > 0) {
    tone = 'warning';
  }

  return {
    totalSeconds: safeTotal,
    remainingSeconds: clampedRemaining,
    displaySeconds,
    progress,
    radius,
    circumference,
    strokeDashoffset,
    tone,
  };
}
