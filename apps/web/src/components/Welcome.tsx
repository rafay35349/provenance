import { useState } from 'react';

import type { Profile } from '../hooks/useAuth';
import { MAX_DISPLAY_NAME } from '../hooks/useAuth';

interface WelcomeProps {
  /** `null` until a name has been entered; then the register shows the seat. */
  readonly profile: Profile | null;
  readonly onLogin: (displayName: string) => void;
  readonly onHost: () => void;
  readonly onJoin: () => void;
  readonly onLogout: () => void;
}

const HOST_BUTTON_CLASS =
  'border border-archive-ink bg-archive-ink px-6 py-4 text-left text-archive-paper transition-colors hover:bg-archive-paper hover:text-archive-ink disabled:cursor-not-allowed disabled:border-archive-rule disabled:bg-transparent disabled:text-archive-ink-soft';

const JOIN_BUTTON_CLASS =
  'border border-archive-ink px-6 py-4 text-left transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft';

/**
 * The front desk.
 *
 * The hero names the game and offers the two ways in. A name is signed first —
 * one field, no password — and then either button opens the room: hosting mints
 * a fresh code, joining asks for one on the next screen.
 */
export function Welcome({
  profile,
  onLogin,
  onHost,
  onJoin,
  onLogout,
}: WelcomeProps) {
  const [displayName, setDisplayName] = useState('');

  const hasName = displayName.trim() !== '';
  const canChoose = profile !== null || hasName;

  const choose = (action: () => void): void => {
    if (profile === null) {
      onLogin(displayName);
    }

    action();
  };

  return (
    <section className="border border-archive-rule bg-archive-paper-deep/40 px-8 py-12 sm:px-12">
      <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
        Archive · 001
      </p>

      <h1 className="mt-3 font-archive-serif text-4xl leading-[1.05] sm:text-5xl">
        Historical
        <br />
        Exploration Game
      </h1>

      <p className="mt-5 max-w-prose text-lg leading-relaxed text-archive-ink-soft">
        A room reads plates from the archive — an engraving, a photograph, a
        map — and places each one on the map and in time. No captions, no clues:
        the plate is the whole question.
      </p>

      {profile === null ? (
        <form
          className="mt-8 max-w-md"
          onSubmit={(event) => {
            event.preventDefault();
            onLogin(displayName);
          }}
        >
          <label className="block">
            <span className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              Display name
            </span>
            <input
              type="text"
              name="displayName"
              autoComplete="nickname"
              autoFocus
              maxLength={MAX_DISPLAY_NAME}
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.target.value);
              }}
              className="mt-1 w-full border-0 border-b border-archive-rule bg-transparent py-2 font-archive-serif text-lg outline-none focus:border-archive-ink"
            />
          </label>

          <p className="mt-3 font-archive-mono text-[0.5625rem] uppercase leading-relaxed tracking-[0.14em] text-archive-ink-soft">
            Kept in this browser; no password is asked for.
          </p>
        </form>
      ) : (
        <p className="mt-8 flex flex-wrap items-center gap-3 border-y border-archive-rule py-3 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
          <span>
            Signed in as{' '}
            <span className="normal-case tracking-normal text-archive-ink">
              {profile.displayName}
            </span>
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="uppercase tracking-[0.2em] underline decoration-archive-rule underline-offset-4 transition-colors hover:text-archive-ink"
          >
            Leave register
          </button>
        </p>
      )}

      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          disabled={!canChoose}
          onClick={() => {
            choose(onHost);
          }}
          className={HOST_BUTTON_CLASS}
        >
          <span className="block font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em]">
            Host a room
          </span>
          <span className="mt-1 block text-sm opacity-80">
            Opens a new room and shows its code
          </span>
        </button>

        <button
          type="button"
          disabled={!canChoose}
          onClick={() => {
            choose(onJoin);
          }}
          className={JOIN_BUTTON_CLASS}
        >
          <span className="block font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em]">
            Join a room
          </span>
          <span className="mt-1 block text-sm text-archive-ink-soft">
            Enter a six-character code
          </span>
        </button>
      </div>

      {!canChoose ? (
        <p className="mt-4 font-archive-mono text-[0.5625rem] uppercase tracking-[0.18em] text-archive-ink-soft">
          Sign the register to continue
        </p>
      ) : null}
    </section>
  );
}
