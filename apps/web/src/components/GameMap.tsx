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

/** A placed guess, in degrees. */
export interface GuessPoint {
  readonly lat: number;
  readonly lon: number;
}

interface GameMapProps {
  /** Where the player has planted their crosshair; `null` for none yet. */
  readonly guess?: GuessPoint | null | undefined;
  /**
   * Called on every map click while present. Absent means the map is read-only:
   * the test route renders it without a handler.
   */
  readonly onGuessLocation?:
    | ((lat: number, lon: number) => void)
    | undefined;
}

/**
 * A crosshair drawn from tokens rather than the library's default speech-bubble
 * pin: two hairlines and an accent dot, no shadow, no radius, no image.
 */
function createGuessMarker(): HTMLDivElement {
  const marker = document.createElement('div');
  marker.setAttribute('aria-hidden', 'true');
  marker.style.cssText = 'position:relative;width:18px;height:18px;pointer-events:none;';

  const horizontal = document.createElement('span');
  horizontal.style.cssText =
    'position:absolute;left:0;right:0;top:8px;height:1px;background:var(--color-archive-accent);';

  const vertical = document.createElement('span');
  vertical.style.cssText =
    'position:absolute;top:0;bottom:0;left:8px;width:1px;background:var(--color-archive-accent);';

  const dot = document.createElement('span');
  dot.style.cssText =
    'position:absolute;inset:6px;background:var(--color-archive-accent);';

  marker.append(horizontal, vertical, dot);

  return marker;
}

/**
 * The map surface: flat, archival, and — when given a handler — a place to put
 * a guess. It owns no game state; the point comes in as a prop and goes out
 * through the callback.
 */
export function GameMap({ guess = null, onGuessLocation }: GameMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  // The click listener is registered once, for the life of the map, and reads
  // the current callback through a ref. Putting the callback in the effect's
  // dependencies would rebuild the map — and its WebGL context — on every
  // render, because callers pass an inline arrow.
  const onGuessRef = useRef<((lat: number, lon: number) => void) | null>(null);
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

    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();

    const onClick = (event: maplibregl.MapMouseEvent): void => {
      const handler = onGuessRef.current;

      if (handler === null) {
        return;
      }

      handler(event.lngLat.lat, event.lngLat.lng);
    };

    // v6 reports a missing WebGL2 context and tile failures through this event;
    // typed from the event map rather than a hand-written shape, which the
    // listener overloads do not accept.
    const onError = (event: maplibregl.MapEventType['error']): void => {
      console.error('[map]', event.error);
    };

    map.on('click', onClick);
    map.on('error', onError);

    // StrictMode mounts effects twice in development: without this the first
    // map keeps its WebGL context and its tile requests alive.
    return () => {
      map.off('click', onClick);
      map.off('error', onError);
      markerRef.current?.remove();
      markerRef.current = null;
      mapRef.current = null;
      map.remove();
    };
  }, []);

  // Keep the listener's view of the callback current, and show the picking
  // cursor only while the map is actually accepting a guess.
  useEffect(() => {
    onGuessRef.current = onGuessLocation ?? null;

    const canvas = mapRef.current?.getCanvas();

    if (canvas !== undefined) {
      canvas.style.cursor = onGuessLocation === undefined ? '' : 'crosshair';
    }
  }, [onGuessLocation]);

  useEffect(() => {
    const map = mapRef.current;

    if (map === null) {
      return;
    }

    if (guess === null) {
      if (markerRef.current !== null) {
        markerRef.current.remove();
        markerRef.current = null;
      }

      return;
    }

    if (markerRef.current === null) {
      markerRef.current = new maplibregl.Marker({
        element: createGuessMarker(),
        anchor: 'center',
      })
        .setLngLat([guess.lon, guess.lat])
        .addTo(map);

      return;
    }

    markerRef.current.setLngLat([guess.lon, guess.lat]);
  }, [guess]);

  return (
    <div className="absolute inset-0 bg-archive-paper">
      {/*
       * Sizing wrapper, deliberately not the map element: maplibre-gl.css sets
       * `.maplibregl-map { position: relative }` on whatever container it is
       * given, which overrides `absolute inset-0` and leaves the box 0px tall —
       * the map then quietly renders at its 400x300 fallback. So the outer div
       * owns the box and the map fills it with height: 100%.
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
