import type { ClientMessage, RoomState } from '@heg/game-core';

import type { RevealResult } from '../hooks/useGameSocket';
import { GameMap } from './GameMap';

/** The editorial button shape, as used on the register and in the lobby. */
const BUTTON_CLASS =
  'border border-archive-ink px-5 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft';

interface RevealViewProps {
  readonly state: RoomState;
  readonly sessionId: string;
  /** `null` when the room was re-entered mid-reveal: state alone has no answer. */
  readonly reveal: RevealResult | null;
  readonly onSend: (message: ClientMessage) => boolean;
}

/**
 * The dossier that opens after the lock: the plate, both pins, how the date was
 * fixed, and what it was worth.
 *
 * Two marks on the map, not two colours: a crosshair for the guess and a square
 * for the truth, so the comparison survives a greyscale print.
 */
export function RevealView({
  state,
  sessionId,
  reveal,
  onSend,
}: RevealViewProps) {
  const me = state.players[sessionId];
  const isHost = me?.isHost === true;
  const ownGuess = state.guesses[sessionId];

  const answer = reveal?.answer ?? null;
  const evidence = reveal?.evidence ?? null;
  const roundPoints = reveal?.scores[sessionId] ?? 0;
  const roundIndex = reveal?.roundIndex ?? state.currentRoundIndex;

  const rankings = Object.values(state.players).sort(
    (left, right) => right.score - left.score || left.seat - right.seat,
  );

  return (
    <div className="fixed inset-0 flex flex-col bg-archive-paper md:flex-row">
      {/* Map first on narrow screens: the comparison matters more than the prose. */}
      <div className="relative h-[38vh] shrink-0 border-b border-archive-rule md:order-2 md:h-auto md:flex-1 md:border-b-0 md:border-l">
        <GameMap guess={ownGuess ?? null} answer={answer} />
      </div>

      <section className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5 md:order-1 md:w-[clamp(22rem,36vw,32rem)] md:flex-none md:border-r md:border-archive-rule md:px-8 md:py-8">
        <header className="border-b border-archive-rule pb-3">
          <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
            Round {String(roundIndex + 1).padStart(2, '0')} · Revealed
          </p>
          <h1 className="mt-2 font-archive-serif text-2xl leading-tight">
            {evidence?.title ?? 'Round revealed'}
          </h1>
        </header>

        {evidence?.mediaUrl !== null && evidence?.mediaUrl !== undefined ? (
          <figure className="mt-4">
            <div className="border border-archive-rule bg-archive-paper-deep/40 p-2">
              <img
                src={evidence.mediaUrl}
                alt={evidence.title}
                className="max-h-[26vh] w-full object-cover"
              />
            </div>
            <figcaption className="mt-2 font-archive-mono text-[0.5625rem] uppercase leading-relaxed tracking-[0.16em] text-archive-ink-soft">
              {evidence.mediaCredit}
            </figcaption>
          </figure>
        ) : null}

        <div className="mt-4 grid grid-cols-2 gap-4 border-y border-archive-rule py-3">
          <div>
            <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              Your guess
            </p>
            <p className="mt-1 font-archive-mono text-sm">
              {ownGuess === undefined
                ? 'Nothing filed'
                : `${ownGuess.lat.toFixed(2)}, ${ownGuess.lon.toFixed(2)}`}
            </p>
            <p className="font-archive-mono text-sm">
              {ownGuess === undefined ? '—' : ownGuess.year}
            </p>
          </div>

          <div>
            <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent">
              The answer
            </p>
            <p className="mt-1 font-archive-mono text-sm">
              {answer === null
                ? '—'
                : `${answer.lat.toFixed(2)}, ${answer.lon.toFixed(2)}`}
            </p>
            <p className="font-archive-mono text-sm">
              {answer === null ? '—' : answer.year}
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-baseline justify-between font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
          <p>
            This round{' '}
            <span className="text-archive-ink">+{roundPoints}</span>
          </p>
          <p>
            Total <span className="text-archive-ink">{me?.score ?? 0}</span>
          </p>
        </div>

        {evidence === null ? (
          <p className="mt-4 font-archive-mono text-[0.5625rem] uppercase leading-relaxed tracking-[0.18em] text-archive-ink-soft">
            No dossier for this round — the room was re-entered after the lock
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            <p className="font-archive-serif text-base leading-relaxed text-archive-ink-soft">
              {evidence.description}
            </p>

            <section>
              <h2 className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent">
                The evidence
              </h2>
              <p className="mt-1 font-archive-serif text-base leading-relaxed">
                {evidence.explanation}
              </p>
            </section>

            <section>
              <h2 className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent">
                How the date was fixed
              </h2>
              <p className="mt-1 font-archive-serif text-base leading-relaxed">
                {evidence.dateReasoning}
              </p>
            </section>
          </div>
        )}

        <ol className="mt-6 divide-y divide-archive-rule border-t border-archive-rule">
          {rankings.map((player, index) => (
            <li key={player.id} className="flex items-baseline gap-3 py-2">
              <span className="w-6 font-archive-mono text-[0.625rem] text-archive-ink-soft">
                {String(index + 1).padStart(2, '0')}
              </span>

              <span className="min-w-0 flex-1 truncate font-archive-serif text-base">
                {player.displayName}
                {player.id === sessionId ? (
                  <span className="ml-2 font-archive-mono text-[0.5625rem] uppercase tracking-[0.18em] text-archive-ink-soft">
                    you
                  </span>
                ) : null}
              </span>

              <span className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft">
                +{reveal?.scores[player.id] ?? 0}
              </span>

              <span className="w-14 text-right font-archive-mono text-sm">
                {player.score}
              </span>
            </li>
          ))}
        </ol>

        <div className="mt-6 border-t border-archive-rule pt-4">
          {isHost ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                className={BUTTON_CLASS}
                onClick={() => {
                  onSend({ type: 'NEXT_ROUND' });
                }}
              >
                Next round
              </button>

              <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
                Host advances the room
              </p>
            </div>
          ) : (
            <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              Waiting for the host…
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
