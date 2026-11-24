/**
 * Worker and Durable Object bindings.
 *
 * Declared once and imported by both the Worker entry point and the Room
 * Durable Object, so `env` is typed identically on both sides.
 */

import type { RoomDurableObject } from './room-do';

export interface Env {
  /**
   * One Durable Object instance per room name: the object *is* the room.
   * The type parameter brands the class, so `stub.fetch()` is checked.
   */
  readonly ROOMS: DurableObjectNamespace<RoomDurableObject>;

  /**
   * Curated challenge corpus, seeded from `scripts/seed-d1.ts`. Read-only for
   * now: the room still plays its mock deck until the deck builder lands.
   */
  readonly DB: D1Database;

  /**
   * Metadata-stripped plates, keyed `challenges/{challengeId}.webp`. Written by
   * `scripts/process-images.ts` and served by `/api/media/:filename`.
   */
  readonly MEDIA_BUCKET: R2Bucket;

  /**
   * Round length override in milliseconds. Set only for smoke tests, which
   * cannot wait 90 seconds per round; production uses the built-in default.
   */
  readonly ROUND_DURATION_MS?: string;
}
