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
   * Round length override in milliseconds. Set only for smoke tests, which
   * cannot wait 90 seconds per round; production uses the built-in default.
   */
  readonly ROUND_DURATION_MS?: string;
}
