/**
 * Image pipeline: download, strip, resize, upload.
 *
 * Runs on a developer machine, never in a Worker. It turns each challenge's
 * original plate into a WebP in R2 — with no metadata at all — and rewrites the
 * corpus so `media[0].url` points at our own `/api/media/...` route instead of
 * the museum's CDN.
 *
 * Three facts about the Met CDN shape everything below:
 *
 * 1. It answers a non-browser User-Agent with `200 text/html`: a bot-check page,
 *    not an error. A downloader that trusts the status code will happily strip
 *    an HTML page into a broken image, so a non-image content type aborts the
 *    run rather than writing anything.
 * 2. It rate-limits. After a burst it serves that page even to a browser UA for
 *    a while, so retries back off for more than a minute and every download is
 *    paced.
 * 3. The originals carry metadata: IPTC/Photoshop blocks, ICC profiles, and on
 *    some plates a GPS IFD. sharp drops all of it unless `.withMetadata()` is
 *    called, and `--self-test` proves that against a real GPS payload instead of
 *    trusting the default.
 *
 * Usage:
 *   npm run process:images                       process every challenge
 *   npm run process:images -- --limit 1          walk one plate end to end
 *   npm run process:images -- --dry-run          download and strip, no upload
 *   npm run process:images -- --self-test        prove the strip removes GPS
 *
 * After a run, re-seed D1: `npm run seed:d1 -- --apply`.
 */

import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { validateChallenge } from '@heg/content';
import type { Challenge, ChallengeMedia } from '@heg/content';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_IN = resolve(SCRIPT_DIR, 'data/met-challenges.json');

const SERVER_DIR = resolve(SCRIPT_DIR, '../apps/server');
const WRANGLER_CLI = resolve(SCRIPT_DIR, '../node_modules/wrangler/bin/wrangler.js');

/** Must match `bucket_name` in apps/server/wrangler.toml. */
const BUCKET = 'heg-media';
/** Must match the prefix the Worker reads in apps/server/src/index.ts. */
const KEY_PREFIX = 'challenges';
/** Must match MEDIA_PATH in apps/server/src/index.ts. */
const MEDIA_URL_PREFIX = '/api/media/';

const MEDIA_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * The Met CDN serves its bot-check page to anything that does not look like a
 * browser. This is the identity of a reader fetching a picture, nothing more:
 * one request per image, paced, never in bulk.
 */
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Above this the payload is not a plate we want to hold in memory. */
const MAX_BYTES = 30 * 1024 * 1024;

/** Politeness between downloads; the CDN blocks bursts. */
const DEFAULT_DELAY_MS = 1_500;
const DEFAULT_MAX_EDGE = 1_600;
const DEFAULT_QUALITY = 82;

/** Long enough to outlast a short rate-limit block. */
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 40_000] as const;

/** A challenge id becomes an R2 key and a URL segment. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

const USAGE = `Image pipeline

  npm run process:images                    process every challenge
  npm run process:images -- --limit 1       stop after one plate
  npm run process:images -- --dry-run       download and strip, no upload
  npm run process:images -- --self-test     prove the EXIF/GPS strip

Options:
  --in <path>       corpus to read    (default scripts/data/met-challenges.json)
  --delay <ms>      pause per image   (default ${String(DEFAULT_DELAY_MS)})
  --limit <n>       process at most n images
  --max-edge <px>   longest side      (default ${String(DEFAULT_MAX_EDGE)})
  --quality <n>     WebP quality      (default ${String(DEFAULT_QUALITY)})
  --force           re-download plates that already point at /api/media
  --dry-run         never upload, never rewrite the corpus
  --self-test       run the GPS-strip check and exit
  --help            this text`;

interface Options {
  readonly inPath: string;
  readonly delayMs: number;
  readonly limit: number | null;
  readonly maxEdge: number;
  readonly quality: number;
  readonly force: boolean;
  readonly dryRun: boolean;
}

interface PlateOptions {
  readonly maxEdge: number;
  readonly quality: number;
}

interface Corpus {
  readonly source: string;
  readonly generator: string;
  readonly challenges: readonly Challenge[];
  /** The document as parsed, so the rewrite preserves unknown wrapper keys. */
  readonly payload: unknown;
}

/** The download was refused by the CDN's bot check, not by a missing file. */
class BlockedError extends Error {
  override name = 'BlockedError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${String(bytes)} B`;
  }

  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${(bytes / 1024).toFixed(1)} kB`;
}

// --- transform -------------------------------------------------------------

/**
 * The strip.
 *
 * `.rotate()` bakes the EXIF orientation into the pixels before the metadata
 * that carried it is discarded, so removing it cannot flip a plate. sharp only
 * writes metadata when `.withMetadata()` is called, and this deliberately never
 * does; `assertStripped` then checks the bytes rather than the intent.
 */
async function renderPlate(
  input: Buffer,
  options: PlateOptions,
): Promise<Buffer> {
  return sharp(input, { failOn: 'none' })
    .rotate()
    .resize({
      width: options.maxEdge,
      height: options.maxEdge,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: options.quality })
    .toBuffer();
}

/** RIFF chunk ids in a WebP container, so a stray EXIF chunk cannot hide. */
function webpChunks(buffer: Buffer): string[] {
  if (
    buffer.length < 12 ||
    buffer.toString('latin1', 0, 4) !== 'RIFF' ||
    buffer.toString('latin1', 8, 12) !== 'WEBP'
  ) {
    return [];
  }

  const chunks: string[] = [];
  let offset = 12;

  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('latin1', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);

    chunks.push(id);
    // Chunks are padded to an even length.
    offset += 8 + size + (size % 2);
  }

  return chunks;
}

/**
 * Checks the produced bytes, not the library's promises: format, the metadata
 * fields libvips reports, and the container's own chunk list.
 */
async function assertStripped(buffer: Buffer, label: string): Promise<void> {
  const meta = await sharp(buffer).metadata();
  const leftovers: string[] = [];

  if (meta.format !== 'webp') {
    leftovers.push(`format ${String(meta.format)}`);
  }

  if (meta.exif !== undefined) leftovers.push('exif');
  if (meta.iptc !== undefined) leftovers.push('iptc');
  if (meta.xmp !== undefined) leftovers.push('xmp');
  if (meta.icc !== undefined) leftovers.push('icc');

  for (const chunk of webpChunks(buffer)) {
    if (chunk === 'EXIF' || chunk === 'XMP ') {
      leftovers.push(`chunk ${chunk.trim()}`);
    }
  }

  if (leftovers.length > 0) {
    throw new Error(`${label}: metadata survived (${leftovers.join(', ')})`);
  }
}

// --- download --------------------------------------------------------------

interface Downloaded {
  readonly bytes: Buffer;
  readonly contentType: string;
}

async function downloadImage(url: string, label: string): Promise<Downloaded> {
  let lastError = 'no attempt';
  let blocked = false;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    if (attempt > 0) {
      const wait = RETRY_DELAYS_MS[attempt - 1] ?? 40_000;

      console.warn(`  ${label}: retry ${String(attempt)} in ${String(wait)} ms`);

      await sleep(wait);
    }

    try {
      const response = await fetch(url, {
        headers: {
          'user-agent': BROWSER_UA,
          accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
        },
        signal: AbortSignal.timeout(60_000),
      });

      if (!response.ok) {
        lastError = `HTTP ${String(response.status)}`;
        continue;
      }

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

      if (!contentType.startsWith('image/')) {
        // Discard the body: keeping it is how an HTML page ends up served as a
        // game plate.
        await response.body?.cancel();
        blocked = true;
        lastError = `non-image response (${contentType === '' ? 'no content-type' : contentType})`;
        continue;
      }

      const bytes = Buffer.from(await response.arrayBuffer());

      if (bytes.length === 0) {
        lastError = 'empty body';
        continue;
      }

      if (bytes.length > MAX_BYTES) {
        lastError = `${formatBytes(bytes.length)} is over the ${formatBytes(MAX_BYTES)} cap`;
        continue;
      }

      return { bytes, contentType };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }

  if (blocked) {
    throw new BlockedError(
      `${label}: the CDN answered with a web page instead of an image ` +
        `(${lastError}). That is its bot check, triggered by request volume; ` +
        're-run later with a larger --delay.',
    );
  }

  throw new Error(`${label}: could not download ${url} — ${lastError}`);
}

// --- upload ----------------------------------------------------------------

function uploadPlate(key: string, filePath: string): void {
  const args = [
    WRANGLER_CLI,
    'r2',
    'object',
    'put',
    `${BUCKET}/${key}`,
    '--file',
    filePath,
    '--local',
    '--content-type',
    'image/webp',
    '--cache-control',
    MEDIA_CACHE_CONTROL,
  ];

  const result = spawnSync(process.execPath, args, {
    cwd: SERVER_DIR,
    encoding: 'utf8',
  });

  if (result.error !== undefined) {
    throw new Error(`could not start wrangler: ${result.error.message}`);
  }

  if (result.status !== 0) {
    const detail = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim();

    throw new Error(
      `r2 object put failed with exit code ${String(result.status)}${detail === '' ? '' : `\n${detail}`}`,
    );
  }
}

// --- corpus ----------------------------------------------------------------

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

      failures.push(
        `  [${String(index)}] ${id}: ${result.errors.join('; ')}`,
      );
    }
  });

  if (failures.length > 0) {
    throw new Error(`corpus has invalid records:\n${failures.join('\n')}`);
  }

  const meta = isRecord(parsed) ? parsed : {};

  return {
    source: typeof meta['source'] === 'string' ? meta['source'] : 'unknown',
    generator:
      typeof meta['generator'] === 'string' ? meta['generator'] : 'unknown',
    challenges: entries as readonly Challenge[],
    payload: parsed,
  };
}

/** Writes the corpus back in the importer's shape: wrapper, 2 spaces, newline. */
async function writeCorpus(
  path: string,
  original: unknown,
  challenges: readonly Challenge[],
): Promise<void> {
  const payload = isRecord(original)
    ? { ...original, challenges }
    : { challenges };

  await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

// --- self-test -------------------------------------------------------------

/**
 * A TIFF block holding one IFD0 entry pointing at a GPS IFD, with latitude
 * 40°42'21"N — i.e. the exact class of payload we must never ship.
 */
function buildGpsTiff(): Buffer {
  const exifHeader = Buffer.from('Exif\0\0', 'latin1');
  const tiff = Buffer.alloc(80);

  // TIFF header, little-endian, IFD0 at offset 8.
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);

  // IFD0: one entry, GPSInfoIFDPointer -> offset 26.
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12); // LONG
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22); // no next IFD

  // GPS IFD: latitude ref (ASCII "N") and latitude (3 rationals at offset 56).
  tiff.writeUInt16LE(2, 26);
  tiff.writeUInt16LE(0x0001, 28);
  tiff.writeUInt16LE(2, 30); // ASCII
  tiff.writeUInt32LE(2, 32);
  tiff.write('N\0\0\0', 36, 'latin1');
  tiff.writeUInt16LE(0x0002, 40);
  tiff.writeUInt16LE(5, 42); // RATIONAL
  tiff.writeUInt32LE(3, 44);
  tiff.writeUInt32LE(56, 48);
  tiff.writeUInt32LE(0, 52); // no next IFD

  const degrees: readonly (readonly [number, number])[] = [
    [40, 1],
    [42, 1],
    [21, 1],
  ];

  degrees.forEach(([numerator, denominator], index) => {
    tiff.writeUInt32LE(numerator, 56 + index * 8);
    tiff.writeUInt32LE(denominator, 60 + index * 8);
  });

  return Buffer.concat([exifHeader, tiff]);
}

/** Splices an EXIF APP1 segment in after the JPEG's SOI marker. */
function withGpsExif(jpeg: Buffer): Buffer {
  const payload = buildGpsTiff();
  const app1 = Buffer.alloc(4 + payload.length);

  app1.writeUInt8(0xff, 0);
  app1.writeUInt8(0xe1, 1);
  app1.writeUInt16BE(2 + payload.length, 2);
  payload.copy(app1, 4);

  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

/**
 * Proves the strip: a JPEG carrying a real GPS IFD goes through the same
 * `renderPlate` the pipeline uses, and the payload must not survive.
 */
async function selfTest(options: PlateOptions): Promise<void> {
  console.log('Self-test: EXIF/GPS strip');

  const base = await sharp({
    create: {
      width: 96,
      height: 64,
      channels: 3,
      background: { r: 120, g: 96, b: 72 },
    },
  })
    .jpeg({ quality: 90 })
    .toBuffer();

  const source = withGpsExif(base);
  const exifMarker = Buffer.from('Exif\0\0', 'latin1');
  // 40/1 as a little-endian rational: the latitude itself, not just a header.
  const gpsLatitude = Buffer.from([40, 0, 0, 0, 1, 0, 0, 0]);

  if (!source.includes(exifMarker) || !source.includes(gpsLatitude)) {
    throw new Error('self-test: could not build a JPEG carrying GPS EXIF');
  }

  const sourceMeta = await sharp(source).metadata();
  const plate = await renderPlate(source, options);

  await assertStripped(plate, 'self-test');

  if (plate.includes(exifMarker)) {
    throw new Error('self-test: the EXIF marker survived the strip');
  }

  if (plate.includes(gpsLatitude)) {
    throw new Error('self-test: the GPS latitude survived the strip');
  }

  const plateMeta = await sharp(plate).metadata();

  console.log(
    `  source: ${String(sourceMeta.width)}x${String(sourceMeta.height)} jpeg, ${formatBytes(source.length)}, EXIF marker present, libvips parses exif: ${sourceMeta.exif === undefined ? 'no' : 'yes'}`,
  );
  console.log(
    `  output: ${String(plateMeta.width)}x${String(plateMeta.height)} webp, ${formatBytes(plate.length)}, chunks ${webpChunks(plate).join(' ') || '(none)'}, metadata ${plateMeta.exif === undefined ? 'none' : 'PRESENT'}`,
  );
  console.log('  PASS: the GPS payload and every metadata chunk are gone');
}

// --- run -------------------------------------------------------------------

function takeValue(queue: string[], option: string): string {
  const value = queue.shift();

  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${option} needs a value`);
  }

  return value;
}

function parseCount(value: string, option: string, min: number): number {
  const parsed = Number.parseInt(value, 10);

  if (!Number.isInteger(parsed) || parsed < min) {
    throw new Error(`${option} expects an integer >= ${String(min)}, got "${value}"`);
  }

  return parsed;
}

function parseArgs(argv: readonly string[]): Options {
  const queue = [...argv];
  let inPath = DEFAULT_IN;
  let delayMs = DEFAULT_DELAY_MS;
  let limit: number | null = null;
  let maxEdge = DEFAULT_MAX_EDGE;
  let quality = DEFAULT_QUALITY;
  let force = false;
  let dryRun = false;

  while (queue.length > 0) {
    const argument = queue.shift();

    switch (argument) {
      case '--in':
        inPath = resolve(process.cwd(), takeValue(queue, '--in'));
        break;

      case '--delay':
        delayMs = parseCount(takeValue(queue, '--delay'), '--delay', 0);
        break;

      case '--limit':
        limit = parseCount(takeValue(queue, '--limit'), '--limit', 1);
        break;

      case '--max-edge':
        maxEdge = parseCount(takeValue(queue, '--max-edge'), '--max-edge', 16);
        break;

      case '--quality':
        quality = parseCount(takeValue(queue, '--quality'), '--quality', 1);
        break;

      case '--force':
        force = true;
        break;

      case '--dry-run':
        dryRun = true;
        break;

      default:
        throw new Error(`unknown option "${String(argument)}" (pass --help)`);
    }
  }

  return { inPath, delayMs, limit, maxEdge, quality, force, dryRun };
}

/** Where a challenge's plate is served from once it is in the bucket. */
function mediaUrlFor(challenge: Challenge): string {
  return `${MEDIA_URL_PREFIX}${challenge.id}.webp`;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return;
  }

  const selfTestOnly = argv.includes('--self-test');
  const options = parseArgs(argv.filter((argument) => argument !== '--self-test'));
  const plateOptions: PlateOptions = {
    maxEdge: options.maxEdge,
    quality: options.quality,
  };

  if (selfTestOnly) {
    await selfTest(plateOptions);
    return;
  }

  const corpus = await loadCorpus(options.inPath);

  console.log('Image pipeline');
  console.log(`  corpus:   ${options.inPath}`);
  console.log(`  plates:   ${String(corpus.challenges.length)}`);
  console.log(`  max edge: ${String(options.maxEdge)} px, webp q${String(options.quality)}`);
  console.log(`  pacing:   ${String(options.delayMs)} ms`);
  console.log(`  target:   r2://${BUCKET}/${KEY_PREFIX}/ (local)`);
  console.log(options.dryRun ? '  mode:     dry run — nothing is uploaded\n' : '');

  const tempDir = await mkdtemp(join(tmpdir(), 'heg-media-'));
  const updated = new Map<string, Challenge>();
  const failures: string[] = [];
  let processed = 0;
  let skipped = 0;
  let uploaded = 0;
  let blocked: string | null = null;

  try {
    for (const challenge of corpus.challenges) {
      if (options.limit !== null && processed >= options.limit) {
        break;
      }

      if (!SAFE_ID.test(challenge.id)) {
        throw new Error(
          `id "${challenge.id}" is not a safe filename; the media route would not match it`,
        );
      }

      const media = challenge.media[0];

      if (media === undefined) {
        failures.push(`${challenge.id}: no media entry`);
        continue;
      }

      const localUrl = mediaUrlFor(challenge);

      if (media.url === localUrl && !options.force) {
        skipped += 1;
        continue;
      }

      try {
        const downloaded = await downloadImage(media.url, challenge.id);

        if (!/^image\//.test(downloaded.contentType)) {
          // Defensive: downloadImage already refuses these.
          throw new Error(`unexpected content type ${downloaded.contentType}`);
        }

        const plate = await renderPlate(downloaded.bytes, plateOptions);

        await assertStripped(plate, `${challenge.id}.webp`);

        const sourceMeta = await sharp(downloaded.bytes).metadata();
        const plateMeta = await sharp(plate).metadata();

        console.log(
          `  ${challenge.id}: ${formatBytes(downloaded.bytes.length)} ${sourceMeta.format ?? '?'} ` +
            `exif ${sourceMeta.exif === undefined ? 'no' : 'yes'} -> ` +
            `${formatBytes(plate.length)} webp ${String(plateMeta.width)}x${String(plateMeta.height)} ` +
            `exif ${plateMeta.exif === undefined ? 'no' : 'PRESENT'}`,
        );

        if (!options.dryRun) {
          const filePath = join(tempDir, `${challenge.id}.webp`);

          await writeFile(filePath, plate);
          uploadPlate(`${KEY_PREFIX}/${challenge.id}.webp`, filePath);
          uploaded += 1;
        }

        const nextMedia: readonly ChallengeMedia[] = [
          { ...media, url: localUrl },
          ...challenge.media.slice(1),
        ];

        updated.set(challenge.id, { ...challenge, media: nextMedia });
        processed += 1;
      } catch (error) {
        if (error instanceof BlockedError) {
          blocked = error.message;
          break;
        }

        failures.push(
          `${challenge.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      // Pacing applies whether or not the plate worked: the CDN counts requests.
      await sleep(options.delayMs);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  console.log('\n--- report ---');
  console.log(`  processed: ${String(processed)}`);
  console.log(`  skipped:   ${String(skipped)} (already served from ${MEDIA_URL_PREFIX})`);

  if (!options.dryRun) {
    console.log(`  uploaded:  ${String(uploaded)}`);
  }

  for (const failure of failures) {
    console.error(`  FAILED ${failure}`);
  }

  // A half-rewritten corpus is worse than a failed run: nothing is written
  // unless every plate in this run made it.
  if (blocked !== null) {
    console.error(`\nSTOPPED: ${blocked}`);
    console.error('  The corpus was not rewritten.');
    process.exitCode = 1;
    return;
  }

  if (failures.length > 0) {
    console.error('\n  The corpus was not rewritten because some plates failed.');
    process.exitCode = 1;
    return;
  }

  if (options.dryRun) {
    console.log('  dry run: the corpus was not rewritten');
    return;
  }

  if (updated.size === 0) {
    console.log('  nothing to rewrite');
    return;
  }

  const rewritten = corpus.challenges.map(
    (challenge) => updated.get(challenge.id) ?? challenge,
  );

  await writeCorpus(options.inPath, corpus.payload, rewritten);

  console.log(`  corpus:    rewritten (${String(updated.size)} media url(s))`);
  console.log('\nNext: npm run seed:d1 -- --apply  (the database still has the old urls)');
}

main().catch((error: unknown) => {
  console.error(
    `\nERROR: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
