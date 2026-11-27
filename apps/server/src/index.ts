import type { Env } from './env';

export { RoomDurableObject } from './room-do';

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/** Room ids are the 6-character codes later; today any safe slug is accepted. */
const ROOM_PATH = /^\/api\/rooms\/([A-Za-z0-9_-]{1,64})\/ws$/;

function json(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': JSON_CONTENT_TYPE, ...headers },
  });
}

/**
 * The Worker owns the API and the live game; the built client and its plates are
 * static assets uploaded alongside it, so every non-API path is answered before
 * this handler runs (`run_worker_first = ["/api/*"]` in wrangler.toml).
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === '/api/health') {
      return json({ status: 'ok' }, 200);
    }

    const roomSocket = ROOM_PATH.exec(pathname);

    if (roomSocket !== null) {
      if (request.method !== 'GET') {
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });
      }

      const roomId = roomSocket[1];

      if (roomId === undefined) {
        return json({ error: 'invalid_room' }, 400);
      }

      // One Durable Object per room name: the object *is* the room.
      const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));

      return stub.fetch(request);
    }

    if (pathname === '/api/rooms') {
      if (request.method === 'POST') {
        return json({ error: 'not_implemented' }, 501);
      }

      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    }

    return json({ error: 'not_found' }, 404);
  },
} satisfies ExportedHandler<Env>;
