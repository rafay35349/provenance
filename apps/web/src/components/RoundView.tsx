import type { ClientMessage, RoomState } from '@heg/game-core';
import { useState } from 'react';

import type { ActiveRound } from '../hooks/useGameSocket';
import { playCue } from '../lib/sound';
import { ErrorBoundary } from './ErrorBoundary';
import { GameMap, type GuessPoint } from './GameMap';
import { PauseOverlay } from './PauseOverlay';
import { RoundClock } from './RoundClock';

/**
 * The stand-in plate.
 *
 * Only reached when ROUND_STARTED carried no media: the round's own image
 * normally arrives with that message, before the lock, which is what makes the
 * guess possible. Either way it is served by this project's own Worker
 * (`/media/:filename`, served as a static asset), never hotlinked from the
 * archive.
 */
const PLACEHOLDER_IMAGE = '/media/rijks-20010000.webp';

/**
 * Mirrors `apps/server/src/message-guard.ts`. The guard rejects anything outside
 * this range with `invalid_guess`, so the field refuses it first. These belong in
 * game-core beside the other shared bounds; moving them is a package change, not
 * a UI one.
 */
const MIN_YEAR = -20_000;
const MAX_YEAR = 3_000;

/** The editorial button shape, as used on the register and in the lobby. */
const BUTTON_CLASS =
  'border border-archive-ink px-5 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft';

interface RoundViewProps {
  readonly state: RoomState;
  readonly sessionId: string;
  readonly round: ActiveRound | null;
  /** False while the socket is down: a guess cannot be filed into nothing. */
  readonly connected: boolean;
  readonly onSend: (message: ClientMessage) => boolean;
  /** Leaves the room from the pause dialog: the round is forfeit. */
  readonly onLeave: () => void;
}

/**
 * The round itself: a print pinned to the left, the map on the right, one ruled
 * field for the year and one action at the foot.
 *
 * Whether the guess is filed is read from the authority (`state.guesses`), never
 * from a local flag: the projection sends a player their own guess back during
 * an active round, so a reload lands on the same answer.
 */
export function RoundView({
  state,
  sessionId,
  round,
  connected,
  onSend,
  onLeave,
}: RoundViewProps) {
  const [point, setPoint] = useState<GuessPoint | null>(null);
  const [yearText, setYearText] = useState('');
  const [sendFailed, setSendFailed] = useState(false);

  const ownGuess = state.guesses[sessionId];
  const locked = ownGuess !== undefined;

  // The freeze is state, not a local flag: every seat reads the same field, so
  // a guest cannot guess while the host sees a running clock.
  const paused = state.pausedAt !== null;
  const isHost = state.players[sessionId]?.isHost === true;
  const plateUrl = round?.mediaUrl ?? PLACEHOLDER_IMAGE;
  const plateNumber = String(state.currentRoundIndex + 1).padStart(3, '0');

  const year = Number.parseInt(yearText, 10);
  const yearValid =
    Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR;

  const canLock = point !== null && yearValid && !locked && connected && !paused;

  const lockIn = (): void => {
    if (point === null || !yearValid) {
      return;
    }

    const sent = onSend({
      type: 'SUBMIT_GUESS',
      // The authority's own index, not the one from ROUND_STARTED: a client
      // that reloaded mid-round still knows which round it is in.
      roundIndex: state.currentRoundIndex,
      guess: { lat: point.lat, lon: point.lon, year },
    });

    setSendFailed(!sent);

    if (sent) {
      playCue('lock');
    }
  };

  return (
    <div className="fixed inset-0 flex flex-col bg-archive-paper md:flex-row">
      {/*
       * A grid, not a flex column: every row needs a definite height so the
       * plate can be bounded. With flex-1 and no definite parent height the
       * image's intrinsic size escapes the frame, overlaps the caption and eats
       * the layout height the map needs.
       */}
      {/*
       * A flex column, not a fixed-height grid: the plate takes whatever space
       * the section has left after the header and the guess controls, so the
       * frame grows with the window instead of being pinned to a viewport
       * fraction. `min-h-0` on every link of that chain is what stops the
       * image's intrinsic size from pushing the caption and the map out.
       */}
      <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto border-b border-archive-rule px-6 py-5 md:w-[clamp(20rem,34vw,29rem)] md:flex-none md:border-b-0 md:border-r md:px-8 md:py-8">
        <header className="flex items-baseline justify-between gap-3 border-b border-archive-rule pb-3">
          <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
            Round {String(state.currentRoundIndex + 1).padStart(2, '0')}
            <span className="ml-1 text-archive-ink-soft">
              / {state.deck.length}
            </span>
          </p>

          <div className="flex items-center gap-4">
            {isHost ? (
              <button
                type="button"
                disabled={!connected}
                onClick={() => {
                  onSend({ type: paused ? 'RESUME' : 'PAUSE' });
                }}
                className="border border-archive-rule px-2 py-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft transition-colors hover:border-archive-ink hover:text-archive-ink disabled:cursor-not-allowed disabled:opacity-60"
              >
                {paused ? 'Resume' : 'Pause'}
              </button>
            ) : null}

            <RoundClock
              endsAt={round?.endsAt ?? null}
              roundKey={`${String(state.currentRoundIndex)}:${round?.challengeId ?? 'pending'}`}
              frozenMs={paused ? state.pausedRemainingMs : null}
            />
          </div>
        </header>

        <figure className="flex min-h-0 flex-1 flex-col gap-2">
          {/* Same floor as the reveal: the plate never collapses to a sliver. */}
          <div className="relative min-h-[9rem] flex-1 overflow-hidden border border-archive-rule bg-archive-paper p-2">
            <img
              src={plateUrl}
              alt="The plate for this round"
              className="h-full w-full object-contain"
            />
          </div>

          <figcaption className="flex shrink-0 items-center justify-between gap-3 font-archive-mono text-[0.5625rem] uppercase tracking-[0.18em] text-archive-ink-soft">
            <span>Plate {plateNumber}</span>
            <span>Year unknown</span>
          </figcaption>
        </figure>

        <div className="shrink-0 border-t border-archive-rule pt-3">
          {locked ? (
            <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              Guess filed · awaiting the room
            </p>
          ) : (
            <>
              <label className="block">
                <span className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
                  Year
                </span>

                <input
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={MIN_YEAR}
                  max={MAX_YEAR}
                  placeholder="1784"
                  value={yearText}
                  disabled={paused}
                  onChange={(event) => {
                    setYearText(event.target.value);
                    setSendFailed(false);
                  }}
                  className="mt-1 w-full border-0 border-b border-archive-rule bg-transparent py-2 font-archive-mono text-xl tracking-[0.08em] outline-none [appearance:textfield] focus:border-archive-ink [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                />
              </label>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  className={BUTTON_CLASS}
                  disabled={!canLock}
                  onClick={lockIn}
                >
                  Lock in guess
                </button>

                <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft">
                  {point === null
                    ? 'Click the map to place your guess'
                    : `${point.lat.toFixed(2)}, ${point.lon.toFixed(2)}`}
                </p>
              </div>

              {sendFailed ? (
                <p
                  role="status"
                  className="mt-3 font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent"
                >
                  Not connected — the guess was not sent
                </p>
              ) : null}

              {connected ? null : (
                <p
                  role="status"
                  className="mt-3 font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent"
                >
                  Connection lost — the guess cannot be filed until the room is
                  back
                </p>
              )}
            </>
          )}
        </div>
      </section>

      <div className="relative min-h-0 flex-1">
        {/* A map that cannot be drawn costs the map, not the round. */}
        <ErrorBoundary compact label="The map">
          <GameMap
            guess={point}
            onGuessLocation={locked || paused ? undefined : (lat, lon) => {
              setPoint({ lat, lon });
              setSendFailed(false);
            }}
          />
        </ErrorBoundary>
      </div>

      {paused ? (
        <PauseOverlay
          isHost={isHost}
          onResume={() => {
            onSend({ type: 'RESUME' });
          }}
          onLeave={onLeave}
        />
      ) : null}
    </div>
  );
}
