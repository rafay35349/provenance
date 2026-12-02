import type { ISourceOptions } from '@tsparticles/engine';
import {
  Particles,
  ParticlesProvider,
  useParticlesProvider,
} from '@tsparticles/react';
import { loadSlim } from '@tsparticles/slim';
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';

/**
 * Dust in the reading room.
 *
 * The archive's paper is a flat, bright ground, so dust cannot be white: a
 * paper-white speck disappears into `#f4ebd8` and the effect costs a library for
 * nothing. These are ink specks (`#221f1a`), which is what dust actually looks
 * like when it catches a raking light on cream paper, and it keeps the palette
 * at paper/ink.
 *
 * This layer floats *above* the shell, not behind it. Behind it was correct on
 * paper and useless in practice: the sheet and the map are opaque, so the only
 * place a mote could show was the margin, which read as a background texture
 * rather than as air in the room. Above the shell it crosses the plate, the map
 * and the type, so it needs to be quieter than the backdrop version was. These
 * are 10-20%; the first pass above the shell ran 6-14% and read as almost
 * nothing on a desktop monitor, which is the same failure as invisible.
 *
 * `z-30` is the one value that makes it both visible and unobtrusive. The
 * overlays already own the higher bands — reveal flash and sound toggle at 40,
 * the round card and pause dialog at 50, the connection banner at 60 — and dust
 * across a dialog's copy would read as a dirty window rather than as atmosphere.
 * So it covers every ordinary screen and ducks under anything modal.
 *
 * Nothing here is interactive: no hover, no click, no collisions and no links
 * between particles, and the frame is `pointer-events-none` and `aria-hidden`,
 * so it is atmosphere, not content and not an obstacle.
 *
 * `fpsLimit` is 30. Dust this slow does not need 60 frames to look right, and
 * halving the tick halves the only cost this layer has.
 */
const DUST_OPTIONS: ISourceOptions = {
  fullScreen: { enable: false },
  detectRetina: true,
  fpsLimit: 30,
  particles: {
    // A fixed count rather than a density: the same specks read as sparse on a
    // large monitor and denser on a phone, which is the right direction for
    // both, and the count never spikes on a 4K screen.
    number: { value: 90, density: { enable: false } },
    // The engine paints through `paint`: a top-level `color` is silently
    // ignored (the options type has an index signature, so it compiles) and
    // every speck falls back to white, which is invisible on this paper.
    paint: { color: { value: '#221f1a' } },
    shape: { type: 'circle' },
    opacity: {
      value: { min: 0.1, max: 0.2 },
      // A slow, unsynchronised flicker, so no two specks brighten together.
      animation: { enable: true, speed: 0.25, sync: false, startValue: 'random' },
    },
    size: { value: { min: 0.9, max: 2.4 } },
    move: {
      enable: true,
      // Upward, with `straight: false` for a slight drift, and `random` so each
      // speck picks its own speed inside the range.
      direction: 'top',
      speed: { min: 0.2, max: 0.7 },
      random: true,
      straight: false,
      outModes: { default: 'out' },
    },
  },
  interactivity: {
    events: {
      onHover: { enable: false },
      onClick: { enable: false },
    },
  },
};

/** Tracks the OS setting, including a change made while the page is open. */
function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );

  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');

    const onChange = (event: MediaQueryListEvent): void => {
      setReduce(event.matches);
    };

    setReduce(query.matches);
    query.addEventListener('change', onChange);

    return () => {
      query.removeEventListener('change', onChange);
    };
  }, []);

  return reduce;
}

/**
 * The canvas itself, mounted only once the engine has its plugins.
 *
 * `Particles` loads a container into the div carrying this component's `id`, so
 * the div must have a size before the engine measures it: hence `absolute
 * inset-0` against the fixed frame below.
 */
function DustCanvas(): ReactElement | null {
  const { loaded } = useParticlesProvider();

  if (!loaded) {
    return null;
  }

  return (
    <Particles
      id="archive-dust"
      className="archive-dust absolute inset-0 h-full w-full"
      options={DUST_OPTIONS}
    />
  );
}

/**
 * Dust motes for the whole window.
 *
 * Reduced motion does not slow the particles down or dim them: it never mounts
 * the engine at all, so a visitor who asked for stillness gets the static paper
 * and no canvas, no loop, and no JavaScript for it.
 */
export function DustLayer(): ReactElement | null {
  const reduceMotion = usePrefersReducedMotion();

  if (reduceMotion) {
    return null;
  }

  return (
    <ParticlesProvider init={loadSlim}>
      {/*
       * The frame the canvas measures itself against. `inset-0` rather than the
       * backdrop's `-inset-48` overscan: overscanning let motes drift in from
       * outside the paper's frame, and now that the paper fills the window
       * there is nothing outside it to drift in from.
       */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-30">
        <DustCanvas />
      </div>
    </ParticlesProvider>
  );
}
