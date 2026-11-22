/**
 * Room authority.
 *
 * One Durable Object per room. It owns the state, the clock and the socket set;
 * every state decision is delegated to `roomReducer`, and nothing here computes
 * game outcomes. Messages in are validated first (message-guard), messages out
 * are projected per recipient (projectFor).
 */

import { DurableObject } from 'cloudflare:workers';

import { roomReducer } from '@heg/game-core';
import type {
  ClientMessage,
  GameConfig,
  Guess,
  Player,
  PlayerId,
  RoomState,
  ServerMessage,
} from '@heg/game-core';

import type { Env } from './env';
import { parseClientMessage } from './message-guard';

/** Round length. Not enforced yet: alarms arrive with the timer phase. */
const ROUND_DURATION_MS = 90_000;

/** Placeholder deck. Real deck selection comes from @heg/content. */
const MOCK_DECK = [
  'challenge-1',
  'challenge-2',
  'challenge-3',
  'challenge-4',
  'challenge-5',
] as const;

const MAX_ROUNDS = MOCK_DECK.length;

/** A message larger than this is not a legal game message. */
const MAX_MESSAGE_BYTES = 4_096;

const EMPTY_ROOM: RoomState = {
  phase: 'LOBBY',
  players: {},
  deck: [],
  currentRoundIndex: 0,
  guesses: {},
};

interface SocketAttachment {
  readonly playerId: PlayerId;
}

export class RoomDurableObject extends DurableObject<Env> {
  private state: RoomState = EMPTY_ROOM;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    // Runs before any event is delivered, so the first message always sees the
    // room as it was last persisted.
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<RoomState>('room');
      this.state = stored ?? EMPTY_ROOM;
    });
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket upgrade request', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // Hibernatable accept: the object may be evicted while sockets stay open,
    // which is what keeps a long game inside the free duration budget.
    this.ctx.acceptWebSocket(server);

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== 'string') {
      this.sendError(ws, 'unsupported_message_format');
      return;
    }

    if (message.length > MAX_MESSAGE_BYTES) {
      this.sendError(ws, 'message_too_large');
      return;
    }

    const parsed = parseClientMessage(message);

    if (!parsed.ok) {
      this.sendError(ws, parsed.error);
      return;
    }

    await this.dispatch(ws, parsed.message);
  }

  override webSocketClose(ws: WebSocket): void {
    // Seat cleanup and `isConnected` tracking land with reconnect support.
    // The platform already removes the socket from getWebSockets().
    try {
      ws.close();
    } catch {
      // Already closed.
    }
  }

  override webSocketError(ws: WebSocket): void {
    try {
      ws.close();
    } catch {
      // Already closed.
    }
  }

  private async dispatch(ws: WebSocket, message: ClientMessage): Promise<void> {
    if (message.type === 'JOIN') {
      await this.handleJoin(ws, message.displayName, message.sessionId);
      return;
    }

    const playerId = this.readPlayerId(ws);

    if (playerId === null) {
      this.sendError(ws, 'not_joined');
      return;
    }

    if (this.state.players[playerId] === undefined) {
      this.sendError(ws, 'unknown_player');
      return;
    }

    switch (message.type) {
      case 'TOGGLE_READY':
        await this.apply(ws, { type: 'TOGGLE_READY', playerId });
        return;

      case 'START_GAME':
        await this.handleStart(ws, playerId, message.config);
        return;

      case 'SUBMIT_GUESS':
        await this.handleGuess(ws, playerId, message.roundIndex, message.guess);
        return;
    }
  }

  private async handleJoin(
    ws: WebSocket,
    displayName: string,
    sessionId: string,
  ): Promise<void> {
    if (this.readPlayerId(ws) !== null) {
      this.sendError(ws, 'already_joined');
      return;
    }

    // The session id is a client claim. Phase 5 replaces it with a signed
    // ticket; until then a matching id rebinds to that seat.
    const playerId = sessionId;

    if (this.state.players[playerId] === undefined) {
      const player: Player = {
        id: playerId,
        displayName,
        seat: this.nextFreeSeat(),
        isHost: Object.keys(this.state.players).length === 0,
        isReady: false,
        isConnected: true,
        score: 0,
      };

      const next = roomReducer(this.state, { type: 'JOIN', player });

      if (next === this.state) {
        this.sendError(ws, 'join_rejected');
        return;
      }

      this.state = next;
      await this.persist();
    }

    ws.serializeAttachment({ playerId } satisfies SocketAttachment);

    this.send(ws, { type: 'ROOM_SNAPSHOT', state: this.projectFor(playerId) });
    this.broadcastState(playerId);
  }

  private async handleStart(
    ws: WebSocket,
    playerId: PlayerId,
    config: GameConfig,
  ): Promise<void> {
    const player = this.state.players[playerId];

    if (player === undefined || !player.isHost) {
      this.sendError(ws, 'not_host');
      return;
    }

    const roundCount = Math.min(Math.max(config.roundCount, 1), MAX_ROUNDS);
    const deck = MOCK_DECK.slice(0, roundCount);

    const next = roomReducer(this.state, { type: 'START_GAME', deck });

    if (next === this.state) {
      this.sendError(ws, 'start_rejected');
      return;
    }

    this.state = next;
    await this.persist();

    this.broadcastState();

    const challengeId = this.state.deck[0];

    if (challengeId !== undefined) {
      // `endsAt` is informational until the alarm-driven timer lands.
      this.broadcast({
        type: 'ROUND_STARTED',
        roundIndex: 0,
        challengeId,
        endsAt: Date.now() + ROUND_DURATION_MS,
      });
    }
  }

  private async handleGuess(
    ws: WebSocket,
    playerId: PlayerId,
    roundIndex: number,
    guess: Guess,
  ): Promise<void> {
    if (this.state.phase !== 'ROUND_ACTIVE') {
      this.sendError(ws, 'round_not_active');
      return;
    }

    if (roundIndex !== this.state.currentRoundIndex) {
      this.sendError(ws, 'stale_round');
      return;
    }

    const next = roomReducer(this.state, {
      type: 'LOCK_IN_GUESS',
      playerId,
      guess,
    });

    if (next === this.state) {
      this.sendError(ws, 'guess_already_locked');
      return;
    }

    this.state = next;
    await this.persist();

    // The submitter's own state changed; everyone else only needs the event,
    // because their projected state still shows nothing new.
    this.send(ws, { type: 'ROOM_CHANGED', state: this.projectFor(playerId) });

    for (const socket of this.ctx.getWebSockets()) {
      if (this.readPlayerId(socket) === playerId) {
        continue;
      }

      this.send(socket, { type: 'PLAYER_LOCKED', playerId });
    }
  }

  private async apply(
    ws: WebSocket,
    action: { readonly type: 'TOGGLE_READY'; readonly playerId: PlayerId },
  ): Promise<void> {
    const next = roomReducer(this.state, action);

    if (next === this.state) {
      this.sendError(ws, 'action_not_allowed');
      return;
    }

    this.state = next;
    await this.persist();
    this.broadcastState();
  }

  /**
   * The only way state leaves this object.
   *
   * Two redactions, both load-bearing:
   * - during a live round, a player sees only their own guess;
   * - challenge ids beyond the round in progress are never sent, because a slug
   *   names the place and the date.
   */
  private projectFor(viewerId: PlayerId | null): RoomState {
    const state = this.state;
    const deck =
      state.phase === 'LOBBY'
        ? state.deck
        : state.deck.slice(0, state.currentRoundIndex + 1);

    if (state.phase !== 'ROUND_ACTIVE') {
      return { ...state, deck };
    }

    const guesses: Record<PlayerId, Guess> = {};
    const own = viewerId === null ? undefined : state.guesses[viewerId];

    if (viewerId !== null && own !== undefined) {
      guesses[viewerId] = own;
    }

    return { ...state, deck, guesses };
  }

  private broadcastState(exceptPlayerId?: PlayerId): void {
    for (const socket of this.ctx.getWebSockets()) {
      const viewerId = this.readPlayerId(socket);

      if (exceptPlayerId !== undefined && viewerId === exceptPlayerId) {
        continue;
      }

      this.send(socket, {
        type: 'ROOM_CHANGED',
        state: this.projectFor(viewerId),
      });
    }
  }

  private broadcast(message: ServerMessage): void {
    for (const socket of this.ctx.getWebSockets()) {
      this.send(socket, message);
    }
  }

  private send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // The socket is closing; the close handler will clean up.
    }
  }

  private sendError(ws: WebSocket, code: string): void {
    this.send(ws, { type: 'ERROR', message: code });
  }

  private readPlayerId(ws: WebSocket): PlayerId | null {
    const attachment: unknown = ws.deserializeAttachment();

    if (typeof attachment !== 'object' || attachment === null) {
      return null;
    }

    const { playerId } = attachment as { playerId?: unknown };

    return typeof playerId === 'string' ? playerId : null;
  }

  private nextFreeSeat(): number {
    const used = new Set(
      Object.values(this.state.players).map((player) => player.seat),
    );
    let seat = 0;

    while (used.has(seat)) {
      seat += 1;
    }

    return seat;
  }

  private async persist(): Promise<void> {
    await this.ctx.storage.put('room', this.state);
  }
}
