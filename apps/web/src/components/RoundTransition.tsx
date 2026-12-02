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
  /**
   * Fired as the card removes itself. `App` uses it to stop the dust, which is
   * only meant to be up while this paper screen is on top of the board.
   */
  readonly onDismiss?: () => void;
}

/**
 * The card between rounds.
 *
 * Full paper, no plate: the next image is a reveal of its own, and guessing the
 * year off a half-loaded photograph is not the game. It covers only the
 * authority's lead-in and then removes itself, so the map is clickable the
 * moment the clock starts.
 */
export function RoundTransition({
  roundIndex,
  onDismiss,
}: RoundTransitionProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    playCue('round');
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVisible(false);
      onDismiss?.();
    }, TRANSITION_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [onDismiss]);

  if (!visible) {
    return null;
  }

  const label = String(roundIndex + 1).padStart(2, '0');

  return (
    <div
      role="status"
      aria-live="polite"
      /*
       * `z-20`, deliberately below the dust layer's `z-30`. At `z-50` this
       * opaque card would sit above the motes and hide them for the three
       * seconds it is up, which is now the one moment of a round that is
       * supposed to feel like paper. It still covers the board underneath.
       */
      className="fixed inset-0 z-20 flex flex-col items-center justify-center gap-7 bg-archive-paper px-6"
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
