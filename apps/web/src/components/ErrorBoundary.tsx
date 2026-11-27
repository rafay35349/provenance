import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

import { clearStoredRoomCode } from '../lib/room';

interface ErrorBoundaryProps {
  readonly children: ReactNode;
  /** Named in the compact fallback, e.g. "The map". */
  readonly label?: string;
  /**
   * Keeps the surrounding view: for a panel inside a screen rather than the
   * whole page, so a failed map does not take the plate with it.
   */
  readonly compact?: boolean;
}

interface ErrorBoundaryState {
  readonly failed: boolean;
}

/**
 * The last line of defence.
 *
 * React unmounts the whole tree when a render throws, which is what a white
 * screen is. A boundary turns that into a page the visitor can act on: reload,
 * or drop the remembered room and start again at the front desk.
 *
 * Two shapes, because two failures deserve different answers. The root boundary
 * replaces the app; the `compact` one used around the map sits inside the
 * round's frame and leaves the plate, the year field and the dossier usable.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  override state: Readonly<ErrorBoundaryState> = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      '[boundary]',
      this.props.label ?? 'app',
      error,
      info.componentStack,
    );
  }

  private readonly reload = (): void => {
    window.location.reload();
  };

  private readonly backToRegister = (): void => {
    // The room code is what would take the visitor straight back into the view
    // that just failed; the profile is kept, so the seat can be reclaimed.
    clearStoredRoomCode();
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }

    if (this.props.compact === true) {
      return (
        <div className="absolute inset-0 flex items-center justify-center bg-archive-paper p-6">
          <p className="max-w-xs text-center font-archive-mono text-[0.5625rem] uppercase leading-relaxed tracking-[0.16em] text-archive-ink-soft">
            {this.props.label ?? 'This panel'} could not be drawn. The rest of
            the room is still here.
          </p>
        </div>
      );
    }

    return (
      <main className="flex min-h-dvh items-start justify-center px-6 py-16">
        <section className="w-full max-w-2xl border border-archive-rule bg-archive-paper-deep/40 px-8 py-10 sm:px-10">
          <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
            Archive · interruption
          </p>

          <h1 className="mt-2 font-archive-serif text-2xl leading-tight">
            The page could not be drawn
          </h1>

          <p className="mt-4 font-archive-serif text-base leading-relaxed text-archive-ink-soft">
            Something in this view failed while rendering. The room itself is
            unaffected: a reload puts you back in the same seat.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={this.reload}
              className="border border-archive-ink bg-archive-ink px-6 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] text-archive-paper transition-colors hover:bg-archive-paper hover:text-archive-ink"
            >
              Reload
            </button>

            <button
              type="button"
              onClick={this.backToRegister}
              className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft underline decoration-archive-rule underline-offset-4 transition-colors hover:text-archive-ink"
            >
              Back to the register
            </button>
          </div>
        </section>
      </main>
    );
  }
}
