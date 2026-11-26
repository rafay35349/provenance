/**
 * D1 seed generator.
 *
 * Reads a corpus written by `npm run import:met`, validates every record with
 * the same `validateChallenge` the importer and CI use, and emits literal SQL
 * for the `challenges` table. No network access, and no image downloading.
 *
 * The SQL is generated rather than parameterised because `wrangler d1 execute`
 * takes a file: the seed stays reviewable in a diff, and re-running the importer
 * and then the seed must produce a byte-identical result.
 *
 * Usage:
 *   npm run seed:d1                         write scripts/data/seed.sql
 *   npm run seed:d1 -- --apply              ...and load it into local D1
 *   npm run seed:d1 -- --remote             ...and load it into remote D1
 *   npm run seed:d1 -- --in a.json --out b.sql
 *
 * The table has to exist first. Apply the migration from apps/server with
 * `npx wrangler d1 migrations apply DB --local` (or `--remote`), otherwise every
 * INSERT fails with "no such table: challenges".
 */

import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateChallenge } from '@heg/content';
import type { Challenge } from '@heg/content';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_IN = resolve(SCRIPT_DIR, 'data/met-challenges.json');
const DEFAULT_OUT = resolve(SCRIPT_DIR, 'data/seed.sql');

const SERVER_DIR = resolve(SCRIPT_DIR, '../apps/server');
const WRANGLER_CLI = resolve(SCRIPT_DIR, '../node_modules/wrangler/bin/wrangler.js');
const WRANGLER_CONFIG = resolve(SERVER_DIR, 'wrangler.toml');

/** Stands in for the real id until `wrangler d1 create` issues one. */
const PLACEHOLDER_DATABASE_ID = '00000000-0000-0000-0000-000000000000';

/**
 * The column list, in the same order `toValues` writes its values.
 *
 * It mirrors `Challenge` field for field. Keep it in step with
 * `apps/server/migrations/0001_initial.sql`; a mismatch is a runtime SQL error,
 * not something the type system can see.
 */
const COLUMNS = [
  'id',
  'title',
  'description',
  'year',
  'yearEarliest',
  'yearLatest',
  'toleranceYears',
  'lat',
  'lon',
  'placeDisplay',
  'placePrecisionKm',
  'explanation',
  'dateReasoning',
  'difficulty',
  'category',
  'eraBucket',
  'media',
  'sources',
] as const;

const USAGE = `D1 seed generator

  npm run seed:d1                     write scripts/data/seed.sql
  npm run seed:d1 -- --apply          write it, then load it into local D1
  npm run seed:d1 -- --remote         write it, then load it into remote D1

Options:
  --in <path>    corpus to read   (default scripts/data/met-challenges.json)
  --out <path>   SQL file to write (default scripts/data/seed.sql)
  --apply        run \`wrangler d1 execute DB --local --file <out>\`
  --remote       run it against the remote database (needs the real database_id)
  --help         this text`;

interface Options {
  readonly inPath: string;
  readonly outPath: string;
  readonly apply: boolean;
  readonly remote: boolean;
}

interface Corpus {
  readonly source: string;
  readonly generator: string;
  readonly challenges: readonly Challenge[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function idOf(value: unknown): string {
  return isRecord(value) && typeof value['id'] === 'string' ? value['id'] : '';
}

/** Keeps a header comment on one line whatever the corpus says. */
function commentValue(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * A SQL text literal.
 *
 * Doubling the single quote is the only escape SQLite literals need. Newlines
 * and tabs are legal inside a literal and are left alone; every other C0 control
 * character, and DEL, is refused rather than written into a .sql file.
 */
function sqlText(value: string): string {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    throw new Error(
      `control character in text: ${JSON.stringify(value.slice(0, 40))}`,
    );
  }

  return `'${value.replace(/'/g, "''")}'`;
}

function sqlNumber(value: number, field: string): string {
  if (!Number.isFinite(value)) {
    throw new Error(`${field}: expected a finite number, got ${String(value)}`);
  }

  return String(value);
}

/** One row, in `COLUMNS` order. */
function toValues(challenge: Challenge): string {
  const values = [
    sqlText(challenge.id),
    sqlText(challenge.title),
    sqlText(challenge.description),
    sqlNumber(challenge.year, 'year'),
    sqlNumber(challenge.yearEarliest, 'yearEarliest'),
    sqlNumber(challenge.yearLatest, 'yearLatest'),
    sqlNumber(challenge.toleranceYears, 'toleranceYears'),
    sqlNumber(challenge.lat, 'lat'),
    sqlNumber(challenge.lon, 'lon'),
    sqlText(challenge.placeDisplay),
    sqlNumber(challenge.placePrecisionKm, 'placePrecisionKm'),
    sqlText(challenge.explanation),
    sqlText(challenge.dateReasoning),
    sqlNumber(challenge.difficulty, 'difficulty'),
    sqlText(challenge.category),
    sqlText(challenge.eraBucket),
    // JSON.stringify of validated objects: the validator already refused
    // anything that is not a plain object with the right fields.
    sqlText(JSON.stringify(challenge.media)),
    sqlText(JSON.stringify(challenge.sources)),
  ];

  return `(${values.join(', ')})`;
}

/**
 * The whole file: a deterministic header, then one INSERT per challenge.
 *
 * Sorted by id and free of timestamps, so an unchanged corpus produces an
 * identical file and a diff only ever shows a real content change.
 *
 * The file clears the table first. `INSERT OR REPLACE` alone only adds and
 * updates, so a corpus that loses a challenge (the merge drops them to buy
 * variety) would leave the dropped row behind for ever — the database must be
 * exactly the corpus, not the corpus plus history.
 */
function renderSql(corpus: Corpus): string {
  const lines = [
    '-- D1 seed for the challenges table.',
    `-- source:    ${commentValue(corpus.source)}`,
    `-- generated: ${commentValue(corpus.generator)} -> scripts/seed-d1.ts`,
    `-- records:   ${String(corpus.challenges.length)}`,
    '--',
    '-- Generated file, do not edit. Re-run `npm run seed:d1` after changing the',
    '-- corpus; the rows are ordered by id so the file is stable.',
    '',
    '-- The corpus is the whole truth: anything it no longer lists is gone.',
    'DELETE FROM challenges;',
    '',
  ];

  for (const challenge of corpus.challenges) {
    lines.push(`INSERT OR REPLACE INTO challenges (${COLUMNS.join(', ')})`);
    lines.push(`VALUES ${toValues(challenge)};`);
    lines.push('');
  }

  return lines.join('\n');
}

async function loadCorpus(path: string): Promise<Corpus> {
  const raw = await readFile(path, 'utf8');

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${path}: not valid JSON`);
  }

  const entries = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed['challenges'])
      ? parsed['challenges']
      : null;

  if (entries === null) {
    throw new Error(`${path}: expected { "challenges": [...] } or a bare array`);
  }

  // Every record is checked before anything is written: a bad corpus must not
  // reach the database, and it must report every problem in one run.
  const failures: string[] = [];

  entries.forEach((entry: unknown, index: number) => {
    const result = validateChallenge(entry);

    if (!result.valid) {
      const id = idOf(entry);
      failures.push(
        `  [${String(index)}] ${id === '' ? 'no id' : id}: ${result.errors.join('; ')}`,
      );
    }
  });

  if (failures.length > 0) {
    throw new Error(`corpus has invalid records:\n${failures.join('\n')}`);
  }

  // Validated above; this is the one place the values are trusted as Challenge.
  const sorted = [...entries].sort((left, right) =>
    idOf(left).localeCompare(idOf(right)),
  );
  const challenges = sorted as readonly Challenge[];

  // OR REPLACE would let a duplicate id silently win last-write.
  const seen = new Set<string>();

  for (const challenge of challenges) {
    if (seen.has(challenge.id)) {
      throw new Error(`duplicate id in the corpus: ${challenge.id}`);
    }

    seen.add(challenge.id);
  }

  const meta = isRecord(parsed) ? parsed : {};

  return {
    source: typeof meta['source'] === 'string' ? meta['source'] : 'unknown',
    generator:
      typeof meta['generator'] === 'string' ? meta['generator'] : 'unknown',
    challenges,
  };
}

function takeValue(queue: string[], option: string): string {
  const value = queue.shift();

  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${option} needs a value`);
  }

  return value;
}

function parseArgs(argv: readonly string[]): Options {
  const queue = [...argv];
  let inPath = DEFAULT_IN;
  let outPath = DEFAULT_OUT;
  let apply = false;
  let remote = false;

  while (queue.length > 0) {
    const argument = queue.shift();

    switch (argument) {
      case '--in':
        inPath = resolve(process.cwd(), takeValue(queue, '--in'));
        break;

      case '--out':
        outPath = resolve(process.cwd(), takeValue(queue, '--out'));
        break;

      case '--apply':
        apply = true;
        break;

      case '--remote':
        remote = true;
        break;

      default:
        throw new Error(`unknown option "${String(argument)}" (pass --help)`);
    }
  }

  return { inPath, outPath, apply, remote };
}

/** A remote seed against the placeholder would fail deep inside Wrangler. */
async function assertRealDatabaseId(): Promise<void> {
  const config = await readFile(WRANGLER_CONFIG, 'utf8');

  if (config.includes(PLACEHOLDER_DATABASE_ID)) {
    throw new Error(
      'apps/server/wrangler.toml still carries the placeholder database_id.\n' +
        '  Run `npx wrangler d1 create historical-exploration-game` in apps/server,\n' +
        '  paste the real id into the DB binding, then re-run with --remote.',
    );
  }
}

function runWrangler(sqlPath: string, local: boolean): void {
  const target = local ? '--local' : '--remote';
  const args = [
    WRANGLER_CLI,
    'd1',
    'execute',
    'DB',
    target,
    '--file',
    sqlPath,
  ];

  console.log(`\n> wrangler d1 execute DB ${target} --file ${sqlPath}`);

  const result = spawnSync(process.execPath, args, {
    cwd: SERVER_DIR,
    stdio: 'inherit',
  });

  if (result.error !== undefined) {
    throw new Error(`could not start wrangler: ${result.error.message}`);
  }

  if (result.status !== 0) {
    throw new Error(
      `wrangler d1 execute failed with exit code ${String(result.status)}`,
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
  const corpus = await loadCorpus(options.inPath);

  await mkdir(dirname(options.outPath), { recursive: true });
  await writeFile(options.outPath, renderSql(corpus), 'utf8');

  console.log('D1 seed');
  console.log(`  records: ${String(corpus.challenges.length)}`);
  console.log(`  sql:     ${options.outPath}`);

  if (options.remote) {
    await assertRealDatabaseId();
    runWrangler(options.outPath, false);
    return;
  }

  if (options.apply) {
    runWrangler(options.outPath, true);
  }
}

main().catch((error: unknown) => {
  console.error(
    `\nERROR: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
