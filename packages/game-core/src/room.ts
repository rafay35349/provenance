/**
 * Room lifecycle state machine.
 *
 * A pure reducer: no clocks, no randomness, no I/O, no mutation of the state it
 * is given. Every rejection returns the *same* state reference, so a caller can
 * cheaply detect "nothing happened" with `next === previous`.
 *
 * Authority note: this is the rules layer for the room Durable Object. Payload
 * validation of untrusted socket messages belongs at that boundary, not here.
 */

import { DEFAULT_DIFFICULTY } from './difficulty';
import type { Difficulty } from './protocol';
import type { ChallengeId, Guess, Player, PlayerId, RoomPhase } from './types';

/** Every event that can move a room forward. */
export type Action =
  | { readonly type: 'JOIN'; readonly player: Player }
  | { readonly type: 'TOGGLE_READY'; readonly playerId: PlayerId }
  | {
      readonly type: 'START_GAME';
      readonly deck: readonly ChallengeId[];
      /** Absent reads as normal, the same way the wire treats it. */
      readonly difficulty?: Difficulty;
    }
  | {
      /**
       * Freeze the round. `at` and `remainingMs` are the authority's clock, not
       * the client's: the reducer stores them verbatim so every seat reads the
       * same number back.
       */
      readonly type: 'PAUSE_ROUND';
      readonly at: number;
      readonly remainingMs: number;
    }
  | { readonly type: 'RESUME_ROUND' }
  | {
      readonly type: 'LOCK_IN_GUESS';
      readonly playerId: PlayerId;
      readonly guess: Guess;
    }
  | {
      readonly type: 'REVEAL_ROUND';
      readonly scores: Readonly<Record<PlayerId, number>>;
    }
  | { readonly type: 'NEXT_ROUND' }
  | { readonly type: 'END_GAME' }
  | { readonly type: 'RESET_ROOM' };

/** Everything the room authority needs to know, and nothing it can derive. */
export interface RoomState {
  readonly phase: RoomPhase;
  readonly players: Readonly<Record<PlayerId, Player>>;
  readonly deck: readonly ChallengeId[];
  readonly currentRoundIndex: number;
  /** Cleared at the start of every round; the record of the *current* round. */
  readonly guesses: Readonly<Record<PlayerId, Guess>>;
  /**
   * The level this game is being played at. Part of the state, not of the start
   * message, because scoring happens after the reveal — long after START_GAME
   * — and a reconnect has to render the same lobby line everyone else sees.
   */
  readonly difficulty: Difficulty;
  /**
   * Epoch ms when the room froze, or `null` while the round runs.
   *
   * Timing lives on `ROUND_STARTED`/`ROUND_RESUMED` as a deadline; this field is
   * the flag, and it is what the projection uses to close the guessing door.
   */
  readonly pausedAt: number | null;
  /** Milliseconds left at the freeze; `null` unless paused. */
  readonly pausedRemainingMs: number | null;
}

/**
 * Advances a room by one event.
 *
 * Invalid events for the current phase are ignored rather than thrown: a late
 * message over a flaky socket is normal traffic, not an exceptional condition.
 */
export function roomReducer(state: RoomState, action: Action): RoomState {
  switch (action.type) {
    case 'JOIN':
      return join(state, action.player);

    case 'TOGGLE_READY':
      return toggleReady(state, action.playerId);

    case 'START_GAME':
      return startGame(state, action.deck, action.difficulty);

    case 'PAUSE_ROUND':
      return pauseRound(state, action.at, action.remainingMs);

    case 'RESUME_ROUND':
      return resumeRound(state);

    case 'LOCK_IN_GUESS':
      return lockInGuess(state, action.playerId, action.guess);

    case 'REVEAL_ROUND':
      return revealRound(state, action.scores);

    case 'NEXT_ROUND':
      return nextRound(state);

    case 'END_GAME':
      return endGame(state);

    case 'RESET_ROOM':
      return resetRoom(state);

    default: {
      // `action` is `never` here only while every union member is handled, so
      // adding an Action without a case fails to compile. At runtime this
      // branch absorbs a malformed payload as a no-op instead of throwing
      // inside the authority.
      const unhandledAction: never = action;
      void unhandledAction;

      return state;
    }
  }
}

function join(state: RoomState, player: Player): RoomState {
  // A seat is a commitment made in the lobby; mid-game seating is never fair.
  if (state.phase !== 'LOBBY') {
    return state;
  }

  // Idempotent for a client re-sending JOIN after a reconnect.
  if (state.players[player.id] !== undefined) {
    return state;
  }

  return {
    ...state,
    players: { ...state.players, [player.id]: player },
  };
}

function toggleReady(state: RoomState, playerId: PlayerId): RoomState {
  if (state.phase !== 'LOBBY') {
    return state;
  }

  const player = state.players[playerId];

  if (player === undefined) {
    return state;
  }

  return {
    ...state,
    players: {
      ...state.players,
      [playerId]: { ...player, isReady: !player.isReady },
    },
  };
}

function startGame(
  state: RoomState,
  deck: readonly ChallengeId[],
  difficulty: Difficulty = DEFAULT_DIFFICULTY,
): RoomState {
  if (state.phase !== 'LOBBY') {
    return state;
  }

  if (Object.keys(state.players).length === 0) {
    return state;
  }

  // A round with no challenge to show is not a playable game.
  if (deck.length === 0) {
    return state;
  }

  // Every guest still holding a socket must be ready. The host is exempt:
  // pressing Start *is* the host's readiness, and the lobby shows the host a
  // Start button rather than a Ready toggle, so requiring one would leave a
  // solo host unable to begin.
  //
  // A guest whose socket has dropped is not waiting on anything, so an
  // abandoned seat cannot pin the room open. It keeps its seat, name and score,
  // and is counted again as soon as it reconnects and marks ready.
  const guests = Object.values(state.players).filter(
    (player) => !player.isHost && player.isConnected,
  );

  if (guests.some((player) => !player.isReady)) {
    return state;
  }

  const players: Record<PlayerId, Player> = {};

  for (const [playerId, player] of Object.entries(state.players)) {
    // A rematch starts from nothing. RESET_ROOM deliberately leaves the last
    // totals on the lobby sheet, so this is the moment they are cleared.
    players[playerId] = player.score === 0 ? player : { ...player, score: 0 };
  }

  return {
    ...state,
    phase: 'ROUND_ACTIVE',
    players,
    // Copied so a caller mutating its own array cannot reach into room state.
    deck: [...deck],
    currentRoundIndex: 0,
    guesses: {},
    difficulty,
    pausedAt: null,
    pausedRemainingMs: null,
  };
}

/**
 * Freezes the round.
 *
 * Refused outside a live round, and refused when already frozen: a second pause
 * would overwrite the remaining time with a smaller number and quietly steal
 * seconds from the room.
 */
function pauseRound(
  state: RoomState,
  at: number,
  remainingMs: number,
): RoomState {
  if (state.phase !== 'ROUND_ACTIVE' || state.pausedAt !== null) {
    return state;
  }

  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return state;
  }

  return { ...state, pausedAt: at, pausedRemainingMs: remainingMs };
}

function resumeRound(state: RoomState): RoomState {
  if (state.phase !== 'ROUND_ACTIVE' || state.pausedAt === null) {
    return state;
  }

  return { ...state, pausedAt: null, pausedRemainingMs: null };
}

function lockInGuess(
  state: RoomState,
  playerId: PlayerId,
  guess: Guess,
): RoomState {
  if (state.phase !== 'ROUND_ACTIVE') {
    return state;
  }

  if (state.players[playerId] === undefined) {
    return state;
  }

  // A frozen round takes no answers. The server checks too; this is the rule,
  // and it is what a replayed message meets even if it slips past the socket.
  if (state.pausedAt !== null) {
    return state;
  }

  // First write wins: a committed answer is the tension of the round.
  if (state.guesses[playerId] !== undefined) {
    return state;
  }

  return {
    ...state,
    guesses: { ...state.guesses, [playerId]: { ...guess } },
  };
}

function revealRound(
  state: RoomState,
  scores: Readonly<Record<PlayerId, number>>,
): RoomState {
  if (state.phase !== 'ROUND_ACTIVE') {
    return state;
  }

  const players: Record<PlayerId, Player> = {};

  for (const [playerId, player] of Object.entries(state.players)) {
    const roundPoints = scores[playerId];
    const safeRoundPoints =
      typeof roundPoints === 'number' && Number.isFinite(roundPoints)
        ? roundPoints
        : 0;

    // Additive: `scores` carries this round's points, so totals accumulate and
    // the caller never has to replay history. A player absent from `scores`
    // (disconnected, never locked in) simply earns nothing this round.
    players[playerId] = { ...player, score: player.score + safeRoundPoints };
  }

  return {
    ...state,
    phase: 'REVEAL',
    players,
    pausedAt: null,
    pausedRemainingMs: null,
  };
}

function nextRound(state: RoomState): RoomState {
  if (state.phase !== 'REVEAL') {
    return state;
  }

  const isLastRound = state.currentRoundIndex >= state.deck.length - 1;

  if (isLastRound) {
    // The index stays on the round that just ended; it is the truthful record.
    return {
      ...state,
      phase: 'FINAL_SCORE',
      guesses: {},
      pausedAt: null,
      pausedRemainingMs: null,
    };
  }

  return {
    ...state,
    phase: 'ROUND_ACTIVE',
    currentRoundIndex: state.currentRoundIndex + 1,
    guesses: {},
    pausedAt: null,
    pausedRemainingMs: null,
  };
}

function endGame(state: RoomState): RoomState {
  if (state.phase === 'FINAL_SCORE') {
    return state;
  }

  // A host must be able to abandon a room, whether or not it ever started.
  return {
    ...state,
    phase: 'FINAL_SCORE',
    pausedAt: null,
    pausedRemainingMs: null,
  };
}

function resetRoom(state: RoomState): RoomState {
  // A live round is never voided: a guess already filed is a commitment, and
  // the reveal is the room's shared beat. The host ends the game first.
  if (state.phase === 'ROUND_ACTIVE') {
    return state;
  }

  const players: Record<PlayerId, Player> = {};

  for (const [playerId, player] of Object.entries(state.players)) {
    // Seats and totals stay: the register is the room's record. Readiness does
    // not, because a new game needs a fresh, deliberate "ready" from everyone.
    players[playerId] = player.isReady ? { ...player, isReady: false } : player;
  }

  return {
    ...state,
    phase: 'LOBBY',
    players,
    deck: [],
    currentRoundIndex: 0,
    guesses: {},
    // The level is a room preference, not a round fact: a rematch at the same
    // difficulty is the common case, and the lobby still shows the choice.
    pausedAt: null,
    pausedRemainingMs: null,
  };
}
