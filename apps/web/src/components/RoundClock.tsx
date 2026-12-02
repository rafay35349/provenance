import { useEffect, useRef, useState } from 'react';

import { formatClock } from '../lib/format';

/** Four ticks a second: smooth enough to drain, cheap enough to ignore. */
const TICK_MS = 250;

/** Below this the clock stops being information and becomes a warning. */
const URGENT_MS = 10_000;

interface RoundClockProps {
  /** The authority's deadline, in epoch milliseconds. */
  readonly endsAt: number | null;
  /** Identifies the round, so the drain bar re-bases on a new one. */
  readonly roundKey: string;
  /**
   * The authority's held time while the round is paused, or `null` when it runs.
   * A frozen clock shows this number and stops ticking: the deadline it used to
   * hold is gone, and counting toward it would drain a round nobody can play.
   */
  readonly frozenMs?: number | null;
}

/**
 * The round's clock and its draining hairline.
 *
 * The deadline is already in the authority's `ROUND_STARTED`; this is the only
 * place that reads it. The bar's denominator is the time left when the round was
 * announced, so a socket that reconnects mid-round opens with the bar already
 * partly drained — which is the truth, not a bug.
 *
 * Clock skew between the browser and the Worker shows up as a small offset.
 * Correcting it would need a server timestamp on the wire, and that is a
 * protocol change this pass does not make.
 */
export function RoundClock({
  endsAt,
  roundKey,
  frozenMs = null,
}: RoundClockProps) {
  const [remaining, setRemaining] = useState<number | null>(null);
  const [total, setTotal] = useState(1);
  const totalRef = useRef(0);

  useEffect(() => {
    totalRef.current = 0;
    setRemaining(null);

    if (endsAt === null) {
      return undefined;
    }

    if (frozenMs !== null) {
      totalRef.current = Math.max(frozenMs, 1_000);
      setTotal(totalRef.current);
      setRemaining(frozenMs);

      return undefined;
    }

    const measure = (): void => {
      const left = Math.max(0, endsAt - Date.now());

      if (totalRef.current === 0) {
        // A floor keeps a round that arrives late from dividing by zero.
        totalRef.current = Math.max(left, 1_000);
        setTotal(totalRef.current);
      }

      setRemaining(left);
    };

    measure();

    const timer = window.setInterval(measure, TICK_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [endsAt, roundKey, frozenMs]);

  if (remaining === null) {
    return null;
  }

  const urgent = remaining <= URGENT_MS;
  const fraction = Math.max(0, Math.min(1, remaining / total));

  return (
    <div className="flex w-28 shrink-0 flex-col items-end gap-1">
      <p
        role="timer"
        aria-label="Time remaining"
        className={`font-archive-mono text-sm tabular-nums ${
          urgent
            ? 'archive-clock-urgent text-archive-accent'
            : 'text-archive-ink'
        }`}
      >
        {formatClock(remaining)}
      </p>

      <div aria-hidden="true" className="h-px w-full bg-archive-rule">
        <div
          className={`h-px transition-[width] duration-200 ease-linear ${
            urgent ? 'bg-archive-accent' : 'bg-archive-ink-soft'
          }`}
          style={{ width: `${String(fraction * 100)}%` }}
        />
      </div>
    </div>
  );
}
