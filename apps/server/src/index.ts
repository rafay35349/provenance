/**
 * Worker entry point.
 *
 * A thin adapter: routing and HTTP concerns only. Room authority, scoring and
 * game rules live in the Durable Object and in @heg/game-core — nothing here
 * may duplicate them.
 */

interface Env {
  // Bindings (the Room Durable Object, D1, R2) arrive in the next phase.
}

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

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
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === '/api/health') {
      return json({ status: 'ok' }, 200);
    }

    if (pathname === '/api/rooms') {
      if (request.method === 'POST') {
        // The Room Durable Object is wired up in the next phase; until then the
        // endpoint exists so the client can be built against a stable contract.
        return json({ error: 'not_implemented' }, 501);
      }

      return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    }

    return json({ error: 'not_found' }, 404);
  },
} satisfies ExportedHandler<Env>;
