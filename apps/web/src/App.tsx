import { useState } from 'react';

import { FinalScoreView } from './components/FinalScoreView';
import { GameMap, type GuessPoint } from './components/GameMap';
import { Lobby } from './components/Lobby';
import { RevealView } from './components/RevealView';
import { RoundView } from './components/RoundView';
import { useGameSocket } from './hooks/useGameSocket';
import { ROOM_ID } from './lib/room';
import { getSessionId } from './lib/session';

const MAX_NAME_LENGTH = 24;

const STATUS_TEXT = {
  connecting: 'Connecting to the room',
  open: 'Connected',
  closed: 'Disconnected',
} as const;

export default function App() {
  const [sessionId] = useState(getSessionId);
  const [displayName, setDisplayName] = useState('');
  const [showMap, setShowMap] = useState(false);
  const [testPoint, setTestPoint] = useState<GuessPoint | null>(null);
  const { state, status, error, reveal, sendMessage } = useGameSocket();

  const name = displayName.trim();
  const seated = state !== null && state.players[sessionId] !== undefined;

  // Temporary verification route for Phase 5C-1: the map on its own, with no
  // round around it. Removed when the round view lands.
  if (showMap) {
    return (
      <>
        {/* Wrapped because the map fills its positioned parent: here, the
            viewport. The test route keeps its own point and never sends. */}
        <div className="fixed inset-0">
          <GameMap
            guess={testPoint}
            onGuessLocation={(lat, lon) => {
              setTestPoint({ lat, lon });
            }}
          />
        </div>

        <button
          type="button"
          onClick={() => {
            setShowMap(false);
          }}
          className="fixed left-4 top-4 z-10 border border-archive-ink bg-archive-paper px-4 py-2 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper"
        >
          Return to register
        </button>
      </>
    );
  }

  return (
    <main className="flex min-h-dvh items-start justify-center px-6 py-16">
      <div className="w-full max-w-2xl">
        {seated && state !== null ? (
          state.phase === 'ROUND_ACTIVE' ? (
            <RoundView
              state={state}
              sessionId={sessionId}
              onSend={sendMessage}
            />
          ) : state.phase === 'REVEAL' ? (
            <RevealView
              state={state}
              sessionId={sessionId}
              reveal={reveal}
              onSend={sendMessage}
            />
          ) : state.phase === 'FINAL_SCORE' ? (
            <FinalScoreView state={state} sessionId={sessionId} />
          ) : (
          <Lobby
            roomId={ROOM_ID}
            state={state}
            sessionId={sessionId}
            error={error}
            onSend={sendMessage}
          />
          )
        ) : (
          <section className="border border-archive-rule bg-archive-paper-deep/40 px-8 py-10 sm:px-10">
            <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
              Archive · 001
            </p>

            <h1 className="mt-2 font-archive-serif text-3xl leading-tight">
              Sign the register
            </h1>

            <p className="mt-3 max-w-prose text-base text-archive-ink-soft">
              Historical images, read closely and placed on the map. Your name
              appears on the room's sheet while you play.
            </p>

            <form
              className="mt-8 flex flex-col gap-6 sm:flex-row sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();

                if (name === '') {
                  return;
                }

                sendMessage({ type: 'JOIN', displayName: name, sessionId });
              }}
            >
              <label className="flex-1">
                <span className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
                  Display name
                </span>
                <input
                  type="text"
                  name="displayName"
                  autoComplete="off"
                  maxLength={MAX_NAME_LENGTH}
                  value={displayName}
                  onChange={(event) => {
                    setDisplayName(event.target.value);
                  }}
                  className="mt-1 w-full border-0 border-b border-archive-rule bg-transparent py-2 font-archive-serif text-lg outline-none focus:border-archive-ink"
                />
              </label>

              <button
                type="submit"
                disabled={name === '' || status !== 'open'}
                className="border border-archive-ink px-6 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft"
              >
                Enter room {ROOM_ID}
              </button>
            </form>

            {error !== null ? (
              <p
                role="status"
                className="mt-5 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-accent"
              >
                {error}
              </p>
            ) : null}
          </section>
        )}

        <p className="mt-6 flex items-center justify-between font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
          <span>
            <span
              aria-hidden="true"
              className={
                status === 'open'
                  ? 'mr-2 text-archive-accent'
                  : 'mr-2 text-archive-rule'
              }
            >
              ■
            </span>
            {STATUS_TEXT[status]}
          </span>
          <span className="flex items-center gap-4">
            <span>Room {ROOM_ID}</span>
            <button
              type="button"
              onClick={() => {
                setShowMap(true);
              }}
              className="underline decoration-dotted underline-offset-4 transition-colors hover:text-archive-ink"
            >
              Test map
            </button>
          </span>
        </p>
      </div>
    </main>
  );
}
