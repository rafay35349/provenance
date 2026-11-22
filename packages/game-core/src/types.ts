/**
 * Shared game types.
 *
 * This module is the contract between the room authority (Durable Object), the
 * React client, and the content pipeline. It must stay free of I/O, platform
 * APIs, and business rules — behaviour belongs in dedicated modules.
 */

/** Lifecycle of a room, as enforced by the server authority. */
export type RoomPhase =
  | 'LOBBY'
  | 'ROUND_ACTIVE'
  | 'ROUND_LOCKED'
  | 'REVEAL'
  | 'FINAL_SCORE';

/** Stable server-issued identifier for a seat in a room. Never a display name. */
export type PlayerId = string;

/** Stable slug identifying a challenge, e.g. "met-nyc-1905-fifth-avenue". */
export type ChallengeId = string;

/** A seated participant in a room. */
export interface Player {
  readonly id: PlayerId;
  /** Display only; never used as a key. */
  readonly displayName: string;
  /** Seat order within the room, 0-based. */
  readonly seat: number;
  readonly isHost: boolean;
  readonly isReady: boolean;
  readonly isConnected: boolean;
  readonly score: number;
}

/**
 * A full challenge record, including its answers.
 *
 * Server-side only until a round has been locked: the client must never receive
 * a Challenge before its reveal, because `lat`, `lon` and `year` are the answer.
 */
export interface Challenge {
  readonly id: ChallengeId;
  readonly title: string;
  readonly lat: number;
  readonly lon: number;
  readonly year: number;
}

/** A player's committed answer for a round. Immutable once submitted. */
export interface Guess {
  readonly lat: number;
  readonly lon: number;
  readonly year: number;
}
