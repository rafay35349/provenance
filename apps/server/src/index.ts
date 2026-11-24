import type { Env } from './env';

export { RoomDurableObject } from './room-do';

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/** Room ids are the 6-character codes later; today any safe slug is accepted. */
const ROOM_PATH = /^\/api\/rooms\/([A-Za-z0-9_-]{1,64})\/ws$/;

/**
 * Served plates. Deliberately strict: one path segment, an opaque id, and the
 * one extension the pipeline produces. A traversal attempt simply does not
 * match, so it can never reach a bucket key.
 */
const MEDIA_PATH = /^\/api\/media\/([A-Za-z0-9][A-Za-z0-9._-]{0,127}\.webp)$/;

/** Filenames are content-addressed by challenge, so the bytes never change. */
const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';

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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === '/api/health') {
      return json({ status: 'ok' }, 200);
    }

    const media = MEDIA_PATH.exec(pathname);

    if (media !== null) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return json({ error: 'method_not_allowed' }, 405, {
          Allow: 'GET, HEAD',
        });
      }

      const filename = media[1];

      if (filename === undefined) {
        return json({ error: 'invalid_media' }, 400);
      }

      const object = await env.MEDIA_BUCKET.get(`challenges/${filename}`);

      if (object === null) {
        return json({ error: 'media_not_found' }, 404);
      }

      const headers = new Headers({
        'content-type':
          object.httpMetadata?.['contentType'] ?? 'image/webp',
        'content-length': String(object.size),
        'cache-control': MEDIA_CACHE_CONTROL,
        etag: object.httpEtag,
        'x-content-type-options': 'nosniff',
      });

      // R2 already computed the validator; a browser re-asking for the same
      // plate should get 304 rather than another download.
      if (request.headers.get('if-none-match') === object.httpEtag) {
        return new Response(null, { status: 304, headers });
      }

      return new Response(request.method === 'HEAD' ? null : object.body, {
        headers,
      });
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
