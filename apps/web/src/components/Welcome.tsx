import { useState } from 'react';

import type { Profile } from '../hooks/useAuth';
import { MAX_DISPLAY_NAME } from '../hooks/useAuth';
import { CompassRose } from './CompassRose';
import { Stamp } from './Stamp';

interface WelcomeProps {
  /** `null` until a name has been entered; then the register shows the seat. */
  readonly profile: Profile | null;
  readonly onLogin: (displayName: string) => void;
  readonly onHost: () => void;
  readonly onJoin: () => void;
  readonly onLogout: () => void;
}

interface TabClasses {
  readonly tab: string;
  readonly gutter: string;
  readonly caption: string;
}

const TAB_BASE =
  'group grid w-full grid-cols-[3rem_1fr] items-stretch border border-b-4 text-left transition-colors';

/**
 * The two ways in, as the index tabs of a ledger.
 *
 * The numbered gutter and the four-pixel fore-edge are what make them read as
 * tabs rather than boxes; the states are branched rather than layered, because a
 * child's own colour cannot inherit the parent's hover inversion.
 */
function tabClasses(kind: 'primary' | 'secondary', enabled: boolean): TabClasses {
  if (!enabled) {
    return {
      tab: `${TAB_BASE} cursor-not-allowed border-archive-rule text-archive-ink-soft`,
      gutter: 'border-r border-archive-rule text-archive-rule',
      caption: 'text-archive-ink-soft',
    };
  }

  return kind === 'primary'
    ? {
        tab: `${TAB_BASE} border-archive-ink bg-archive-ink text-archive-paper hover:bg-archive-paper hover:text-archive-ink`,
        gutter:
          'border-r border-archive-paper text-archive-paper group-hover:border-archive-rule group-hover:text-archive-accent',
        caption: 'text-archive-paper group-hover:text-archive-ink-soft',
      }
    : {
        tab: `${TAB_BASE} border-archive-ink hover:bg-archive-ink hover:text-archive-paper`,
        gutter:
          'border-r border-archive-rule text-archive-accent group-hover:border-archive-paper group-hover:text-archive-paper',
        caption: 'text-archive-ink-soft group-hover:text-archive-paper',
      };
}

/**
 * The front desk, as the cover of a dossier.
 *
 * A title page rather than a form: the name runs across the head of the sheet at
 * display size, the plate is mounted at the right under a compass frontispiece,
 * and the two ways in are ledger tabs. The card sits on a second sheet with a
 * folder tab in its edge and a folded corner, so it reads as a file on a desk
 * without a single shadow.
 *
 * A name is signed first — one field, no password — and then either tab opens
 * the room: hosting mints a fresh code, joining asks for one on the next screen.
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

  const hostTab = tabClasses('primary', canChoose);
  const joinTab = tabClasses('secondary', canChoose);

  const choose = (action: () => void): void => {
    if (profile === null) {
      onLogin(displayName);
    }

    action();
  };

  return (
    <section className="relative">
      {/* The second sheet: what the file is resting on. No shadow, just edges. */}
      <div
        aria-hidden="true"
        className="absolute -inset-2.5 border border-archive-rule bg-archive-paper"
      />

      <div className="relative border border-archive-rule bg-archive-paper-deep">
        {/* The folder tab, riding above the top edge. */}
        <p className="absolute -top-[1.45rem] left-8 border border-b-0 border-archive-rule bg-archive-paper-deep px-3 py-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.24em] text-archive-ink-soft">
          Archive 001
        </p>

        {/* The folded corner, drawn rather than rotated. */}
        <svg
          aria-hidden="true"
          viewBox="0 0 28 28"
          className="absolute right-0 top-0 h-7 w-7 text-archive-rule"
        >
          <path d="M0 0 H28 V28 Z" fill="var(--color-archive-paper)" />
          <path
            d="M0 0 L28 0 L28 28"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
          />
          <path d="M0 0 L28 28" fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>

        <div className="grid gap-x-8 gap-y-7 px-8 py-9 sm:px-10 md:grid-cols-[1.35fr_0.65fr]">
          <header className="md:col-span-2">
            <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
              Reading room
            </p>

            {/*
             * "Provenance" is one unbreakable word: at a fixed 6xl it measured
             * 383px and forced the whole grid track wider than the sheet, which
             * scrolled the page sideways below ~430px. The clamp is the largest
             * size that still fits the narrowest column; sm and up are untouched.
             */}
            <h1 className="mt-3 font-archive-serif text-[clamp(1.75rem,9.5vw,3.75rem)] font-extrabold leading-[0.84] tracking-[-0.02em] sm:text-7xl lg:text-8xl">
              Provenance
            </h1>

            <div className="mt-6 flex items-center gap-4">
              <span aria-hidden="true" className="h-px flex-1 bg-archive-rule" />
              <span className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.3em] text-archive-ink-soft">
                Est. 1600
              </span>
              <span aria-hidden="true" className="h-px flex-1 bg-archive-rule" />
            </div>

            <p className="mt-4 font-archive-serif text-2xl italic leading-snug text-archive-ink-soft">
              A game of time and place.
            </p>
          </header>

          <div className="min-w-0 md:pr-2">
            <p className="max-w-prose text-lg leading-relaxed text-archive-ink-soft">
              Every plate in the archive has a provenance — the place it was made
              and the moment it records. A room reads them together: an
              engraving, a photograph, a map. No captions, no clues: the plate is
              the whole question.
            </p>

            {profile === null ? (
              <form
                className="mt-7 max-w-md"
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
                    className="mt-1 w-full border-0 border-b border-archive-rule bg-transparent py-2 font-archive-serif text-lg outline-none focus:border-archive-ink archive-focus-underline"
                  />
                </label>

                <p className="mt-3 font-archive-mono text-[0.5625rem] uppercase leading-relaxed tracking-[0.14em] text-archive-ink-soft">
                  Kept in this browser; no password is asked for.
                </p>
              </form>
            ) : (
              <p className="mt-7 flex flex-wrap items-center gap-3 border-y border-archive-rule py-3 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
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

            <div className="mt-8 grid gap-2.5">
              <button
                type="button"
                disabled={!canChoose}
                onClick={() => {
                  choose(onHost);
                }}
                className={hostTab.tab}
              >
                <span
                  aria-hidden="true"
                  className={`flex items-center justify-center font-archive-mono text-[0.625rem] tracking-[0.14em] ${hostTab.gutter}`}
                >
                  01
                </span>
                <span className="px-4 py-3">
                  <span className="block font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em]">
                    Host a room
                  </span>
                  <span className={`mt-1 block text-sm ${hostTab.caption}`}>
                    Opens a new room and shows its code
                  </span>
                </span>
              </button>

              <button
                type="button"
                disabled={!canChoose}
                onClick={() => {
                  choose(onJoin);
                }}
                className={joinTab.tab}
              >
                <span
                  aria-hidden="true"
                  className={`flex items-center justify-center font-archive-mono text-[0.625rem] tracking-[0.14em] ${joinTab.gutter}`}
                >
                  02
                </span>
                <span className="px-4 py-3">
                  <span className="block font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em]">
                    Join a room
                  </span>
                  <span className={`mt-1 block text-sm ${joinTab.caption}`}>
                    Enter a six-character code
                  </span>
                </span>
              </button>
            </div>

            {!canChoose ? (
              <p className="mt-4 font-archive-mono text-[0.5625rem] uppercase tracking-[0.18em] text-archive-ink-soft">
                Sign the register to continue
              </p>
            ) : null}
          </div>

          {/* The mounted plate: the cover's one illustration. */}
          <aside className="flex flex-col justify-between border border-archive-rule bg-archive-paper p-5">
            <CompassRose className="mx-auto w-full max-w-[15rem] text-archive-rule" />

            <div className="mt-6">
              <Stamp label="Open for consultation" />

              <dl className="mt-6 border-t border-archive-rule pt-2 font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft">
                <div className="flex items-baseline justify-between gap-3 py-1">
                  <dt>Sheet</dt>
                  <dd className="text-archive-ink">001</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-1">
                  <dt>Copy</dt>
                  <dd className="text-archive-ink">Reference</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3 py-1">
                  <dt>Plates</dt>
                  <dd className="text-archive-ink">Unattributed</dd>
                </div>
              </dl>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
