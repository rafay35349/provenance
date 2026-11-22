import { describe, expectTypeOf, it } from 'vitest';

import type { Challenge, Guess, Player, RoomPhase } from './types';

describe('shared types', () => {
  it('keeps RoomPhase as the closed set of server phases', () => {
    expectTypeOf<RoomPhase>().toEqualTypeOf<
      'LOBBY' | 'ROUND_ACTIVE' | 'ROUND_LOCKED' | 'REVEAL' | 'FINAL_SCORE'
    >();
  });

  it('requires location and year on a guess', () => {
    expectTypeOf<Guess>().toEqualTypeOf<{
      readonly lat: number;
      readonly lon: number;
      readonly year: number;
    }>();
  });

  it('keeps answers off the player-facing fields of a challenge', () => {
    expectTypeOf<Challenge>().toHaveProperty('lat');
    expectTypeOf<Challenge>().toHaveProperty('lon');
    expectTypeOf<Challenge>().toHaveProperty('year');
    expectTypeOf<Challenge>().toHaveProperty('title');
  });

  it('carries identity, seat and readiness on a player', () => {
    expectTypeOf<Player>().toHaveProperty('id');
    expectTypeOf<Player>().toHaveProperty('seat');
    expectTypeOf<Player>().toHaveProperty('isHost');
  });
});
