/**
 * Wire protocol: the messages exchanged between a client and the room authority.
 *
 * Types only — no runtime values, no I/O, no platform imports. The client and
 * the Durable Object both import these, which is what keeps them in agreement.
 *
 * Framing notes:
 * - Every message is a JSON object with a literal `type` discriminator.
 * - `RoomState` is sent whole rather than as deltas: it is a few hundred bytes
 *   for a full room, and replacing it keeps the client trivially correct.
 * - All timestamps are epoch milliseconds from the server clock; the server
 *   never trusts a timestamp supplied by a client.
 */

import type { RoomState } from './room';
import type { ChallengeId, Guess, PlayerId } from './types';

/**
 * How hard a room plays.
 *
 * Two knobs move together: the length of a round and how close a guessed year
 * has to be for full marks. The values live in `difficulty.ts`, so the lobby can
 * print them without importing the server.
 */
export type Difficulty = 'easy' | 'normal' | 'hard';

/** Room configuration chosen by the host when starting a game. */
export interface GameConfig {
  /** Requested round count; the authority clamps it to the deck it can build. */
  readonly roundCount: number;
  /**
   * Optional on the wire: a client from before this setting existed sends only
   * a round count, and the authority reads that as normal.
   */
  readonly difficulty?: Difficulty;
}

/** Messages a client may send to the room authority. */
export type ClientMessage =
  | {
      readonly type: 'JOIN';
      readonly displayName: string;
      /**
       * Claimed session identity. This is an assertion by the client, not proof:
       * the authority must bind the socket to the session cookie or a
       * short-lived ticket and treat a mismatch as a new player.
       */
      readonly sessionId: string;
    }
  | { readonly type: 'TOGGLE_READY' }
  | { readonly type: 'START_GAME'; readonly config: GameConfig }
  | {
      readonly type: 'SUBMIT_GUESS';
      /** The round this guess belongs to; a mismatch is rejected, not applied. */
      readonly roundIndex: number;
      readonly guess: Guess;
    }
  | {
      /**
       * Ask the authority to leave the reveal and open the next round (or end
       * the game). Host-only: the reveal is a shared beat, not a race.
       */
      readonly type: 'NEXT_ROUND';
    }
  | {
      /**
       * Send the room back to the lobby for a rematch: scores and seats stay,
       * the deck and the round in progress do not. Host-only, and refused while
       * a round is live.
       */
      readonly type: 'RESET_ROOM';
    }
  | {
      /**
       * Freeze the round clock for everyone. Host-only, and only while a round
       * is live. No payload: the authority owns the deadline, so it — not the
       * client — decides how much time is left to hold.
       */
      readonly type: 'PAUSE';
    }
  | {
      /** Release a paused round with whatever time it had left. Host-only. */
      readonly type: 'RESUME';
    };

/** The true location and year of a challenge. Released only after the lock. */
export interface ChallengeAnswer {
  readonly lat: number;
  readonly lon: number;
  readonly year: number;
}

/**
 * The dossier that opens with the answer: why this image, this place, this date.
 *
 * Separate from `ChallengeAnswer` rather than folded into it, because the answer
 * is the scoring input and this is prose for a human. Nullable on the wire so a
 * server that has no evidence for a round can still reveal.
 */
export interface RevealEvidence {
  readonly title: string;
  readonly description: string;
  readonly explanation: string;
  /** How the date was established — the part that teaches something. */
  readonly dateReasoning: string;
  readonly mediaUrl: string | null;
  readonly mediaCredit: string;
}

/** Messages the room authority may send to a client. */
export type ServerMessage =
  | {
      /** Full state, sent on connect and reconnect. Authoritative: replace. */
      readonly type: 'ROOM_SNAPSHOT';
      readonly state: RoomState;
    }
  | {
      /** Full state after a lobby change (join, leave, readiness toggle). */
      readonly type: 'ROOM_CHANGED';
      readonly state: RoomState;
    }
  | {
      readonly type: 'ROUND_STARTED';
      readonly roundIndex: number;
      readonly challengeId: ChallengeId;
      /** Epoch ms on the server clock at which the round closes. */
      readonly endsAt: number;
      /**
       * True only when this re-announces a round that is already open (a
       * reconnecting socket). The client must not replay its round card for a
       * round whose clock is already running.
       */
      readonly resumed?: boolean;
      /**
       * The plate to study while the round is live.
       *
       * Media only: the answer (`lat`, `lon`, `year`) and the dossier's prose
       * still wait for ROUND_REVEALED, and the credit line is withheld because
       * it names the work and the place with it.
       */
      readonly mediaUrl: string | null;
    }
  | {
      /** One player committed an answer; drives the "3/5 locked" indicator. */
      readonly type: 'PLAYER_LOCKED';
      readonly playerId: PlayerId;
    }
  | {
      readonly type: 'ROUND_REVEALED';
      readonly state: RoomState;
      readonly answer: ChallengeAnswer;
      readonly evidence: RevealEvidence | null;
      /** Points earned this round only; totals live in `state.players`. */
      readonly scores: Readonly<Record<PlayerId, number>>;
    }
  | {
      /**
       * The round is frozen. `remainingMs` is the authority's own arithmetic at
       * the moment of the pause, so every client freezes on the same number
       * instead of on its own skewed clock.
       */
      readonly type: 'ROUND_PAUSED';
      readonly remainingMs: number;
    }
  | {
      /** The round is running again; this is the new authoritative deadline. */
      readonly type: 'ROUND_RESUMED';
      readonly endsAt: number;
    }
  | { readonly type: 'GAME_ENDED'; readonly state: RoomState }
  | { readonly type: 'ERROR'; readonly message: string };
