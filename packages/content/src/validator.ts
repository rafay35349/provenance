/**
 * Runtime validation for untrusted challenge data.
 *
 * Pure TypeScript: no schema library, no I/O. The importer validates files it
 * reads from disk, and CI validates the whole corpus before a build, so the
 * rules have to live in code that both can call.
 *
 * All checks run and all errors are collected: a curator fixing a draft should
 * see every problem at once, not one per run.
 */

import { ALLOWED_LICENCE_CODES } from './schema';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

/** Every top-level string a challenge must supply, non-empty. */
const REQUIRED_TEXT_FIELDS = [
  'id',
  'title',
  'description',
  'placeDisplay',
  'explanation',
  'dateReasoning',
  'category',
  'eraBucket',
] as const;

/** Every top-level number a challenge must supply, finite. */
const REQUIRED_NUMBER_FIELDS = [
  'year',
  'yearEarliest',
  'yearLatest',
  'toleranceYears',
  'lat',
  'lon',
  'placePrecisionKm',
] as const;

/** Every string a media item must supply, non-empty. */
const MEDIA_TEXT_FIELDS = [
  'url',
  'sourceUrl',
  'licenceCode',
  'creator',
  'displayCredit',
] as const;

/** Every string a source item must supply, non-empty. */
const SOURCE_TEXT_FIELDS = ['label', 'url'] as const;

const LICENCE_ALLOWLIST: ReadonlySet<string> = new Set(ALLOWED_LICENCE_CODES);

/** Minimum citations: one for the media record, one for the date or place. */
const MIN_SOURCES = 2;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Checks a challenge-shaped value against the content rules.
 *
 * Never throws: a malformed draft is data, not an exceptional condition.
 */
export function validateChallenge(challenge: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isRecord(challenge)) {
    return { valid: false, errors: ['challenge: must be a plain object'] };
  }

  for (const field of REQUIRED_TEXT_FIELDS) {
    if (!isNonEmptyString(challenge[field])) {
      errors.push(`${field}: must be a non-empty string`);
    }
  }

  for (const field of REQUIRED_NUMBER_FIELDS) {
    if (!isFiniteNumber(challenge[field])) {
      errors.push(`${field}: must be a finite number`);
    }
  }

  const difficulty = challenge['difficulty'];

  if (
    !isFiniteNumber(difficulty) ||
    !Number.isInteger(difficulty) ||
    difficulty < 1 ||
    difficulty > 5
  ) {
    errors.push('difficulty: must be an integer between 1 and 5');
  }

  const yearEarliest = challenge['yearEarliest'];
  const yearLatest = challenge['yearLatest'];

  if (
    isFiniteNumber(yearEarliest) &&
    isFiniteNumber(yearLatest) &&
    yearEarliest > yearLatest
  ) {
    errors.push('yearEarliest: must not be later than yearLatest');
  }

  const lat = challenge['lat'];
  const lon = challenge['lon'];

  if (isFiniteNumber(lat) && (lat < -90 || lat > 90)) {
    errors.push('lat: must be between -90 and 90');
  }

  if (isFiniteNumber(lon) && (lon < -180 || lon > 180)) {
    errors.push('lon: must be between -180 and 180');
  }

  const toleranceYears = challenge['toleranceYears'];

  // A negative tolerance would silently zero the year score for every player.
  if (isFiniteNumber(toleranceYears) && toleranceYears < 0) {
    errors.push('toleranceYears: must be zero or greater');
  }

  const placePrecisionKm = challenge['placePrecisionKm'];

  // A non-positive radius would make every location guess score nothing.
  if (isFiniteNumber(placePrecisionKm) && placePrecisionKm <= 0) {
    errors.push('placePrecisionKm: must be greater than zero');
  }

  validateMedia(challenge['media'], errors);
  validateSources(challenge['sources'], errors);

  return { valid: errors.length === 0, errors };
}

function validateMedia(media: unknown, errors: string[]): void {
  if (!Array.isArray(media) || media.length === 0) {
    errors.push('media: must be an array with at least one item');
    return;
  }

  media.forEach((item: unknown, index: number) => {
    const path = `media[${index}]`;

    if (!isRecord(item)) {
      errors.push(`${path}: must be a plain object`);
      return;
    }

    for (const field of MEDIA_TEXT_FIELDS) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${path}.${field}: must be a non-empty string`);
      }
    }

    const licenceCode = item['licenceCode'];

    // Reported once: an empty or missing code is already a text error above.
    if (isNonEmptyString(licenceCode) && !LICENCE_ALLOWLIST.has(licenceCode)) {
      errors.push(
        `${path}.licenceCode: "${licenceCode}" is not in the licence allowlist (${ALLOWED_LICENCE_CODES.join(', ')})`,
      );
    }
  });
}

function validateSources(sources: unknown, errors: string[]): void {
  if (!Array.isArray(sources)) {
    errors.push('sources: must be an array with at least two items');
    return;
  }

  if (sources.length < MIN_SOURCES) {
    errors.push('sources: must contain at least two items');
  }

  sources.forEach((item: unknown, index: number) => {
    const path = `sources[${index}]`;

    if (!isRecord(item)) {
      errors.push(`${path}: must be a plain object`);
      return;
    }

    for (const field of SOURCE_TEXT_FIELDS) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`${path}.${field}: must be a non-empty string`);
      }
    }
  });
}
