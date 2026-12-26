/**
 * Pure floating popover positioning helper used by CalendarPicker, TimePicker, and DateTimePicker.
 * Guarantees the popover never clips off the top, bottom, left, or right edges of the viewport.
 */

export interface FloatingRect {
  top: number;
  bottom: number;
  left: number;
}

export interface FloatingPositionInput {
  rect: FloatingRect;
  viewportWidth: number;
  viewportHeight: number;
  estimatedWidth: number;
  estimatedHeight: number;
  actualWidth?: number;
  actualHeight?: number;
  margin?: number;
  gap?: number;
}

export interface FloatingPositionResult {
  top: number;
  left: number;
  maxHeight: number;
  openUp: boolean;
}

export function computeFloatingPosition({
  rect,
  viewportWidth,
  viewportHeight,
  estimatedWidth,
  estimatedHeight,
  actualWidth,
  actualHeight,
  margin = 10,
  gap = 6,
}: FloatingPositionInput): FloatingPositionResult {
  const safeMargin = Math.max(4, margin);
  const availableViewportHeight = Math.max(120, viewportHeight - safeMargin * 2);
  const width = Math.min(
    Math.max(160, viewportWidth - safeMargin * 2),
    Math.max(estimatedWidth, actualWidth || 0),
  );

  let left = rect.left;
  if (left + width > viewportWidth - safeMargin) {
    left = viewportWidth - safeMargin - width;
  }
  if (left < safeMargin) {
    left = safeMargin;
  }

  const measuredHeight = actualHeight && actualHeight > 0 ? actualHeight : estimatedHeight;
  const clampedPanelHeight = Math.min(measuredHeight, availableViewportHeight);

  const spaceBelow = Math.max(0, viewportHeight - rect.bottom - safeMargin - gap);
  const spaceAbove = Math.max(0, rect.top - safeMargin - gap);

  // Prefer opening below when it fits; otherwise choose the side with more space.
  const openUp = spaceBelow < clampedPanelHeight && spaceAbove > spaceBelow;

  let top: number;
  let maxHeight: number;

  if (openUp) {
    const preferredTop = rect.top - gap - clampedPanelHeight;
    top = Math.max(safeMargin, Math.min(preferredTop, viewportHeight - safeMargin - clampedPanelHeight));
    maxHeight = Math.max(120, Math.min(availableViewportHeight, viewportHeight - safeMargin - top));
  } else {
    const preferredTop = rect.bottom + gap;
    top = Math.max(safeMargin, Math.min(preferredTop, viewportHeight - safeMargin - clampedPanelHeight));
    maxHeight = Math.max(120, Math.min(availableViewportHeight, viewportHeight - safeMargin - top));
  }

  return {
    top: Math.round(top),
    left: Math.round(left),
    maxHeight: Math.round(maxHeight),
    openUp,
  };
}
