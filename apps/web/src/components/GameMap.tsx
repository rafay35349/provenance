import { GPUInitializationError } from 'maplibre-gl';
import * as maplibregl from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';

// Registers the worker URL before any map exists; see the module for why v6
// cannot find its own worker under a bundler.
import '../lib/maplibre-worker';
import { MAP_STYLE } from '../lib/map-style';

import 'maplibre-gl/dist/maplibre-gl.css';
// After the library's own sheet: these overrides win the cascade on order.
import '../lib/maplibre-theme.css';

/**
 * The map, as a surface: no pins, no year input, no game state. It fills the
 * viewport and stays flat — rotation would imply a 3D atlas this is not.
 *
 * MapLibre v6 is ESM-only and needs WebGL2. When the context is unavailable the
 * constructor throws `GPUInitializationError`, so the failure is caught and
 * turned into a notice instead of an empty canvas that looks like our bug.
 */
export function GameMap() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;

    if (container === null) {
      return;
    }

    let map: maplibregl.Map;

    try {
      map = new maplibregl.Map({
        container,
        style: MAP_STYLE,
        center: [10, 25],
        zoom: 1.4,
        minZoom: 0.5,
        // The tileset stops at z6; past that MapLibre would upscale country
        // outlines into meaningless blur.
        maxZoom: 5.5,
        dragRotate: false,
        pitchWithRotate: false,
        maxPitch: 0,
        attributionControl: {
          // Not compact: the ⓘ toggle is a web-widget shape, and a catalogue
          // label should always be readable rather than expand on click.
          compact: false,
          customAttribution: 'Natural Earth (public domain) · MapLibre GL',
        },
      });
    } catch (error) {
      setFailure(
        error instanceof GPUInitializationError
          ? 'This browser has no WebGL2, so the map cannot be drawn.'
          : 'The map failed to start.',
      );
      return;
    }

    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();

    // v6 reports a missing WebGL2 context and tile failures through this event;
    // typed from the event map rather than a hand-written shape, which the
    // listener overloads do not accept.
    const onError = (event: maplibregl.MapEventType['error']) => {
      console.error('[map]', event.error);
    };

    map.on('error', onError);

    // StrictMode mounts effects twice in development: without this the first
    // map keeps its WebGL context and its tile requests alive.
    return () => {
      map.off('error', onError);
      map.remove();
    };
  }, []);

  return (
    <div className="fixed inset-0 bg-archive-paper">
      {/*
       * Sizing wrapper, deliberately not the map element: maplibre-gl.css sets
       * `.maplibregl-map { position: relative }` on whatever container it is
       * given, which overrides `absolute inset-0` and leaves the box 0px tall —
       * the map then quietly renders at its 400x300 fallback. So the outer div
       * owns the viewport and the map fills it with height: 100%.
       */}
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" />
      </div>

      {/*
       * The body grain sits under this canvas and is therefore invisible here.
       * Re-applying it above keeps the map printed on the same paper as the
       * lobby. Multiply over a light map reads as paper fibre, not as a filter.
       */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 mix-blend-multiply"
        style={{
          backgroundImage: 'var(--texture-grain)',
          backgroundRepeat: 'repeat',
        }}
      />

      {failure !== null ? (
        <div className="absolute inset-0 flex items-center justify-center p-8">
          <p className="max-w-md border border-archive-rule bg-archive-paper px-6 py-4 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
            {failure}
          </p>
        </div>
      ) : null}
    </div>
  );
}
