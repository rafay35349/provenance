import { describe, expect, it } from 'vitest';

import type { Player, PlayerId } from './types';
import { roomReducer, type Action, type RoomState } from './room';

const DECK = ['challenge-a', 'challenge-b'] as const;

function makePlayer(id: PlayerId, overrides: Partial<Player> = {}): Player {
  return {
    id,
    displayName: `Player ${id}`,
    seat: 0,
    isHost: false,
    isReady: false,
    isConnected: true,
    score: 0,
    ...overrides,
  };
}

function makeState(overrides: Partial<RoomState> = {}): RoomState {
  return {
    phase: 'LOBBY',
    players: {},
    deck: [],
    currentRoundIndex: 0,
    guesses: {},
    difficulty: 'normal',
    pausedAt: null,
    pausedRemainingMs: null,
    ...overrides,
  };
}

/**
 * A lobby with two seated players, ready to start: the guest has signed in and
 * the host is exempt from readiness, because starting is the host's action.
 */
function makeLobby(): RoomState {
  const alice = makePlayer('alice', { seat: 0, isHost: true });
  const bob = makePlayer('bob', { seat: 1, isReady: true });

  return makeState({ players: { alice, bob } });
}

function scoreOf(state: RoomState, playerId: PlayerId): number | undefined {
  return state.players[playerId]?.score;
}

describe('roomReducer', () => {
  describe('happy path', () => {
    it('runs join -> ready -> start -> guess -> reveal -> next -> end', () => {
      // Join
      const joined = roomReducer(makeState(), {
        type: 'JOIN',
        player: makePlayer('alice', { seat: 0, isHost: true }),
      });

      expect(joined.phase).toBe('LOBBY');
      expect(Object.keys(joined.players)).toEqual(['alice']);
      expect(joined.players['alice']?.isReady).toBe(false);

      // Ready
      const ready = roomReducer(joined, {
        type: 'TOGGLE_READY',
        playerId: 'alice',
      });

      expect(ready.players['alice']?.isReady).toBe(true);

      // Start
      const started = roomReducer(ready, { type: 'START_GAME', deck: DECK });

      expect(started.phase).toBe('ROUND_ACTIVE');
      expect(started.currentRoundIndex).toBe(0);
      expect(started.deck).toEqual([...DECK]);
      expect(started.guesses).toStrictEqual({});

      // Lock in
      const guessed = roomReducer(started, {
        type: 'LOCK_IN_GUESS',
        playerId: 'alice',
        guess: { lat: 48.8566, lon: 2.3522, year: 1905 },
      });

      expect(guessed.phase).toBe('ROUND_ACTIVE');
      expect(guessed.guesses['alice']).toStrictEqual({
        lat: 48.8566,
        lon: 2.3522,
        year: 1905,
      });

      // Reveal
      const revealed = roomReducer(guessed, {
        type: 'REVEAL_ROUND',
        scores: { alice: 4200 },
      });

      expect(revealed.phase).toBe('REVEAL');
      expect(scoreOf(revealed, 'alice')).toBe(4200);

      // Next round (there is a second round in the deck)
      const nextRound = roomReducer(revealed, { type: 'NEXT_ROUND' });

      expect(nextRound.phase).toBe('ROUND_ACTIVE');
      expect(nextRound.currentRoundIndex).toBe(1);
      expect(nextRound.guesses).toStrictEqual({});

      // End
      const ended = roomReducer(nextRound, { type: 'END_GAME' });

      expect(ended.phase).toBe('FINAL_SCORE');
      expect(ended.deck).toEqual([...DECK]);
    });

    it('accomplishes a full two-round game and ranks by accumulated score', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      const roundOne = roomReducer(
        roomReducer(started, {
          type: 'LOCK_IN_GUESS',
          playerId: 'alice',
          guess: { lat: 0, lon: 0, year: 1000 },
        }),
        { type: 'REVEAL_ROUND', scores: { alice: 3000, bob: 1000 } },
      );

      const roundTwo = roomReducer(roomReducer(roundOne, { type: 'NEXT_ROUND' }), {
        type: 'REVEAL_ROUND',
        scores: { alice: 1500, bob: 2500 },
      });

      // Additive: round one plus round two, not a replacement.
      expect(scoreOf(roundTwo, 'alice')).toBe(4500);
      expect(scoreOf(roundTwo, 'bob')).toBe(3500);

      const finished = roomReducer(roundTwo, { type: 'NEXT_ROUND' });

      expect(finished.phase).toBe('FINAL_SCORE');
    });
  });

  describe('START_GAME', () => {
    it('is rejected outside the lobby, returning the same state', () => {
      const playing = makeState({ phase: 'ROUND_ACTIVE', deck: DECK });

      expect(roomReducer(playing, { type: 'START_GAME', deck: DECK })).toBe(
        playing,
      );

      const revealed = makeState({ phase: 'REVEAL', deck: DECK });

      expect(roomReducer(revealed, { type: 'START_GAME', deck: DECK })).toBe(
        revealed,
      );

      const finished = makeState({ phase: 'FINAL_SCORE' });

      expect(roomReducer(finished, { type: 'START_GAME', deck: DECK })).toBe(
        finished,
      );
    });

    it('is rejected with no players in the room', () => {
      const empty = makeState();

      expect(roomReducer(empty, { type: 'START_GAME', deck: DECK })).toBe(empty);
    });

    it('is rejected with an empty deck', () => {
      const lobby = makeLobby();

      expect(roomReducer(lobby, { type: 'START_GAME', deck: [] })).toBe(lobby);
    });

    it('is rejected while a guest has not marked ready', () => {
      const lobby = makeState({
        players: {
          alice: makePlayer('alice', { seat: 0, isHost: true }),
          bob: makePlayer('bob', { seat: 1 }),
        },
      });

      expect(roomReducer(lobby, { type: 'START_GAME', deck: DECK })).toBe(lobby);
    });

    it('is rejected when only the host is ready in a two-player room', () => {
      const lobby = makeState({
        players: {
          alice: makePlayer('alice', { seat: 0, isHost: true, isReady: true }),
          bob: makePlayer('bob', { seat: 1 }),
        },
      });

      expect(roomReducer(lobby, { type: 'START_GAME', deck: DECK })).toBe(lobby);
    });

    it('ignores a guest whose socket has dropped', () => {
      const lobby = makeState({
        players: {
          alice: makePlayer('alice', { seat: 0, isHost: true }),
          bob: makePlayer('bob', { seat: 1, isConnected: false }),
        },
      });

      // Nobody is left to wait for: a closed tab must not pin the room shut.
      expect(roomReducer(lobby, { type: 'START_GAME', deck: DECK }).phase).toBe(
        'ROUND_ACTIVE',
      );
    });

    it('accepts a room where the host is not ready but every guest is', () => {
      const lobby = makeLobby();

      expect(lobby.players['alice']?.isReady).toBe(false);
      expect(roomReducer(lobby, { type: 'START_GAME', deck: DECK }).phase).toBe(
        'ROUND_ACTIVE',
      );
    });

    it('accepts a single player, which is how solo practice runs', () => {
      const solo = makeState({
        players: { alice: makePlayer('alice', { isHost: true, isReady: true }) },
      });

      const started = roomReducer(solo, { type: 'START_GAME', deck: DECK });

      expect(started.phase).toBe('ROUND_ACTIVE');
      expect(started.currentRoundIndex).toBe(0);
    });

    it('does not alias the caller deck array', () => {
      const deck: string[] = [...DECK];
      const started = roomReducer(makeLobby(), { type: 'START_GAME', deck });

      deck.push('challenge-c');

      expect(started.deck).toEqual([...DECK]);
    });

    it('zeroes totals carried over from the previous game', () => {
      const finished = makeState({
        phase: 'FINAL_SCORE',
        deck: DECK,
        players: {
          alice: makePlayer('alice', { seat: 0, isHost: true, score: 4200 }),
          bob: makePlayer('bob', { seat: 1, isReady: true, score: 800 }),
        },
      });

      const lobby = roomReducer(finished, { type: 'RESET_ROOM' });
      // The reset clears readiness, so the guest has to say ready again.
      const ready = roomReducer(lobby, {
        type: 'TOGGLE_READY',
        playerId: 'bob',
      });
      const restarted = roomReducer(ready, { type: 'START_GAME', deck: DECK });

      // A rematch is a new game: the lobby may show the old sheet, the round
      // must not inherit it.
      expect(restarted.phase).toBe('ROUND_ACTIVE');
      expect(scoreOf(restarted, 'alice')).toBe(0);
      expect(scoreOf(restarted, 'bob')).toBe(0);
    });
  });

  describe('LOCK_IN_GUESS', () => {
    it('ignores a second guess in the same round, keeping the first', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      const first = roomReducer(started, {
        type: 'LOCK_IN_GUESS',
        playerId: 'alice',
        guess: { lat: 10, lon: 10, year: 1000 },
      });

      const second = roomReducer(first, {
        type: 'LOCK_IN_GUESS',
        playerId: 'alice',
        guess: { lat: 90, lon: 90, year: 2000 },
      });

      expect(second).toBe(first);
      expect(second.guesses['alice']).toStrictEqual({
        lat: 10,
        lon: 10,
        year: 1000,
      });
    });

    it('is rejected outside ROUND_ACTIVE', () => {
      const lobby = makeLobby();
      const guess = { lat: 1, lon: 1, year: 1 };

      expect(
        roomReducer(lobby, { type: 'LOCK_IN_GUESS', playerId: 'alice', guess }),
      ).toBe(lobby);

      const revealed = makeState({
        phase: 'REVEAL',
        players: { alice: makePlayer('alice') },
      });

      expect(
        roomReducer(revealed, {
          type: 'LOCK_IN_GUESS',
          playerId: 'alice',
          guess,
        }),
      ).toBe(revealed);
    });

    it('is rejected from a player who is not seated', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      expect(
        roomReducer(started, {
          type: 'LOCK_IN_GUESS',
          playerId: 'mallory',
          guess: { lat: 0, lon: 0, year: 0 },
        }),
      ).toBe(started);
    });

    it('does not alias the caller guess object', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });
      const guess = { lat: 10, lon: 10, year: 1000 };

      const locked = roomReducer(started, {
        type: 'LOCK_IN_GUESS',
        playerId: 'alice',
        guess,
      });

      guess.year = 2000;

      expect(locked.guesses['alice']?.year).toBe(1000);
    });
  });

  describe('REVEAL_ROUND', () => {
    it('is rejected outside ROUND_ACTIVE', () => {
      const lobby = makeLobby();

      expect(roomReducer(lobby, { type: 'REVEAL_ROUND', scores: {} })).toBe(
        lobby,
      );

      const revealed = makeState({ phase: 'REVEAL', players: {} });

      expect(roomReducer(revealed, { type: 'REVEAL_ROUND', scores: {} })).toBe(
        revealed,
      );
    });

    it('ignores unknown players and unusable score values', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      const revealed = roomReducer(started, {
        type: 'REVEAL_ROUND',
        scores: {
          alice: Number.NaN,
          bob: 120,
          mallory: 9999,
        },
      });

      expect(scoreOf(revealed, 'alice')).toBe(0);
      expect(scoreOf(revealed, 'bob')).toBe(120);
      expect(revealed.players['mallory']).toBeUndefined();
    });

    it('scores a player who never locked in as zero for the round', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      const revealed = roomReducer(started, {
        type: 'REVEAL_ROUND',
        scores: { bob: 800 },
      });

      expect(scoreOf(revealed, 'alice')).toBe(0);
      expect(scoreOf(revealed, 'bob')).toBe(800);
    });
  });

  describe('NEXT_ROUND', () => {
    it('is rejected outside REVEAL', () => {
      const lobby = makeLobby();
      const started = roomReducer(lobby, { type: 'START_GAME', deck: DECK });

      expect(roomReducer(lobby, { type: 'NEXT_ROUND' })).toBe(lobby);
      expect(roomReducer(started, { type: 'NEXT_ROUND' })).toBe(started);
    });

    it('moves to FINAL_SCORE when the deck is exhausted', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: ['only-challenge'],
      });

      const revealed = roomReducer(
        roomReducer(started, {
          type: 'LOCK_IN_GUESS',
          playerId: 'alice',
          guess: { lat: 0, lon: 0, year: 1900 },
        }),
        { type: 'REVEAL_ROUND', scores: { alice: 5000 } },
      );

      const finished = roomReducer(revealed, { type: 'NEXT_ROUND' });

      expect(finished.phase).toBe('FINAL_SCORE');
      expect(finished.currentRoundIndex).toBe(0);
      expect(scoreOf(finished, 'alice')).toBe(5000);
    });

    it('advances and clears guesses between rounds', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      const revealed = roomReducer(
        roomReducer(started, {
          type: 'LOCK_IN_GUESS',
          playerId: 'alice',
          guess: { lat: 0, lon: 0, year: 1900 },
        }),
        { type: 'REVEAL_ROUND', scores: { alice: 100 } },
      );

      const next = roomReducer(revealed, { type: 'NEXT_ROUND' });

      expect(next.phase).toBe('ROUND_ACTIVE');
      expect(next.currentRoundIndex).toBe(1);
      expect(next.guesses).toStrictEqual({});
      expect(next.guesses).not.toBe(revealed.guesses);
    });
  });

  describe('JOIN and TOGGLE_READY', () => {
    it('ignores a player joining mid-game', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      expect(
        roomReducer(started, { type: 'JOIN', player: makePlayer('carol') }),
      ).toBe(started);
    });

    it('ignores a duplicate join', () => {
      const lobby = makeState({
        players: { alice: makePlayer('alice', { displayName: 'Alice' }) },
      });

      expect(
        roomReducer(lobby, {
          type: 'JOIN',
          player: makePlayer('alice', { displayName: 'Impostor' }),
        }),
      ).toBe(lobby);
    });

    it('toggles readiness both ways', () => {
      const lobby = makeState({
        players: { alice: makePlayer('alice') },
      });

      const ready = roomReducer(lobby, {
        type: 'TOGGLE_READY',
        playerId: 'alice',
      });

      expect(ready.players['alice']?.isReady).toBe(true);

      const unready = roomReducer(ready, {
        type: 'TOGGLE_READY',
        playerId: 'alice',
      });

      expect(unready.players['alice']?.isReady).toBe(false);
    });

    it('ignores readiness from an unknown player or outside the lobby', () => {
      // A solo host: readiness is exempt for the host, so this lobby can start.
      const lobby = makeState({
        players: { alice: makePlayer('alice', { isHost: true }) },
      });

      expect(
        roomReducer(lobby, { type: 'TOGGLE_READY', playerId: 'mallory' }),
      ).toBe(lobby);

      const started = roomReducer(lobby, { type: 'START_GAME', deck: DECK });

      expect(
        roomReducer(started, { type: 'TOGGLE_READY', playerId: 'alice' }),
      ).toBe(started);
    });
  });

  describe('RESET_ROOM', () => {
    /** A finished game: totals on the sheet, and a guess left in the state. */
    function makeFinishedGame(): RoomState {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      const revealed = roomReducer(
        roomReducer(started, {
          type: 'LOCK_IN_GUESS',
          playerId: 'alice',
          guess: { lat: 48.8566, lon: 2.3522, year: 1905 },
        }),
        { type: 'REVEAL_ROUND', scores: { alice: 4200, bob: 800 } },
      );

      return roomReducer(revealed, { type: 'END_GAME' });
    }

    it('returns the room to a clean lobby', () => {
      const reset = roomReducer(makeFinishedGame(), { type: 'RESET_ROOM' });

      expect(reset.phase).toBe('LOBBY');
      expect(reset.deck).toEqual([]);
      expect(reset.currentRoundIndex).toBe(0);
      expect(reset.guesses).toStrictEqual({});
    });

    it('keeps every seat and total', () => {
      const finished = makeFinishedGame();
      const reset = roomReducer(finished, { type: 'RESET_ROOM' });

      expect(Object.keys(reset.players)).toEqual(['alice', 'bob']);
      expect(scoreOf(reset, 'alice')).toBe(4200);
      expect(scoreOf(reset, 'bob')).toBe(800);
      expect(reset.players['alice']?.isHost).toBe(true);
      expect(reset.players['alice']?.seat).toBe(0);
      expect(reset.players['bob']?.seat).toBe(1);

      // A player who was already unready keeps their identity: no cloning.
      expect(reset.players['alice']).toBe(finished.players['alice']);
    });

    it('clears readiness so the next game needs a fresh commitment', () => {
      const finished = makeFinishedGame();

      expect(finished.players['bob']?.isReady).toBe(true);

      const reset = roomReducer(finished, { type: 'RESET_ROOM' });

      expect(reset.players['bob']?.isReady).toBe(false);
      expect(reset.players['alice']?.isReady).toBe(false);
    });

    it('is refused while a round is live, returning the same state', () => {
      const playing = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });

      expect(roomReducer(playing, { type: 'RESET_ROOM' })).toBe(playing);
    });

    it('is accepted from the reveal, where the round is already scored', () => {
      const finished = makeFinishedGame();
      const revealed: RoomState = { ...finished, phase: 'REVEAL' };

      expect(roomReducer(revealed, { type: 'RESET_ROOM' }).phase).toBe('LOBBY');
    });

    it('starts the next game from zero after a reset', () => {
      const reset = roomReducer(makeFinishedGame(), { type: 'RESET_ROOM' });
      const ready = roomReducer(reset, {
        type: 'TOGGLE_READY',
        playerId: 'bob',
      });
      const restarted = roomReducer(ready, { type: 'START_GAME', deck: DECK });

      expect(restarted.phase).toBe('ROUND_ACTIVE');
      expect(restarted.currentRoundIndex).toBe(0);
      expect(scoreOf(restarted, 'alice')).toBe(0);
      expect(scoreOf(restarted, 'bob')).toBe(0);
    });
  });

  describe('END_GAME', () => {
    it('finishes from the lobby, mid-round and on reveal', () => {
      for (const phase of ['LOBBY', 'ROUND_ACTIVE', 'REVEAL'] as const) {
        const state = makeState({ phase, deck: DECK });

        expect(roomReducer(state, { type: 'END_GAME' }).phase).toBe(
          'FINAL_SCORE',
        );
      }
    });

    it('is a no-op once the game is finished', () => {
      const finished = makeState({ phase: 'FINAL_SCORE' });

      expect(roomReducer(finished, { type: 'END_GAME' })).toBe(finished);
    });
  });

  describe('invalid actions and purity', () => {
    it('returns the identical state object for every invalid action', () => {
      const lobby = makeLobby();

      const invalidActions: Action[] = [
        { type: 'NEXT_ROUND' },
        { type: 'REVEAL_ROUND', scores: {} },
        {
          type: 'LOCK_IN_GUESS',
          playerId: 'alice',
          guess: { lat: 0, lon: 0, year: 0 },
        },
        { type: 'TOGGLE_READY', playerId: 'mallory' },
      ];

      for (const action of invalidActions) {
        expect(roomReducer(lobby, action)).toBe(lobby);
      }
    });

    it('returns a new object for every accepted action', () => {
      const lobby = makeLobby();
      const next = roomReducer(lobby, {
        type: 'TOGGLE_READY',
        playerId: 'alice',
      });

      expect(next).not.toBe(lobby);
      expect(next.players).not.toBe(lobby.players);
      // Untouched players keep their identity: no accidental cloning.
      expect(next.players['bob']).toBe(lobby.players['bob']);
    });

    it('never mutates the state it is given', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });
      const snapshot = JSON.parse(JSON.stringify(started)) as RoomState;

      roomReducer(started, {
        type: 'LOCK_IN_GUESS',
        playerId: 'alice',
        guess: { lat: 1, lon: 2, year: 1900 },
      });
      roomReducer(started, { type: 'REVEAL_ROUND', scores: { alice: 10 } });
      roomReducer(started, { type: 'END_GAME' });

      expect(started).toStrictEqual(snapshot);
      expect(started.guesses).toStrictEqual({});
      expect(started.phase).toBe('ROUND_ACTIVE');
    });

    it('accepts the same action twice without double-applying it', () => {
      const started = roomReducer(makeLobby(), {
        type: 'START_GAME',
        deck: DECK,
      });
      const reveal: Action = { type: 'REVEAL_ROUND', scores: { alice: 1000 } };

      const once = roomReducer(started, reveal);
      const twice = roomReducer(once, reveal);

      expect(twice).toBe(once);
      expect(scoreOf(twice, 'alice')).toBe(1000);
    });
  });
});

describe('pausing a round', () => {
  const started = (): RoomState =>
    roomReducer(makeLobby(), { type: 'START_GAME', deck: DECK });

  const paused = (): RoomState =>
    roomReducer(started(), {
      type: 'PAUSE_ROUND',
      at: 1_700_000_000_000,
      remainingMs: 42_000,
    });

  it('records the authority’s timestamp and the time it held', () => {
    const state = paused();

    expect(state.pausedAt).toBe(1_700_000_000_000);
    expect(state.pausedRemainingMs).toBe(42_000);
  });

  it('refuses a second pause rather than shrinking the held time', () => {
    const state = paused();

    expect(
      roomReducer(state, {
        type: 'PAUSE_ROUND',
        at: 1_700_000_000_999,
        remainingMs: 1_000,
      }),
    ).toBe(state);
  });

  it('cannot be paused outside a live round', () => {
    const lobby = makeLobby();

    expect(
      roomReducer(lobby, { type: 'PAUSE_ROUND', at: 1, remainingMs: 1_000 }),
    ).toBe(lobby);
  });

  it('refuses a pause with nothing left on the clock', () => {
    const state = started();

    expect(
      roomReducer(state, { type: 'PAUSE_ROUND', at: 1, remainingMs: 0 }),
    ).toBe(state);
  });

  it('takes no guesses while frozen', () => {
    const state = paused();

    expect(
      roomReducer(state, {
        type: 'LOCK_IN_GUESS',
        playerId: 'alice',
        guess: { lat: 1, lon: 2, year: 1900 },
      }),
    ).toBe(state);
  });

  it('clears both pause fields on resume, and only when paused', () => {
    const state = paused();
    const resumed = roomReducer(state, { type: 'RESUME_ROUND' });

    expect(resumed.pausedAt).toBeNull();
    expect(resumed.pausedRemainingMs).toBeNull();
    expect(resumed.phase).toBe('ROUND_ACTIVE');

    // Resuming a round that is already running changes nothing.
    expect(roomReducer(started(), { type: 'RESUME_ROUND' })).toStrictEqual(
      started(),
    );
  });

  it('clears the pause when the round is revealed', () => {
    const revealed = roomReducer(paused(), { type: 'REVEAL_ROUND', scores: {} });

    expect(revealed.pausedAt).toBeNull();
    expect(revealed.pausedRemainingMs).toBeNull();
  });

  it('records the chosen level, and keeps it for a rematch', () => {
    const hard = roomReducer(makeLobby(), {
      type: 'START_GAME',
      deck: DECK,
      difficulty: 'hard',
    });

    expect(hard.difficulty).toBe('hard');

    const backToLobby = roomReducer(
      roomReducer(hard, { type: 'REVEAL_ROUND', scores: {} }),
      { type: 'RESET_ROOM' },
    );

    expect(backToLobby.phase).toBe('LOBBY');
    expect(backToLobby.difficulty).toBe('hard');
  });

  it('defaults to normal when the caller names no level', () => {
    expect(started().difficulty).toBe('normal');
  });
});
