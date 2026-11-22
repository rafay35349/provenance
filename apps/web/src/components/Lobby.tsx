import type { ClientMessage, RoomState } from '@heg/game-core';

interface LobbyProps {
  readonly roomId: string;
  readonly state: RoomState;
  readonly sessionId: string;
  readonly error: string | null;
  readonly onSend: (message: ClientMessage) => boolean;
}

const BUTTON_CLASS =
  'border border-archive-ink px-5 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft';

/**
 * The room as a sign-in sheet: seats in order, the host stamped, and one action
 * at the foot. The host starts; everyone else signs in as ready.
 */
export function Lobby({ roomId, state, sessionId, error, onSend }: LobbyProps) {
  const players = Object.values(state.players).sort(
    (left, right) => left.seat - right.seat,
  );

  const me = state.players[sessionId];
  const isHost = me?.isHost === true;

  // A room started without us (or we reloaded into one) is past this sheet:
  // showing Start then would be a button that can only fail.
  const inLobby = state.phase === 'LOBBY';

  // Matches the authority's rule: the host's Start press is their readiness.
  const canStart =
    players.length > 0 &&
    players.every((player) => player.isHost || player.isReady);

  const waiting = players.filter(
    (player) => !player.isHost && !player.isReady,
  ).length;

  return (
    <section className="border border-archive-rule bg-archive-paper-deep/40 px-8 py-10 sm:px-10">
      <header className="flex flex-wrap items-baseline justify-between gap-3 border-b border-archive-rule pb-4">
        <div>
          <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
            Session registry
          </p>
          <h1 className="mt-2 font-archive-serif text-2xl">Reading room</h1>
        </div>

        <p className="font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] text-archive-ink-soft">
          Code{' '}
          <span className="tracking-[0.12em] text-archive-ink">{roomId}</span>
        </p>
      </header>

      <ol className="divide-y divide-archive-rule border-b border-archive-rule">
        {players.map((player) => (
          <li key={player.id} className="flex items-center gap-4 py-3">
            <span className="w-6 font-archive-mono text-[0.6875rem] text-archive-ink-soft">
              {String(player.seat + 1).padStart(2, '0')}
            </span>

            <span className="min-w-0 flex-1 truncate font-archive-serif text-lg">
              {player.displayName}
              {player.id === sessionId ? (
                <span className="ml-2 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
                  you
                </span>
              ) : null}
            </span>

            {player.isHost ? (
              <span className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-accent">
                Host
              </span>
            ) : (
              <span className="w-16 text-right font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
                {player.isReady ? '✓ ready' : 'waiting'}
              </span>
            )}
          </li>
        ))}
      </ol>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
        {!inLobby ? (
          <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
            This room is already past the lobby ({state.phase})
          </p>
        ) : isHost ? (
          <>
            <button
              type="button"
              className={BUTTON_CLASS}
              disabled={!canStart}
              onClick={() => {
                onSend({ type: 'START_GAME', config: { roundCount: 5 } });
              }}
            >
              Start game
            </button>

            <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              {canStart
                ? 'Every guest has signed'
                : `${waiting} guest${waiting === 1 ? '' : 's'} still to sign`}
            </p>
          </>
        ) : (
          <>
            <button
              type="button"
              className={BUTTON_CLASS}
              onClick={() => {
                onSend({ type: 'TOGGLE_READY' });
              }}
            >
              {me?.isReady === true ? 'Ready ✓' : 'Mark ready'}
            </button>

            <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              {me?.isReady === true
                ? 'Waiting on the host'
                : 'Sign in to be counted'}
            </p>
          </>
        )}
      </div>

      {error !== null ? (
        <p
          role="status"
          className="mt-5 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-accent"
        >
          {error}
        </p>
      ) : null}
    </section>
  );
}
