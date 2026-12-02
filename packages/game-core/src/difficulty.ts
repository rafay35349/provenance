/**
 * The three difficulty levels, as numbers.
 *
 * Kept in game-core rather than in the authority so the lobby can print the real
 * values ("90s · ±5 years") from the same source the server scores with. A lobby
 * that advertises different numbers than the room enforces is worse than no
 * lobby setting at all.
 *
 * Distance scoring is deliberately untouched: every level keeps the same map and
 * the same 2,000 km scale, so difficulty changes the pressure of the clock and
 * the precision of the date, not the geography.
 */

import type { Difficulty } from './protocol';

export interface DifficultySettings {
  /** Length of a round, before the lead-in the round card consumes. */
  readonly durationMs: number;
  /** Years off for full marks; the linear decay starts here. */
  readonly toleranceYears: number;
}

export const DIFFICULTY_SETTINGS: Readonly<
  Record<Difficulty, DifficultySettings>
> = {
  easy: { durationMs: 120_000, toleranceYears: 10 },
  normal: { durationMs: 90_000, toleranceYears: 5 },
  hard: { durationMs: 60_000, toleranceYears: 3 },
};

/** What a room plays when nobody chose, including every pre-existing client. */
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

/** The order the lobby lists them in, easiest first. */
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard'];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export function difficultySettings(difficulty: Difficulty): DifficultySettings {
  return DIFFICULTY_SETTINGS[difficulty];
}
