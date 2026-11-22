import { describe, expect, it } from 'vitest';

import type { Challenge } from './schema';
import { validateChallenge } from './validator';

const MEDIA = {
  url: 'https://example.org/media/fifth-avenue-1600.webp',
  sourceUrl: 'https://commons.wikimedia.org/wiki/File:Fifth_Avenue.jpg',
  licenceCode: 'CC0-1.0',
  creator: 'Unknown photographer',
  displayCredit: 'Unknown photographer. Public domain (CC0 1.0).',
} as const;

const SOURCE_RECORD = {
  label: 'Institution object record',
  url: 'https://www.metmuseum.org/art/collection/search/1',
} as const;

const SOURCE_DATE = {
  label: 'Catalogue of the collection, vol. 2',
  url: 'https://example.org/catalogue/2',
} as const;

/**
 * The canonical valid challenge. `satisfies` keeps this fixture honest at
 * compile time, so a schema change cannot leave the tests behind.
 */
const VALID_CHALLENGE = {
  id: 'met-nyc-1905-fifth-avenue',
  title: 'Fifth Avenue in winter',
  description:
    'A wide avenue under deep snow, with horse traffic and no motor cars.',
  year: 1905,
  yearEarliest: 1900,
  yearLatest: 1910,
  toleranceYears: 10,
  lat: 40.7749,
  lon: -73.9641,
  placeDisplay: 'Fifth Avenue, Manhattan, New York',
  placePrecisionKm: 25,
  explanation:
    'The avenue was the commercial spine of the city, and its winter scenes were a standard subject for the photographic press.',
  dateReasoning:
    'No motor traffic is visible, and the plate is dated in the published catalogue.',
  difficulty: 3,
  category: 'urban-life',
  eraBucket: 'industrial',
  media: [MEDIA],
  sources: [SOURCE_RECORD, SOURCE_DATE],
} as const satisfies Challenge;

/** Copy of a source object with one key removed, without mutating the original. */
function omitField(source: object, field: string): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(source).filter(([key]) => key !== field),
  );
}

describe('validateChallenge', () => {
  it('accepts the canonical valid challenge', () => {
    expect(validateChallenge(VALID_CHALLENGE)).toEqual({
      valid: true,
      errors: [],
    });
  });

  describe('root shape', () => {
    // Each row is a one-element tuple: vitest spreads array rows as arguments,
    // so a bare `[]` or `[VALID_CHALLENGE]` row would be passed as nothing or
    // as the challenge itself rather than as an array input.
    it.each([
      [null],
      [undefined],
      ['challenge'],
      [42],
      [true],
      [[]],
      [[VALID_CHALLENGE]],
    ])('rejects the non-object input %s', (input) => {
      expect(validateChallenge(input)).toEqual({
        valid: false,
        errors: ['challenge: must be a plain object'],
      });
    });
  });

  describe('required text fields', () => {
    const REQUIRED_TEXT_FIELDS = [
      'id',
      'title',
      'description',
      'placeDisplay',
      'explanation',
      'dateReasoning',
      'category',
      'eraBucket',
    ];

    it.each(REQUIRED_TEXT_FIELDS)('rejects a challenge with no %s', (field) => {
      const result = validateChallenge(omitField(VALID_CHALLENGE, field));

      expect(result.valid).toBe(false);
      expect(result.errors).toContain(`${field}: must be a non-empty string`);
    });

    it.each(REQUIRED_TEXT_FIELDS)('rejects a blank %s', (field) => {
      const result = validateChallenge({ ...VALID_CHALLENGE, [field]: '   ' });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain(`${field}: must be a non-empty string`);
    });

    it.each([[42], [null], [false], [['text']]])(
      'rejects the non-string id %s',
      (value) => {
        const result = validateChallenge({ ...VALID_CHALLENGE, id: value });

        expect(result.errors).toContain('id: must be a non-empty string');
      },
    );
  });

  describe('difficulty', () => {
    it.each([1, 2, 3, 4, 5])('accepts difficulty %i', (difficulty) => {
      expect(
        validateChallenge({ ...VALID_CHALLENGE, difficulty }).valid,
      ).toBe(true);
    });

    it.each([0, 6, -1, 2.5, '3', null])(
      'rejects difficulty %s',
      (difficulty) => {
        const result = validateChallenge({ ...VALID_CHALLENGE, difficulty });

        expect(result.valid).toBe(false);
        expect(result.errors).toContain(
          'difficulty: must be an integer between 1 and 5',
        );
      },
    );
  });

  describe('year range', () => {
    it('accepts a range in order', () => {
      expect(
        validateChallenge({
          ...VALID_CHALLENGE,
          yearEarliest: 1900,
          yearLatest: 1910,
        }).valid,
      ).toBe(true);
    });

    it('accepts a single-year range', () => {
      expect(
        validateChallenge({
          ...VALID_CHALLENGE,
          year: 1905,
          yearEarliest: 1905,
          yearLatest: 1905,
        }).valid,
      ).toBe(true);
    });

    it('rejects a reversed range', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        yearEarliest: 1910,
        yearLatest: 1900,
      });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        'yearEarliest: must not be later than yearLatest',
      );
    });
  });

  describe('coordinates', () => {
    it.each([
      [{ lat: 90, lon: 180 }],
      [{ lat: -90, lon: -180 }],
      [{ lat: 0, lon: 0 }],
    ])('accepts the boundary coordinate %o', (coords) => {
      expect(validateChallenge({ ...VALID_CHALLENGE, ...coords }).valid).toBe(
        true,
      );
    });

    it.each([91, -90.5, 1000])('rejects lat %s', (lat) => {
      const result = validateChallenge({ ...VALID_CHALLENGE, lat });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain('lat: must be between -90 and 90');
    });

    it.each([181, -180.5, 360])('rejects lon %s', (lon) => {
      const result = validateChallenge({ ...VALID_CHALLENGE, lon });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain('lon: must be between -180 and 180');
    });

    it.each([Number.NaN, Number.POSITIVE_INFINITY, '40.7'])(
      'rejects the non-finite lat %s',
      (lat) => {
        const result = validateChallenge({ ...VALID_CHALLENGE, lat });

        expect(result.errors).toContain('lat: must be a finite number');
      },
    );
  });

  describe('tolerance and precision', () => {
    it('rejects a negative tolerance', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        toleranceYears: -1,
      });

      expect(result.errors).toContain('toleranceYears: must be zero or greater');
    });

    it('accepts a zero tolerance, which means exact-year only', () => {
      expect(
        validateChallenge({ ...VALID_CHALLENGE, toleranceYears: 0 }).valid,
      ).toBe(true);
    });

    it.each([0, -5])(
      'rejects a place precision of %i km',
      (placePrecisionKm) => {
        const result = validateChallenge({
          ...VALID_CHALLENGE,
          placePrecisionKm,
        });

        expect(result.errors).toContain(
          'placePrecisionKm: must be greater than zero',
        );
      },
    );
  });

  describe('media', () => {
    it('rejects an empty media array', () => {
      const result = validateChallenge({ ...VALID_CHALLENGE, media: [] });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        'media: must be an array with at least one item',
      );
    });

    it('rejects media that is not an array', () => {
      const result = validateChallenge({ ...VALID_CHALLENGE, media: MEDIA });

      expect(result.errors).toContain(
        'media: must be an array with at least one item',
      );
    });

    it('accepts several images, such as a photograph plus a map extract', () => {
      expect(
        validateChallenge({ ...VALID_CHALLENGE, media: [MEDIA, MEDIA] }).valid,
      ).toBe(true);
    });

    it('rejects a media item that is not an object', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        media: [MEDIA.url],
      });

      expect(result.errors).toContain('media[0]: must be a plain object');
    });

    it('rejects a media item with no licence code', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        media: [omitField(MEDIA, 'licenceCode')],
      });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        'media[0].licenceCode: must be a non-empty string',
      );
    });

    it.each(['MIT', 'CC-BY-2.0', 'cc0-1.0', 'Public domain'])(
      'rejects the unapproved licence %s',
      (licenceCode) => {
        const result = validateChallenge({
          ...VALID_CHALLENGE,
          media: [{ ...MEDIA, licenceCode }],
        });

        expect(result.valid).toBe(false);
        expect(result.errors).toContain(
          `media[0].licenceCode: "${licenceCode}" is not in the licence allowlist (PD, CC0-1.0, CC-BY-4.0, CC-BY-SA-4.0)`,
        );
      },
    );

    it.each(['PD', 'CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0'])(
      'accepts the allowlisted licence %s',
      (licenceCode) => {
        expect(
          validateChallenge({
            ...VALID_CHALLENGE,
            media: [{ ...MEDIA, licenceCode }],
          }).valid,
        ).toBe(true);
      },
    );

    it('rejects a blank creator or credit line', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        media: [{ ...MEDIA, creator: ' ', displayCredit: '' }],
      });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        'media[0].creator: must be a non-empty string',
      );
      expect(result.errors).toContain(
        'media[0].displayCredit: must be a non-empty string',
      );
    });

    it('reports every bad media item, not just the first', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        media: [{ ...MEDIA, licenceCode: 'MIT' }, omitField(MEDIA, 'url')],
      });

      expect(result.errors).toContain(
        'media[0].licenceCode: "MIT" is not in the licence allowlist (PD, CC0-1.0, CC-BY-4.0, CC-BY-SA-4.0)',
      );
      expect(result.errors).toContain('media[1].url: must be a non-empty string');
    });
  });

  describe('sources', () => {
    it.each([[[], false], [[SOURCE_RECORD], false], [[SOURCE_RECORD, SOURCE_DATE], true]])(
      'counts the citations in %o',
      (sources, expectedValid) => {
        const result = validateChallenge({ ...VALID_CHALLENGE, sources });

        if (expectedValid) {
          expect(result.valid).toBe(true);
          return;
        }

        expect(result.valid).toBe(false);
        expect(result.errors).toContain(
          'sources: must contain at least two items',
        );
      },
    );

    it('rejects sources that is not an array', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        sources: SOURCE_RECORD,
      });

      expect(result.errors).toContain(
        'sources: must be an array with at least two items',
      );
    });

    it('rejects a source with no label', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        sources: [SOURCE_RECORD, omitField(SOURCE_DATE, 'label')],
      });

      expect(result.valid).toBe(false);
      expect(result.errors).toContain(
        'sources[1].label: must be a non-empty string',
      );
    });

    it('rejects a source that is not an object', () => {
      const result = validateChallenge({
        ...VALID_CHALLENGE,
        sources: [SOURCE_RECORD, SOURCE_DATE.url],
      });

      expect(result.errors).toContain('sources[1]: must be a plain object');
    });
  });

  describe('aggregation, purity and determinism', () => {
    it('collects every error in a single pass', () => {
      const broken = {
        ...VALID_CHALLENGE,
        id: '',
        difficulty: 9,
        lat: 91,
        lon: 181,
        yearEarliest: 2010,
        yearLatest: 1900,
        media: [],
        sources: [SOURCE_RECORD],
      };

      const result = validateChallenge(broken);

      expect(result.valid).toBe(false);
      expect(result.errors).toHaveLength(7);
      expect(result.errors).toEqual([
        'id: must be a non-empty string',
        'difficulty: must be an integer between 1 and 5',
        'yearEarliest: must not be later than yearLatest',
        'lat: must be between -90 and 90',
        'lon: must be between -180 and 180',
        'media: must be an array with at least one item',
        'sources: must contain at least two items',
      ]);
    });

    it('does not mutate the value it validates', () => {
      const candidate = {
        ...VALID_CHALLENGE,
        media: [{ ...MEDIA, licenceCode: 'MIT' }],
      };
      const snapshot = JSON.parse(JSON.stringify(candidate)) as unknown;

      validateChallenge(candidate);

      expect(candidate).toStrictEqual(snapshot);
    });

    it('is deterministic across repeated calls', () => {
      const broken = { ...VALID_CHALLENGE, lat: 91, latitude: 0 };

      expect(validateChallenge(broken)).toStrictEqual(
        validateChallenge(broken),
      );
    });

    it('ignores unknown extra fields', () => {
      const extended = { ...VALID_CHALLENGE, verificationStatus: 'published' };

      expect(validateChallenge(extended).valid).toBe(true);
    });
  });
});
