/**
 * Boundary validation for client messages.
 *
 * Untrusted input stops here: the Durable Object only ever receives a
 * ClientMessage that passed these checks. Written by hand rather than with a
 * schema library — six message types are cheaper to read and audit directly.
 */

import { isDifficulty } from '@heg/game-core';
import type { ClientMessage } from '@heg/game-core';

const MAX_DISPLAY_NAME_LENGTH = 24;
const MAX_SESSION_ID_LENGTH = 64;
const MAX_ROUND_COUNT = 10;
const MIN_YEAR = -20_000;
const MAX_YEAR = 3_000;

export type ParseResult =
  | { readonly ok: true; readonly message: ClientMessage }
  | { readonly ok: false; readonly error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIntegerInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function isNumberInRange(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}

/** Strips control characters that would corrupt a rendered player list. */
function sanitizeDisplayName(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

export function parseClientMessage(raw: string): ParseResult {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: 'invalid_message' };
  }

  const type = parsed['type'];

  if (typeof type !== 'string') {
    return { ok: false, error: 'invalid_message' };
  }

  switch (type) {
    case 'JOIN': {
      const displayName = parsed['displayName'];
      const sessionId = parsed['sessionId'];

      if (typeof displayName !== 'string' || typeof sessionId !== 'string') {
        return { ok: false, error: 'invalid_join' };
      }

      const name = sanitizeDisplayName(displayName);

      if (name.length === 0 || name.length > MAX_DISPLAY_NAME_LENGTH) {
        return { ok: false, error: 'invalid_display_name' };
      }

      const session = sessionId.trim();

      if (session.length === 0 || session.length > MAX_SESSION_ID_LENGTH) {
        return { ok: false, error: 'invalid_session' };
      }

      return {
        ok: true,
        message: { type: 'JOIN', displayName: name, sessionId: session },
      };
    }

    case 'TOGGLE_READY':
      return { ok: true, message: { type: 'TOGGLE_READY' } };

    case 'NEXT_ROUND':
      // No payload: the authority decides which round comes next.
      return { ok: true, message: { type: 'NEXT_ROUND' } };

    case 'RESET_ROOM':
      // No payload: the reset is total, and the host is checked at the socket.
      return { ok: true, message: { type: 'RESET_ROOM' } };

    case 'PAUSE':
      // No payload: how much time is left is the authority's arithmetic.
      return { ok: true, message: { type: 'PAUSE' } };

    case 'RESUME':
      return { ok: true, message: { type: 'RESUME' } };

    case 'START_GAME': {
      const config = parsed['config'];
      const roundCount = isRecord(config) ? config['roundCount'] : undefined;
      const difficulty = isRecord(config) ? config['difficulty'] : undefined;

      if (!isIntegerInRange(roundCount, 1, MAX_ROUND_COUNT)) {
        return { ok: false, error: 'invalid_config' };
      }

      // Absent is normal: a client that predates the setting sends only a round
      // count. Anything present must be one of the three real levels.
      if (difficulty !== undefined && !isDifficulty(difficulty)) {
        return { ok: false, error: 'invalid_config' };
      }

      return {
        ok: true,
        message: {
          type: 'START_GAME',
          config:
            difficulty === undefined
              ? { roundCount }
              : { roundCount, difficulty },
        },
      };
    }

    case 'SUBMIT_GUESS': {
      const roundIndex = parsed['roundIndex'];
      const guess = parsed['guess'];

      if (!isIntegerInRange(roundIndex, 0, 1000)) {
        return { ok: false, error: 'invalid_round_index' };
      }

      if (
        !isRecord(guess) ||
        !isNumberInRange(guess['lat'], -90, 90) ||
        !isNumberInRange(guess['lon'], -180, 180) ||
        !isIntegerInRange(guess['year'], MIN_YEAR, MAX_YEAR)
      ) {
        return { ok: false, error: 'invalid_guess' };
      }

      return {
        ok: true,
        message: {
          type: 'SUBMIT_GUESS',
          roundIndex,
          guess: {
            lat: guess['lat'],
            lon: guess['lon'],
            year: guess['year'],
          },
        },
      };
    }

    default:
      return { ok: false, error: 'unknown_message_type' };
  }
}
