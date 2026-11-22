import { useCallback, useEffect, useRef, useState } from 'react';

import type { ClientMessage, RoomState } from '@heg/game-core';

import { ROOM_ID, roomSocketUrl } from '../lib/room';
import { parseServerMessage } from '../lib/server-message';

export type ConnectionStatus = 'connecting' | 'open' | 'closed';

/** The live deadline for the round in progress. Owned by ROUND_STARTED. */
export interface ActiveRound {
  readonly roundIndex: number;
  readonly challengeId: string;
  readonly endsAt: number;
}

export interface GameSocket {
  /** Latest authority state; `null` until the first snapshot arrives. */
  readonly state: RoomState | null;
  readonly status: ConnectionStatus;
  /** Last protocol error, cleared on reconnect. */
  readonly error: string | null;
  readonly round: ActiveRound | null;
  /** `false` when the socket is not open, so the UI can explain the drop. */
  readonly sendMessage: (message: ClientMessage) => boolean;
}

/**
 * One WebSocket per mount, and no global store.
 *
 * The authority is the only writer of room state: this hook replaces its copy
 * wholesale on every snapshot or change, and never derives a player's score,
 * readiness or host flag locally.
 */
export function useGameSocket(roomId: string = ROOM_ID): GameSocket {
  const [state, setState] = useState<RoomState | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState<ActiveRound | null>(null);

  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const socket = new WebSocket(roomSocketUrl(roomId));
    socketRef.current = socket;
    setStatus('connecting');

    const handleOpen = (): void => {
      setStatus('open');
      setError(null);
    };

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
        case 'ROUND_REVEALED':
        case 'GAME_ENDED':
          setState(message.state);
          break;

        case 'ROUND_STARTED':
          setRound({
            roundIndex: message.roundIndex,
            challengeId: message.challengeId,
            endsAt: message.endsAt,
          });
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

    const handleDisconnect = (): void => {
      setStatus('closed');
    };

    socket.addEventListener('open', handleOpen);
    socket.addEventListener('message', handleMessage);
    socket.addEventListener('close', handleDisconnect);
    socket.addEventListener('error', handleDisconnect);

    return () => {
      socket.removeEventListener('open', handleOpen);
      socket.removeEventListener('message', handleMessage);
      socket.removeEventListener('close', handleDisconnect);
      socket.removeEventListener('error', handleDisconnect);

      socketRef.current = null;
      socket.close();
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

  return { state, status, error, round, sendMessage };
}
