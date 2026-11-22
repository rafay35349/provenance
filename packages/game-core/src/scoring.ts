/**
 * Scoring mathematics for a round.
 *
 * Pure functions over numbers: no I/O, no platform APIs, no shared state.
 * Every function returns a non-negative integer within its documented bounds,
 * because these values are persisted, ranked and shown to players.
 */

/** Mean Earth radius in kilometres (IUGG). */
const EARTH_RADIUS_KM = 6371;

const DEGREES_TO_RADIANS = Math.PI / 180;

/**
 * Great-circle distance between two coordinates, in kilometres.
 *
 * Uses the haversine formula, which stays well-conditioned for the short
 * distances this game cares about, and handles antimeridian crossings without
 * normalising longitudes first.
 *
 * Returns `NaN` when any argument is not a finite number, so a malformed
 * coordinate can never be mistaken for a perfect guess downstream.
 */
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  if (![lat1, lon1, lat2, lon2].every(Number.isFinite)) {
    return Number.NaN;
  }

  const phi1 = lat1 * DEGREES_TO_RADIANS;
  const phi2 = lat2 * DEGREES_TO_RADIANS;
  const deltaPhi = (lat2 - lat1) * DEGREES_TO_RADIANS;
  const deltaLambda = (lon2 - lon1) * DEGREES_TO_RADIANS;

  const sinHalfDeltaPhi = Math.sin(deltaPhi / 2);
  const sinHalfDeltaLambda = Math.sin(deltaLambda / 2);

  const a =
    sinHalfDeltaPhi * sinHalfDeltaPhi +
    Math.cos(phi1) * Math.cos(phi2) * sinHalfDeltaLambda * sinHalfDeltaLambda;

  // Floating-point drift can push `a` just outside [0, 1] near antipodes,
  // where Math.sqrt of a negative value would yield NaN.
  const clampedA = Math.min(1, Math.max(0, a));

  const centralAngle =
    2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));

  return EARTH_RADIUS_KM * centralAngle;
}

/**
 * Points earned for a location guess.
 *
 * Exponential decay, so a guess in the right region still earns something while
 * an exact hit decisively beats a near miss. `scale` is the distance, in km, at
 * which a guess keeps roughly 37% of `maxPoints` — the main per-difficulty knob.
 *
 * Negative distances are treated as zero (a good guess cannot be punished), and
 * a non-positive `scale` is treated as a misconfiguration worth zero points.
 */
export function calculateDistanceScore(
  distanceKm: number,
  maxPoints: number,
  scale: number,
): number {
  if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
    return 0;
  }
  if (!Number.isFinite(distanceKm)) {
    return 0;
  }
  if (!Number.isFinite(scale) || scale <= 0) {
    return 0;
  }

  const cap = Math.round(maxPoints);
  const distance = Math.max(0, distanceKm);
  const raw = maxPoints * Math.exp(-distance / scale);

  return Math.min(cap, Math.max(0, Math.round(raw)));
}

/**
 * Points earned for a year guess.
 *
 * Full marks inside `toleranceYears`, then a linear decay to zero at
 * `4 * toleranceYears`, then nothing. Bands (rather than a smooth curve) can be
 * explained in one line of rules copy and let a genuinely uncertain date widen
 * its tolerance instead of pretending to precision it does not have.
 */
export function calculateYearScore(
  guessYear: number,
  actualYear: number,
  maxPoints: number,
  toleranceYears: number,
): number {
  if (!Number.isFinite(guessYear) || !Number.isFinite(actualYear)) {
    return 0;
  }
  if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
    return 0;
  }
  if (!Number.isFinite(toleranceYears) || toleranceYears < 0) {
    return 0;
  }

  const cap = Math.round(maxPoints);
  const error = Math.abs(guessYear - actualYear);

  if (error <= toleranceYears) {
    return cap;
  }

  const zeroPoint = toleranceYears * 4;

  if (error > zeroPoint) {
    return 0;
  }

  // With a tolerance of zero the decay band is empty, so this is defensive.
  const span = zeroPoint - toleranceYears;

  if (span <= 0) {
    return 0;
  }

  const raw = maxPoints * ((zeroPoint - error) / span);

  return Math.min(cap, Math.max(0, Math.round(raw)));
}

/**
 * Points earned for answering quickly.
 *
 * Linear decay from `maxPoints` at the instant the round starts to zero at the
 * deadline: monotonic, integer-stable, and stateable in one sentence of rules
 * copy. Returns 0 for a negative elapsed time, for an elapsed time at or past
 * the deadline, and for a non-positive round duration.
 */
export function calculateTimeBonus(
  elapsedMs: number,
  roundDurationMs: number,
  maxPoints: number,
): number {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(roundDurationMs)) {
    return 0;
  }
  if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
    return 0;
  }
  if (elapsedMs < 0 || elapsedMs >= roundDurationMs) {
    return 0;
  }

  const cap = Math.round(maxPoints);
  const remainingFraction = 1 - elapsedMs / roundDurationMs;

  return Math.min(cap, Math.max(0, Math.round(maxPoints * remainingFraction)));
}
