-- Curated historical challenges.
--
-- The columns mirror the `Challenge` interface in packages/content/src/schema.ts
-- field for field, including the camelCase names: a row is a Challenge minus the
-- two JSON parses, so no translation layer can silently rename a field.
--
-- `media` and `sources` hold JSON arrays as TEXT, because they are arrays of
-- objects and D1 is SQLite. The CHECKs here guard *structure* (a number in the
-- difficulty range, parseable JSON); the content rules (licence allowlist, at
-- least two sources, coordinate and precision ranges) stay in
-- `validateChallenge`, which the seed runs on every record. Encoding them twice
-- would let the two copies drift.
--
-- INTEGER affinity on the year fields: a whole year stays an integer, and a
-- fractional value is stored as REAL rather than truncated, so the column type
-- never silently changes the data.

CREATE TABLE IF NOT EXISTS challenges (
  id               TEXT    PRIMARY KEY,
  title            TEXT    NOT NULL,
  description      TEXT    NOT NULL,
  year             INTEGER NOT NULL,
  yearEarliest     INTEGER NOT NULL,
  yearLatest       INTEGER NOT NULL,
  toleranceYears   INTEGER NOT NULL,
  lat              REAL    NOT NULL,
  lon              REAL    NOT NULL,
  placeDisplay     TEXT    NOT NULL,
  placePrecisionKm REAL    NOT NULL,
  explanation      TEXT    NOT NULL,
  dateReasoning    TEXT    NOT NULL,
  difficulty       INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
  category         TEXT    NOT NULL,
  eraBucket        TEXT    NOT NULL,
  media            TEXT    NOT NULL CHECK (json_valid(media) AND json_array_length(media) > 0),
  sources          TEXT    NOT NULL CHECK (json_valid(sources))
);
