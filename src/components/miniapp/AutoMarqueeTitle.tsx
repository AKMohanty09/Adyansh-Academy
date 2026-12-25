import { useEffect, useRef, useState } from 'react';

/**
 * Single-line text that stays still when it fits, and smoothly scrolls in
 * ONE direction only (seamless continuous left-ward loop) whenever it overflows.
 */
export function AutoMarqueeTitle({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const check = () => {
      const container = containerRef.current;
      const measure = measureRef.current;
      if (!container || !measure) return;
      setOverflowing(measure.scrollWidth > container.clientWidth + 2);
    };
    const raf = requestAnimationFrame(check);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    if (ro && containerRef.current) ro.observe(containerRef.current);
    window.addEventListener('resize', check);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', check);
    };
  }, [text]);

  const durationSec = Math.max(8, Math.min(20, Math.round(text.length * 0.24)));

  return (
    <div
      ref={containerRef}
      className="title-marquee-container relative min-w-0 flex-1"
      data-auto-scroll={overflowing ? 'true' : undefined}
      title={text}
    >
      {/* Hidden intrinsic width probe so measurement never flickers */}
      <span
        ref={measureRef}
        aria-hidden="true"
        className={`pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap ${className}`}
      >
        {text}
      </span>

      {overflowing ? (
        <div
          className="title-marquee-track"
          style={{ animationDuration: `${durationSec}s` }}
        >
          <span className={`whitespace-nowrap pr-12 ${className}`}>{text}</span>
          <span aria-hidden="true" className={`whitespace-nowrap pr-12 ${className}`}>
            {text}
          </span>
        </div>
      ) : (
        <span className={`block truncate ${className}`}>{text}</span>
      )}
    </div>
  );
}
