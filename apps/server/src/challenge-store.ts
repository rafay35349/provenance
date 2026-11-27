/**
 * D1 read layer for curated content.
 *
 * The room authority needs two different reads:
 * - a *deck*: ids only, because `RoomState` must never carry answer coordinates;
 * - a *challenge*: the whole record, held in the Durable Object's memory and
 *   released only once the round is locked.
 *
 * Rows are validated again on the way out. The seed validates on the way in, so
 * this is the second line of defence against a hand-edited database: a record
 * that no longer matches the content rules is refused rather than played.
 */

import { validateChallenge } from '@heg/content';
import type { Challenge } from '@heg/content';
import type { ChallengeId } from '@heg/game-core';

/**
 * Ids only, shuffled by SQLite.
 *
 * `ORDER BY RANDOM()` makes every game a fresh draw: two rooms started back to
 * back do not play the same plates in the same order, and a rematch is not the
 * deck it just finished. Ids only, because answers must stay in D1 until the
 * round is locked.
 */
const DECK_SQL = 'SELECT id FROM challenges ORDER BY RANDOM() LIMIT ?';

const CHALLENGE_SQL = 'SELECT * FROM challenges WHERE id = ?';

function parseJsonArray(value: unknown): unknown[] | null {
  if (typeof value !== 'string') {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(value);

    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Turns one row back into a `Challenge`, or refuses it.
 *
 * The JSON text columns are parsed before validation so that a corrupt blob is
 * reported as a bad `media`/`sources` field rather than crashing the caller.
 */
function rowToChallenge(row: Record<string, unknown>): Challenge | null {
  const media = parseJsonArray(row['media']);
  const sources = parseJsonArray(row['sources']);

  if (media === null || sources === null) {
    console.warn(
      `challenge ${String(row['id'])}: media and sources must be JSON arrays`,
    );

    return null;
  }

  const candidate = {
    id: row['id'],
    title: row['title'],
    description: row['description'],
    year: row['year'],
    yearEarliest: row['yearEarliest'],
    yearLatest: row['yearLatest'],
    toleranceYears: row['toleranceYears'],
    lat: row['lat'],
    lon: row['lon'],
    placeDisplay: row['placeDisplay'],
    placePrecisionKm: row['placePrecisionKm'],
    explanation: row['explanation'],
    dateReasoning: row['dateReasoning'],
    difficulty: row['difficulty'],
    category: row['category'],
    eraBucket: row['eraBucket'],
    media,
    sources,
  };

  const result = validateChallenge(candidate);

  if (!result.valid) {
    console.warn(
      `challenge ${String(row['id'])}: ${result.errors.join('; ')}`,
    );

    return null;
  }

  // Validated field by field above; this is the single point where the values
  // are trusted as `Challenge`.
  return candidate as unknown as Challenge;
}

/**
 * The ids for the next game.
 *
 * An empty result is meaningful — it means the corpus has not been seeded — so
 * this returns an empty array rather than throwing. The caller decides how to
 * tell the host.
 */
export async function loadDeck(
  db: D1Database,
  limit: number,
): Promise<ChallengeId[]> {
  const { results } = await db
    .prepare(DECK_SQL)
    .bind(limit)
    .all<Record<string, unknown>>();

  const ids: ChallengeId[] = [];

  for (const row of results) {
    const id = row['id'];

    if (typeof id !== 'string' || id.length === 0) {
      continue;
    }

    ids.push(id);
  }

  return ids;
}

/**
 * The full challenge for one round, answers included.
 *
 * `null` covers both "no such row" and "the row is not playable". Both mean the
 * same thing to the room: this round cannot be opened.
 */
export async function loadChallenge(
  db: D1Database,
  id: ChallengeId,
): Promise<Challenge | null> {
  const row = await db
    .prepare(CHALLENGE_SQL)
    .bind(id)
    .first<Record<string, unknown>>();

  return row === null ? null : rowToChallenge(row);
}
