import { useState } from 'react';

import type { ClientMessage, Difficulty, Player, RoomState } from '@heg/game-core';

import { copyText } from '../lib/clipboard';
import { describeError } from '../lib/errors';
import { roomInviteUrl } from '../lib/room';
import { DifficultySelect } from './DifficultySelect';
import { Stamp } from './Stamp';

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

/** The date the slip was filed, in the form a date stamp would carry. */
const DATE_STAMP = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function filedOn(): string {
  return DATE_STAMP.format(new Date()).toUpperCase();
}

function seatStatus(player: Player): {
  readonly label: string;
  readonly accent: boolean;
} {
  if (player.isHost) {
    return { label: 'Host', accent: true };
  }

  if (!player.isConnected) {
    return { label: 'Offline', accent: true };
  }

  return player.isReady
    ? { label: 'Ready', accent: false }
    : { label: 'Waiting', accent: false };
}

/**
 * The room as a call slip.
 *
 * A slip is filed, not presented: the accession number sits in a narrow rail at
 * the left, the seats are a ruled ledger with dotted leaders, and one stamp
 * reports whether the room has been released to play. Every control is the same
 * one the old sheet had — this is paper, not new behaviour.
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
  // Local until Start is pressed: the room's level is whatever the game that
  // actually started was set to, and the state carries it from then on.
  const [difficulty, setDifficulty] = useState<Difficulty>('normal');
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
    <section className="border border-archive-rule bg-archive-paper">
      <div className="grid md:grid-cols-[5.5rem_1fr]">
        {/*
         * The rail is the asymmetry: a slip is filed at the left edge, not
         * centred. It flattens to a strip on a narrow screen rather than
         * squeezing the ledger.
         */}
        <aside className="flex items-center justify-between gap-4 border-b border-archive-rule bg-archive-paper-deep px-4 py-3 md:flex-col md:items-start md:justify-between md:gap-0 md:border-b-0 md:border-r md:px-3 md:py-6">
          <div>
            <p className="font-archive-mono text-[0.5rem] uppercase tracking-[0.24em] text-archive-ink-soft">
              Accession
            </p>
            <p className="mt-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              ACC.
            </p>
            <p className="break-all font-archive-mono text-sm tracking-[0.12em] text-archive-ink">
              {roomId}
            </p>
          </div>

          <div className="md:mt-4 md:w-full md:border-t md:border-archive-rule md:pt-3">
            <p className="font-archive-mono text-[0.5rem] uppercase tracking-[0.24em] text-archive-ink-soft">
              Filed
            </p>
            <p className="mt-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.1em] text-archive-ink">
              {filedOn()}
            </p>
          </div>

          <p className="hidden font-archive-mono text-[0.5rem] uppercase leading-relaxed tracking-[0.24em] text-archive-ink-soft md:block">
            Reading
            <br />
            room
          </p>
        </aside>

        <div className="px-6 py-6 md:px-8 md:py-7">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-archive-rule pb-3">
            <div className="min-w-0">
              <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
                Call slip
              </p>
              <h1 className="mt-2 font-archive-serif text-2xl leading-tight">
                Reading room
              </h1>
            </div>

            <button
              type="button"
              onClick={copyInvite}
              className="border border-archive-rule px-2 py-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft transition-colors hover:border-archive-ink hover:text-archive-ink"
            >
              <span aria-live="polite">{copied ? 'Copied' : 'Copy invite'}</span>
            </button>
          </header>

          {/* The one rotation on this screen, overhanging the header rule. */}
          <div className="-mt-3 flex justify-end">
            <Stamp
              label={canStart ? 'Released' : 'Not yet released'}
              tone={canStart ? 'ink' : 'accent'}
            />
          </div>

          <ol className="mt-1 border-t border-archive-rule">
            {players.map((player) => {
              const status = seatStatus(player);

              return (
                <li
                  key={player.id}
                  className="flex items-baseline gap-3 border-b border-archive-rule py-2.5"
                >
                  <span className="w-5 shrink-0 font-archive-mono text-[0.625rem] text-archive-ink-soft">
                    {String(player.seat + 1).padStart(2, '0')}
                  </span>

                  <span className="min-w-0 shrink truncate font-archive-serif text-lg">
                    {player.displayName}
                    {player.id === sessionId ? (
                      <span className="ml-2 font-archive-mono text-[0.5625rem] uppercase tracking-[0.18em] text-archive-ink-soft">
                        you
                      </span>
                    ) : null}
                  </span>

                  <span
                    aria-hidden="true"
                    className="h-px min-w-4 flex-1 border-b border-dotted border-archive-rule"
                  />

                  <span
                    className={`shrink-0 font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] ${
                      status.accent
                        ? 'text-archive-accent'
                        : 'text-archive-ink-soft'
                    }`}
                  >
                    {status.label}
                  </span>
                </li>
              );
            })}
          </ol>

          {inLobby && isHost ? (
            <div className="max-w-sm">
              <DifficultySelect
                value={difficulty}
                onChange={setDifficulty}
                disabled={!canStart}
              />
            </div>
          ) : null}

          <div className="mt-7 flex flex-wrap items-center justify-between gap-4">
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
                      onSend({
                        type: 'START_GAME',
                        config: { roundCount, difficulty },
                      });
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
                      className="border border-archive-rule bg-archive-paper px-2 py-1 font-archive-mono text-[0.6875rem] uppercase tracking-[0.16em] text-archive-ink outline-none focus:border-archive-ink archive-focus-ring disabled:cursor-not-allowed disabled:text-archive-ink-soft"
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
              className="mt-5 border-l-2 border-archive-accent pl-3 font-archive-mono text-[0.625rem] uppercase leading-relaxed tracking-[0.18em] text-archive-accent"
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
        </div>
      </div>
    </section>
  );
}
