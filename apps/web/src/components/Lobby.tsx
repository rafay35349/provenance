import { useState } from 'react';

import type { ClientMessage, RoomState } from '@heg/game-core';

import { describeError } from '../lib/errors';
import { copyText } from '../lib/clipboard';
import { roomInviteUrl } from '../lib/room';

interface LobbyProps {
  readonly roomId: string;
  readonly state: RoomState;
  readonly sessionId: string;
  readonly error: string | null;
  readonly onSend: (message: ClientMessage) => boolean;
  /** Leaves the room but keeps the profile: a wrong code is not a sign-out. */
  readonly onLeave: () => void;
  readonly onLogout: () => void;
}

/** The authority's message guard caps a game at ten rounds. */
const ROUND_OPTIONS = [5, 10] as const;

type RoundCount = (typeof ROUND_OPTIONS)[number];

const BUTTON_CLASS =
  'border border-archive-ink px-5 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft';

/**
 * The room as a sign-in sheet: seats in order, the host stamped, and one action
 * at the foot. The host starts; everyone else signs in as ready.
 */
export function Lobby({
  roomId,
  state,
  sessionId,
  error,
  onSend,
  onLeave,
  onLogout,
}: LobbyProps) {
  const players = Object.values(state.players).sort(
    (left, right) => left.seat - right.seat,
  );

  const me = state.players[sessionId];
  const isHost = me?.isHost === true;

  // Host-only, and only read when Start is pressed, so a guest's sheet is
  // unaffected. Five is the short game; ten is the full sitting.
  const [roundCount, setRoundCount] = useState<RoundCount>(5);
  const [copied, setCopied] = useState(false);

  const copyInvite = (): void => {
    void copyText(roomInviteUrl(roomId)).then((ok) => {
      if (!ok) {
        return;
      }

      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 2_000);
    });
  };

  // A room started without us (or we reloaded into one) is past this sheet:
  // showing Start then would be a button that can only fail.
  const inLobby = state.phase === 'LOBBY';

  // Matches the authority's rule: the host's Start press is their readiness,
  // and a guest whose socket has dropped is not waiting on anything, so an
  // abandoned tab cannot pin the room shut.
  const canStart =
    players.length > 0 &&
    players.every(
      (player) => player.isHost || !player.isConnected || player.isReady,
    );

  const waiting = players.filter(
    (player) => !player.isHost && player.isConnected && !player.isReady,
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

        <div className="flex flex-wrap items-center gap-3">
          <p className="font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] text-archive-ink-soft">
            Code{' '}
            <span className="tracking-[0.12em] text-archive-ink">{roomId}</span>
          </p>

          <button
            type="button"
            onClick={copyInvite}
            className="border border-archive-rule px-2 py-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft transition-colors hover:border-archive-ink hover:text-archive-ink"
          >
            {copied ? 'Copied' : 'Copy invite'}
          </button>
        </div>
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
              <span
                className={`w-16 text-right font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] ${
                  player.isConnected ? 'text-archive-ink-soft' : 'text-archive-accent'
                }`}
              >
                {!player.isConnected
                  ? 'offline'
                  : player.isReady
                    ? '✓ ready'
                    : 'waiting'}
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
            <div className="flex flex-wrap items-end gap-5">
              <button
                type="button"
                className={BUTTON_CLASS}
                disabled={!canStart}
                onClick={() => {
                  onSend({ type: 'START_GAME', config: { roundCount } });
                }}
              >
                Start game
              </button>

              <label className="flex items-center gap-2">
                <span className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
                  Rounds
                </span>

                <select
                  value={roundCount}
                  disabled={!canStart}
                  onChange={(event) => {
                    setRoundCount(event.target.value === '10' ? 10 : 5);
                  }}
                  className="border border-archive-rule bg-archive-paper px-2 py-1 font-archive-mono text-[0.6875rem] uppercase tracking-[0.16em] text-archive-ink outline-none focus:border-archive-ink disabled:cursor-not-allowed disabled:text-archive-ink-soft"
                >
                  {ROUND_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              {!canStart
                ? `${waiting} guest${waiting === 1 ? '' : 's'} still to sign`
                : players.length === 1
                  ? 'No one else is here yet — share the code above'
                  : 'Every guest has signed'}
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
          {describeError(error)}
        </p>
      ) : null}

      <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-archive-rule pt-4 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
        <span className="truncate">{me?.displayName ?? ''}</span>

        <span className="flex items-center gap-5">
          <button
            type="button"
            onClick={onLeave}
            className="uppercase tracking-[0.2em] underline decoration-archive-rule underline-offset-4 transition-colors hover:text-archive-ink"
          >
            Leave room
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="uppercase tracking-[0.2em] underline decoration-archive-rule underline-offset-4 transition-colors hover:text-archive-ink"
          >
            Leave register
          </button>
        </span>
      </footer>
    </section>
  );
}
