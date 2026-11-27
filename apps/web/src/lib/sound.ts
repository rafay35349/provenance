/**
 * The room's voice.
 *
 * Four cues, synthesised rather than loaded: an oscillator and a gain envelope
 * per note means no assets, no network request and no licensing, and the whole
 * module is smaller than one WAV.
 *
 * Two browser rules shape this file. An `AudioContext` starts suspended until a
 * gesture, so `installSoundUnlock` resumes it on the first pointerdown; and a
 * suspended context must never throw into React, so every entry point swallows
 * its own failures — sound is a garnish, never a dependency.
 */

export type SoundCue = 'round' | 'lock' | 'reveal' | 'final';

const MUTED_KEY = 'heg.muted';
const MASTER_GAIN = 0.05;
/** Absorbs StrictMode's double mount without hiding a genuine repeat. */
const CUE_THROTTLE_MS = 250;

interface Tone {
  readonly frequency: number;
  readonly at: number;
  readonly duration: number;
  readonly type: OscillatorType;
  readonly gain: number;
}

/**
 * Notes as intervals, not as event sounds: a rising pair opens a round, a single
 * tick files a guess, a low fifth lands the answer, a triad ends the sitting.
 */
const CUES: Readonly<Record<SoundCue, readonly Tone[]>> = {
  round: [
    { frequency: 392, at: 0, duration: 0.12, type: 'triangle', gain: 0.9 },
    { frequency: 587.33, at: 0.1, duration: 0.16, type: 'triangle', gain: 0.7 },
  ],
  lock: [{ frequency: 880, at: 0, duration: 0.06, type: 'square', gain: 0.25 }],
  reveal: [
    { frequency: 196, at: 0, duration: 0.28, type: 'sine', gain: 0.9 },
    { frequency: 293.66, at: 0.06, duration: 0.3, type: 'triangle', gain: 0.5 },
  ],
  final: [
    { frequency: 392, at: 0, duration: 0.16, type: 'triangle', gain: 0.7 },
    { frequency: 493.88, at: 0.12, duration: 0.16, type: 'triangle', gain: 0.7 },
    { frequency: 587.33, at: 0.24, duration: 0.32, type: 'triangle', gain: 0.7 },
  ],
};

type AudioContextConstructor = typeof AudioContext;

let context: AudioContext | null = null;
let master: GainNode | null = null;
let lastCue: { readonly cue: SoundCue; readonly at: number } | null = null;

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

let muted = readMuted();

export function isSoundMuted(): boolean {
  return muted;
}

export function setSoundMuted(value: boolean): void {
  muted = value;

  try {
    window.localStorage.setItem(MUTED_KEY, value ? '1' : '0');
  } catch {
    // Storage blocked; the toggle still holds for this page.
  }

  if (value) {
    void context?.suspend().catch(() => undefined);
  } else {
    ensureContext();
  }
}

function ensureContext(): AudioContext | null {
  try {
    if (context === null) {
      const Constructor: AudioContextConstructor | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: AudioContextConstructor })
          .webkitAudioContext;

      if (Constructor === undefined) {
        return null;
      }

      context = new Constructor();
      master = context.createGain();
      master.gain.value = MASTER_GAIN;
      master.connect(context.destination);
    }

    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined);
    }

    return context;
  } catch {
    return null;
  }
}

export function playCue(cue: SoundCue): void {
  if (muted) {
    return;
  }

  const now = Date.now();

  if (
    lastCue !== null &&
    lastCue.cue === cue &&
    now - lastCue.at < CUE_THROTTLE_MS
  ) {
    return;
  }

  lastCue = { cue, at: now };

  const audio = ensureContext();

  if (audio === null || master === null) {
    return;
  }

  try {
    const start = audio.currentTime;

    for (const tone of CUES[cue]) {
      const oscillator = audio.createOscillator();
      const envelope = audio.createGain();
      const toneStart = start + tone.at;
      const toneEnd = toneStart + tone.duration;

      oscillator.type = tone.type;
      oscillator.frequency.value = tone.frequency;

      // An exponential ramp cannot reach zero, so it approaches silence.
      envelope.gain.setValueAtTime(0.0001, toneStart);
      envelope.gain.exponentialRampToValueAtTime(tone.gain, toneStart + 0.01);
      envelope.gain.exponentialRampToValueAtTime(0.0001, toneEnd);

      oscillator.connect(envelope);
      envelope.connect(master);

      oscillator.start(toneStart);
      oscillator.stop(toneEnd + 0.02);
    }
  } catch {
    // A cue that cannot play is not an error the room needs to hear about.
  }
}

/**
 * Resumes the context on the first gesture.
 *
 * Hosting a room unlocks audio with the Start press; a guest who joins mid-round
 * has not clicked anything yet, so this is what makes their first cue audible.
 */
export function installSoundUnlock(): () => void {
  const unlock = (): void => {
    if (!muted) {
      ensureContext();
    }
  };

  window.addEventListener('pointerdown', unlock, { once: true });

  return () => {
    window.removeEventListener('pointerdown', unlock);
  };
}
