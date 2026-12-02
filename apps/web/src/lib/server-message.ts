/**
 * Boundary validation for server frames.
 *
 * The mirror image of `apps/server/src/message-guard.ts`: nothing from the
 * socket is trusted, and a frame that does not match a known shape is dropped
 * rather than handed to React as a cast. Only the fields the client renders are
 * checked, but every one of those is checked.
 */

import { DEFAULT_DIFFICULTY, isDifficulty } from '@heg/game-core';
import type {
  ChallengeAnswer,
  Guess,
  Player,
  PlayerId,
  RevealEvidence,
  RoomPhase,
  RoomState,
  ServerMessage,
} from '@heg/game-core';

const ROOM_PHASES: readonly string[] = [
  'LOBBY',
  'ROUND_ACTIVE',
  'REVEAL',
  'FINAL_SCORE',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRoomPhase(value: unknown): value is RoomPhase {
  return typeof value === 'string' && ROOM_PHASES.includes(value);
}

/**
 * A seat, field by field.
 *
 * Checking only that `players` is an object is not enough: the lobby sorts by
 * `seat` and the reveal reads `guess.lat`, so one missing field is a render that
 * throws in a component that has no reason to expect bad data.
 */
function isPlayer(value: unknown): value is Player {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isNonEmptyString(value['id']) &&
    typeof value['displayName'] === 'string' &&
    isFiniteNumber(value['seat']) &&
    typeof value['isHost'] === 'boolean' &&
    typeof value['isReady'] === 'boolean' &&
    typeof value['isConnected'] === 'boolean' &&
    isFiniteNumber(value['score'])
  );
}

function isGuess(value: unknown): value is Guess {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isFiniteNumber(value['lat']) &&
    isFiniteNumber(value['lon']) &&
    isFiniteNumber(value['year'])
  );
}

function isRoomState(value: unknown): value is RoomState {
  if (!isRecord(value)) {
    return false;
  }

  const players = value['players'];
  const deck = value['deck'];
  const currentRoundIndex = value['currentRoundIndex'];
  const guesses = value['guesses'];
  const pausedAt = value['pausedAt'];
  const pausedRemainingMs = value['pausedRemainingMs'];

  return (
    isRoomPhase(value['phase']) &&
    // Absent is not malformed: a room persisted before difficulty existed
    // carries no level at all, and rejecting the snapshot would strand the
    // player on the reconnect screen instead of showing them the room.
    (value['difficulty'] === undefined || isDifficulty(value['difficulty'])) &&
    (pausedAt === null || isFiniteNumber(pausedAt)) &&
    (pausedRemainingMs === null || isFiniteNumber(pausedRemainingMs)) &&
    isRecord(players) &&
    Object.values(players).every(isPlayer) &&
    Array.isArray(deck) &&
    deck.every(isNonEmptyString) &&
    isFiniteNumber(currentRoundIndex) &&
    Number.isInteger(currentRoundIndex) &&
    currentRoundIndex >= 0 &&
    isRecord(guesses) &&
    Object.values(guesses).every(isGuess)
  );
}

function isAnswer(value: unknown): value is ChallengeAnswer {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isFiniteNumber(value['lat']) &&
    isFiniteNumber(value['lon']) &&
    isFiniteNumber(value['year'])
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Evidence is optional on purpose: a frame whose prose is malformed still has a
 * valid answer and scores, and dropping it would strand the player in a round
 * that no longer exists. The dossier degrades to answer-only instead.
 */
function toEvidence(value: unknown): RevealEvidence | null {
  if (!isRecord(value)) {
    return null;
  }

  const title = value['title'];
  const description = value['description'];
  const explanation = value['explanation'];
  const dateReasoning = value['dateReasoning'];
  const mediaCredit = value['mediaCredit'];
  const mediaUrl = value['mediaUrl'];

  if (
    !isNonEmptyString(title) ||
    !isNonEmptyString(description) ||
    !isNonEmptyString(explanation) ||
    !isNonEmptyString(dateReasoning) ||
    !isNonEmptyString(mediaCredit) ||
    (mediaUrl !== null && !isNonEmptyString(mediaUrl))
  ) {
    return null;
  }

  return {
    title,
    description,
    explanation,
    dateReasoning,
    mediaCredit,
    mediaUrl: mediaUrl ?? null,
  };
}

function toScores(value: unknown): Readonly<Record<PlayerId, number>> | null {
  if (!isRecord(value)) {
    return null;
  }

  const scores: Record<PlayerId, number> = {};

  for (const [playerId, points] of Object.entries(value)) {
    if (!isFiniteNumber(points)) {
      return null;
    }

    scores[playerId] = points;
  }

  return scores;
}

/**
 * Fills the level a pre-`difficulty` room does not carry.
 *
 * The guard accepts a snapshot without it; `RoomState` still requires it, so the
 * default is applied here rather than leaking `undefined` into the lobby.
 */
function withRoomDefaults(state: RoomState): RoomState {
  return {
    ...state,
    difficulty: state.difficulty ?? DEFAULT_DIFFICULTY,
    pausedAt: state.pausedAt ?? null,
    pausedRemainingMs: state.pausedRemainingMs ?? null,
  };
}

/** Returns the message with fresh, typed fields, or `null` for a bad frame. */
export function parseServerMessage(raw: string): ServerMessage | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  switch (parsed['type']) {
    case 'ROOM_SNAPSHOT': {
      const state = parsed['state'];

      return isRoomState(state)
        ? { type: 'ROOM_SNAPSHOT', state: withRoomDefaults(state) }
        : null;
    }

    case 'ROOM_CHANGED': {
      const state = parsed['state'];

      return isRoomState(state)
        ? { type: 'ROOM_CHANGED', state: withRoomDefaults(state) }
        : null;
    }

    case 'ROUND_STARTED': {
      const roundIndex = parsed['roundIndex'];
      const challengeId = parsed['challengeId'];
      const endsAt = parsed['endsAt'];
      const mediaUrl = parsed['mediaUrl'];

      if (
        !isFiniteNumber(roundIndex) ||
        typeof challengeId !== 'string' ||
        challengeId === '' ||
        !isFiniteNumber(endsAt)
      ) {
        return null;
      }

      // A missing or malformed plate degrades to the stand-in rather than
      // dropping the frame: the deadline in it is what keeps the round playable.
      return {
        type: 'ROUND_STARTED',
        roundIndex,
        challengeId,
        endsAt,
        resumed: parsed['resumed'] === true,
        mediaUrl: isNonEmptyString(mediaUrl) ? mediaUrl : null,
      };
    }

    case 'ROUND_PAUSED': {
      const remainingMs = parsed['remainingMs'];

      return isFiniteNumber(remainingMs) && remainingMs >= 0
        ? { type: 'ROUND_PAUSED', remainingMs }
        : null;
    }

    case 'ROUND_RESUMED': {
      const endsAt = parsed['endsAt'];

      return isFiniteNumber(endsAt)
        ? { type: 'ROUND_RESUMED', endsAt }
        : null;
    }

    case 'PLAYER_LOCKED': {
      const playerId = parsed['playerId'];

      return typeof playerId === 'string' && playerId !== ''
        ? { type: 'PLAYER_LOCKED', playerId }
        : null;
    }

    case 'ROUND_REVEALED': {
      const state = parsed['state'];
      const answer = parsed['answer'];
      const scores = toScores(parsed['scores']);

      if (!isRoomState(state) || !isAnswer(answer) || scores === null) {
        return null;
      }

      return {
        type: 'ROUND_REVEALED',
        state: withRoomDefaults(state),
        answer,
        evidence: toEvidence(parsed['evidence']),
        scores,
      };
    }

    case 'GAME_ENDED': {
      const state = parsed['state'];

      return isRoomState(state)
        ? { type: 'GAME_ENDED', state: withRoomDefaults(state) }
        : null;
    }

    case 'ERROR': {
      const message = parsed['message'];

      return typeof message === 'string'
        ? { type: 'ERROR', message }
        : null;
    }

    default:
      return null;
  }
}
