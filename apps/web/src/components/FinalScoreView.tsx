import type { RoomState } from '@heg/game-core';

interface FinalScoreViewProps {
  readonly state: RoomState;
  readonly sessionId: string;
}

/**
 * The last page of the dossier: every seat, ranked, with the winner named.
 *
 * "Return to register" reloads the page, which re-enters the same room — still
 * in FINAL_SCORE — so it is a way back to the front desk, not a rematch. A real
 * rematch needs a reset action on the authority.
 */
export function FinalScoreView({ state, sessionId }: FinalScoreViewProps) {
  const rankings = Object.values(state.players).sort(
    (left, right) => right.score - left.score || left.seat - right.seat,
  );

  const winner = rankings[0];
  const topScore = winner?.score ?? 0;

  return (
    <div className="fixed inset-0 overflow-y-auto bg-archive-paper">
      <div className="mx-auto w-full max-w-2xl px-6 py-16">
        <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
          Final score
        </p>

        <h1 className="mt-2 font-archive-serif text-3xl leading-tight">
          {winner === undefined
            ? 'The room is empty'
            : `${winner.displayName} takes the room`}
        </h1>

        <p className="mt-2 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
          {rankings.length} seat{rankings.length === 1 ? '' : 's'} ·{' '}
          {state.currentRoundIndex + 1} round
          {state.currentRoundIndex === 0 ? '' : 's'} played
        </p>

        <ol className="mt-8 divide-y divide-archive-rule border-y border-archive-rule">
          {rankings.map((player, index) => (
            <li key={player.id} className="flex items-baseline gap-4 py-3">
              <span className="w-8 font-archive-mono text-[0.6875rem] text-archive-ink-soft">
                {String(index + 1).padStart(2, '0')}
              </span>

              <span className="min-w-0 flex-1 truncate font-archive-serif text-lg">
                {player.displayName}
                {player.id === sessionId ? (
                  <span className="ml-2 font-archive-mono text-[0.5625rem] uppercase tracking-[0.18em] text-archive-ink-soft">
                    you
                  </span>
                ) : null}
              </span>

              {player.score === topScore && topScore > 0 ? (
                <span className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent">
                  First
                </span>
              ) : null}

              <span className="w-16 text-right font-archive-mono text-lg">
                {player.score}
              </span>
            </li>
          ))}
        </ol>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              window.location.reload();
            }}
            className="border border-archive-ink px-5 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper"
          >
            Return to register
          </button>

          <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
            This room has finished
          </p>
        </div>
      </div>
    </div>
  );
}
