/**
 * Room configuration for the client.
 *
 * The room id is hardcoded until room codes exist. The origin is `127.0.0.1`,
 * not `localhost`: Vite binds `[::1]` while `wrangler dev` binds `127.0.0.1`, so
 * the two spellings are not interchangeable on this machine.
 */
export const ROOM_ID = 'test-room';

const GAME_SERVER_ORIGIN = 'ws://127.0.0.1:8787';

export function roomSocketUrl(roomId: string): string {
  return `${GAME_SERVER_ORIGIN}/api/rooms/${encodeURIComponent(roomId)}/ws`;
}
