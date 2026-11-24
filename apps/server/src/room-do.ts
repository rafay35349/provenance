/**
 * Room authority.
 *
 * One Durable Object per room. It owns the state, the clock and the socket set;
 * every state decision is delegated to `roomReducer`, and the only maths here is
 * the per-player arithmetic that turns a guess into points, using the pure
 * functions exported by @heg/game-core.
 *
 * Messages in are validated first (message-guard), messages out are projected
 * per recipient (projectFor).
 *
 * Timing uses `storage.setAlarm`, never `setTimeout`: an alarm survives eviction,
 * so a round still closes after the object has hibernated.
 */

import { DurableObject } from 'cloudflare:workers';

import {
  calculateDistanceKm,
  calculateDistanceScore,
  calculateYearScore,
  roomReducer,
} from '@heg/game-core';
import type {
  ChallengeAnswer,
  ClientMessage,
  GameConfig,
  Guess,
  Player,
  PlayerId,
  RevealEvidence,
  RoomState,
  ServerMessage,
} from '@heg/game-core';

import type { Env } from './env';
import { parseClientMessage } from './message-guard';

/** Round length. Overridable through `env.ROUND_DURATION_MS` for smoke tests. */
const ROUND_DURATION_MS = 90_000;

/** Clamp for the override, so a typo cannot create a zero-length round. */
const MIN_ROUND_DURATION_MS = 1_000;
const MAX_ROUND_DURATION_MS = 600_000;

/** Placeholder deck. Real deck selection comes from @heg/content. */
const MOCK_DECK = [
  'challenge-1',
  'challenge-2',
  'challenge-3',
  'challenge-4',
  'challenge-5',
] as const;

const MAX_ROUNDS = MOCK_DECK.length;

/**
 * Placeholder answer, the same for every round until the deck is real. It is
 * released only in ROUND_REVEALED, and it is what scoring runs against.
 */
const MOCK_ANSWER: ChallengeAnswer = {
  lat: 40.7749,
  lon: -73.9641,
  year: 1905,
};

/**
 * Placeholder dossier, deliberately consistent with MOCK_ANSWER: a 1905 plate of
 * a Manhattan building. Real evidence arrives with the deck; until then the
 * reveal teaches a true thing about a photograph it is also showing.
 */
const MOCK_EVIDENCE: RevealEvidence = {
  title: 'New Amsterdam Theatre, New York City',
  description:
    'A photograph of the New Amsterdam Theatre on West 42nd Street, made for the Detroit Publishing Company in May 1905.',
  explanation:
    'The theatre opened in 1903, and the publisher documented American buildings for postcards and lantern slides. The lettering over the entrance and the absence of later signage date the plate closely.',
  dateReasoning:
    'Dated to May 1905 from the Detroit Publishing Company negative register and the copyright deposit record held with the Library of Congress.',
  mediaUrl:
    'https://commons.wikimedia.org/wiki/Special:FilePath/New_Amsterdam_Theatre,_New_York_City,_1905.jpg?width=1200',
  mediaCredit:
    'Detroit Publishing Company, 1905. Public domain, via Wikimedia Commons.',
};

/** Scoring knobs. They belong to the content difficulty, not to game-core. */
const DISTANCE_MAX_POINTS = 5_000;
const DISTANCE_SCALE_KM = 2_000;
const YEAR_MAX_POINTS = 3_000;
const YEAR_TOLERANCE_YEARS = 5;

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

  /**
   * Fires at the round deadline, or immediately when every player has locked.
   *
   * Idempotent by phase: a duplicate alarm after a reveal finds nothing to do
   * and simply clears itself, so the round can never be scored twice.
   */
  override async alarm(): Promise<void> {
    if (this.state.phase !== 'ROUND_ACTIVE') {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    await this.revealRound();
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

      case 'NEXT_ROUND':
        await this.handleNextRound(ws, playerId);
        return;

      case 'RESET_ROOM':
        await this.handleReset(ws, playerId);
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

    // The reducer enforces this too; checking first buys the client a specific
    // error instead of a generic `start_rejected`.
    const notReady = Object.values(this.state.players).some(
      (candidate) => !candidate.isHost && !candidate.isReady,
    );

    if (notReady) {
      this.sendError(ws, 'not_all_ready');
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

    await this.enterActiveRound();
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

    // Everyone is in: close the round now instead of making the room watch a
    // dead timer. An alarm in the past fires immediately and replaces the
    // scheduled one, so `revealRound` still runs exactly once.
    if (
      Object.keys(this.state.guesses).length >=
      Object.keys(this.state.players).length
    ) {
      await this.ctx.storage.setAlarm(Date.now());
    }
  }

  private async handleNextRound(
    ws: WebSocket,
    playerId: PlayerId,
  ): Promise<void> {
    const player = this.state.players[playerId];

    if (player === undefined || !player.isHost) {
      this.sendError(ws, 'not_host');
      return;
    }

    if (this.state.phase !== 'REVEAL') {
      this.sendError(ws, 'round_not_allowed');
      return;
    }

    const next = roomReducer(this.state, { type: 'NEXT_ROUND' });

    if (next === this.state) {
      this.sendError(ws, 'round_not_allowed');
      return;
    }

    this.state = next;
    await this.persist();

    if (this.state.phase === 'ROUND_ACTIVE') {
      await this.enterActiveRound();
      return;
    }

    this.broadcastGameEnded();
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
   * Sends the room back to the lobby for a rematch.
   *
   * Scores and seats survive; the deck, the round index and every guess do not.
   * The alarm is cleared first: a reset room has no deadline, and a stray
   * alarm firing against an empty deck would have nothing to reveal.
   */
  private async handleReset(
    ws: WebSocket,
    playerId: PlayerId,
  ): Promise<void> {
    const player = this.state.players[playerId];

    if (player === undefined || !player.isHost) {
      this.sendError(ws, 'not_host');
      return;
    }

    // Checked before the reducer so the client gets a specific error rather
    // than a generic refusal: a live round is a deliberate no.
    if (this.state.phase === 'ROUND_ACTIVE') {
      this.sendError(ws, 'reset_not_allowed');
      return;
    }

    const next = roomReducer(this.state, { type: 'RESET_ROOM' });

    if (next === this.state) {
      this.sendError(ws, 'reset_not_allowed');
      return;
    }

    this.state = next;

    await this.ctx.storage.deleteAlarm();
    await this.persist();

    this.broadcastState();
  }

  /**
   * Opens the round already in `state.currentRoundIndex`.
   *
   * The deadline is computed once and used both for the alarm and for
   * ROUND_STARTED, so the client countdown and the server's own cut-off cannot
   * drift apart.
   */
  private async enterActiveRound(): Promise<void> {
    const roundIndex = this.state.currentRoundIndex;
    const challengeId = this.state.deck[roundIndex];

    if (challengeId === undefined) {
      // Unreachable through the reducer, which refuses an empty deck.
      return;
    }

    const endsAt = Date.now() + this.roundDurationMs();

    await this.ctx.storage.setAlarm(endsAt);

    this.broadcastState();
    this.broadcast({
      type: 'ROUND_STARTED',
      roundIndex,
      challengeId,
      endsAt,
    });
  }

  /**
   * Closes the round: scores it, then sends each player their own view.
   *
   * This is the one moment everyone's guesses become visible, so the message is
   * projected per socket rather than broadcast as one shared object.
   */
  private async revealRound(): Promise<void> {
    const scores = this.scoreRound();
    const next = roomReducer(this.state, { type: 'REVEAL_ROUND', scores });

    await this.ctx.storage.deleteAlarm();

    if (next === this.state) {
      return;
    }

    this.state = next;
    await this.persist();

    for (const socket of this.ctx.getWebSockets()) {
      const viewerId = this.readPlayerId(socket);

      this.send(socket, {
        type: 'ROUND_REVEALED',
        state: this.projectFor(viewerId),
        answer: MOCK_ANSWER,
        evidence: MOCK_EVIDENCE,
        scores,
      });
    }
  }

  /**
   * Points for this round, one entry per player who locked in.
   *
   * A player with no guess is deliberately absent: `REVEAL_ROUND` treats a
   * missing entry as zero, which is also the correct rule for a disconnected
   * player. The arithmetic itself lives in game-core; only the per-player
   * assembly is here.
   */
  private scoreRound(): Record<PlayerId, number> {
    const scores: Record<PlayerId, number> = {};

    for (const [playerId, guess] of Object.entries(this.state.guesses)) {
      const distanceKm = calculateDistanceKm(
        guess.lat,
        guess.lon,
        MOCK_ANSWER.lat,
        MOCK_ANSWER.lon,
      );

      scores[playerId] =
        calculateDistanceScore(
          distanceKm,
          DISTANCE_MAX_POINTS,
          DISTANCE_SCALE_KM,
        ) +
        calculateYearScore(
          guess.year,
          MOCK_ANSWER.year,
          YEAR_MAX_POINTS,
          YEAR_TOLERANCE_YEARS,
        );
    }

    return scores;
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

  private broadcastGameEnded(): void {
    for (const socket of this.ctx.getWebSockets()) {
      const viewerId = this.readPlayerId(socket);

      this.send(socket, {
        type: 'GAME_ENDED',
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

  private roundDurationMs(): number {
    const override = this.env.ROUND_DURATION_MS;

    if (override === undefined) {
      return ROUND_DURATION_MS;
    }

    const parsed = Number.parseInt(override, 10);

    if (!Number.isFinite(parsed)) {
      return ROUND_DURATION_MS;
    }

    return Math.min(
      Math.max(parsed, MIN_ROUND_DURATION_MS),
      MAX_ROUND_DURATION_MS,
    );
  }

  private async persist(): Promise<void> {
    await this.ctx.storage.put('room', this.state);
  }
}
