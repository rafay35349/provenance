/**
 * Offline Rijksmuseum importer.
 *
 * Runs on a developer machine, never in a Worker. It walks public-domain
 * objects from the Rijksmuseum Data Services API, maps them onto the
 * @heg/content `Challenge` schema, validates each one, and writes a corpus.
 *
 * Three facts about the API shape everything below:
 *
 * 1. `/search/collection` is keyless and returns 100 Linked Art identifiers per
 *    page, with the next page URL in `next.id`. Object records are resolved
 *    separately, so a full scan costs one request per object.
 * 2. The API carries **no numeric coordinates**. An object's place is an inline
 *    reference under `produced_by.part[].took_place_at[]`, and that place
 *    entity has `defined_by: null` — only a name and `equivalent` links to
 *    Getty TGN and Wikidata. So the location is taken one hop further: the
 *    place's Wikidata Q-id supplies the P625 claim. An object whose place has
 *    no Wikidata link is skipped, because the location is the answer the player
 *    is guessing and we never invent one.
 * 3. `_profile=dc` is accepted on **object records only** (`400 Unsupported
 *    query parameter` on search). It is a flat Dublin Core document — title,
 *    creator, date, description, rights, IIIF image — which is far cheaper to
 *    parse than the full ~25 KB Linked Art record, and it also names the
 *    licence we must filter on.
 * 4. The museum publishes no English titles for these objects: every
 *    `identified_by` Name is tagged Dutch (Getty AAT 300388256), and the DC
 *    `title` is a bare string with no language at all. So titles prefer an
 *    English name whenever a record carries one, and otherwise fall back to
 *    `data/rijks-titles-en.json`, a hand-made translation keyed by id.
 * 5. The DC `description` is Dutch prose, and the schema wants an English
 *    `explanation` for every challenge. The record carries no translation, so
 *    each description goes through MyMemory (nl|en) and the machine output is
 *    kept in `data/rijks-descriptions-en.json` for a curating pass. Nothing
 *    reads that file yet: the corpus still gets its placeholder explanation.
 *
 * Usage:
 *   npm run import:rijks -- --target 50
 *   npm run import:rijks -- --type painting --target 20 --max-scan 200
 *
 * Options:
 *   --target <n>     challenges to import before stopping (default 50)
 *   --max-scan <n>   hard cap on objects inspected (default 500)
 *   --type <text>    extra `type=` search filter (e.g. painting, print)
 *   --out <path>     corpus file (default scripts/data/rijks-challenges.json)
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
  LicenceCode,
} from '@heg/content';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

const SEARCH_URL = 'https://data.rijksmuseum.nl/search/collection';
const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const USER_AGENT =
  'historical-exploration-game-importer/0.0.0 (offline content curation)';

/** Politeness delay between *every* HTTP request, including the search pages. */
const RATE_LIMIT_MS = 500;
const MAX_RETRIES = 2;

/** Wikidata accepts up to 50 ids per `wbgetentities` call. */
const WIKIDATA_BATCH = 50;

/** Wikidata's "earth" globe. Any other globe is not a place on our map. */
const EARTH_GLOBE = 'http://www.wikidata.org/entity/Q2';

/** Getty AAT terms used to pick the right field out of `identified_by`. */
const AAT_OBJECT_NUMBER = 'http://vocab.getty.edu/aat/300312355';
const AAT_TITLE = 'http://vocab.getty.edu/aat/300417200';

/**
 * Getty AAT language codes, as a record's `language` references spell them.
 *
 * Linked Art tags a name by pointing at a language entity rather than writing a
 * bare `nl`/`en`, so the code has to be resolved before any preference can be
 * applied to it.
 */
const AAT_LANGUAGE: Readonly<Record<string, string>> = {
  '300388277': 'en',
  '300388256': 'nl',
};

/**
 * Curated English titles, keyed by challenge id, next to the corpus.
 *
 * The only source of English titles this API can offer; an id missing from the
 * file keeps the title the museum gave it.
 */
const OVERRIDE_FILE = 'data/rijks-titles-en.json';

/**
 * Machine English for the museum's Dutch descriptions, keyed by challenge id.
 *
 * A review file, not shipped copy. It doubles as the cache: a line already in
 * it is never requested again, so a re-run costs no translation quota, and a
 * curator can fix a sentence without the importer overwriting it.
 */
const DESCRIPTION_FILE = 'data/rijks-descriptions-en.json';

const MYMEMORY_URL = 'https://api.mymemory.translated.net/get';

/**
 * MyMemory refuses a `q` longer than 500 bytes, and most of these descriptions
 * run past that, so they are split at sentence boundaries and rejoined.
 */
const TRANSLATION_CHUNK_CHARS = 450;

/** Rights statements that let us serve the plate. */
const PD_MARK = /creativecommons\.org\/publicdomain\/mark\/1\.0/;
const CC0_DEDICATION = /creativecommons\.org\/publicdomain\/zero\/1\.0/;

const DEFAULT_TARGET = 50;
const DEFAULT_MAX_SCAN = 500;

/**
 * How many objects to inspect per challenge asked for, when `--max-scan` is
 * not given.
 *
 * Roughly a quarter of the objects scanned survive the coordinate filter, so a
 * fixed 500 would quietly undershoot any target above ~120. Scaling with the
 * target keeps `--target 180` a one-number run.
 */
const SCAN_PER_TARGET = 12;
const DEFAULT_TOLERANCE_YEARS = 10;
const DEFAULT_DIFFICULTY: Difficulty = 3;

const MIN_PRECISION_KM = 5;
const MAX_PRECISION_KM = 200;
const KM_PER_DEGREE = 111;

/** Century buckets start at year 1, matching how the museum dates records. */
const MIN_YEAR = 900;
const MAX_YEAR = 2100;

const USAGE = `Rijksmuseum importer

  npm run import:rijks -- [options]

  --target <n>     challenges to import before stopping (default ${DEFAULT_TARGET})
  --max-scan <n>   hard cap on objects inspected (default ${SCAN_PER_TARGET}x target,
                   at least ${DEFAULT_MAX_SCAN})
  --type <text>    extra \`type=\` search filter (e.g. painting, print)
  --out <path>     corpus file (default scripts/data/rijks-challenges.json)`;

interface CliOptions {
  readonly target: number;
  readonly maxScan: number;
  readonly type: string;
  readonly outPath: string;
}

type Json = Record<string, unknown>;

type MapOutcome =
  | { readonly ok: true; readonly challenge: Challenge }
  | {
      readonly ok: false;
      readonly reason: string;
      /** Validation errors, empty for a skip that never reached the validator. */
      readonly errors: readonly string[];
    };

interface PlaceRef {
  readonly name: string;
  readonly wikidataId: string;
}

interface Coordinate {
  readonly lat: number;
  readonly lon: number;
  /** Wikidata's precision in degrees; a city is ~0.01. */
  readonly precision: number;
  readonly label: string;
}

interface DublinCore {
  readonly objectNumber: string;
  readonly title: string;
  /** Dutch prose, empty when the record has none. */
  readonly description: string;
  readonly creator: string;
  readonly date: string;
  readonly imageUrl: string;
  /** `null` when the rights statement is neither PD Mark nor CC0. */
  readonly licence: LicenceCode | null;
}

interface Candidate {
  readonly objectUrl: string;
  readonly record: Json;
  readonly dc: DublinCore;
  readonly place: PlaceRef;
}

// --- small helpers ---------------------------------------------------------

const sleep = (ms: number): Promise<void> =>
  new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function tally(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

/** Linked Art repeats plenty of whitespace, and DC descriptions embed newlines. */
function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** A single-valued field may still arrive as a one-item array. */
function asList(value: unknown): readonly unknown[] {
  if (Array.isArray(value)) {
    return value;
  }

  return value === undefined || value === null ? [] : [value];
}

function readText(source: Json, key: string): string {
  const value = source[key];
  return typeof value === 'string' ? normalize(value) : '';
}

function readNumber(source: Json, key: string): number | null {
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

/**
 * A reference's URI.
 *
 * Linked Art uses `id` on references inside a record and `@id` on plain
 * JSON-LD nodes such as the Dublin Core document.
 */
function readRefId(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }

  if (!isRecord(value)) {
    return '';
  }

  const id = value['id'] ?? value['@id'];
  return typeof id === 'string' ? id : '';
}

/**
 * An ISO-639-shaped key, as in `{ "en": "Haarlem", "nl": "Haarlem" }`.
 *
 * The test is deliberately narrow: Wikidata's `{ language, value }` pairs and
 * JSON-LD nodes are records too, and treating those as a language map would
 * hand back `"language"` itself as the text.
 */
const LANGUAGE_KEY = /^[a-z]{2,3}(-[a-z0-9]{1,8})?$/i;

function isLanguageMap(value: unknown): value is Record<string, string> {
  return (
    isRecord(value) &&
    Object.keys(value).length > 0 &&
    Object.entries(value).every(
      ([key, raw]) => LANGUAGE_KEY.test(key) && typeof raw === 'string',
    )
  );
}

/**
 * The language a Linked Art `language` reference names, as `en`/`nl`/…
 *
 * Records carry it either as an AAT pointer (`language: [{ id: …/300388256 }]`)
 * or inline (`@language: "nl"`). Anything unrecognised is reported as '' so a
 * caller's preference simply never matches it.
 */
function readLanguageCode(entry: Json): string {
  for (const reference of asList(entry['language'])) {
    const tail = readRefId(reference).split('/').pop() ?? '';

    if (AAT_LANGUAGE[tail] !== undefined) {
      return AAT_LANGUAGE[tail];
    }

    if (tail === 'en' || tail === 'nl') {
      return tail;
    }
  }

  const inline = entry['@language'];
  return typeof inline === 'string' ? inline.toLowerCase() : '';
}

/**
 * Reads a language-tagged value, preferring the given languages in order.
 *
 * Three shapes occur: the JSON-LD array
 * (`[{ "@language": "en", "@value": "print" }, …]`), a plain language-keyed
 * object (`{ "en": "Haarlem", "nl": "Haarlem" }`), and a bare string. All of
 * them fall back to the first value when no preferred language is present.
 */
function readLanguageTagged(
  value: unknown,
  preferred: readonly string[],
): string {
  const candidates: { language: string; text: string }[] = [];

  if (typeof value === 'string') {
    const text = normalize(value);

    if (text !== '') {
      candidates.push({ language: '', text });
    }
  } else if (isLanguageMap(value)) {
    for (const [language, raw] of Object.entries(value)) {
      const text = typeof raw === 'string' ? normalize(raw) : '';

      if (text !== '') {
        candidates.push({ language: language.toLowerCase(), text });
      }
    }
  } else {
    for (const entry of asList(value)) {
      if (!isRecord(entry)) {
        continue;
      }

      const raw = entry['@value'];
      const text = typeof raw === 'string' ? normalize(raw) : '';

      if (text !== '') {
        candidates.push({ language: readLanguageCode(entry), text });
      }
    }
  }

  for (const language of preferred) {
    const match = candidates.find((candidate) => candidate.language === language);

    if (match !== undefined) {
      return match.text;
    }
  }

  return candidates[0]?.text ?? '';
}

// --- HTTP ------------------------------------------------------------------

let lastRequestAt = 0;
let requestCount = 0;

/**
 * One paced request, with a bounded retry for throttling and 5xx.
 *
 * The politeness budget is per machine rather than per host: the museum,
 * Wikidata and the translation service are all somebody else's API.
 */
async function pacedRequest(url: string, accept: string): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const wait = RATE_LIMIT_MS - (Date.now() - lastRequestAt);

    if (wait > 0) {
      await sleep(wait);
    }

    lastRequestAt = Date.now();
    requestCount += 1;

    const response = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept },
    });

    const retryable = response.status === 429 || response.status >= 500;

    if (retryable && attempt < MAX_RETRIES) {
      await sleep(1_000 * (attempt + 1));
      continue;
    }

    return response;
  }
}

async function fetchJson(
  url: string,
  accept = 'application/ld+json',
): Promise<unknown> {
  try {
    const response = await pacedRequest(url, accept);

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

// --- search ----------------------------------------------------------------

function searchUrl(type: string): string {
  const params = new URLSearchParams({ imageAvailable: 'true' });

  if (type !== '') {
    params.set('type', type);
  }

  return `${SEARCH_URL}?${params.toString()}`;
}

function readOrderedItemIds(page: unknown): readonly string[] {
  if (!isRecord(page)) {
    return [];
  }

  return asList(page['orderedItems'])
    .map(readRefId)
    .filter((id) => id !== '');
}

function readNextPageUrl(page: unknown): string | null {
  if (!isRecord(page)) {
    return null;
  }

  const next = readRefId(page['next']);
  return next === '' ? null : next;
}

// --- object extraction -----------------------------------------------------

function readObjectNumber(record: Json): string {
  for (const entry of asList(record['identified_by'])) {
    if (!isRecord(entry) || readText(entry, 'type') !== 'Identifier') {
      continue;
    }

    const classes = asList(entry['classified_as']).map(readRefId);

    if (!classes.includes(AAT_OBJECT_NUMBER)) {
      continue;
    }

    const content = readText(entry, 'content');

    if (content !== '') {
      return content;
    }
  }

  return '';
}

/**
 * The object's name, preferring English, then a title-classified name.
 *
 * Order of preference: an English title-typed name, an English name, a
 * title-typed name in any language, then the first name on the record. In
 * practice these records only carry Dutch names, so the last two rules do the
 * work here and the English rules exist for the records that do tag one.
 */
function readTitle(record: Json): string {
  const names = asList(record['identified_by'])
    .filter(isRecord)
    .filter((entry) => readText(entry, 'type') === 'Name')
    .map((entry) => ({
      text: readText(entry, 'content'),
      language: readLanguageCode(entry),
      isTitle: asList(entry['classified_as']).map(readRefId).includes(AAT_TITLE),
    }))
    .filter((name) => name.text !== '');

  return (
    names.find((name) => name.language === 'en' && name.isTitle)?.text ??
    names.find((name) => name.language === 'en')?.text ??
    names.find((name) => name.isTitle)?.text ??
    names[0]?.text ??
    ''
  );
}

function readCategory(record: Json): string {
  for (const entry of asList(record['classified_as'])) {
    if (!isRecord(entry)) {
      continue;
    }

    const label = readLanguageTagged(entry['notation'], ['en']);

    if (label !== '') {
      return label;
    }
  }

  return 'Unclassified';
}

/**
 * The place the object was made at, which is the location a topographical
 * work depicts often enough to be the game's answer.
 */
function readPlace(record: Json): PlaceRef | null {
  const produced = record['produced_by'];

  if (!isRecord(produced)) {
    return null;
  }

  for (const part of asList(produced['part'])) {
    if (!isRecord(part)) {
      continue;
    }

    for (const place of asList(part['took_place_at'])) {
      if (!isRecord(place)) {
        continue;
      }

      const name = readLanguageTagged(place['notation'], ['en', 'nl']);
      const wikidataId =
        asList(place['equivalent'])
          .map(readRefId)
          .map((id) => /wikidata\.org\/entity\/(Q\d+)$/.exec(id)?.[1] ?? '')
          .find((id) => id !== '') ?? '';

      return { name, wikidataId };
    }
  }

  return null;
}

function readDublinCore(raw: unknown): DublinCore | null {
  if (!isRecord(raw)) {
    return null;
  }

  const rights = readRefId(raw['rights']);
  const licence: LicenceCode | null = PD_MARK.test(rights)
    ? 'PD'
    : CC0_DEDICATION.test(rights)
      ? 'CC0-1.0'
      : null;

  const imageUrl =
    asList(raw['relation'])
      .map(readRefId)
      .find((id) => id !== '') ?? '';

  const creatorRaw = raw['creator'];
  const creator =
    typeof creatorRaw === 'string'
      ? normalize(creatorRaw)
      : isRecord(creatorRaw)
        ? readText(creatorRaw, 'title')
        : '';

  return {
    objectNumber: readText(raw, 'identifier'),
    title: readText(raw, 'title'),
    description: readText(raw, 'description'),
    creator,
    date: readText(raw, 'date'),
    imageUrl,
    licence,
  };
}

// --- coordinates via Wikidata ----------------------------------------------

function readCoordinate(entity: unknown): Coordinate | null {
  if (!isRecord(entity)) {
    return null;
  }

  const claims = entity['claims'];

  if (!isRecord(claims)) {
    return null;
  }

  const statements = asList(claims['P625']).filter(isRecord);
  const statement =
    statements.find((entry) => entry['rank'] === 'preferred') ??
    statements[0];

  if (statement === undefined) {
    return null;
  }

  const snak = statement['mainsnak'];

  if (!isRecord(snak)) {
    return null;
  }

  const datavalue = snak['datavalue'];

  if (!isRecord(datavalue)) {
    return null;
  }

  const value = datavalue['value'];

  if (!isRecord(value)) {
    return null;
  }

  const globe = typeof value['globe'] === 'string' ? value['globe'] : '';

  // A coordinate off Earth cannot be drawn on the player's map.
  if (globe !== '' && globe !== EARTH_GLOBE) {
    return null;
  }

  const lat = readNumber(value, 'latitude');
  const lon = readNumber(value, 'longitude');

  if (lat === null || lon === null) {
    return null;
  }

  const precision = readNumber(value, 'precision') ?? 0.01;
  const labels = entity['labels'];
  // Wikidata labels are `{ "en": { language: "en", value: "Cairo" } }`, not the
  // JSON-LD `@value` shape, so the English one is read field by field.
  const englishLabel = isRecord(labels) ? labels['en'] : undefined;
  const label =
    isRecord(englishLabel) && typeof englishLabel['value'] === 'string'
      ? normalize(englishLabel['value'])
      : '';

  return { lat, lon, precision, label };
}

/** Fills the cache for every id it has not resolved yet, 50 at a time. */
async function resolveCoordinates(
  ids: readonly string[],
  cache: Map<string, Coordinate | null>,
): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => !cache.has(id));

  for (let index = 0; index < missing.length; index += WIKIDATA_BATCH) {
    const batch = missing.slice(index, index + WIKIDATA_BATCH);
    const params = new URLSearchParams({
      action: 'wbgetentities',
      ids: batch.join('|'),
      props: 'claims|labels',
      languages: 'en|nl',
      format: 'json',
    });

    const body = await fetchJson(`${WIKIDATA_API}?${params.toString()}`);
    const entities =
      isRecord(body) && isRecord(body['entities']) ? body['entities'] : {};

    for (const id of batch) {
      // Cached as null: a place with no usable claim must not be retried.
      cache.set(id, readCoordinate(entities[id]));
    }
  }
}

// --- machine translation (review only) -------------------------------------

/** Counters and state for one run's translation pass. */
interface TranslationRun {
  readonly path: string;
  readonly cache: Map<string, string>;
  /** Set when the service refuses a request: no further calls are attempted. */
  failed: boolean;
  /** Requests actually sent, i.e. the quota this run spent. */
  requests: number;
  /** Descriptions whose machine text was written during this run. */
  added: number;
}

async function loadTranslations(path: string): Promise<Map<string, string>> {
  const translations = new Map<string, string>();

  let raw: string;

  try {
    raw = await readFile(path, 'utf8');
  } catch {
    return translations;
  }

  const parsed: unknown = JSON.parse(raw);
  const entries = isRecord(parsed) ? parsed['translations'] : undefined;

  if (!isRecord(entries)) {
    return translations;
  }

  for (const [id, value] of Object.entries(entries)) {
    const text = typeof value === 'string' ? normalize(value) : '';

    if (text !== '') {
      translations.set(id, text);
    }
  }

  return translations;
}

async function saveTranslations(
  path: string,
  translations: ReadonlyMap<string, string>,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });

  // Sorted, and written after every success, so an interrupted run keeps what
  // it paid for and a re-run produces the same file in the same order.
  const payload = {
    source: 'mymemory (nl|en)',
    generator: 'scripts/import-rijks.ts',
    note: 'Machine output for review; the corpus keeps its placeholder explanation.',
    translations: Object.fromEntries(
      [...translations.entries()].sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    ),
  };

  await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

/**
 * Splits Dutch prose into pieces the service will accept.
 *
 * Cuts on a full stop or semicolon where one falls late enough to keep the
 * chunk useful, and on a word boundary otherwise, so no sentence is halved
 * mid-word.
 */
function chunkText(text: string, limit: number): readonly string[] {
  const chunks: string[] = [];
  let rest = text;

  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const sentence = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('; '),
    );
    const space = window.lastIndexOf(' ');
    const cut =
      sentence > limit / 2 ? sentence + 1 : space > 0 ? space + 1 : limit;

    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }

  if (rest !== '') {
    chunks.push(rest);
  }

  return chunks;
}

/** One chunk through MyMemory; '' means the service did not answer usefully. */
async function translateChunk(chunk: string): Promise<string> {
  const params = new URLSearchParams({ q: chunk, langpair: 'nl|en' });
  const body = await fetchJson(`${MYMEMORY_URL}?${params.toString()}`, 'application/json');

  if (!isRecord(body)) {
    return '';
  }

  const data = body['responseData'];
  const translated =
    isRecord(data) && typeof data['translatedText'] === 'string'
      ? normalize(data['translatedText'])
      : '';

  // The service answers 200 with a `responseStatus` of its own, and puts its
  // quota and length complaints in `responseDetails` instead of a status code.
  const status = readNumber(body, 'responseStatus');

  if (status !== null && status !== 200) {
    console.warn(`  translation refused (${status}): ${readText(body, 'responseDetails')}`);
    return '';
  }

  return translated === chunk ? '' : translated;
}

/**
 * Fills the review file for one challenge.
 *
 * Quota is the constraint, not patience: the first refusal stops the pass and
 * leaves everything already paid for on disk. The corpus is untouched either
 * way — the explanation stays the placeholder until a human has read the file.
 */
async function translateDescription(
  run: TranslationRun,
  id: string,
  dutch: string,
): Promise<void> {
  const text = normalize(dutch);

  if (text === '' || run.cache.has(id) || run.failed) {
    return;
  }

  const parts: string[] = [];

  for (const chunk of chunkText(text, TRANSLATION_CHUNK_CHARS)) {
    run.requests += 1;

    const translated = await translateChunk(chunk);

    if (translated === '') {
      run.failed = true;
      return;
    }

    parts.push(translated);
  }

  const english = normalize(parts.join(' '));

  if (english === '') {
    return;
  }

  run.cache.set(id, english);
  run.added += 1;
  await saveTranslations(run.path, run.cache);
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

function centuryLabel(year: number): string {
  const magnitude = Math.abs(year);
  const century = Math.floor((magnitude - 1) / 100) + 1;
  const era = year < 0 ? ' BCE' : '';

  return `${century}${ordinalSuffix(century)} century${era}`;
}

/**
 * The museum's own date string as a year range.
 *
 * The API writes `1620`, `1863 - 1900` and `ca. 1650`; anything without a
 * four-figure year (a bare `17th century`) is refused rather than guessed.
 */
function parseDateRange(
  raw: string,
): { readonly earliest: number; readonly latest: number } | null {
  const matches = raw.match(/\d{3,4}/g);

  if (matches === null) {
    return null;
  }

  const years = matches
    .map((value) => Number.parseInt(value, 10))
    .filter((year) => Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR);

  if (years.length === 0) {
    return null;
  }

  return { earliest: Math.min(...years), latest: Math.max(...years) };
}

/**
 * Asks IIIF for a bounded plate.
 *
 * `/full/max/` returns the archival scan; 1600 px is what the image pipeline
 * downscales to anyway, so the download should not start at full size. The size
 * is written as `!1600,1600` (best fit, never upscales) rather than `1600,`:
 * IIIF v3 answers 400 when an exact width is larger than the source, and the
 * collection holds plenty of plates narrower than 1600 px.
 */
function imageForPipeline(url: string): string {
  return url.replace(/\/full\/(max|\d+,|!\d+,\d+)\//, '/full/!1600,1600/');
}

function placePrecisionKm(precision: number): number {
  const radius = Math.round(precision * KM_PER_DEGREE);

  return Math.min(Math.max(radius, MIN_PRECISION_KM), MAX_PRECISION_KM);
}

function mapChallenge(
  candidate: Candidate,
  coordinate: Coordinate,
): MapOutcome {
  const skip = (reason: string): MapOutcome => ({
    ok: false,
    reason,
    errors: [],
  });

  const pid = candidate.objectUrl.split('/').pop() ?? '';

  if (pid === '') {
    return skip('no_object_id');
  }

  const dates = parseDateRange(candidate.dc.date);

  if (dates === null) {
    return skip('no_date');
  }

  // The record's language-tagged names outrank the DC title, which is a bare
  // Dutch string with no language at all.
  const title = readTitle(candidate.record) || candidate.dc.title;

  if (title === '') {
    return skip('no_title');
  }

  // The museum's own place notation is often Dutch-only ("Caïro (stad)",
  // "Neurenberg"); Wikidata's English label for the same entity is the better
  // display name, and the notation is the fallback when Wikidata has none.
  const placeDisplay = coordinate.label || candidate.place.name;

  if (placeDisplay === '') {
    return skip('no_place');
  }

  const licence = candidate.dc.licence;

  if (licence === null) {
    return skip('not_public_domain');
  }

  const objectNumber = candidate.dc.objectNumber || readObjectNumber(candidate.record);
  const collectionUrl =
    objectNumber === ''
      ? candidate.objectUrl
      : `https://www.rijksmuseum.nl/en/collection/${encodeURIComponent(objectNumber)}`;

  const creator = candidate.dc.creator || 'Unidentified maker';
  const category = readCategory(candidate.record);
  const dateReasoning = `Dated by the Rijksmuseum ("${candidate.dc.date}").`;

  // Placeholder copy for Phase 8 to curate: the validator needs both fields
  // non-empty, and inventing a reading of the image would be a lie.
  const explanation = 'Held in the Rijksmuseum collection, Amsterdam.';
  const description =
    category === 'Unclassified'
      ? 'An object from the Rijksmuseum collection.'
      : `A ${category} from the Rijksmuseum collection.`;

  const licenceText = licence === 'PD' ? 'Public domain.' : 'CC0 1.0.';

  const media: ChallengeMedia = {
    url: imageForPipeline(candidate.dc.imageUrl),
    sourceUrl: collectionUrl,
    licenceCode: licence,
    creator,
    displayCredit: [
      `${title}.`,
      `${creator}${candidate.dc.date === '' ? '' : `, ${candidate.dc.date}`}.`,
      'Rijksmuseum, Amsterdam.',
      licenceText,
    ].join(' '),
  };

  const sources: readonly ChallengeSource[] = [
    { label: 'Rijksmuseum collection record', url: collectionUrl },
    {
      label: `Wikidata ${candidate.place.wikidataId}`,
      url: `https://www.wikidata.org/wiki/${candidate.place.wikidataId}`,
    },
  ];

  const challenge: Challenge = {
    id: `rijks-${pid}`,
    title,
    description,
    year: dates.earliest,
    yearEarliest: dates.earliest,
    yearLatest: dates.latest,
    toleranceYears: DEFAULT_TOLERANCE_YEARS,
    lat: coordinate.lat,
    lon: coordinate.lon,
    placeDisplay,
    placePrecisionKm: placePrecisionKm(coordinate.precision),
    explanation,
    dateReasoning,
    difficulty: DEFAULT_DIFFICULTY,
    category,
    eraBucket: centuryLabel(dates.earliest),
    media: [media],
    sources,
  };

  const validation = validateChallenge(challenge);

  if (!validation.valid) {
    return { ok: false, reason: 'invalid', errors: validation.errors };
  }

  return { ok: true, challenge };
}

// --- curated titles --------------------------------------------------------

/**
 * Swaps in an English title, including where it leads the credit line: the two
 * are the same sentence, so they must not drift apart.
 */
function withEnglishTitle(challenge: Challenge, title: string): Challenge {
  const [media, ...rest] = challenge.media;

  if (media === undefined) {
    return { ...challenge, title };
  }

  const prefix = `${challenge.title}.`;
  const displayCredit = media.displayCredit.startsWith(prefix)
    ? `${title}.${media.displayCredit.slice(prefix.length)}`
    : media.displayCredit;

  return {
    ...challenge,
    title,
    media: [{ ...media, displayCredit }, ...rest],
  };
}

/** Reads the curated title file; a missing file simply means no overrides. */
async function loadTitleOverrides(
  path: string,
): Promise<ReadonlyMap<string, string>> {
  const overrides = new Map<string, string>();

  let raw: string;

  try {
    raw = await readFile(path, 'utf8');
  } catch {
    return overrides;
  }

  const parsed: unknown = JSON.parse(raw);
  const titles = isRecord(parsed) ? parsed['titles'] : undefined;

  if (!isRecord(titles)) {
    return overrides;
  }

  for (const [id, value] of Object.entries(titles)) {
    const text = typeof value === 'string' ? normalize(value) : '';

    if (text !== '') {
      overrides.set(id, text);
    }
  }

  return overrides;
}

// --- CLI -------------------------------------------------------------------

function parseCount(raw: string, fallback: number, label: string): number {
  if (raw.trim() === '') {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer, got "${raw}"`);
  }

  return parsed;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let target = DEFAULT_TARGET;
  let maxScan: number | null = null;
  let type = '';
  let outPath = resolve(SCRIPT_DIR, 'data/rijks-challenges.json');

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
      case '--target':
        target = parseCount(takeValue(), DEFAULT_TARGET, '--target');
        break;

      case '--max-scan':
        maxScan = parseCount(takeValue(), DEFAULT_MAX_SCAN, '--max-scan');
        break;

      case '--type':
        type = takeValue().trim();
        break;

      case '--out':
        outPath = resolve(process.cwd(), takeValue());
        break;

      default:
        throw new Error(`unknown option "${argument}" (pass --help)`);
    }
  }

  // A scan cap below the target's needs would stop the run mid-way and write a
  // short corpus that looks like a data shortage rather than a budget choice.
  const scanCap =
    maxScan ?? Math.max(DEFAULT_MAX_SCAN, target * SCAN_PER_TARGET);

  return { target, maxScan: scanCap, type, outPath };
}

// --- run -------------------------------------------------------------------

async function writeCorpus(
  path: string,
  challenges: readonly Challenge[],
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });

  // No timestamp: a re-run over the same records must produce the same file,
  // so a diff only ever shows a real content change.
  const payload = {
    source: 'rijksmuseum-data-services',
    generator: 'scripts/import-rijks.ts',
    coordinateSource: 'Wikidata P625 via each place entity',
    challenges,
  };

  await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function printReport(
  challenges: readonly Challenge[],
  skipped: Readonly<Record<string, number>>,
  options: CliOptions,
): void {
  console.log('\n--- report ---');
  console.log(`  requests:  ${requestCount}`);
  console.log(`  imported:  ${challenges.length} / target ${options.target}`);

  for (const [reason, count] of Object.entries(skipped).sort(
    (left, right) => right[1] - left[1],
  )) {
    console.log(`  skipped ${reason}: ${count}`);
  }

  console.log(`  corpus:    ${options.outPath}`);

  if (challenges.length < options.target) {
    console.log(
      `\n  NOTE: stopped below target. Only objects whose place links a Wikidata` +
        `\n  entity can be placed on the map, so raise --max-scan or add a type filter.`,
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

  console.log('Rijksmuseum importer');
  console.log(`  target:   ${options.target}`);
  console.log(`  max scan: ${options.maxScan}`);
  console.log(`  type:     ${options.type === '' ? '(any)' : options.type}`);

  const skipped: Record<string, number> = {};
  const challenges: Challenge[] = [];
  const cache = new Map<string, Coordinate | null>();
  const seen = new Set<string>();
  const overrides = await loadTitleOverrides(resolve(SCRIPT_DIR, OVERRIDE_FILE));
  const translations: TranslationRun = {
    path: resolve(SCRIPT_DIR, DESCRIPTION_FILE),
    cache: await loadTranslations(resolve(SCRIPT_DIR, DESCRIPTION_FILE)),
    failed: false,
    requests: 0,
    added: 0,
  };

  let scanned = 0;
  let pageUrl: string | null = searchUrl(options.type);
  let page = 0;

  while (
    pageUrl !== null &&
    challenges.length < options.target &&
    scanned < options.maxScan
  ) {
    page += 1;

    const body = await fetchJson(pageUrl);
    const ids = readOrderedItemIds(body);

    if (ids.length === 0) {
      console.log(`\n[page ${page}] no identifiers returned; stopping`);
      break;
    }

    console.log(`\n[page ${page}] ${ids.length} identifiers`);
    const candidates: Candidate[] = [];

    for (const objectUrl of ids) {
      if (challenges.length >= options.target || scanned >= options.maxScan) {
        break;
      }

      if (seen.has(objectUrl)) {
        continue;
      }

      seen.add(objectUrl);
      scanned += 1;

      // Dublin Core first: it is ~1 KB against the full record's ~25 KB, and it
      // settles the licence and the image before the expensive request.
      const dc = readDublinCore(await fetchJson(`${objectUrl}?_profile=dc`));

      if (dc === null) {
        tally(skipped, 'unavailable');
        continue;
      }

      if (dc.licence === null) {
        tally(skipped, 'not_public_domain');
        continue;
      }

      if (dc.imageUrl === '') {
        tally(skipped, 'no_image');
        continue;
      }

      const record = await fetchJson(objectUrl);

      if (!isRecord(record)) {
        tally(skipped, 'unavailable');
        continue;
      }

      const place = readPlace(record);

      if (place === null || place.wikidataId === '') {
        tally(skipped, 'no_coordinates');
        continue;
      }

      candidates.push({ objectUrl, record, dc, place });
    }

    await resolveCoordinates(
      candidates.map((candidate) => candidate.place.wikidataId),
      cache,
    );

    for (const candidate of candidates) {
      if (challenges.length >= options.target) {
        break;
      }

      const coordinate = cache.get(candidate.place.wikidataId) ?? null;

      if (coordinate === null) {
        tally(skipped, 'no_coordinates');
        continue;
      }

      // The category reader needs the DC document for its fallback label.
      const outcome = mapChallenge(candidate, coordinate);

      if (!outcome.ok) {
        tally(skipped, outcome.reason);
        console.log(`  SKIP ${candidate.objectUrl} (${outcome.reason})`);

        for (const error of outcome.errors) {
          console.log(`       ${error}`);
        }

        continue;
      }

      const englishTitle = overrides.get(outcome.challenge.id);
      const challenge =
        englishTitle === undefined
          ? outcome.challenge
          : withEnglishTitle(outcome.challenge, englishTitle);

      challenges.push(challenge);

      // The Dutch description is the only source for an English explanation.
      // It is translated beside the import rather than afterwards, so one run
      // covers both and the review file is complete when the corpus is.
      await translateDescription(
        translations,
        challenge.id,
        candidate.dc.description,
      );
      console.log(
        `  ADD  ${challenge.id}  ${challenge.title}  [${challenge.eraBucket}]  ${challenge.placeDisplay}`,
      );
    }

    pageUrl = readNextPageUrl(body);
  }

  challenges.sort((left, right) => left.id.localeCompare(right.id));

  if (overrides.size > 0) {
    const imported = new Set(challenges.map((challenge) => challenge.id));
    const applied = [...overrides.keys()].filter((id) => imported.has(id));
    const unused = [...overrides.keys()].filter((id) => !imported.has(id));

    console.log(
      `\n  titles:    ${applied.length} English override(s) applied, ${unused.length} unused`,
    );

    for (const id of unused) {
      console.log(`  UNUSED override ${id} (object not in this run)`);
    }
  }

  await writeCorpus(options.outPath, challenges);

  if (translations.requests > 0 || translations.cache.size > 0) {
    console.log(
      `\n  descriptions: ${translations.cache.size} on file, ${translations.added} new,` +
        ` ${translations.requests} request(s)${translations.failed ? ' — stopped early, service refused' : ''}`,
    );
    console.log(`  review file:  ${translations.path}`);
  }

  printReport(challenges, skipped, options);
}

main().catch((error: unknown) => {
  console.error(`\nimport failed: ${describe(error)}`);
  process.exitCode = 1;
});
