/**
 * Offline Met Open Access importer.
 *
 * Runs on a developer machine, never in a Worker. It reads public-domain
 * objects from the Met Collection API, maps them onto the @heg/content
 * `Challenge` schema, validates each one, and writes a corpus file.
 *
 * Two facts about the API shape everything below:
 *
 * 1. `/public/collection/v1/search` was retired on 2026-10-01. Search now goes
 *    through `/public/collection/v1.1/search`, which is paginated
 *    (`offset`/`limit`) instead of returning the whole id list at once.
 * 2. The object record carries **no coordinates**. Not "sometimes empty" —
 *    a sampled 69 objects across seven queries had no `latitude` key at all.
 *    So a place is taken from the object only if the API supplies one, and
 *    otherwise from `scripts/data/met-places.json`, a hand-curated override
 *    file. An object in neither is skipped: we never invent a location, because
 *    the location is the answer the player is trying to guess.
 *
 * Usage:
 *   npm run import:met -- --limit 5
 *   npm run import:met -- --query "arms and armor" --limit 50 --offset 0
 *
 * Options:
 *   --query <text>   repeatable; defaults to a small spread of departments
 *   --limit <n>      objects requested per query (default 25)
 *   --offset <n>     search offset per query (default 0)
 *   --out <path>     corpus file (default scripts/data/met-challenges.json)
 *   --coords <path>  coordinate override (default scripts/data/met-places.json)
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateChallenge } from '@heg/content';
import type {
  Challenge,
  ChallengeMedia,
  ChallengeSource,
  Difficulty,
} from '@heg/content';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

const API_BASE = 'https://collectionapi.metmuseum.org/public/collection/v1';
const SEARCH_URL =
  'https://collectionapi.metmuseum.org/public/collection/v1.1/search';
const OPEN_ACCESS_POLICY_URL =
  'https://www.metmuseum.org/about-the-met/policies-and-documents/open-access';
const USER_AGENT =
  'historical-exploration-game-importer/0.0.0 (offline content curation)';

/** Politeness delay between *every* HTTP request, including searches. */
const RATE_LIMIT_MS = 100;
const MAX_RETRIES = 2;

const DEFAULT_QUERIES = [
  'painting',
  'arms and armor',
  'islamic art',
  'american decorative arts',
  'photograph',
] as const;

const DEFAULT_LIMIT = 25;
const DEFAULT_OFFSET = 0;
const DEFAULT_TOLERANCE_YEARS = 10;
const DEFAULT_PRECISION_KM = 50;
const DEFAULT_DIFFICULTY: Difficulty = 3;

const USAGE = `Met Open Access importer

  npm run import:met -- [options]

  --query <text>   repeatable; defaults to a spread of departments
  --limit <n>      objects per query (default ${DEFAULT_LIMIT})
  --offset <n>     search offset per query (default ${DEFAULT_OFFSET})
  --out <path>     corpus file (default scripts/data/met-challenges.json)
  --coords <path>  coordinate override (default scripts/data/met-places.json)`;

interface PlaceOverride {
  readonly lat: number;
  readonly lon: number;
  readonly label: string;
}

interface CliOptions {
  readonly queries: readonly string[];
  readonly limit: number;
  readonly offset: number;
  readonly outPath: string;
  readonly coordsPath: string;
}

type MapOutcome =
  | { readonly ok: true; readonly challenge: Challenge }
  | {
      readonly ok: false;
      readonly reason: string;
      /** Validation errors, empty for a skip that never reached the validator. */
      readonly errors: readonly string[];
    };

// --- small helpers ---------------------------------------------------------

const sleep = (ms: number): Promise<void> =>
  new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function tally(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** Collapses whitespace: the Met returns plenty of trailing spaces. */
function readText(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function readInteger(
  source: Record<string, unknown>,
  key: string,
): number | null {
  const value = source[key];
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** Coordinates arrive as numbers when present, occasionally as strings. */
function readNumber(
  source: Record<string, unknown>,
  key: string,
): number | null {
  const value = source[key];

  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

// --- HTTP ------------------------------------------------------------------

let lastRequestAt = 0;
let requestCount = 0;

/** One paced request, with a bounded retry for throttling and 5xx. */
async function pacedFetch(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const wait = RATE_LIMIT_MS - (Date.now() - lastRequestAt);

    if (wait > 0) {
      await sleep(wait);
    }

    lastRequestAt = Date.now();
    requestCount += 1;

    const response = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    });

    const retryable = response.status === 429 || response.status >= 500;

    if (retryable && attempt < MAX_RETRIES) {
      await sleep(1_000 * (attempt + 1));
      continue;
    }

    return response;
  }
}

async function fetchJson(url: string): Promise<unknown> {
  try {
    const response = await pacedFetch(url);

    if (!response.ok) {
      console.warn(`  HTTP ${response.status} for ${url}`);
      return null;
    }

    const body: unknown = await response.json();
    return body;
  } catch (error) {
    console.warn(`  request failed for ${url}: ${describe(error)}`);
    return null;
  }
}

async function searchIds(
  query: string,
  limit: number,
  offset: number,
): Promise<readonly number[]> {
  const params = new URLSearchParams({
    q: query,
    hasImages: 'true',
    isPublicDomain: 'true',
    limit: String(limit),
    offset: String(offset),
  });

  const body = await fetchJson(`${SEARCH_URL}?${params.toString()}`);

  if (!isRecord(body)) {
    return [];
  }

  const total = body['total'];
  const ids = body['objectIDs'];

  if (typeof total === 'number') {
    console.log(`  search total: ${total}`);
  }

  if (!Array.isArray(ids)) {
    return [];
  }

  return ids.filter(
    (id): id is number => typeof id === 'number' && Number.isInteger(id),
  );
}

// --- coordinate overrides --------------------------------------------------

/**
 * Reads the hand-curated place file.
 *
 * Keys are Met object ids; entries marked with `reason` are notes for whoever
 * curates next, and are ignored here. A malformed entry is reported and
 * skipped, never guessed at.
 */
async function loadOverrides(
  path: string,
): Promise<ReadonlyMap<number, PlaceOverride>> {
  const overrides = new Map<number, PlaceOverride>();

  let raw: string;

  try {
    raw = await readFile(path, 'utf8');
  } catch {
    console.warn(`  no coordinate override at ${path}; every object will skip`);
    return overrides;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.warn(`  coordinate override is not valid JSON: ${describe(error)}`);
    return overrides;
  }

  if (!isRecord(parsed)) {
    console.warn('  coordinate override must be an object keyed by object id');
    return overrides;
  }

  for (const [key, value] of Object.entries(parsed)) {
    if (key.startsWith('$') || key.startsWith('_')) {
      continue;
    }

    const objectId = Number.parseInt(key, 10);
    const lat = isRecord(value) ? readNumber(value, 'lat') : null;
    const lon = isRecord(value) ? readNumber(value, 'lon') : null;
    const label = isRecord(value) ? readText(value, 'label') : '';

    const valid =
      Number.isInteger(objectId) &&
      lat !== null &&
      lat >= -90 &&
      lat <= 90 &&
      lon !== null &&
      lon >= -180 &&
      lon <= 180 &&
      label !== '';

    if (!valid) {
      console.warn(`  ignoring malformed place override "${key}"`);
      continue;
    }

    overrides.set(objectId, { lat, lon, label });
  }

  return overrides;
}

// --- mapping ---------------------------------------------------------------

function ordinalSuffix(value: number): string {
  const lastTwo = value % 100;

  if (lastTwo >= 11 && lastTwo <= 13) {
    return 'th';
  }

  switch (value % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

/**
 * Century label for the deck's era buckets.
 *
 * `1889 → "19th century"`, `-500 → "5th century BCE"`. Year 0 falls in the 1st
 * century, matching how the Met dates undated-but-ancient records.
 */
function centuryLabel(year: number): string {
  const magnitude = Math.abs(year);
  const century = Math.floor((magnitude - 1) / 100) + 1;
  const era = year < 0 ? ' BCE' : '';

  return `${century}${ordinalSuffix(century)} century${era}`;
}

function metricText(
  object: Record<string, unknown>,
  key: string,
  prefix: string,
): string {
  const value = readText(object, key);
  return value === '' ? '' : `${prefix}: ${value}.`;
}

function mapObject(
  object: Record<string, unknown>,
  overrides: ReadonlyMap<number, PlaceOverride>,
): MapOutcome {
  const skip = (reason: string): MapOutcome => ({
    ok: false,
    reason,
    errors: [],
  });

  const objectId = readInteger(object, 'objectID');

  if (objectId === null) {
    return skip('no_object_id');
  }

  if (object['isPublicDomain'] !== true) {
    return skip('not_public_domain');
  }

  const imageUrl = readText(object, 'primaryImage');

  if (imageUrl === '') {
    return skip('no_image');
  }

  const objectUrl = readText(object, 'objectURL');

  if (objectUrl === '') {
    return skip('no_object_url');
  }

  const title = readText(object, 'title');

  if (title === '') {
    return skip('no_title');
  }

  // Dates: 0 means "unknown" in this API, and a range must not be inverted.
  const rawBegin = readInteger(object, 'objectBeginDate') ?? 0;
  const rawEnd = readInteger(object, 'objectEndDate') ?? rawBegin;
  const known = [rawBegin, rawEnd].filter((value) => value !== 0);

  if (known.length === 0) {
    return skip('no_date');
  }

  const yearEarliest = Math.min(...known);
  const yearLatest = Math.max(...known);
  const year = rawBegin !== 0 ? rawBegin : yearLatest;

  const override = overrides.get(objectId);
  const apiLat = readNumber(object, 'latitude');
  const apiLon = readNumber(object, 'longitude');
  const hasApiPlace =
    apiLat !== null &&
    apiLon !== null &&
    apiLat >= -90 &&
    apiLat <= 90 &&
    apiLon >= -180 &&
    apiLon <= 180;

  const lat = hasApiPlace ? apiLat : (override?.lat ?? null);
  const lon = hasApiPlace ? apiLon : (override?.lon ?? null);

  // The record itself supplies no coordinates, so this skip is the common path
  // until an object is curated into met-places.json.
  if (lat === null || lon === null) {
    return skip('no_coordinates');
  }

  const placeDisplay =
    readText(object, 'city') ||
    readText(object, 'country') ||
    override?.label ||
    '';

  if (placeDisplay === '') {
    return skip('no_place');
  }

  const classification = readText(object, 'classification');
  const objectName = readText(object, 'objectName');
  const objectDate = readText(object, 'objectDate');
  const creditLine = readText(object, 'creditLine');

  const creator =
    readText(object, 'artistDisplayName') ||
    readText(object, 'culture') ||
    'Unidentified maker';

  const description =
    objectName !== ''
      ? objectName
      : classification !== ''
        ? classification
        : title;

  const explanationParts = [
    metricText(object, 'creditLine', 'Credit'),
    metricText(object, 'medium', 'Medium'),
  ].filter((part) => part !== '');

  const explanation =
    explanationParts.length > 0
      ? explanationParts.join(' ')
      : 'Held in the collection of The Metropolitan Museum of Art.';

  const dateReasoning =
    objectDate === ''
      ? 'Dated by the Metropolitan Museum of Art.'
      : `Dated by the Metropolitan Museum of Art ("${objectDate}").`;

  const media: ChallengeMedia = {
    url: imageUrl,
    sourceUrl: objectUrl,
    licenceCode: 'CC0-1.0',
    creator,
    displayCredit: [
      `${title}.`,
      `${creator}${objectDate === '' ? '' : `, ${objectDate}`}.`,
      `The Metropolitan Museum of Art${creditLine === '' ? '' : `, ${creditLine}`}.`,
      'Public domain (CC0 1.0).',
    ].join(' '),
  };

  const sources: readonly ChallengeSource[] = [
    { label: 'The Met collection record', url: objectUrl },
    {
      label: 'The Metropolitan Museum of Art Open Access policy',
      url: OPEN_ACCESS_POLICY_URL,
    },
  ];

  const challenge: Challenge = {
    id: `met-${objectId}`,
    title,
    description,
    year,
    yearEarliest,
    yearLatest,
    toleranceYears: DEFAULT_TOLERANCE_YEARS,
    lat,
    lon,
    placeDisplay,
    placePrecisionKm: DEFAULT_PRECISION_KM,
    explanation,
    dateReasoning,
    difficulty: DEFAULT_DIFFICULTY,
    category: classification === '' ? 'Unclassified' : classification,
    eraBucket: centuryLabel(year),
    media: [media],
    sources,
  };

  const validation = validateChallenge(challenge);

  if (!validation.valid) {
    return { ok: false, reason: 'invalid', errors: validation.errors };
  }

  return { ok: true, challenge };
}

// --- CLI -------------------------------------------------------------------

function parseCount(raw: string, fallback: number, label: string): number {
  if (raw.trim() === '') {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);

  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${label} must be a non-negative integer, got "${raw}"`);
  }

  return parsed;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let limit = DEFAULT_LIMIT;
  let offset = DEFAULT_OFFSET;
  let outPath = resolve(SCRIPT_DIR, 'data/met-challenges.json');
  let coordsPath = resolve(SCRIPT_DIR, 'data/met-places.json');
  const queries: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';
    const separator = argument.indexOf('=');
    const flag = separator === -1 ? argument : argument.slice(0, separator);
    const inline = separator === -1 ? undefined : argument.slice(separator + 1);

    const takeValue = (): string => {
      if (inline !== undefined) {
        return inline;
      }

      index += 1;
      return argv[index] ?? '';
    };

    switch (flag) {
      case '--query': {
        const value = takeValue().trim();

        if (value === '') {
          throw new Error('--query needs a search term');
        }

        queries.push(value);
        break;
      }

      case '--limit':
        limit = parseCount(takeValue(), DEFAULT_LIMIT, '--limit');
        break;

      case '--offset':
        offset = parseCount(takeValue(), DEFAULT_OFFSET, '--offset');
        break;

      case '--out':
        outPath = resolve(process.cwd(), takeValue());
        break;

      case '--coords':
        coordsPath = resolve(process.cwd(), takeValue());
        break;

      default:
        throw new Error(`unknown option "${argument}" (pass --help)`);
    }
  }

  return {
    queries: queries.length > 0 ? queries : [...DEFAULT_QUERIES],
    limit,
    offset,
    outPath,
    coordsPath,
  };
}

// --- run -------------------------------------------------------------------

async function writeCorpus(
  path: string,
  challenges: readonly Challenge[],
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });

  // No timestamp: a re-run against the same records must produce the same file,
  // so a diff only ever shows a real content change.
  const payload = {
    source: 'met-open-access',
    generator: 'scripts/import-met.ts',
    challenges,
  };

  await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function printReport(
  challenges: readonly Challenge[],
  skipped: Readonly<Record<string, number>>,
  outPath: string,
): void {
  console.log('\n--- report ---');
  console.log(`  requests: ${requestCount}`);
  console.log(`  imported: ${challenges.length}`);

  for (const [reason, count] of Object.entries(skipped).sort(
    (left, right) => right[1] - left[1],
  )) {
    console.log(`  skipped ${reason}: ${count}`);
  }

  console.log(`  corpus:   ${outPath}`);

  if (challenges.length === 0) {
    console.log(
      '\n  NOTE: nothing was imported. The Met object record does not publish' +
        '\n  coordinates, so every object needs an entry in met-places.json' +
        '\n  before it can become a challenge.',
    );
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return;
  }

  const options = parseArgs(argv);
  const overrides = await loadOverrides(options.coordsPath);

  console.log('Met Open Access importer');
  console.log(`  queries:  ${options.queries.join(' | ')}`);
  console.log(`  limit:    ${options.limit} (offset ${options.offset})`);
  console.log(`  places:   ${overrides.size} curated override(s)`);

  const skipped: Record<string, number> = {};
  const imported: Challenge[] = [];
  const seen = new Set<number>();

  for (const query of options.queries) {
    console.log(`\n[${query}]`);

    const ids = await searchIds(query, options.limit, options.offset);

    console.log(`  ${ids.length} object id(s)`);

    for (const objectId of ids) {
      if (seen.has(objectId)) {
        continue;
      }

      seen.add(objectId);

      const object = await fetchJson(`${API_BASE}/objects/${objectId}`);

      if (!isRecord(object)) {
        tally(skipped, 'unavailable');
        continue;
      }

      const outcome = mapObject(object, overrides);

      if (!outcome.ok) {
        tally(skipped, outcome.reason);
        console.log(`  SKIP met-${objectId} (${outcome.reason})`);

        for (const error of outcome.errors) {
          console.log(`       ${error}`);
        }

        continue;
      }

      imported.push(outcome.challenge);
      console.log(
        `  ADD  ${outcome.challenge.id}  ${outcome.challenge.title}  [${outcome.challenge.eraBucket}]  ${outcome.challenge.placeDisplay}`,
      );
    }
  }

  imported.sort((left, right) => left.id.localeCompare(right.id));

  await writeCorpus(options.outPath, imported);
  printReport(imported, skipped, options.outPath);
}

main().catch((error: unknown) => {
  console.error(`\nimport failed: ${describe(error)}`);
  process.exitCode = 1;
});
