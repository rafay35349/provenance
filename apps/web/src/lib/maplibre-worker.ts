import { setWorkerUrl } from 'maplibre-gl';

/**
 * MapLibre v6 loads its worker from a sibling file resolved at runtime through
 * `import.meta.url`, which a bundler moves and renames. Under Vite that fails
 * twice over: dependency pre-bundling puts the library in `.vite/deps`, and the
 * production build never emits the worker at all — so vector tiles silently
 * never load and only the background paints.
 *
 * `?worker&url` (not a plain `?url`) routes the file through Vite's worker
 * pipeline, which bundles its relative `./maplibre-gl-shared.mjs` import into a
 * self-contained chunk. Emitting the file verbatim leaves that import dangling.
 *
 * Imported for its side effect, once, before the first Map is constructed.
 */
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(workerUrl);
