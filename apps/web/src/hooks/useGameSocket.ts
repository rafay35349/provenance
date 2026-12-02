import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  ChallengeAnswer,
  ClientMessage,
  PlayerId,
  RevealEvidence,
  RoomState,
} from '@heg/game-core';

import { roomSocketUrl } from '../lib/room';
import { parseServerMessage } from '../lib/server-message';

export type ConnectionStatus = 'connecting' | 'open' | 'closed';

/**
 * Backoff between reconnects, in milliseconds.
 *
 * The first retry is quick enough to hide a blip; the last is slow enough that
 * a laptop waking from sleep does not hammer the Worker while it is still
 * offline. The final delay repeats for as long as the room stays on screen.
 */
const RETRY_DELAYS_MS: readonly number[] = [500, 1_000, 2_000, 4_000, 5_000];

/** The live round in progress. Owned by ROUND_STARTED. */
export interface ActiveRound {
  readonly roundIndex: number;
  readonly challengeId: string;
  readonly endsAt: number;
  /** A re-announced round (reconnect), not a new one: no round card. */
  readonly resumed: boolean;
  /** The plate to study; `null` when the authority had no media for the round. */
  readonly mediaUrl: string | null;
}

/** The dossier for the round just closed. Owned by ROUND_REVEALED. */
export interface RevealResult {
  readonly roundIndex: number;
  readonly answer: ChallengeAnswer;
  readonly evidence: RevealEvidence | null;
  readonly scores: Readonly<Record<PlayerId, number>>;
}

export interface GameSocket {
  /** Latest authority state; `null` until the first snapshot arrives. */
  readonly state: RoomState | null;
  readonly status: ConnectionStatus;
  /** Last protocol error, cleared on reconnect. */
  readonly error: string | null;
  readonly round: ActiveRound | null;
  /** Latest reveal, cleared when a new round starts or the game ends. */
  readonly reveal: RevealResult | null;
  /** `false` when the socket is not open, so the UI can explain the drop. */
  readonly sendMessage: (message: ClientMessage) => boolean;
}

/**
 * One WebSocket per room, and no global store.
 *
 * The authority is the only writer of room state: this hook replaces its copy
 * wholesale on every snapshot or change, and never derives a player's score,
 * readiness or host flag locally.
 *
 * A dropped socket is retried on a bounded backoff. The last snapshot is kept
 * on screen while that happens — the round's plate and clock outlive the
 * connection — and the room is re-joined on every open, because the authority
 * sends nothing until a JOIN arrives on the new socket.
 *
 * `roomId` is null until a room is hosted or a code is entered; then there is
 * no socket to open and nothing to show but the front desk.
 */
export function useGameSocket(roomId: string | null): GameSocket {
  const [state, setState] = useState<RoomState | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState<ActiveRound | null>(null);
  const [reveal, setReveal] = useState<RevealResult | null>(null);

  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    // A different room must not inherit the previous room's sheet, round or
    // rejection. Everything about a room arrives from the authority.
    setState(null);
    setRound(null);
    setReveal(null);
    setError(null);

    if (roomId === null) {
      socketRef.current = null;
      setStatus('closed');
      return undefined;
    }

    let disposed = false;
    let attempt = 0;
    let retryTimer: number | null = null;
    let socket: WebSocket | null = null;

    const handleMessage = (event: MessageEvent): void => {
      if (typeof event.data !== 'string') {
        setError('unreadable_server_message');
        return;
      }

      const message = parseServerMessage(event.data);

      if (message === null) {
        setError('unreadable_server_message');
        return;
      }

      switch (message.type) {
        case 'ROOM_SNAPSHOT':
        case 'ROOM_CHANGED':
          setState(message.state);
          break;

        case 'ROUND_REVEALED':
          setState(message.state);
          setReveal({
            roundIndex: message.state.currentRoundIndex,
            answer: message.answer,
            evidence: message.evidence,
            scores: message.scores,
          });
          break;

        case 'GAME_ENDED':
          setState(message.state);
          setReveal(null);
          break;

        case 'ROUND_STARTED':
          setRound({
            roundIndex: message.roundIndex,
            challengeId: message.challengeId,
            endsAt: message.endsAt,
            resumed: message.resumed === true,
            mediaUrl: message.mediaUrl,
          });
          setReveal(null);
          break;

        case 'ROUND_PAUSED':
          // The clock freezes; this keeps `round.endsAt` telling the same story
          // as the state, so a component reading either agrees while paused.
          setRound((previous) =>
            previous === null
              ? previous
              : { ...previous, endsAt: Date.now() + message.remainingMs },
          );
          break;

        case 'ROUND_RESUMED':
          setRound((previous) =>
            previous === null
              ? previous
              : { ...previous, endsAt: message.endsAt },
          );
          break;

        case 'PLAYER_LOCKED':
          // Deliberate no-op: the locked player's guess stays hidden, and the
          // lobby has nothing to show for it. Round UI consumes it later.
          break;

        case 'ERROR':
          setError(message.message);
          break;
      }
    };

    const connect = (): void => {
      const ws = new WebSocket(roomSocketUrl(roomId));
      socket = ws;
      socketRef.current = ws;
      setStatus('connecting');

      ws.addEventListener('open', () => {
        if (disposed) {
          return;
        }

        attempt = 0;
        setStatus('open');
        setError(null);
      });

      ws.addEventListener('message', handleMessage);

      ws.addEventListener('close', () => {
        if (disposed) {
          return;
        }

        if (socketRef.current === ws) {
          socketRef.current = null;
        }

        // Closed, not dead: the retry below turns a dropped socket into a short
        // interruption instead of a screen that never moves again.
        setStatus('closed');

        const delay =
          RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ??
          5_000;

        attempt += 1;

        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          connect();
        }, delay);
      });

      // A failed socket always closes afterwards, and the close handler owns the
      // retry. Listening here keeps the browser from reporting it as unhandled.
      ws.addEventListener('error', () => {});
    };

    connect();

    return () => {
      disposed = true;

      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }

      socketRef.current = null;
      socket?.close();
    };
  }, [roomId]);

  const sendMessage = useCallback((message: ClientMessage): boolean => {
    const socket = socketRef.current;

    if (socket === null || socket.readyState !== WebSocket.OPEN) {
      setError('not_connected');
      return false;
    }

    socket.send(JSON.stringify(message));

    return true;
  }, []);

  return { state, status, error, round, reveal, sendMessage };
}
