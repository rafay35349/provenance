import { useEffect, useState } from 'react';

import { playCue } from '../lib/sound';

/**
 * Must match `ROUND_LEAD_IN_MS` in the room authority. The round's deadline
 * already includes this beat, so the card never shortens the clock.
 */
export const TRANSITION_MS = 3_000;

interface RoundTransitionProps {
  /** Zero-based, as the authority counts rounds. */
  readonly roundIndex: number;
}

/**
 * The card between rounds.
 *
 * Full paper, no plate: the next image is a reveal of its own, and guessing the
 * year off a half-loaded photograph is not the game. It covers only the
 * authority's lead-in and then removes itself, so the map is clickable the
 * moment the clock starts.
 */
export function RoundTransition({ roundIndex }: RoundTransitionProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    playCue('round');
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVisible(false);
    }, TRANSITION_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  if (!visible) {
    return null;
  }

  const label = String(roundIndex + 1).padStart(2, '0');

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-7 bg-archive-paper px-6"
    >
      <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.4em] text-archive-accent">
        The next plate
      </p>

      <h2 className="font-archive-serif text-[clamp(3rem,12vw,7rem)] leading-none">
        Round {label}
      </h2>

      <div className="flex w-full max-w-xs items-center gap-3">
        <span aria-hidden="true" className="h-px flex-1 bg-archive-rule" />
        <span className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
          Study the plate
        </span>
        <span aria-hidden="true" className="h-px flex-1 bg-archive-rule" />
      </div>
    </div>
  );
}
