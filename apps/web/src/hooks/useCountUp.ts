import { useEffect, useRef, useState } from 'react';

/** Long enough to read as a tally, short enough never to feel like a wait. */
const DEFAULT_DURATION_MS = 700;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Counts a number up to `target` once per change.
 *
 * The animation is a garnish on the value the authority already sent: the
 * target is never derived here, and a reader who asked for reduced motion gets
 * the final number immediately.
 */
export function useCountUp(
  target: number,
  from = 0,
  durationMs = DEFAULT_DURATION_MS,
): number {
  const [value, setValue] = useState(() =>
    prefersReducedMotion() ? target : from,
  );
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (prefersReducedMotion() || durationMs <= 0) {
      setValue(target);
      return undefined;
    }

    const start = performance.now();
    const delta = target - from;

    const step = (now: number): void => {
      const progress = Math.min(1, (now - start) / durationMs);
      // Ease-out cubic: fast enough to land, slow enough to watch.
      const eased = 1 - (1 - progress) ** 3;

      setValue(Math.round(from + delta * eased));

      if (progress < 1) {
        frameRef.current = requestAnimationFrame(step);
      }
    };

    frameRef.current = requestAnimationFrame(step);

    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
      }
    };
  }, [target, from, durationMs]);

  return value;
}
