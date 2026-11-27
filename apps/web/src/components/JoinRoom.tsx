import { useState } from 'react';

import type { Profile } from '../hooks/useAuth';
import type { ConnectionStatus } from '../hooks/useGameSocket';
import { describeError } from '../lib/errors';
import { isValidRoomCode, normalizeRoomCode } from '../lib/room';

interface JoinRoomProps {
  readonly profile: Profile;
  /** The room already being dialled, or `null` while no code has been entered. */
  readonly currentRoomId: string | null;
  readonly status: ConnectionStatus;
  /** Last protocol error from the authority, e.g. `join_rejected`. */
  readonly error: string | null;
  readonly onJoin: (roomId: string) => void;
  readonly onBack: () => void;
  readonly onLogout: () => void;
}

const STATUS_TEXT = {
  connecting: 'Connecting to the room',
  open: 'Connected',
  closed: 'Connection lost — reconnecting',
} as const;

const BUTTON_CLASS =
  'border border-archive-ink px-7 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft';

/**
 * The step between having a name and holding a seat.
 *
 * The code typed here is the room's Durable Object name, so joining is one
 * socket connection: the app claims the seat as soon as it opens. A rejection
 * is explained rather than swallowed, and the field stays editable so another
 * code can be tried.
 */
export function JoinRoom({
  profile,
  currentRoomId,
  status,
  error,
  onJoin,
  onBack,
  onLogout,
}: JoinRoomProps) {
  const [code, setCode] = useState(currentRoomId ?? '');

  const normalized = normalizeRoomCode(code);
  const valid = isValidRoomCode(normalized);

  // A rejection belongs to the code that was rejected. Once the field is edited
  // the reason is stale, and keeping it on screen would read as a verdict on
  // the next code before it has even been tried.
  const reason =
    error === null || normalized !== currentRoomId
      ? null
      : describeError(error);

  return (
    <section className="border border-archive-rule bg-archive-paper-deep/40 px-8 py-10 sm:px-10">
      <header className="border-b border-archive-rule pb-4">
        <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
          Session registry
        </p>
        <h1 className="mt-2 font-archive-serif text-2xl">Join a room</h1>
      </header>

      <form
        className="mt-8"
        onSubmit={(event) => {
          event.preventDefault();

          if (valid) {
            onJoin(normalized);
          }
        }}
      >
        <label className="block max-w-xs">
          <span className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
            Room code
          </span>

          <input
            type="text"
            name="roomCode"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            maxLength={6}
            placeholder="A1B2C3"
            value={code}
            onChange={(event) => {
              setCode(normalizeRoomCode(event.target.value));
            }}
            className="mt-1 w-full border-0 border-b border-archive-rule bg-transparent py-2 font-archive-mono text-2xl uppercase tracking-[0.36em] outline-none placeholder:text-archive-rule focus:border-archive-ink"
          />
        </label>

        <div className="mt-7 flex flex-wrap items-center gap-5">
          <button type="submit" disabled={!valid} className={BUTTON_CLASS}>
            Join
          </button>

          <button
            type="button"
            onClick={onBack}
            className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft underline decoration-archive-rule underline-offset-4 transition-colors hover:text-archive-ink"
          >
            Back
          </button>
        </div>
      </form>

      {currentRoomId !== null ? (
        <p className="mt-6 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
          Room {currentRoomId} · {STATUS_TEXT[status]}
        </p>
      ) : null}

      {reason !== null ? (
        <p
          role="status"
          className="mt-4 border-l-2 border-archive-accent pl-3 font-archive-mono text-[0.625rem] uppercase leading-relaxed tracking-[0.14em] text-archive-accent"
        >
          {reason}
        </p>
      ) : null}

      <footer className="mt-8 flex items-center justify-between border-t border-archive-rule pt-4 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
        <span className="truncate">{profile.displayName}</span>
        <button
          type="button"
          onClick={onLogout}
          className="uppercase tracking-[0.2em] underline decoration-archive-rule underline-offset-4 transition-colors hover:text-archive-ink"
        >
          Leave register
        </button>
      </footer>
    </section>
  );
}
