import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { ArchiveBackdrop } from './components/ArchiveBackdrop';
import { DustLayer } from './components/DustLayer';
import { FinalScoreView } from './components/FinalScoreView';
import { JoinRoom } from './components/JoinRoom';
import { Lobby } from './components/Lobby';
import { RevealView } from './components/RevealView';
import { RoundTransition } from './components/RoundTransition';
import { RoundView } from './components/RoundView';
import { SoundToggle } from './components/SoundToggle';
import { Welcome } from './components/Welcome';
import { useAuth } from './hooks/useAuth';
import { useGameSocket } from './hooks/useGameSocket';
import {
  clearRoomCodeInUrl,
  clearStoredRoomCode,
  newRoomCode,
  readRoomCodeFromUrl,
  readStoredRoomCode,
  storeRoomCode,
} from './lib/room';

const STATUS_TEXT = {
  connecting: 'Connecting to the room',
  open: 'Connected',
  closed: 'Connection lost — reconnecting',
} as const;

export default function App() {
  const { user, login, logout } = useAuth();

  // The room code outlives a reload, so a refresh during a round is a
  // reconnect rather than a trip back to the front desk. An invite link is the
  // more deliberate of the two, so `?room=` wins over whatever was stored.
  const [roomId, setRoomId] = useState<string | null>(
    () => readRoomCodeFromUrl() ?? readStoredRoomCode(),
  );
  const [enteringCode, setEnteringCode] = useState(false);

  // The invite has been consumed into state: keep the room for a reload, then
  // take the parameter out of the address bar so it cannot outlive the visit.
  useEffect(() => {
    if (roomId !== null) {
      storeRoomCode(roomId);
    }

    clearRoomCodeInUrl();
  }, [roomId]);

  const { state, status, error, round, reveal, sendMessage } =
    useGameSocket(roomId);

  // The profile id is the seat. Keying it to the browser rather than the tab is
  // what lets a reload during a round come back as the same player.
  const playerId = user === null ? null : user.id;

  const seated =
    state !== null && playerId !== null && state.players[playerId] !== undefined;

  // Claim the seat on every socket that opens. This covers the first join, a
  // reload mid-round and a reconnection after a drop; the authority decides
  // whether the claim is a new seat or a returning one.
  //
  // It cannot be gated on `seated`: after a drop the last snapshot still lists
  // us, and the authority sends no snapshot until a JOIN arrives on the new
  // socket, so a reconnected room would stay silent forever. Once per socket is
  // enough — a second JOIN on the same connection is an `already_joined` error.
  const claimedOnSocket = useRef(false);

  useEffect(() => {
    if (status !== 'open') {
      claimedOnSocket.current = false;
      return;
    }

    if (user === null || roomId === null || claimedOnSocket.current) {
      return;
    }

    claimedOnSocket.current = true;

    sendMessage({
      type: 'JOIN',
      displayName: user.displayName,
      sessionId: user.id,
    });
  }, [user, roomId, status, sendMessage]);

  /*
   * The round card. The authority sends ROUND_STARTED again on a reconnect, so
   * the card is keyed by the round it announced: a returning socket with no new
   * round must not be shown a card it has already seen, while a genuinely new
   * round must.
   */
  const [announcedRound, setAnnouncedRound] = useState<number | null>(null);
  const announcedKey = useRef<string | null>(null);

  useEffect(() => {
    if (round === null || round.resumed) {
      return;
    }

    const key = `${round.roundIndex}:${round.challengeId}`;

    if (announcedKey.current === key) {
      return;
    }

    announcedKey.current = key;
    setAnnouncedRound(round.roundIndex);
  }, [round]);

  const hostRoom = useCallback(() => {
    const code = newRoomCode();

    storeRoomCode(code);
    setEnteringCode(false);
    setRoomId(code);
  }, []);

  const joinRoom = useCallback((code: string) => {
    storeRoomCode(code);
    setEnteringCode(false);
    setRoomId(code);
  }, []);

  const leaveRoom = useCallback(() => {
    clearStoredRoomCode();
    setEnteringCode(false);
    setRoomId(null);
  }, []);

  const handleLogout = useCallback(() => {
    leaveRoom();
    logout();
  }, [leaveRoom, logout]);

  // Stable, because `RoundTransition` restarts its own timer when this identity
  // changes: an inline callback here would keep pushing the card's dismissal
  // back on every render of this component.
  const dismissTransition = useCallback(() => {
    setAnnouncedRound(null);
  }, []);

  let content: ReactNode;
  let statusVisible = true;
  //
  // Dust belongs to the paper screens. A round, a reveal and a final score are
  // the game's own surfaces — a plate to study and a dossier to read — and
  // motes drifting across them compete with the thing the player is judging.
  // The flag starts true and is switched off by the three game branches below.
  let dustVisible = true;
  // The front desk is a title page, so it gets the wider sheet; every room
  // screen stays at the reading width the Call Slip and Case File were set to.
  let shellWidth = 'max-w-2xl';

  if (user === null) {
    // The register is signed in the same gesture that opens the room; a Join
    // press remembered here sends them straight to the code field afterwards.
    content = (
      <Welcome
        profile={null}
        onLogin={login}
        onHost={hostRoom}
        onJoin={() => {
          setEnteringCode(true);
        }}
        onLogout={handleLogout}
      />
    );
    statusVisible = false;
    shellWidth = 'max-w-4xl';
  } else if (roomId === null) {
    content = enteringCode ? (
      <JoinRoom
        profile={user}
        currentRoomId={null}
        status={status}
        error={null}
        onJoin={joinRoom}
        onBack={() => {
          setEnteringCode(false);
        }}
        onLogout={handleLogout}
      />
    ) : (
      <Welcome
        profile={user}
        onLogin={login}
        onHost={hostRoom}
        onJoin={() => {
          setEnteringCode(true);
        }}
        onLogout={handleLogout}
      />
    );
    statusVisible = false;
    shellWidth = 'max-w-4xl';
  } else if (state === null && error === null) {
    // The socket is dialling, retrying, or waiting for the room to answer the
    // JOIN. Showing the code field here would flash a second Join screen on
    // every host, join and reload, and offer a Back that is not the way out.
    content = (
      <section className="border border-archive-rule bg-archive-paper-deep px-8 py-10 sm:px-10">
        <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
          Session registry
        </p>

        <h1 className="mt-2 font-archive-serif text-2xl">
          {status === 'closed' ? 'Room unreachable' : 'Opening the room'}
        </h1>

        <p className="mt-4 font-archive-serif text-base leading-relaxed text-archive-ink-soft">
          Room {roomId} —{' '}
          {status === 'closed'
            ? 'the connection dropped. Retrying until the room answers.'
            : 'waiting for the reading room to answer.'}
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-5">
          <button
            type="button"
            onClick={leaveRoom}
            className="border border-archive-ink px-6 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper"
          >
            Back to the register
          </button>
        </div>
      </section>
    );
  } else if (state === null || !seated) {
    content = (
      <JoinRoom
        profile={user}
        currentRoomId={roomId}
        status={status}
        error={error}
        onJoin={joinRoom}
        onBack={leaveRoom}
        onLogout={handleLogout}
      />
    );
  } else if (state.phase === 'ROUND_ACTIVE') {
    // Only while the round card is up: that screen is paper, and the card is
    // over the board rather than part of it. `RoundTransition` reports its own
    // dismissal, so the dust stops the moment the plate appears.
    dustVisible =
      announcedRound !== null && announcedRound === round?.roundIndex;

    content = (
      <>
        <RoundView
          state={state}
          sessionId={user.id}
          round={round}
          connected={status === 'open'}
          onSend={sendMessage}
          onLeave={leaveRoom}
        />

        {announcedRound !== null && announcedRound === round?.roundIndex ? (
          <RoundTransition
            key={announcedRound}
            roundIndex={announcedRound}
            onDismiss={dismissTransition}
          />
        ) : null}
      </>
    );
  } else if (state.phase === 'REVEAL') {
    dustVisible = false;

    content = (
      <RevealView
        state={state}
        sessionId={user.id}
        reveal={reveal}
        connected={status === 'open'}
        onSend={sendMessage}
      />
    );
  } else if (state.phase === 'FINAL_SCORE') {
    dustVisible = false;

    content = (
      <FinalScoreView
        state={state}
        sessionId={user.id}
        connected={status === 'open'}
        onSend={sendMessage}
      />
    );
  } else {
    content = (
      <Lobby
        roomId={roomId}
        state={state}
        sessionId={user.id}
        error={error}
        onSend={sendMessage}
        onLeave={leaveRoom}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <main className="flex min-h-dvh items-start justify-center px-6 py-16">
      {/* The paper and its grain, behind every screen rather than per view. */}
      <ArchiveBackdrop />

      {/*
       * Dust across the whole window, on the paper screens only: above the
       * sheet and the type so it reads as air, under every modal (see
       * `DustLayer`), and absent from the three game views.
       */}
      {dustVisible ? <DustLayer /> : null}

      {/*
       * Above every full-screen view, below nothing: the round and reveal
       * layouts cover the whole window, so this is the one place a dropped
       * connection can say so while a clock is running.
       */}
      {user !== null && roomId !== null && status !== 'open' ? (
        <p
          role="status"
          className="fixed inset-x-0 top-0 z-[60] border-b border-archive-ink bg-archive-ink px-4 py-2 text-center font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-paper"
        >
          {status === 'closed'
            ? 'Connection lost — reconnecting…'
            : 'Connecting to the room…'}
        </p>
      ) : null}

      {user !== null ? <SoundToggle /> : null}

      <div className={`w-full ${shellWidth}`}>
        {content}

        {statusVisible && user !== null ? (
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
            <span>Signed in as {user.displayName}</span>
          </p>
        ) : null}
      </div>
    </main>
  );
}
