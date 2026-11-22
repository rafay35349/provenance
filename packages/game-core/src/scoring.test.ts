import { describe, expect, it } from 'vitest';

import {
  calculateDistanceKm,
  calculateDistanceScore,
  calculateTimeBonus,
  calculateYearScore,
} from './scoring';

const EARTH_CIRCUMFERENCE_KM = 2 * Math.PI * 6371;

describe('calculateDistanceKm', () => {
  it('returns exactly 0 for identical coordinates', () => {
    expect(calculateDistanceKm(48.8566, 2.3522, 48.8566, 2.3522)).toBe(0);
  });

  it('measures a known city pair (London to Paris) within a kilometre', () => {
    // 51.5074 N / 0.1278 W to 48.8566 N / 2.3522 E is ~343.5 km.
    expect(calculateDistanceKm(51.5074, -0.1278, 48.8566, 2.3522)).toBeCloseTo(
      343.5,
      0,
    );
  });

  it('measures a quarter of the circumference from equator to pole', () => {
    expect(calculateDistanceKm(0, 0, 90, 0)).toBeCloseTo(
      EARTH_CIRCUMFERENCE_KM / 4,
      0,
    );
  });

  it('measures half the circumference for antipodes', () => {
    expect(calculateDistanceKm(0, 0, 0, 180)).toBeCloseTo(
      EARTH_CIRCUMFERENCE_KM / 2,
      0,
    );
    expect(calculateDistanceKm(90, 0, -90, 0)).toBeCloseTo(
      EARTH_CIRCUMFERENCE_KM / 2,
      0,
    );
  });

  it('crosses the antimeridian without a full extra turn', () => {
    // 0.2 degrees of longitude at the equator is ~22.2 km, not ~39,900 km.
    expect(calculateDistanceKm(0, 179.9, 0, -179.9)).toBeCloseTo(22.2, 0);
  });

  it('is symmetric', () => {
    const forward = calculateDistanceKm(35.6762, 139.6503, -33.8688, 151.2093);
    const backward = calculateDistanceKm(-33.8688, 151.2093, 35.6762, 139.6503);

    expect(forward).toBeCloseTo(backward, 6);
  });

  it('returns NaN for non-finite input instead of a perfect match', () => {
    expect(Number.isNaN(calculateDistanceKm(Number.NaN, 0, 0, 0))).toBe(true);
    expect(
      Number.isNaN(calculateDistanceKm(0, Number.POSITIVE_INFINITY, 0, 0)),
    ).toBe(true);
  });
});

describe('calculateDistanceScore', () => {
  const MAX = 5000;
  const SCALE = 1000;

  it('awards full points for an exact hit', () => {
    expect(calculateDistanceScore(0, MAX, SCALE)).toBe(MAX);
  });

  it('awards about 37% of max at one scale distance', () => {
    expect(calculateDistanceScore(SCALE, MAX, SCALE)).toBe(1839);
  });

  it('awards nothing at 20,000 km with a realistic scale', () => {
    // 5000 * exp(-20) is 1e-5, which must round to 0, not stay non-zero.
    expect(calculateDistanceScore(20_000, MAX, SCALE)).toBe(0);
  });

  it('decreases monotonically with distance', () => {
    const near = calculateDistanceScore(100, MAX, SCALE);
    const middle = calculateDistanceScore(500, MAX, SCALE);
    const far = calculateDistanceScore(2000, MAX, SCALE);

    expect(near).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
  });

  it('never returns a negative score or exceeds max points', () => {
    for (const distance of [-500, 0, 1, 10, 250, 5000, 20_000, 1_000_000]) {
      const score = calculateDistanceScore(distance, MAX, SCALE);

      expect(Number.isInteger(score)).toBe(true);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(MAX);
    }
  });

  it('treats a negative distance as a perfect guess', () => {
    expect(calculateDistanceScore(-25, MAX, SCALE)).toBe(MAX);
  });

  it('returns 0 for unusable parameters', () => {
    expect(calculateDistanceScore(0, 0, SCALE)).toBe(0);
    expect(calculateDistanceScore(0, -100, SCALE)).toBe(0);
    expect(calculateDistanceScore(0, MAX, 0)).toBe(0);
    expect(calculateDistanceScore(0, MAX, -1)).toBe(0);
    expect(calculateDistanceScore(Number.NaN, MAX, SCALE)).toBe(0);
    expect(calculateDistanceScore(0, Number.NaN, SCALE)).toBe(0);
  });
});

describe('calculateYearScore', () => {
  const MAX = 5000;
  const TOLERANCE = 10;

  it('awards full points for an exact year', () => {
    expect(calculateYearScore(1905, 1905, MAX, TOLERANCE)).toBe(MAX);
  });

  it('awards full points exactly at the tolerance boundary', () => {
    expect(calculateYearScore(1915, 1905, MAX, TOLERANCE)).toBe(MAX);
    expect(calculateYearScore(1895, 1905, MAX, TOLERANCE)).toBe(MAX);
  });

  it('decays linearly between tolerance and four times tolerance', () => {
    // Error 25 sits at the midpoint of the 10..40 band, so exactly half.
    expect(calculateYearScore(1930, 1905, MAX, TOLERANCE)).toBe(2500);
    // Error 39 is 1/30 into the band from the far end.
    expect(calculateYearScore(1944, 1905, MAX, TOLERANCE)).toBe(167);
    // Error 11 is just past the tolerance edge.
    expect(calculateYearScore(1916, 1905, MAX, TOLERANCE)).toBe(4833);
  });

  it('awards nothing exactly at four times tolerance', () => {
    expect(calculateYearScore(1945, 1905, MAX, TOLERANCE)).toBe(0);
    expect(calculateYearScore(1865, 1905, MAX, TOLERANCE)).toBe(0);
  });

  it('awards nothing beyond four times tolerance', () => {
    expect(calculateYearScore(1946, 1905, MAX, TOLERANCE)).toBe(0);
    expect(calculateYearScore(1600, 1905, MAX, TOLERANCE)).toBe(0);
  });

  it('decreases monotonically across the decay band', () => {
    expect(calculateYearScore(1915, 1905, MAX, TOLERANCE)).toBeGreaterThan(
      calculateYearScore(1925, 1905, MAX, TOLERANCE),
    );
    expect(calculateYearScore(1925, 1905, MAX, TOLERANCE)).toBeGreaterThan(
      calculateYearScore(1935, 1905, MAX, TOLERANCE),
    );
    expect(calculateYearScore(1935, 1905, MAX, TOLERANCE)).toBeGreaterThan(
      calculateYearScore(1944, 1905, MAX, TOLERANCE),
    );
  });

  it('handles years before the common era as plain negative numbers', () => {
    expect(calculateYearScore(-1500, -1500, MAX, 25)).toBe(MAX);
    expect(calculateYearScore(-1450, -1500, MAX, 25)).toBe(3333);
    expect(calculateYearScore(-1500, 1905, MAX, 25)).toBe(0);
  });

  it('collapses a zero tolerance into an exact-match rule', () => {
    expect(calculateYearScore(1905, 1905, MAX, 0)).toBe(MAX);
    expect(calculateYearScore(1906, 1905, MAX, 0)).toBe(0);
    expect(calculateYearScore(1904, 1905, MAX, 0)).toBe(0);
  });

  it('returns an integer within bounds for every input', () => {
    for (const error of [0, 1, 9, 10, 11, 25, 39, 40, 41, 500]) {
      const score = calculateYearScore(1905 + error, 1905, MAX, TOLERANCE);

      expect(Number.isInteger(score)).toBe(true);
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(MAX);
    }
  });

  it('returns 0 for unusable parameters', () => {
    expect(calculateYearScore(1905, 1905, 0, TOLERANCE)).toBe(0);
    expect(calculateYearScore(1905, 1905, -1, TOLERANCE)).toBe(0);
    expect(calculateYearScore(1905, 1905, MAX, -5)).toBe(0);
    expect(calculateYearScore(Number.NaN, 1905, MAX, TOLERANCE)).toBe(0);
    expect(calculateYearScore(1905, Number.NaN, MAX, TOLERANCE)).toBe(0);
  });
});

describe('calculateTimeBonus', () => {
  const MAX = 500;
  const DURATION = 90_000;

  it('awards full bonus for an instant answer', () => {
    expect(calculateTimeBonus(0, DURATION, MAX)).toBe(MAX);
  });

  it('awards half the bonus at exactly half the round', () => {
    expect(calculateTimeBonus(DURATION / 2, DURATION, MAX)).toBe(MAX / 2);
  });

  it('awards nothing at or past the deadline', () => {
    expect(calculateTimeBonus(DURATION, DURATION, MAX)).toBe(0);
    expect(calculateTimeBonus(DURATION + 1, DURATION, MAX)).toBe(0);
    expect(calculateTimeBonus(10 * DURATION, DURATION, MAX)).toBe(0);
  });

  it('awards nothing for a negative elapsed time', () => {
    expect(calculateTimeBonus(-1, DURATION, MAX)).toBe(0);
    expect(calculateTimeBonus(-90_000, DURATION, MAX)).toBe(0);
  });

  it('decreases monotonically as the clock runs down', () => {
    const early = calculateTimeBonus(1000, DURATION, MAX);
    const middle = calculateTimeBonus(45_000, DURATION, MAX);
    const late = calculateTimeBonus(89_000, DURATION, MAX);

    expect(early).toBeGreaterThan(middle);
    expect(middle).toBeGreaterThan(late);
    expect(late).toBeGreaterThanOrEqual(0);
  });

  it('returns an integer within bounds for every input', () => {
    for (const elapsed of [-1000, 0, 1, 999, 45_000, 89_999, DURATION, 1e9]) {
      const bonus = calculateTimeBonus(elapsed, DURATION, MAX);

      expect(Number.isInteger(bonus)).toBe(true);
      expect(bonus).toBeGreaterThanOrEqual(0);
      expect(bonus).toBeLessThanOrEqual(MAX);
    }
  });

  it('returns 0 for unusable parameters', () => {
    expect(calculateTimeBonus(0, 0, MAX)).toBe(0);
    expect(calculateTimeBonus(0, DURATION, 0)).toBe(0);
    expect(calculateTimeBonus(0, DURATION, -10)).toBe(0);
    expect(calculateTimeBonus(Number.NaN, DURATION, MAX)).toBe(0);
    expect(calculateTimeBonus(0, Number.NaN, MAX)).toBe(0);
  });
});
