const SESSION_STORAGE_KEY = 'heg.sessionId';

let fallbackSessionId: string | null = null;

/**
 * The player's identity for this tab.
 *
 * `sessionStorage` scopes it to the tab, so two windows are two players and a
 * reload keeps the seat. The value is a claim, not proof — the authority still
 * decides what a session id is allowed to do.
 */
export function getSessionId(): string {
  try {
    const stored = window.sessionStorage.getItem(SESSION_STORAGE_KEY);

    if (stored !== null && stored !== '') {
      return stored;
    }

    const generated = crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, generated);

    return generated;
  } catch {
    // Storage can be unavailable (privacy modes, embedded webviews). A tab-local
    // id still works for the session, it just will not survive a reload.
    fallbackSessionId ??= crypto.randomUUID();

    return fallbackSessionId;
  }
}
