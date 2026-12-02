import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const BUTTON_CLASS =
  'w-full border border-archive-ink px-5 py-2.5 text-left font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper';

const QUIET_BUTTON_CLASS =
  'w-full border border-archive-rule px-5 py-2.5 text-left font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] text-archive-ink-soft transition-colors hover:border-archive-ink hover:text-archive-ink';

interface PauseOverlayProps {
  /** Only the host can lift the pause, so only the host is offered it. */
  readonly isHost: boolean;
  readonly onResume: () => void;
  readonly onLeave: () => void;
}

/**
 * The room, frozen.
 *
 * Structurally this is the 8bitcn pause menu: a titled panel with a vertical
 * stack of actions. It is not their component, and three things are different on
 * purpose — the panel is a ruled sheet rather than a pixel card, the actions are
 * our ledger buttons rather than icon buttons, and this is a real dialog.
 *
 * That last point matters most. Their block is a plain card with no overlay, no
 * `role="dialog"`, no focus management and no Escape, so a keyboard user can tab
 * straight into the frozen board behind it. Here the scrim covers the round, the
 * panel traps Tab, Escape resumes for the host, and focus returns to wherever it
 * was when the pause is lifted.
 */
export function PauseOverlay({
  isHost,
  onResume,
  onLeave,
}: PauseOverlayProps) {
  const panel = useRef<HTMLDivElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);

  // Focus moves into the dialog on mount and back where it came from on exit:
  // a pause that drops the keyboard somewhere on the page is a trap in itself.
  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (isHost) {
      resumeButton.current?.focus();
    } else {
      panel.current?.querySelector<HTMLElement>('button')?.focus();
    }

    return () => {
      previous?.focus();
    };
  }, [isHost]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && isHost) {
        event.preventDefault();
        onResume();
        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const focusable = [
        ...(panel.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled])',
        ) ?? []),
      ];

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (first === undefined || last === undefined) {
        return;
      }

      // Wraps at both ends, so Tab and Shift+Tab stay inside the dialog.
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isHost, onResume]);

  /*
   * Portalled to `body`, not nested in the round view.
   *
   * The round view is `position: fixed`, which makes it a stacking context at
   * `z-index: auto`. A scrim inside it can then never outrank a sibling of that
   * view, so the dust layer at `z-30` painted over this dialog's copy however
   * high the scrim's own `z-50` was — the pause menu had specks floating across
   * its text. At the root the scrim's 50 beats the dust's 30, which is the band
   * the layout intends.
   */
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-archive-ink/45 px-6 py-10">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-title"
        aria-describedby="pause-copy"
        className="w-full max-w-sm border border-archive-rule bg-archive-paper p-6 sm:p-8"
      >
        <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
          Session suspended
        </p>

        <h2
          id="pause-title"
          className="mt-2 font-archive-serif text-3xl leading-tight"
        >
          Round paused
        </h2>

        <div aria-hidden="true" className="mt-4 h-px w-full bg-archive-rule" />

        <p
          id="pause-copy"
          className="mt-4 text-base leading-relaxed text-archive-ink-soft"
        >
          {isHost
            ? 'The clock is frozen for everyone and the room takes no guesses until you resume.'
            : 'The host has frozen the clock. Guessing reopens when they resume the round.'}
        </p>

        <div className="mt-6 grid gap-2">
          {isHost ? (
            <button
              ref={resumeButton}
              type="button"
              className={BUTTON_CLASS}
              onClick={onResume}
            >
              Resume round
            </button>
          ) : (
            <p className="border border-archive-rule px-5 py-2.5 font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              Waiting for the host
            </p>
          )}

          <button type="button" className={QUIET_BUTTON_CLASS} onClick={onLeave}>
            Leave room
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
