import { describe, expect, expectTypeOf, it } from 'vitest';

import type {
  ChallengeAnswer,
  ClientMessage,
  Difficulty,
  GameConfig,
  RevealEvidence,
  ServerMessage,
} from './protocol';
import type { RoomState } from './room';
import type { Guess, Player, PlayerId, RoomPhase } from './types';

describe('wire protocol', () => {
  it('keeps ClientMessage as exactly the eight client events', () => {
    expectTypeOf<ClientMessage>().toEqualTypeOf<
      | {
          readonly type: 'JOIN';
          readonly displayName: string;
          readonly sessionId: string;
        }
      | { readonly type: 'TOGGLE_READY' }
      | { readonly type: 'START_GAME'; readonly config: GameConfig }
      | {
          readonly type: 'SUBMIT_GUESS';
          readonly roundIndex: number;
          readonly guess: Guess;
        }
      | { readonly type: 'NEXT_ROUND' }
      | { readonly type: 'RESET_ROOM' }
      | { readonly type: 'PAUSE' }
      | { readonly type: 'RESUME' }
    >();
  });

  it('keeps ServerMessage as exactly the nine server events', () => {
    expectTypeOf<ServerMessage>().toEqualTypeOf<
      | { readonly type: 'ROOM_SNAPSHOT'; readonly state: RoomState }
      | { readonly type: 'ROOM_CHANGED'; readonly state: RoomState }
      | {
          readonly type: 'ROUND_STARTED';
          readonly roundIndex: number;
          readonly challengeId: string;
          readonly endsAt: number;
          readonly resumed?: boolean;
          readonly mediaUrl: string | null;
        }
      | { readonly type: 'PLAYER_LOCKED'; readonly playerId: PlayerId }
      | {
          readonly type: 'ROUND_REVEALED';
          readonly state: RoomState;
          readonly answer: ChallengeAnswer;
          readonly evidence: RevealEvidence | null;
          readonly scores: Readonly<Record<PlayerId, number>>;
        }
      | {
          readonly type: 'ROUND_PAUSED';
          readonly remainingMs: number;
        }
      | { readonly type: 'ROUND_RESUMED'; readonly endsAt: number }
      | { readonly type: 'GAME_ENDED'; readonly state: RoomState }
      | { readonly type: 'ERROR'; readonly message: string }
    >();
  });

  it('exposes the discriminators clients switch on', () => {
    expectTypeOf<ClientMessage['type']>().toEqualTypeOf<
      | 'JOIN'
      | 'TOGGLE_READY'
      | 'START_GAME'
      | 'SUBMIT_GUESS'
      | 'NEXT_ROUND'
      | 'RESET_ROOM'
      | 'PAUSE'
      | 'RESUME'
    >();

    expectTypeOf<ServerMessage['type']>().toEqualTypeOf<
      | 'ROOM_SNAPSHOT'
      | 'ROOM_CHANGED'
      | 'ROUND_STARTED'
      | 'PLAYER_LOCKED'
      | 'ROUND_REVEALED'
      | 'ROUND_PAUSED'
      | 'ROUND_RESUMED'
      | 'GAME_ENDED'
      | 'ERROR'
    >();
  });

  it('carries identity and seat claims on JOIN', () => {
    expectTypeOf<Extract<ClientMessage, { type: 'JOIN' }>>().toEqualTypeOf<{
      readonly type: 'JOIN';
      readonly displayName: string;
      readonly sessionId: string;
    }>();
  });

  it('carries a Guess plus its round on SUBMIT_GUESS', () => {
    expectTypeOf<
      Extract<ClientMessage, { type: 'SUBMIT_GUESS' }>['guess']
    >().toEqualTypeOf<Guess>();

    expectTypeOf<
      Extract<ClientMessage, { type: 'SUBMIT_GUESS' }>['roundIndex']
    >().toEqualTypeOf<number>();
  });

  it('carries no payload on NEXT_ROUND, so the host cannot choose the round', () => {
    expectTypeOf<Extract<ClientMessage, { type: 'NEXT_ROUND' }>>().toEqualTypeOf<{
      readonly type: 'NEXT_ROUND';
    }>();
  });

  it('carries no payload on RESET_ROOM, so the client cannot choose the state', () => {
    expectTypeOf<
      Extract<ClientMessage, { type: 'RESET_ROOM' }>
    >().toEqualTypeOf<{
      readonly type: 'RESET_ROOM';
    }>();
  });

  it('bounds the host configuration to a round count and an optional level', () => {
    expectTypeOf<GameConfig>().toEqualTypeOf<{
      readonly roundCount: number;
      readonly difficulty?: Difficulty;
    }>();
  });

  it('carries no payload on PAUSE or RESUME: the clock is the authority\u2019s', () => {
    expectTypeOf<Extract<ClientMessage, { type: 'PAUSE' }>>().toEqualTypeOf<{
      readonly type: 'PAUSE';
    }>();

    expectTypeOf<Extract<ClientMessage, { type: 'RESUME' }>>().toEqualTypeOf<{
      readonly type: 'RESUME';
    }>();
  });

  it('announces a freeze with the time left, and a resume with a new deadline', () => {
    expectTypeOf<
      Extract<ServerMessage, { type: 'ROUND_PAUSED' }>
    >().toEqualTypeOf<{
      readonly type: 'ROUND_PAUSED';
      readonly remainingMs: number;
    }>();

    expectTypeOf<
      Extract<ServerMessage, { type: 'ROUND_RESUMED' }>
    >().toEqualTypeOf<{
      readonly type: 'ROUND_RESUMED';
      readonly endsAt: number;
    }>();
  });

  it('carries a server-clock deadline on ROUND_STARTED', () => {
    expectTypeOf<
      Extract<ServerMessage, { type: 'ROUND_STARTED' }>
    >().toEqualTypeOf<{
      readonly type: 'ROUND_STARTED';
      readonly roundIndex: number;
      readonly challengeId: string;
      readonly endsAt: number;
      readonly resumed?: boolean;
      readonly mediaUrl: string | null;
    }>();
  });

  it("releases the answer only in ROUND_REVEALED, with this round's points", () => {
    expectTypeOf<
      Extract<ServerMessage, { type: 'ROUND_REVEALED' }>['answer']
    >().toEqualTypeOf<ChallengeAnswer>();

    expectTypeOf<
      Extract<ServerMessage, { type: 'ROUND_REVEALED' }>['scores']
    >().toEqualTypeOf<Readonly<Record<PlayerId, number>>>();
  });

  it('carries the evidence beside the answer, not inside it', () => {
    expectTypeOf<
      Extract<ServerMessage, { type: 'ROUND_REVEALED' }>['evidence']
    >().toEqualTypeOf<RevealEvidence | null>();

    // The answer stays the scoring input: three numbers, nothing else.
    expectTypeOf<RevealEvidence>().not.toHaveProperty('lat');
  });

  it('keeps RoomState free of round timing, which ROUND_STARTED owns', () => {
    // If this test breaks, someone added `endsAt` or `activeChallengeId` to
    // RoomState. That is allowed, but it must be a deliberate change that also
    // updates the reducer's actions to carry a server timestamp.
    expectTypeOf<RoomState>().toEqualTypeOf<{
      readonly phase: RoomPhase;
      readonly players: Readonly<Record<PlayerId, Player>>;
      readonly deck: readonly string[];
      readonly currentRoundIndex: number;
      readonly guesses: Readonly<Record<PlayerId, Guess>>;
      readonly difficulty: Difficulty;
      readonly pausedAt: number | null;
      readonly pausedRemainingMs: number | null;
    }>();
  });

  it('accepts well-formed messages when constructing them', () => {
    const join = {
      type: 'JOIN',
      displayName: 'Ada',
      sessionId: 'session-1',
    } as const satisfies ClientMessage;

    const submit = {
      type: 'SUBMIT_GUESS',
      roundIndex: 0,
      guess: { lat: 48.8566, lon: 2.3522, year: 1905 },
    } as const satisfies ClientMessage;

    const nextRound = { type: 'NEXT_ROUND' } as const satisfies ClientMessage;

    const reset = { type: 'RESET_ROOM' } as const satisfies ClientMessage;

    const started = {
      type: 'ROUND_STARTED',
      roundIndex: 0,
      challengeId: 'met-nyc-1905-fifth-avenue',
      endsAt: 1_764_000_000_000,
      mediaUrl: '/api/media/met-nyc-1905-fifth-avenue.webp',
    } as const satisfies ServerMessage;

    const revealed = {
      type: 'ROUND_REVEALED',
      state: {
        phase: 'REVEAL',
        players: {},
        deck: ['met-nyc-1905-fifth-avenue'],
        currentRoundIndex: 0,
        guesses: {},
        difficulty: 'normal',
        pausedAt: null,
        pausedRemainingMs: null,
      } satisfies RoomState,
      answer: { lat: 40.7749, lon: -73.9641, year: 1905 },
      evidence: null,
      scores: { alice: 4200 },
    } as const satisfies ServerMessage;

    expect(nextRound.type).toBe('NEXT_ROUND');
    expect(reset.type).toBe('RESET_ROOM');
    expect(join.displayName).toBe('Ada');
    expect(submit.guess.year).toBe(1905);
    expect(started.endsAt).toBe(1_764_000_000_000);
    expect(revealed.state.phase).toBe('REVEAL');
  });
});
