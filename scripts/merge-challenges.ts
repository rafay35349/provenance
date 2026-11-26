/**
 * Merge the imported corpora into the one the game is seeded from.
 *
 * The importers are allowed to be greedy: they take whatever object passes
 * their coordinate and licence filters, which clusters (Haarlem alone supplies
 * 14 of the first 50 Rijksmuseum rounds, because the museum holds a print
 * series of the counts of Holland). A round that repeats a place teaches the
 * player nothing the second time, so this script is where variety is bought:
 * rarest place first, at most N rounds per place, and N only rises when the
 * target cannot otherwise be met.
 *
 * Usage:
 *   npm run merge:challenges
 *   npm run merge:challenges -- --target 150 --cap 2
 *   npm run merge:challenges -- --in scripts/data/rijks-challenges.json --out /tmp/x.json
 *
 * Options:
 *   --in <path>      corpus to read; repeatable (default: every importer corpus
 *                    that exists in scripts/data)
 *   --out <path>     merged corpus (default scripts/data/final-challenges.json)
 *   --target <n>     challenges wanted (default 120)
 *   --cap <n>        starting rounds allowed per place (default 3)
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateChallenge } from '@heg/content';
import type { Challenge } from '@heg/content';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(SCRIPT_DIR, 'data');

/** Importers are added here; a missing file is skipped, not an error. */
const CANDIDATE_INPUTS = ['rijks-challenges.json', 'aic-challenges.json'] as const;
const DEFAULT_OUT = 'final-challenges.json';

const DEFAULT_TARGET = 120;
const DEFAULT_CAP = 3;

const USAGE = `Merge importer corpora

  npm run merge:challenges -- [options]

  --in <path>     corpus to read, repeatable (default: every importer corpus
                  present in scripts/data)
  --out <path>    merged corpus (default scripts/data/${DEFAULT_OUT})
  --target <n>    challenges wanted (default ${DEFAULT_TARGET})
  --cap <n>       starting rounds allowed per place (default ${DEFAULT_CAP})`;

interface Options {
  readonly inputs: readonly string[];
  readonly outPath: string;
  readonly target: number;
  readonly startCap: number;
}

interface PlaceGroup {
  /** Lower-cased, whitespace-collapsed place name: the grouping key. */
  readonly key: string;
  readonly display: string;
  readonly challenges: readonly Challenge[];
}

interface Corpus {
  readonly path: string;
  readonly challenges: readonly Challenge[];
  readonly payload: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Place names differ only in spacing and case across sources. */
function placeKey(place: string): string {
  return place.replace(/\s+/g, ' ').trim().toLowerCase();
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

  const failures: string[] = [];

  entries.forEach((entry: unknown, index: number) => {
    const result = validateChallenge(entry);

    if (!result.valid) {
      const id = isRecord(entry) && typeof entry['id'] === 'string' ? entry['id'] : 'no id';

      failures.push(`  [${index}] ${id}: ${result.errors.join('; ')}`);
    }
  });

  if (failures.length > 0) {
    throw new Error(`${path} has invalid records:\n${failures.join('\n')}`);
  }

  return { path, challenges: entries as readonly Challenge[], payload: parsed };
}

/**
 * Groups by place, rarest group first.
 *
 * Within a group the challenges are ordered by id, so the same corpora always
 * merge to the same file: a re-run shows a diff only for a real change.
 */
function groupByPlace(challenges: readonly Challenge[]): readonly PlaceGroup[] {
  const groups = new Map<string, Challenge[]>();

  for (const challenge of challenges) {
    const key = placeKey(challenge.placeDisplay);
    const bucket = groups.get(key);

    if (bucket === undefined) {
      groups.set(key, [challenge]);
    } else {
      bucket.push(challenge);
    }
  }

  return [...groups.entries()]
    .map(([key, bucket]) => ({
      key,
      display: bucket[0]?.placeDisplay ?? key,
      challenges: [...bucket].sort((left, right) => left.id.localeCompare(right.id)),
    }))
    .sort((left, right) => {
      const byCount = left.challenges.length - right.challenges.length;
      return byCount === 0 ? left.key.localeCompare(right.key) : byCount;
    });
}

/**
 * Fills the target rarest-place-first, raising the per-place cap only when the
 * current one cannot reach it.
 *
 * The cap applies to *the corpus*, not to one pass: every pass tops each group
 * up to the new cap, so nothing is ever added twice.
 */
function selectBalanced(
  groups: readonly PlaceGroup[],
  target: number,
  startCap: number,
): { readonly chosen: readonly Challenge[]; readonly cap: number } {
  const chosen: Challenge[] = [];
  const taken = new Set<string>();
  const largestGroup = groups.reduce(
    (largest, group) => Math.max(largest, group.challenges.length),
    0,
  );

  if (groups.length === 0) {
    return { chosen, cap: startCap };
  }

  let cap = Math.max(1, startCap);

  for (;;) {
    for (const group of groups) {
      if (chosen.length >= target) {
        break;
      }

      const alreadyTaken = group.challenges.filter((challenge) => taken.has(challenge.id)).length;
      let room = Math.min(cap, group.challenges.length) - alreadyTaken;

      if (room <= 0) {
        continue;
      }

      for (const challenge of group.challenges) {
        if (room <= 0 || chosen.length >= target) {
          break;
        }

        if (taken.has(challenge.id)) {
          continue;
        }

        taken.add(challenge.id);
        chosen.push(challenge);
        room -= 1;
      }
    }

    if (chosen.length >= target || cap >= largestGroup) {
      return { chosen, cap };
    }

    cap += 1;
  }
}

function takeValue(queue: string[], option: string): string {
  const value = queue.shift();

  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${option} needs a value`);
  }

  return value;
}

function parseCount(value: string, option: string): number {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${option} expects a positive integer, got "${value}"`);
  }

  return parsed;
}

async function parseArgs(argv: readonly string[]): Promise<Options> {
  const queue = [...argv];
  const inputs: string[] = [];
  let outPath = resolve(DATA_DIR, DEFAULT_OUT);
  let target = DEFAULT_TARGET;
  let startCap = DEFAULT_CAP;

  while (queue.length > 0) {
    const argument = queue.shift();

    switch (argument) {
      case '--in':
        inputs.push(resolve(process.cwd(), takeValue(queue, '--in')));
        break;

      case '--out':
        outPath = resolve(process.cwd(), takeValue(queue, '--out'));
        break;

      case '--target':
        target = parseCount(takeValue(queue, '--target'), '--target');
        break;

      case '--cap':
        startCap = parseCount(takeValue(queue, '--cap'), '--cap');
        break;

      default:
        throw new Error(`unknown option "${String(argument)}" (pass --help)`);
    }
  }

  if (inputs.length > 0) {
    return { inputs, outPath, target, startCap };
  }

  // Default: every importer corpus that is actually present, so a source that
  // has not been run yet is simply not part of the merge.
  const present: string[] = [];

  for (const name of CANDIDATE_INPUTS) {
    const path = resolve(DATA_DIR, name);

    try {
      await readFile(path, 'utf8');
      present.push(path);
    } catch {
      // Not imported yet.
    }
  }

  return { inputs: present, outPath, target, startCap };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return;
  }

  const options = await parseArgs(argv);

  if (options.inputs.length === 0) {
    throw new Error(
      `no corpora to merge: expected one of ${CANDIDATE_INPUTS.map((name) => `scripts/data/${name}`).join(', ')}`,
    );
  }

  console.log('Merge corpora');
  console.log(`  target: ${String(options.target)} challenges, cap ${String(options.startCap)} per place`);

  const corpora: Corpus[] = [];

  for (const path of options.inputs) {
    const corpus = await loadCorpus(path);
    corpora.push(corpus);
    console.log(`  in:     ${path} (${String(corpus.challenges.length)} challenges)`);
  }

  // A challenge id is the media key, so the same object arriving from two
  // sources would be the same plate: keep the first.
  const byId = new Map<string, Challenge>();

  for (const corpus of corpora) {
    for (const challenge of corpus.challenges) {
      if (!byId.has(challenge.id)) {
        byId.set(challenge.id, challenge);
      }
    }
  }

  const all = [...byId.values()];
  const groups = groupByPlace(all);
  const { chosen, cap } = selectBalanced(groups, options.target, options.startCap);
  const sorted = [...chosen].sort((left, right) => left.id.localeCompare(right.id));
  const places = new Set(sorted.map((challenge) => placeKey(challenge.placeDisplay)));

  const payload = {
    source: corpora.map((corpus) => corpus.path.replace(/\\/g, '/').split('/').pop()).join(' + '),
    generator: 'scripts/merge-challenges.ts',
    rule: `rarest place first, at most ${String(cap)} challenge(s) per place name`,
    challenges: sorted,
  };

  await mkdir(dirname(options.outPath), { recursive: true });
  await writeFile(options.outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log('\n--- report ---');
  console.log(`  read:      ${String(all.length)} unique challenges from ${String(corpora.length)} corpus(es)`);
  console.log(`  places:    ${String(groups.length)} distinct`);
  console.log(`  kept:      ${String(sorted.length)} (cap ${String(cap)} per place)`);
  console.log(`  places in output: ${String(places.size)}`);
  console.log(`  dropped:   ${String(all.length - sorted.length)}`);
  console.log(`  corpus:    ${options.outPath}`);

  if (sorted.length < options.target) {
    console.log(
      `\n  NOTE: every challenge was used and the total is still under the ` +
        `${String(options.target)} target: import more objects.`,
    );
  }
}

main().catch((error: unknown) => {
  console.error(`\nmerge failed: ${describe(error)}`);
  process.exitCode = 1;
});
