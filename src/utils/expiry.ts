export interface ExpiryVisuals {
  daysLeft: number;
  enrolledDateLabel: string;
  expiryDateLabel: string;
  remainingRatio: number;
  elapsedPercent: number;
  color: string;
  softBg: string;
  softBorder: string;
  label: string;
}

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function lerp(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

/**
 * Returns the midnight epoch ms of the calendar day in IST (Asia/Kolkata)
 * so "days remaining" steps down cleanly every calendar day from enrollment.
 */
export function startOfIstDayMs(timestampMs: number): number {
  const shifted = timestampMs + IST_OFFSET_MS;
  const dayStartShifted = Math.floor(shifted / DAY_MS) * DAY_MS;
  return dayStartShifted - IST_OFFSET_MS;
}

export function calendarDaysLeft(expiresMs: number, nowMs: number = Date.now()): number {
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return 0;
  const expDay = startOfIstDayMs(expiresMs);
  const today = startOfIstDayMs(nowMs);
  return Math.max(0, Math.round((expDay - today) / DAY_MS));
}

/**
 * Smoothly interpolates Green -> Orange -> Red based on remaining time ratio (0..1).
 * Uses theme-aware luminance so text & badges maintain crisp WCAG contrast in both modes.
 */
export function interpolateExpiryColor(ratio: number, isDark: boolean): {
  color: string;
  softBg: string;
  softBorder: string;
} {
  const t = clamp(ratio, 0, 1);

  const red = isDark ? [255, 138, 128] : [200, 42, 42];
  const orange = isDark ? [255, 183, 77] : [202, 102, 10];
  const green = isDark ? [110, 231, 183] : [13, 138, 92];

  let r: number;
  let g: number;
  let b: number;

  if (t <= 0.35) {
    const local = t / 0.35;
    r = lerp(red[0], orange[0], local);
    g = lerp(red[1], orange[1], local);
    b = lerp(red[2], orange[2], local);
  } else {
    const local = (t - 0.35) / 0.65;
    r = lerp(orange[0], green[0], local);
    g = lerp(orange[1], green[1], local);
    b = lerp(orange[2], green[2], local);
  }

  return {
    color: `rgb(${r}, ${g}, ${b})`,
    softBg: `rgba(${r}, ${g}, ${b}, ${isDark ? 0.14 : 0.1})`,
    softBorder: `rgba(${r}, ${g}, ${b}, ${isDark ? 0.36 : 0.28})`,
  };
}

export function computeExpiryVisuals(params: {
  grantedAt?: string;
  expiresAt?: string;
  daysLeft?: number | null;
  validityDays?: number;
  isDark: boolean;
  nowMs?: number;
}): ExpiryVisuals {
  const now = params.nowMs ?? Date.now();
  const totalSpanDays = Math.max(1, params.validityDays && params.validityDays > 0 ? params.validityDays : 365);

  const grantedMs = params.grantedAt ? new Date(params.grantedAt).getTime() : NaN;
  const expiresMs = params.expiresAt ? new Date(params.expiresAt).getTime() : NaN;

  let enrolledDateLabel = '';
  if (Number.isFinite(grantedMs)) {
    enrolledDateLabel = new Date(grantedMs).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  let expiryDateLabel = 'No expiry';
  if (Number.isFinite(expiresMs)) {
    expiryDateLabel = new Date(expiresMs).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  let daysLeft = 0;
  let remainingRatio = 1;
  let elapsedPercent = 4;

  // Prefer exact student enrollment window [grantedAt -> expiresAt] with calendar-day countdown
  if (Number.isFinite(grantedMs) && Number.isFinite(expiresMs) && expiresMs > grantedMs) {
    const startDay = startOfIstDayMs(grantedMs);
    const expDay = startOfIstDayMs(expiresMs);
    const today = startOfIstDayMs(now);
    const totalDays = Math.max(1, Math.round((expDay - startDay) / DAY_MS));
    daysLeft = calendarDaysLeft(expiresMs, now);
    const elapsedDays = clamp(Math.round((today - startDay) / DAY_MS), 0, totalDays);
    remainingRatio = clamp(daysLeft / totalDays, 0, 1);
    elapsedPercent = daysLeft === 0 ? 100 : clamp(Math.round((elapsedDays / totalDays) * 100), 2, 100);
  } else {
    if (Number.isFinite(expiresMs)) {
      daysLeft = calendarDaysLeft(expiresMs, now);
    } else if (typeof params.daysLeft === 'number' && Number.isFinite(params.daysLeft)) {
      daysLeft = Math.max(0, Math.round(params.daysLeft));
    } else {
      daysLeft = totalSpanDays;
    }

    const effectiveSpan = Math.max(totalSpanDays, daysLeft);
    remainingRatio = clamp(daysLeft / effectiveSpan, 0, 1);
    // Progress grows wider day by day as expiry approaches
    elapsedPercent = daysLeft === 0 ? 100 : clamp(Math.round((1 - remainingRatio) * 100), 4, 100);
  }

  const palette = interpolateExpiryColor(daysLeft <= 7 ? Math.min(remainingRatio, 0.15) : remainingRatio, params.isDark);
  const label = daysLeft === 0 ? 'Today' : `${daysLeft}d left`;

  return {
    daysLeft,
    enrolledDateLabel,
    expiryDateLabel,
    remainingRatio,
    elapsedPercent,
    color: palette.color,
    softBg: palette.softBg,
    softBorder: palette.softBorder,
    label,
  };
}
