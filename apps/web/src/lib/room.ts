/**
 * Room configuration for the client.
 *
 * The room id is hardcoded until room codes exist.
 *
 * The socket origin differs by environment. In development Vite serves the
 * client on `:5173` while `wrangler dev` serves the game on `:8787`, so the
 * origin has to be named — `127.0.0.1`, not `localhost`: Vite binds `[::1]`
 * while `wrangler dev` binds `127.0.0.1`, so the two spellings are not
 * interchangeable on this machine.
 *
 * In production a single Worker serves both the assets and the API, so the
 * socket is same-origin. Naming a host there would aim every visitor's browser
 * at their own machine, and a plaintext `ws://` dialled from an `https` page is
 * blocked as mixed content.
 */
export const ROOM_ID = 'test-room';

const DEV_GAME_SERVER_ORIGIN = 'ws://127.0.0.1:8787';

function gameServerOrigin(): string {
  if (import.meta.env.DEV) {
    return DEV_GAME_SERVER_ORIGIN;
  }

  const { protocol, host } = window.location;

  return `${protocol === 'https:' ? 'wss:' : 'ws:'}//${host}`;
}

export function roomSocketUrl(roomId: string): string {
  return `${gameServerOrigin()}/api/rooms/${encodeURIComponent(roomId)}/ws`;
}
