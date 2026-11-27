import { useCallback, useState } from 'react';

/**
 * The visitor's local identity.
 *
 * There is no server-side account: a profile is a display name and an id kept
 * in this browser. The id is what the room treats as the owner of a seat, so it
 * lives in `localStorage` — a reload, a second tab and a dropped socket all come
 * back as the same player, which is what makes a refresh a reconnect instead of
 * a rejected join.
 *
 * Storage can be blocked (private modes, embedded webviews). Then the profile
 * falls back to `sessionStorage`, where a reload still keeps the seat but a new
 * tab does not.
 *
 * This is a claim, not proof. Anyone using this browser profile can play as
 * that player; the authority still decides what a session id may do.
 */
export interface Profile {
  readonly id: string;
  readonly displayName: string;
}

/** Matches the room's seat label width; longer names would be truncated there. */
export const MAX_DISPLAY_NAME = 24;

const PROFILE_KEY = 'heg.profile';
const FALLBACK_KEY = 'heg.profile.tab';

function parseProfile(raw: string | null): Profile | null {
  if (raw === null || raw === '') {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }

    const { id, displayName } = parsed as {
      id?: unknown;
      displayName?: unknown;
    };

    if (
      typeof id !== 'string' ||
      id === '' ||
      typeof displayName !== 'string' ||
      displayName === ''
    ) {
      return null;
    }

    return { id, displayName };
  } catch {
    return null;
  }
}

/** Local storage first, session storage only as the fallback. */
function readRawProfile(): string | null {
  try {
    const stored = window.localStorage.getItem(PROFILE_KEY);

    if (stored !== null) {
      return stored;
    }
  } catch {
    // Blocked; fall through to the per-tab copy.
  }

  try {
    return window.sessionStorage.getItem(FALLBACK_KEY);
  } catch {
    return null;
  }
}

function writeProfile(profile: Profile): void {
  const raw = JSON.stringify(profile);

  try {
    window.localStorage.setItem(PROFILE_KEY, raw);
    return;
  } catch {
    // Blocked; keep the seat for this tab at least.
  }

  try {
    window.sessionStorage.setItem(FALLBACK_KEY, raw);
  } catch {
    // Nowhere to persist: the profile lives in React state only.
  }
}

function clearProfile(): void {
  try {
    window.localStorage.removeItem(PROFILE_KEY);
  } catch {
    // Nothing to remove.
  }

  try {
    window.sessionStorage.removeItem(FALLBACK_KEY);
  } catch {
    // Nothing to remove.
  }
}

export function readStoredProfile(): Profile | null {
  return parseProfile(readRawProfile());
}

/**
 * A 128-bit id as hex.
 *
 * `crypto.randomUUID` is unavailable in some non-secure contexts, and an id that
 * silently stops being a UUID is worse than one that never was.
 */
function newId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);

  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

export interface Auth {
  readonly user: Profile | null;
  /** Signs in (or signs up) under this name; empty names are ignored. */
  readonly login: (displayName: string) => void;
  readonly logout: () => void;
}

/**
 * Profile state for the app.
 *
 * "Create" and "return" are one operation here, because without a password
 * there is nothing to verify: a profile already stored keeps its id, and a new
 * name issues a fresh one. The distinction is copy, not cryptography.
 */
export function useAuth(): Auth {
  const [user, setUser] = useState<Profile | null>(readStoredProfile);

  const login = useCallback((displayName: string) => {
    const name = displayName.trim().slice(0, MAX_DISPLAY_NAME);

    if (name === '') {
      return;
    }

    const stored = readStoredProfile();
    const profile: Profile = {
      id: stored?.id ?? newId(),
      displayName: name,
    };

    writeProfile(profile);
    setUser(profile);
  }, []);

  const logout = useCallback(() => {
    clearProfile();
    setUser(null);
  }, []);

  return { user, login, logout };
}
