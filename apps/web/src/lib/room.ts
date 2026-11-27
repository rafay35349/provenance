/**
 * Room configuration for the client.
 *
 * A room is its six-character code: the code *is* the Durable Object name, so
 * hosting needs no server call — the first socket to connect creates the room.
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

/**
 * Six characters, without the pairs a reader confuses when copying a code off a
 * screen: no `I`/`1`, no `O`/`0`, no `L`.
 */
const CODE_LENGTH = 6;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^[A-Z0-9]{6}$/;

const STORED_ROOM_KEY = 'heg.room';

/** The invite parameter: `/…?room=AB12CD`. */
const INVITE_PARAM = 'room';

const DEV_GAME_SERVER_ORIGIN = 'ws://127.0.0.1:8787';

/** Uppercases and drops anything a paste may have carried in. */
export function normalizeRoomCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH);
}

export function isValidRoomCode(value: string): boolean {
  return CODE_PATTERN.test(value);
}

/**
 * A fresh code for a new room.
 *
 * `crypto.getRandomValues`, not `Math.random`: a guessable code is a stranger
 * in the room, and this is the only thing standing in for a password.
 */
export function newRoomCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);

  let code = '';

  for (const byte of bytes) {
    code += CODE_ALPHABET.charAt(byte % CODE_ALPHABET.length);
  }

  return code;
}

/**
 * The room this browser is already in, if any.
 *
 * Kept so a reload reconnects to the same room instead of dumping the player at
 * the front desk mid-game.
 */
export function readStoredRoomCode(): string | null {
  try {
    const stored = window.localStorage.getItem(STORED_ROOM_KEY);

    return stored !== null && isValidRoomCode(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function storeRoomCode(roomId: string): void {
  try {
    window.localStorage.setItem(STORED_ROOM_KEY, roomId);
  } catch {
    // Storage blocked; the code still lives in React state for this tab.
  }
}

export function clearStoredRoomCode(): void {
  try {
    window.localStorage.removeItem(STORED_ROOM_KEY);
  } catch {
    // Nothing to remove.
  }
}

/**
 * A room code carried by an invite link.
 *
 * This wins over the stored code on load: following a link is a deliberate
 * choice about which room to be in, while the stored code is only where this
 * browser was last time.
 */
export function readRoomCodeFromUrl(): string | null {
  try {
    const raw = new URLSearchParams(window.location.search).get(INVITE_PARAM);

    if (raw === null) {
      return null;
    }

    const code = normalizeRoomCode(raw);

    return isValidRoomCode(code) ? code : null;
  } catch {
    return null;
  }
}

/** The link to hand someone: this page, with the code in it. */
export function roomInviteUrl(roomId: string): string {
  const url = new URL(window.location.href);

  url.search = '';
  url.hash = '';
  url.searchParams.set(INVITE_PARAM, roomId);

  return url.toString();
}

/**
 * Strips the invite parameter once it has been read.
 *
 * The room lives in storage after that, so leaving a `?room=` in the address bar
 * would claim the visitor is still being invited after they have left.
 */
export function clearRoomCodeInUrl(): void {
  try {
    const url = new URL(window.location.href);

    if (!url.searchParams.has(INVITE_PARAM)) {
      return;
    }

    url.searchParams.delete(INVITE_PARAM);

    window.history.replaceState(
      null,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  } catch {
    // Nothing to clean.
  }
}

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
