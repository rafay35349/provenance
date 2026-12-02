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

import type { Challenge } from '@heg/content';
import {
  calculateDistanceKm,
  calculateDistanceScore,
  calculateYearScore,
  DEFAULT_DIFFICULTY,
  difficultySettings,
  roomReducer,
} from '@heg/game-core';
import type {
  ChallengeAnswer,
  ClientMessage,
  Difficulty,
  GameConfig,
  Guess,
  Player,
  PlayerId,
  RevealEvidence,
  RoomState,
  ServerMessage,
} from '@heg/game-core';

import { loadChallenge, loadDeck } from './challenge-store';
import type { Env } from './env';
import { parseClientMessage } from './message-guard';

/**
 * Round length comes from the difficulty level; `env.ROUND_DURATION_MS` overrides
 * it for smoke tests.
 *
 * The clamps below apply to that override, so a typo cannot create a
 * zero-length round.
 */
const MIN_ROUND_DURATION_MS = 1_000;
const MAX_ROUND_DURATION_MS = 600_000;

/**
 * The largest deck a host may ask for.
 *
 * The message guard enforces the same ceiling; clamping here as well means a
 * deck is never built for a request the reducer would refuse.
 */
const MAX_ROUND_COUNT = 10;

/**
 * Lead-in before a round's clock starts.
 *
 * The client shows a round card for this long, so it is folded into the
 * deadline the authority sends: the card does not eat into playing time.
 */
const ROUND_LEAD_IN_MS = 3_000;

/** Scoring knobs. Distance is fixed; the year tolerance follows the level. */
const DISTANCE_MAX_POINTS = 5_000;
const DISTANCE_SCALE_KM = 2_000;
const YEAR_MAX_POINTS = 3_000;

/** A message larger than this is not a legal game message. */
const MAX_MESSAGE_BYTES = 4_096;

/**
 * The reveal dossier, assembled from the curated record.
 *
 * `mediaUrl` is whatever the row carries: the pipeline rewrites it to the
 * same-origin `/api/media/...` key, so the client never hotlinks an archive.
 */
/**
 * The plate a live round shows.
 *
 * Only the image: the credit line names the work (and often the place), and
 * `title`, `lat`, `lon` and `year` are the answer.
 */
function plateUrlFor(challenge: Challenge): string | null {
  return challenge.media[0]?.url ?? null;
}

function evidenceFor(challenge: Challenge): RevealEvidence {
  const media = challenge.media[0];

  return {
    title: challenge.title,
    description: challenge.description,
    explanation: challenge.explanation,
    dateReasoning: challenge.dateReasoning,
    mediaUrl: media?.url ?? null,
    mediaCredit: media?.displayCredit ?? '',
  };
}

const EMPTY_ROOM: RoomState = {
  phase: 'LOBBY',
  players: {},
  deck: [],
  currentRoundIndex: 0,
  guesses: {},
  difficulty: DEFAULT_DIFFICULTY,
  pausedAt: null,
  pausedRemainingMs: null,
};

/**
 * Fills in the fields a room persisted by an older build does not have.
 *
 * `RoomState` gained `difficulty` and the two pause fields after rooms were
 * already being stored, and a Durable Object reloads whatever was on disk. Left
 * raw, an old room broadcasts a snapshot with no level — which the client is
 * right to reject — and `roundDurationMs(undefined)` has no setting to read. The
 * defaults are the same ones the reducer and the wire use, so an old room simply
 * plays as a normal one.
 */
function withRoomDefaults(stored: RoomState): RoomState {
  return {
    ...stored,
    difficulty: stored.difficulty ?? DEFAULT_DIFFICULTY,
    pausedAt: stored.pausedAt ?? null,
    pausedRemainingMs: stored.pausedRemainingMs ?? null,
  };
}

interface SocketAttachment {
  readonly playerId: PlayerId;
}

export class RoomDurableObject extends DurableObject<Env> {
  private state: RoomState = EMPTY_ROOM;

  /**
   * The challenge for the round in progress, answers included.
   *
   * Deliberately *not* part of `RoomState`: that object is projected to clients,
   * and a challenge carries `lat`, `lon` and `year`. This field lives in memory
   * only, so it is empty after an eviction — which is why every read goes
   * through `currentChallenge()`, which re-queries D1 when the cache is cold.
   */
  private activeChallenge: Challenge | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    // Runs before any event is delivered, so the first message always sees the
    // room as it was last persisted.
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<RoomState>('room');
      this.state = stored === undefined ? EMPTY_ROOM : withRoomDefaults(stored);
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

  override async webSocketClose(ws: WebSocket): Promise<void> {
    // Read the attachment before closing: it is the only thing tying this socket
    // to a seat, and the platform removes the socket from getWebSockets().
    const playerId = this.readPlayerId(ws);

    try {
      ws.close();
    } catch {
      // Already closed.
    }

    if (playerId === null) {
      return;
    }

    const player = this.state.players[playerId];

    // A reload opens the new socket before the old one closes, so a close only
    // marks the seat empty when nothing else is still holding it.
    if (
      player === undefined ||
      !player.isConnected ||
      this.hasLiveSocket(playerId, ws)
    ) {
      return;
    }

    this.state = {
      ...this.state,
      players: {
        ...this.state.players,
        [playerId]: { ...player, isConnected: false },
      },
    };

    // Nobody is waiting for this write; the room is still authoritative without
    // it, and the next event persists the corrected roster anyway.
    void this.persist();
    this.broadcastState();

    // Only the host can release a pause, so a host who drops while the room is
    // frozen would leave everyone waiting on their return. The clock starts
    // again with exactly the time it had left.
    if (player.isHost && this.state.pausedAt !== null) {
      await this.resumeRound();
    }
  }

  /**
   * Whether another socket still holds this seat.
   *
   * The closing socket is skipped explicitly: a reload can leave it in the set
   * for the length of the close handshake, and counting it would hide every
   * genuine disconnect.
   */
  private hasLiveSocket(playerId: PlayerId, closing: WebSocket): boolean {
    for (const socket of this.ctx.getWebSockets()) {
      if (socket !== closing && this.readPlayerId(socket) === playerId) {
        return true;
      }
    }

    return false;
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

      case 'PAUSE':
        await this.handlePause(ws, playerId);
        return;

      case 'RESUME':
        await this.handleResume(ws, playerId);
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

    const existing = this.state.players[playerId];

    if (existing === undefined) {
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
        // A seat unknown to the room, and the room is past the lobby: taking it
        // now would join a round already in progress. Only a returning session
        // id may enter mid-game, and that is the branch below.
        this.sendError(ws, 'join_rejected');
        return;
      }

      this.state = next;
      await this.persist();
    } else if (!existing.isConnected) {
      // Reconnect. The seat is already this player's, so the phase does not
      // matter: a reload during a round must land back on that round rather
      // than be turned away as a latecomer. The name on the seat is kept — it
      // was entered when the seat was taken.
      this.state = {
        ...this.state,
        players: {
          ...this.state.players,
          [playerId]: { ...existing, isConnected: true },
        },
      };
      await this.persist();
    }

    ws.serializeAttachment({ playerId } satisfies SocketAttachment);

    this.send(ws, { type: 'ROOM_SNAPSHOT', state: this.projectFor(playerId) });

    // A socket that joins mid-round missed ROUND_STARTED, and that message owns
    // the deadline and the plate. Without the re-send a reload lands on a
    // round with no image and no clock.
    if (this.state.phase === 'ROUND_ACTIVE') {
      const challenge = await this.currentChallenge();
      const endsAt = await this.ctx.storage.getAlarm();

      if (challenge !== null && endsAt !== null) {
        this.send(ws, {
          type: 'ROUND_STARTED',
          roundIndex: this.state.currentRoundIndex,
          challengeId: challenge.id,
          endsAt,
          resumed: true,
          mediaUrl: plateUrlFor(challenge),
        });
      }

      // A paused round follows that announcement. The deadline above is stale by
      // design — the alarm is gone while frozen — so without this the returning
      // player would watch a clock drain against a room that is waiting.
      if (this.state.pausedAt !== null && this.state.pausedRemainingMs !== null) {
        this.send(ws, {
          type: 'ROUND_PAUSED',
          remainingMs: this.state.pausedRemainingMs,
        });
      }
    }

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
    // error instead of a generic `start_rejected`. A disconnected guest is not
    // waiting on anything, so a closed tab cannot hold the room hostage; the
    // seat is counted again when it reconnects and marks ready.
    const notReady = Object.values(this.state.players).some(
      (candidate) =>
        !candidate.isHost && candidate.isConnected && !candidate.isReady,
    );

    if (notReady) {
      this.sendError(ws, 'not_all_ready');
      return;
    }

    const roundCount = Math.min(
      Math.max(config.roundCount, 1),
      MAX_ROUND_COUNT,
    );

    // Ids only, drawn at random by D1: the answers stay in D1 until the round
    // is locked, and no two games are handed the same set in the same order.
    const deck = await loadDeck(this.env.DB, roundCount);

    if (deck.length === 0) {
      // An unseeded corpus is an operator problem, and the host is the one who
      // can act on it, so this error is specific rather than generic.
      this.sendError(ws, 'no_challenges_available');
      return;
    }

    const next = roomReducer(this.state, {
      type: 'START_GAME',
      deck: deck.slice(0, roundCount),
      difficulty: config.difficulty ?? DEFAULT_DIFFICULTY,
    });

    if (next === this.state) {
      this.sendError(ws, 'start_rejected');
      return;
    }

    this.state = next;

    // A new game must not inherit the previous one's round, cached or not.
    this.activeChallenge = null;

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

    // A frozen round takes no answers, from anyone: the clock is the room's, not
    // the player's, and a guess filed while everyone waits would be unfair.
    if (this.state.pausedAt !== null) {
      this.sendError(ws, 'round_paused');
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

  /**
   * Freezes a live round for the whole room.
   *
   * The remaining time is measured against the alarm rather than recomputed from
   * the round length, so a pause taken forty seconds in holds forty seconds of
   * seconds-worth, not a fresh round. The alarm is deleted, which is what makes
   * the freeze real: while paused there is nothing scheduled to fire.
   */
  private async handlePause(ws: WebSocket, playerId: PlayerId): Promise<void> {
    const player = this.state.players[playerId];

    if (player === undefined || !player.isHost) {
      this.sendError(ws, 'not_host');
      return;
    }

    if (this.state.phase !== 'ROUND_ACTIVE') {
      this.sendError(ws, 'pause_not_allowed');
      return;
    }

    // Already frozen: a second pause would shrink the held time to whatever was
    // left, so it is a no-op rather than a re-measure.
    if (this.state.pausedAt !== null) {
      return;
    }

    const endsAt = await this.ctx.storage.getAlarm();

    if (endsAt === null) {
      this.sendError(ws, 'pause_not_allowed');
      return;
    }

    const remainingMs = Math.max(0, endsAt - Date.now());

    // Paused at the buzzer: the round is over, so it is revealed instead of
    // frozen at zero and left there.
    if (remainingMs === 0) {
      await this.revealRound();
      return;
    }

    await this.ctx.storage.deleteAlarm();

    const next = roomReducer(this.state, {
      type: 'PAUSE_ROUND',
      at: Date.now(),
      remainingMs,
    });

    if (next === this.state) {
      return;
    }

    this.state = next;
    await this.persist();

    this.broadcast({ type: 'ROUND_PAUSED', remainingMs });
    this.broadcastState();
  }

  /** Host-only release of a pause. */
  private async handleResume(ws: WebSocket, playerId: PlayerId): Promise<void> {
    const player = this.state.players[playerId];

    if (player === undefined || !player.isHost) {
      this.sendError(ws, 'not_host');
      return;
    }

    const resumed = await this.resumeRound();

    if (!resumed) {
      this.sendError(ws, 'not_paused');
    }
  }

  /**
   * Restarts a frozen round on its remaining time.
   *
   * Shared by the host's Resume and by the host dropping out of a paused room,
   * so there is exactly one place that decides what "the time it had left"
   * means. A remainder of zero is not resumable: the round is revealed instead.
   */
  private async resumeRound(): Promise<boolean> {
    if (this.state.phase !== 'ROUND_ACTIVE' || this.state.pausedAt === null) {
      return false;
    }

    const remainingMs = this.state.pausedRemainingMs ?? 0;

    if (remainingMs <= 0) {
      await this.revealRound();
      return true;
    }

    const endsAt = Date.now() + remainingMs;

    await this.ctx.storage.setAlarm(endsAt);

    const next = roomReducer(this.state, { type: 'RESUME_ROUND' });

    if (next === this.state) {
      return false;
    }

    this.state = next;
    await this.persist();

    this.broadcast({ type: 'ROUND_RESUMED', endsAt });
    this.broadcastState();

    return true;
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

    // The deck is gone, so the cached challenge can never be the right one.
    this.activeChallenge = null;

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
  private async enterActiveRound(): Promise<boolean> {
    const roundIndex = this.state.currentRoundIndex;

    // Loaded before the alarm is set: a round whose challenge is missing must
    // not leave a deadline behind that would fire against nothing.
    const challenge = await this.currentChallenge();

    if (challenge === null) {
      await this.abortGame();
      return false;
    }

    // The lead-in is part of the deadline rather than a pause on the client:
    // the round card is on screen for it, and the clock a player sees starts
    // after it without the two ever disagreeing.
    const endsAt =
      Date.now() +
      ROUND_LEAD_IN_MS +
      this.roundDurationMs(this.state.difficulty);

    await this.ctx.storage.setAlarm(endsAt);

    this.broadcastState();
    this.broadcast({
      type: 'ROUND_STARTED',
      roundIndex,
      challengeId: challenge.id,
      endsAt,
      mediaUrl: plateUrlFor(challenge),
    });

    return true;
  }

  /**
   * The challenge for the round in progress.
   *
   * The cache is keyed by deck id, not by round index, so a stale entry can
   * never answer for the wrong round. After hibernation the field is null and
   * this is a single D1 read — which is the whole reason the reveal re-reads
   * rather than trusting memory.
   */
  private async currentChallenge(): Promise<Challenge | null> {
    const challengeId = this.state.deck[this.state.currentRoundIndex];

    if (challengeId === undefined) {
      // Unreachable through the reducer, which refuses an empty deck.
      return null;
    }

    if (this.activeChallenge?.id === challengeId) {
      return this.activeChallenge;
    }

    const challenge = await loadChallenge(this.env.DB, challengeId);

    this.activeChallenge = challenge;

    return challenge;
  }

  /**
   * Gives up on a round that cannot be opened or revealed.
   *
   * The room is returned to the lobby rather than left frozen in ROUND_ACTIVE:
   * seats and totals survive, and the host can start again once the corpus is
   * fixed. `RESET_ROOM` refuses a live round by design, so the abort goes
   * through END_GAME first.
   */
  private async abortGame(): Promise<void> {
    this.activeChallenge = null;

    await this.ctx.storage.deleteAlarm();

    const ended = roomReducer(this.state, { type: 'END_GAME' });
    const lobby = roomReducer(ended, { type: 'RESET_ROOM' });

    if (lobby !== this.state) {
      this.state = lobby;
      await this.persist();
    }

    for (const socket of this.ctx.getWebSockets()) {
      this.sendError(socket, 'challenge_unavailable');
    }

    this.broadcastState();
  }

  /**
   * Closes the round: scores it, then sends each player their own view.
   *
   * This is the one moment everyone's guesses become visible, so the message is
   * projected per socket rather than broadcast as one shared object.
   */
  private async revealRound(): Promise<void> {
    // Re-read, never trust the field alone: the alarm can fire after the object
    // was evicted, and then `activeChallenge` is null again.
    const challenge = await this.currentChallenge();

    if (challenge === null) {
      await this.abortGame();
      return;
    }

    const answer: ChallengeAnswer = {
      lat: challenge.lat,
      lon: challenge.lon,
      year: challenge.year,
    };

    const scores = this.scoreRound(answer);
    const next = roomReducer(this.state, { type: 'REVEAL_ROUND', scores });

    await this.ctx.storage.deleteAlarm();

    if (next === this.state) {
      return;
    }

    this.state = next;
    await this.persist();

    const evidence = evidenceFor(challenge);

    for (const socket of this.ctx.getWebSockets()) {
      const viewerId = this.readPlayerId(socket);

      this.send(socket, {
        type: 'ROUND_REVEALED',
        state: this.projectFor(viewerId),
        answer,
        evidence,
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
  private scoreRound(answer: ChallengeAnswer): Record<PlayerId, number> {
    const scores: Record<PlayerId, number> = {};

    for (const [playerId, guess] of Object.entries(this.state.guesses)) {
      const distanceKm = calculateDistanceKm(
        guess.lat,
        guess.lon,
        answer.lat,
        answer.lon,
      );

      scores[playerId] =
        calculateDistanceScore(
          distanceKm,
          DISTANCE_MAX_POINTS,
          DISTANCE_SCALE_KM,
        ) +
        calculateYearScore(
          guess.year,
          answer.year,
          YEAR_MAX_POINTS,
          difficultySettings(this.state.difficulty).toleranceYears,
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

  private roundDurationMs(difficulty: Difficulty): number {
    const override = this.env.ROUND_DURATION_MS;

    if (override === undefined) {
      return difficultySettings(difficulty).durationMs;
    }

    const parsed = Number.parseInt(override, 10);

    if (!Number.isFinite(parsed)) {
      return difficultySettings(difficulty).durationMs;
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
