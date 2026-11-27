import { useCallback, useEffect, useState } from 'react';

import {
  installSoundUnlock,
  isSoundMuted,
  playCue,
  setSoundMuted,
} from '../lib/sound';

/**
 * The room's mute switch.
 *
 * Fixed to the bottom-left so it is reachable during a round, when the round's
 * own layout covers the whole window and the lobby's footer is gone. It renders
 * as a hairline label rather than a speaker glyph: the app has no icon set, and
 * one more word in Courier is more honest than an emoji standing in for one.
 */
export function SoundToggle() {
  const [muted, setMuted] = useState(isSoundMuted);

  // The first gesture unlocks the context; browsers suspend it until then.
  useEffect(() => installSoundUnlock(), []);

  const toggle = useCallback(() => {
    const next = !isSoundMuted();

    setSoundMuted(next);
    setMuted(next);

    // Turning sound back on answers immediately, with the click as its gesture.
    if (!next) {
      playCue('lock');
    }
  }, []);

  return (
    <button
      type="button"
      aria-pressed={!muted}
      onClick={toggle}
      className="fixed bottom-4 left-4 z-40 border border-archive-rule bg-archive-paper/90 px-2 py-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft transition-colors hover:border-archive-ink hover:text-archive-ink"
    >
      Sound · {muted ? 'off' : 'on'}
    </button>
  );
}
