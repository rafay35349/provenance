import { describe, expect, it } from 'vitest';

import type { ClientMessage } from '@heg/game-core';

import { parseClientMessage } from './message-guard';

/** Parses a raw payload; a string is treated as already-serialised JSON. */
function parse(raw: unknown) {
  return parseClientMessage(
    typeof raw === 'string' ? raw : JSON.stringify(raw),
  );
}

function reject(raw: unknown): string {
  const result = parse(raw);

  if (result.ok) {
    throw new Error(`expected a rejection, got ${result.message.type}`);
  }

  return result.error;
}

function accept(raw: unknown): ClientMessage {
  const result = parse(raw);

  if (!result.ok) {
    throw new Error(`expected a message, got ${result.error}`);
  }

  return result.message;
}

const validGuess = { lat: 48.8566, lon: 2.3522, year: 1905 };

describe('parseClientMessage framing', () => {
  it('rejects text that is not JSON', () => {
    expect(reject('not json at all')).toBe('invalid_json');
  });

  it('rejects truncated JSON', () => {
    expect(reject('{"type":"TOGGLE_READY"')).toBe('invalid_json');
  });

  it.each([[[]], [null], ['"a string"'], [42]])(
    'rejects non-object JSON (%j)',
    (raw) => {
      expect(reject(raw)).toBe('invalid_message');
    },
  );

  it('rejects a message with no type', () => {
    expect(reject({ displayName: 'Ada' })).toBe('invalid_message');
  });

  it('rejects a non-string type', () => {
    expect(reject({ type: 7 })).toBe('invalid_message');
  });

  it('rejects an unknown message type', () => {
    expect(reject({ type: 'DROP_TABLE' })).toBe('unknown_message_type');
  });

  it('does not accept a server-only message from a client', () => {
    expect(reject({ type: 'ROUND_STARTED', roundIndex: 0 })).toBe(
      'unknown_message_type',
    );
  });
});

describe('parseClientMessage payload-free events', () => {
  it('accepts TOGGLE_READY', () => {
    expect(accept({ type: 'TOGGLE_READY' })).toEqual({ type: 'TOGGLE_READY' });
  });

  it('accepts NEXT_ROUND', () => {
    expect(accept({ type: 'NEXT_ROUND' })).toEqual({ type: 'NEXT_ROUND' });
  });

  it('accepts RESET_ROOM', () => {
    expect(accept({ type: 'RESET_ROOM' })).toEqual({ type: 'RESET_ROOM' });
  });

  it('accepts PAUSE and RESUME with no payload', () => {
    expect(accept({ type: 'PAUSE' })).toEqual({ type: 'PAUSE' });
    expect(accept({ type: 'RESUME' })).toEqual({ type: 'RESUME' });
  });

  it('drops a client-supplied pause duration', () => {
    // The clock is the authority's: a claimed remainder would be a way to buy
    // time, so anything beside the type is discarded.
    expect(accept({ type: 'PAUSE', remainingMs: 600_000 })).toEqual({
      type: 'PAUSE',
    });
  });

  it('drops unrecognised fields instead of forwarding them', () => {
    const message = accept({
      type: 'NEXT_ROUND',
      roundIndex: 3,
      playerId: 'someone-else',
    });

    expect(message).toEqual({ type: 'NEXT_ROUND' });

    // A reset is total: a client-supplied target state would be a way in.
    expect(
      accept({ type: 'RESET_ROOM', phase: 'FINAL_SCORE', players: {} }),
    ).toEqual({ type: 'RESET_ROOM' });
  });
});

describe('parseClientMessage JOIN', () => {
  it('accepts a well-formed join', () => {
    expect(accept({ type: 'JOIN', displayName: 'Ada', sessionId: 's-1' })).toEqual(
      { type: 'JOIN', displayName: 'Ada', sessionId: 's-1' },
    );
  });

  it('trims surrounding whitespace from both fields', () => {
    expect(
      accept({ type: 'JOIN', displayName: '  Ada  ', sessionId: '  s-1  ' }),
    ).toEqual({ type: 'JOIN', displayName: 'Ada', sessionId: 's-1' });
  });

  it('strips control characters from the display name', () => {
    expect(
      accept({
        type: 'JOIN',
        displayName: 'A\u0000d\u001Fa\n',
        sessionId: 's-1',
      }),
    ).toEqual({ type: 'JOIN', displayName: 'Ada', sessionId: 's-1' });
  });

  it('rejects a name that is empty once trimmed', () => {
    expect(reject({ type: 'JOIN', displayName: '   ', sessionId: 's-1' })).toBe(
      'invalid_display_name',
    );
  });

  it('accepts a 24-character name and rejects a 25-character one', () => {
    expect(
      accept({ type: 'JOIN', displayName: 'a'.repeat(24), sessionId: 's-1' }),
    ).toHaveProperty('displayName', 'a'.repeat(24));

    expect(
      reject({ type: 'JOIN', displayName: 'a'.repeat(25), sessionId: 's-1' }),
    ).toBe('invalid_display_name');
  });

  it('rejects an empty session id', () => {
    expect(reject({ type: 'JOIN', displayName: 'Ada', sessionId: '' })).toBe(
      'invalid_session',
    );
  });

  it('accepts a 64-character session id and rejects a 65-character one', () => {
    expect(
      accept({ type: 'JOIN', displayName: 'Ada', sessionId: 's'.repeat(64) }),
    ).toHaveProperty('sessionId', 's'.repeat(64));

    expect(
      reject({ type: 'JOIN', displayName: 'Ada', sessionId: 's'.repeat(65) }),
    ).toBe('invalid_session');
  });

  it.each([
    [{ displayName: 'Ada' }],
    [{ sessionId: 's-1' }],
    [{ displayName: 7, sessionId: 's-1' }],
    [{ displayName: 'Ada', sessionId: 7 }],
  ])('rejects a join with a missing or non-string field (%j)', (fields) => {
    expect(reject({ type: 'JOIN', ...fields })).toBe('invalid_join');
  });
});

describe('parseClientMessage START_GAME', () => {
  it.each([[1], [5], [10]])('accepts roundCount %i', (roundCount) => {
    expect(
      accept({ type: 'START_GAME', config: { roundCount } }),
    ).toEqual({ type: 'START_GAME', config: { roundCount } });
  });

  it.each([[0], [11], [-1], [1.5], ['3'], [null]])(
    'rejects roundCount %j',
    (roundCount) => {
      expect(reject({ type: 'START_GAME', config: { roundCount } })).toBe(
        'invalid_config',
      );
    },
  );

  it('rejects a missing config', () => {
    expect(reject({ type: 'START_GAME' })).toBe('invalid_config');
  });

  it('rejects a non-object config', () => {
    expect(reject({ type: 'START_GAME', config: 3 })).toBe('invalid_config');
  });

  it('drops unrecognised config fields', () => {
    expect(
      accept({
        type: 'START_GAME',
        config: { roundCount: 4, deck: ['leak'], duration: 1 },
      }),
    ).toEqual({ type: 'START_GAME', config: { roundCount: 4 } });
  });

  it('carries a recognised difficulty through to the authority', () => {
    expect(
      accept({
        type: 'START_GAME',
        config: { roundCount: 5, difficulty: 'hard' },
      }),
    ).toEqual({
      type: 'START_GAME',
      config: { roundCount: 5, difficulty: 'hard' },
    });
  });

  it('leaves difficulty absent when the client did not send one', () => {
    expect(accept({ type: 'START_GAME', config: { roundCount: 5 } })).toEqual({
      type: 'START_GAME',
      config: { roundCount: 5 },
    });
  });

  it.each([['nightmare'], [''], [3], [null], [true]])(
    'rejects difficulty %j',
    (difficulty) => {
      expect(
        reject({ type: 'START_GAME', config: { roundCount: 5, difficulty } }),
      ).toBe('invalid_config');
    },
  );
});

describe('parseClientMessage SUBMIT_GUESS', () => {
  it('accepts a well-formed guess', () => {
    expect(
      accept({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: validGuess }),
    ).toEqual({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: validGuess });
  });

  it('keeps exactly three guess fields, dropping anything extra', () => {
    const message = accept({
      type: 'SUBMIT_GUESS',
      roundIndex: 2,
      guess: { ...validGuess, score: 9_999, playerId: 'p1' },
    });

    expect(message).toEqual({
      type: 'SUBMIT_GUESS',
      roundIndex: 2,
      guess: validGuess,
    });
  });

  it.each([[89.9999], [-89.9999], [0]])('accepts latitude %d', (lat) => {
    expect(
      accept({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: { ...validGuess, lat } }),
    ).toHaveProperty('guess.lat', lat);
  });

  it.each([
    [91, 0],
    [-91, 0],
    [0, 181],
    [0, -181],
    [Number.POSITIVE_INFINITY, 0],
  ])('rejects out-of-range coordinates (%d, %d)', (lat, lon) => {
    expect(
      reject({
        type: 'SUBMIT_GUESS',
        roundIndex: 0,
        guess: { ...validGuess, lat, lon },
      }),
    ).toBe('invalid_guess');
  });

  it.each([[-20_000], [3_000]])('accepts the year boundary %i', (year) => {
    expect(
      accept({ type: 'SUBMIT_GUESS', roundIndex: 0, guess: { ...validGuess, year } }),
    ).toHaveProperty('guess.year', year);
  });

  it.each([[-20_001], [3_001], [1905.5], [null], ['1905']])(
    'rejects the year %j',
    (year) => {
      expect(
        reject({
          type: 'SUBMIT_GUESS',
          roundIndex: 0,
          guess: { ...validGuess, year },
        }),
      ).toBe('invalid_guess');
    },
  );

  it.each([
    [{ type: 'SUBMIT_GUESS', roundIndex: 0 }],
    [{ type: 'SUBMIT_GUESS', roundIndex: 0, guess: 'Paris' }],
    [{ type: 'SUBMIT_GUESS', roundIndex: 0, guess: [48.8566, 2.3522, 1905] }],
    [{ type: 'SUBMIT_GUESS', roundIndex: 0, guess: { lat: 48.8566 } }],
  ])('rejects a missing or malformed guess (%j)', (raw) => {
    expect(reject(raw)).toBe('invalid_guess');
  });

  it.each([[-1], [1001], [1.5], ['0'], [null]])(
    'rejects roundIndex %j',
    (roundIndex) => {
      expect(
        reject({ type: 'SUBMIT_GUESS', roundIndex, guess: validGuess }),
      ).toBe('invalid_round_index');
    },
  );

  it('checks the round index before the guess', () => {
    expect(
      reject({ type: 'SUBMIT_GUESS', roundIndex: -1, guess: { lat: 0 } }),
    ).toBe('invalid_round_index');
  });
});
