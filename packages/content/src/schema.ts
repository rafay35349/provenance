/**
 * Content schema for a single historical challenge.
 *
 * These are the shapes the offline importer produces and the D1 seed consumes.
 * Everything is `readonly`: a curated challenge is a published artefact, not
 * working state, so nothing should be able to mutate it after load.
 */

/**
 * Licences a challenge's media may carry.
 *
 * Kept as a value (not only a type) because the validator and, later, the
 * importer both need to check untrusted input against the allowlist at runtime.
 */
export const ALLOWED_LICENCE_CODES = [
  'PD',
  'CC0-1.0',
  'CC-BY-4.0',
  'CC-BY-SA-4.0',
] as const;

/** A licence code we currently accept for media. */
export type LicenceCode = (typeof ALLOWED_LICENCE_CODES)[number];

/** Difficulty is a small ordinal scale, never a free number. */
export type Difficulty = 1 | 2 | 3 | 4 | 5;

/** One image belonging to a challenge. */
export interface ChallengeMedia {
  /** The image file we serve (later an R2 key, never the original filename). */
  readonly url: string;
  /** The archive or catalogue page the image came from. */
  readonly sourceUrl: string;
  readonly licenceCode: LicenceCode;
  /** Original creator when known, as plain text — never markup. */
  readonly creator: string;
  /** The exact string the UI must display next to the image. */
  readonly displayCredit: string;
}

/** One citation backing the challenge's date, place or identification. */
export interface ChallengeSource {
  readonly label: string;
  readonly url: string;
}

/**
 * A curated historical challenge.
 *
 * The answers (`lat`, `lon`, `year`) live here, so this type is server-side
 * only: it must never reach a client before the round is locked.
 */
export interface Challenge {
  readonly id: string;
  readonly title: string;
  readonly description: string;

  /** The single best date, plus the defensible range around it. */
  readonly year: number;
  readonly yearEarliest: number;
  readonly yearLatest: number;
  /** Years of error that still earn full marks. */
  readonly toleranceYears: number;

  readonly lat: number;
  readonly lon: number;
  readonly placeDisplay: string;
  /** Accepted radius for a location guess, in kilometres. */
  readonly placePrecisionKm: number;

  /** What the player learns at reveal. */
  readonly explanation: string;
  /** Why we believe the date — shown at reveal, and the main credibility signal. */
  readonly dateReasoning: string;

  readonly difficulty: Difficulty;
  readonly category: string;
  readonly eraBucket: string;

  readonly media: readonly ChallengeMedia[];
  readonly sources: readonly ChallengeSource[];
}
