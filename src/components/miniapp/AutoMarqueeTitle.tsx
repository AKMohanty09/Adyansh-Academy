import { useEffect, useRef, useState } from 'react';

/**
 * Single-line text that stays still with ellipsis when it fits,
 * and smoothly marquee-scrolls horizontally whenever it overflows its container.
 */
export function AutoMarqueeTitle({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const check = () => {
      const container = containerRef.current;
      const el = textRef.current;
      if (!container || !el) return;
      setOverflowing(el.scrollWidth > container.clientWidth + 2);
    };
    check();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    if (ro && containerRef.current) ro.observe(containerRef.current);
    window.addEventListener('resize', check);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', check);
    };
  }, [text]);

  return (
    <div
      ref={containerRef}
      className="title-marquee-container min-w-0 flex-1"
      data-auto-scroll={overflowing ? 'true' : undefined}
      title={text}
    >
      <span ref={textRef} className={`title-marquee-text ${className}`}>
        {text}
      </span>
    </div>
  );
}
