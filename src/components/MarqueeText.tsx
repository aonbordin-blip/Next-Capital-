import React, { useEffect, useRef, useState } from 'react';

interface MarqueeTextProps {
  children: React.ReactNode;
  className?: string;
  /** Scrolling speed in pixels per second (default: 34) */
  speedPxPerSec?: number;
  /** Trailing gap between repeated text copies (default: pr-8) */
  gapClassName?: string;
  /** If true, keeps box sized to content when short instead of taking full width */
  fitContent?: boolean;
  /** Optional subtle horizontal edge fade when scrolling (default: true) */
  edgeFade?: boolean;
}

/**
 * Displays single-line text cleanly; when text exceeds its container width
 * (would otherwise wrap or truncate with ...), smoothly scrolls right-to-left
 * in a seamless continuous loop.
 */
const IS_TOUCH_OR_COARSE =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(hover: none), (pointer: coarse)').matches;

export const MarqueeText: React.FC<MarqueeTextProps> = ({
  children,
  className = '',
  speedPxPerSec = 34,
  gapClassName = 'pr-8',
  fitContent = false,
  edgeFade = true,
}) => {
  const containerRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<number>(speedPxPerSec);
  speedRef.current = speedPxPerSec;

  const [isOverflowing, setIsOverflowing] = useState(false);
  const [durationSec, setDurationSec] = useState(10);

  const checkOverflow = () => {
    if (IS_TOUCH_OR_COARSE) return;
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const availableWidth = container.clientWidth;
    if (availableWidth <= 0) return;

    const contentWidth = measure.scrollWidth;
    const overflow = contentWidth > availableWidth + 1;

    setIsOverflowing((prev) => (prev === overflow ? prev : overflow));

    if (overflow) {
      const nextDuration = Math.max(
        5.5,
        Number((contentWidth / Math.max(1, speedRef.current)).toFixed(2))
      );
      setDurationSec((prev) => (Math.abs(prev - nextDuration) < 0.05 ? prev : nextDuration));
    }
  };

  useEffect(() => {
    if (IS_TOUCH_OR_COARSE) return;
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    let rafId = requestAnimationFrame(checkOverflow);
    const scheduleCheck = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(checkOverflow);
    };

    const observer = new ResizeObserver(scheduleCheck);
    observer.observe(container);
    observer.observe(measure);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (IS_TOUCH_OR_COARSE) return;
    const rafId = requestAnimationFrame(checkOverflow);
    return () => cancelAnimationFrame(rafId);
  }, [children, speedPxPerSec]);

  if (IS_TOUCH_OR_COARSE) {
    return (
      <span
        className={`min-w-0 max-w-full truncate ${
          fitContent ? 'inline-block align-bottom' : 'block w-full'
        } ${className}`}
      >
        {children}
      </span>
    );
  }

  return (
    <span
      ref={containerRef}
      className={`marquee-container relative min-w-0 max-w-full overflow-hidden whitespace-nowrap py-[0.5px] ${
        fitContent ? 'inline-block align-bottom' : 'block w-full'
      } ${isOverflowing && edgeFade ? 'marquee-edge-fade' : ''} ${className} ${
        isOverflowing ? '!text-left' : ''
      }`}
    >
      {/* Hidden single-copy measurement element prevents layout feedback loops */}
      <span
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute left-0 top-0 w-max whitespace-nowrap"
      >
        {children}
      </span>

      {isOverflowing ? (
        <span
          className="animate-marquee-rtl items-center"
          style={{ '--marquee-duration': `${durationSec}s` } as React.CSSProperties}
        >
          <span className={`inline-block shrink-0 whitespace-nowrap ${gapClassName}`}>
            {children}
          </span>
          <span
            className={`inline-block shrink-0 whitespace-nowrap ${gapClassName}`}
            aria-hidden="true"
          >
            {children}
          </span>
        </span>
      ) : (
        <span className="inline-block whitespace-nowrap">{children}</span>
      )}
    </span>
  );
};
