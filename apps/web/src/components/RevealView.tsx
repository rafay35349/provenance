import type { ClientMessage, RoomState } from '@heg/game-core';
import { calculateDistanceKm } from '@heg/game-core';
import { useEffect, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { useCountUp } from '../hooks/useCountUp';
import type { RevealResult } from '../hooks/useGameSocket';
import { formatKilometres, formatYearDelta } from '../lib/format';
import { playCue } from '../lib/sound';
import { ErrorBoundary } from './ErrorBoundary';
import { GameMap } from './GameMap';
import { Stamp } from './Stamp';

/** The editorial button shape, as used on the register and in the lobby. */
const BUTTON_CLASS =
  'border border-archive-ink px-5 py-2 font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em] transition-colors hover:bg-archive-ink hover:text-archive-paper disabled:cursor-not-allowed disabled:border-archive-rule disabled:text-archive-ink-soft disabled:hover:bg-transparent disabled:hover:text-archive-ink-soft';

/**
 * Desktop panel bounds, in pixels.
 *
 * The dossier keeps a readable measure and the map keeps enough room to read a
 * pin, so the divider can never squeeze either side out of existence.
 */
const DEFAULT_PANEL_WIDTH = 480;
const MIN_PANEL_WIDTH = 320;
const MIN_MAP_WIDTH = 320;
const KEYBOARD_STEP = 32;

/** Keeps the drag inside the bounds even when the window is very narrow. */
function clampPanelWidth(value: number): number {
  const widest = Math.max(MIN_PANEL_WIDTH, window.innerWidth - MIN_MAP_WIDTH);

  return Math.min(Math.max(value, MIN_PANEL_WIDTH), widest);
}

/**
 * The plate's catalogue number, read off the filename the Worker already serves.
 *
 * No protocol change: `evidence.mediaUrl` ends in the plate's own name, and the
 * Rijksmuseum prefix is dropped so the tab reads like an accession, not a path.
 */
function plateIdOf(mediaUrl: string | null | undefined, roundIndex: number): string {
  if (typeof mediaUrl === 'string') {
    const stem = /([^/]+)\.[a-z0-9]+$/i.exec(mediaUrl)?.[1];

    if (stem !== undefined) {
      return stem.replace(/^rijks-/i, '').toUpperCase();
    }
  }

  return String(roundIndex + 1).padStart(3, '0');
}

interface VerdictRowProps {
  readonly label: string;
  readonly value: ReactNode;
}

/** One line of the case file's ledger: label, dotted leader, value. */
function VerdictRow({ label, value }: VerdictRowProps) {
  return (
    <div className="flex items-baseline gap-3 py-1">
      <dt className="shrink-0 text-archive-ink-soft">{label}</dt>
      <span
        aria-hidden="true"
        className="h-px min-w-4 flex-1 border-b border-dotted border-archive-rule"
      />
      <dd className="shrink-0 text-archive-ink">{value}</dd>
    </div>
  );
}

interface RevealViewProps {
  readonly state: RoomState;
  readonly sessionId: string;
  /** `null` when the room was re-entered mid-reveal: state alone has no answer. */
  readonly reveal: RevealResult | null;
  /** False while the socket is down: advancing would be a lost press. */
  readonly connected: boolean;
  readonly onSend: (message: ClientMessage) => boolean;
}

/**
 * The dossier that opens after the lock: the plate, both pins, how the date was
 * fixed, and what it was worth.
 *
 * Two marks on the map, not two colours: a crosshair for the guess and a square
 * for the truth, so the comparison survives a greyscale print.
 *
 * The split between dossier and map is draggable and can be collapsed. Both are
 * plain React state plus window mouse listeners — a divider is a few lines of
 * arithmetic, and a chart library would drag in a design system with it.
 */
export function RevealView({
  state,
  sessionId,
  reveal,
  connected,
  onSend,
}: RevealViewProps) {
  const [panelWidth, setPanelWidth] = useState(DEFAULT_PANEL_WIDTH);
  const [mapCollapsed, setMapCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);

  // One chord per reveal; the cue module absorbs StrictMode's double mount.
  useEffect(() => {
    playCue('reveal');
  }, []);

  // The drag lives on the window, not the divider: the pointer routinely runs
  // ahead of the handle, and a mousedown/mousemove pair on the handle itself
  // would drop the drag the moment it did.
  useEffect(() => {
    if (!dragging) {
      return undefined;
    }

    const handleMove = (event: MouseEvent): void => {
      if (mapCollapsed) {
        return;
      }

      setPanelWidth(clampPanelWidth(event.clientX));
    };

    const handleUp = (): void => {
      setDragging(false);
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);

    const { body } = document;
    const previousUserSelect = body.style.userSelect;
    const previousCursor = body.style.cursor;

    body.style.userSelect = 'none';
    body.style.cursor = 'col-resize';

    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      body.style.userSelect = previousUserSelect;
      body.style.cursor = previousCursor;
    };
  }, [dragging, mapCollapsed]);

  const me = state.players[sessionId];
  const isHost = me?.isHost === true;
  const ownGuess = state.guesses[sessionId];

  const answer = reveal?.answer ?? null;
  const evidence = reveal?.evidence ?? null;
  const roundPoints = reveal?.scores[sessionId] ?? 0;
  const roundIndex = reveal?.roundIndex ?? state.currentRoundIndex;
  const caseNumber = String(roundIndex + 1).padStart(3, '0');
  const plateId = plateIdOf(evidence?.mediaUrl, roundIndex);

  // Both halves of the comparison are already here: the authority sends the
  // answer, and the projection sends back our own guess. `calculateDistanceKm`
  // is the same pure function the Worker scores with, so the number on the
  // dossier is the number the points were earned from.
  const distanceKm =
    ownGuess !== undefined && answer !== null
      ? calculateDistanceKm(ownGuess.lat, ownGuess.lon, answer.lat, answer.lon)
      : null;

  const yearDelta =
    ownGuess !== undefined && answer !== null
      ? Math.abs(ownGuess.year - answer.year)
      : null;

  const totalScore = me?.score ?? 0;
  const countedRound = useCountUp(roundPoints, 0);
  const countedTotal = useCountUp(totalScore, totalScore - roundPoints);

  const rankings = Object.values(state.players).sort(
    (left, right) => right.score - left.score || left.seat - right.seat,
  );

  // A custom property rather than an inline width: the width must not apply on
  // the stacked narrow-screen layout, where the panel is full-width.
  const rootStyle = {
    '--panel-width': `${String(panelWidth)}px`,
  } as CSSProperties;

  return (
    <div
      className="fixed inset-0 flex flex-col bg-archive-paper md:flex-row"
      style={rootStyle}
    >
      {/* One wash of paper as the dossier opens; hidden for reduced motion. */}
      <div
        aria-hidden="true"
        className="archive-reveal-flash pointer-events-none fixed inset-0 z-40 bg-archive-paper"
      />

      <section
        className={`flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5 md:order-1 md:flex-none md:border-r md:border-archive-rule md:px-8 md:py-8 ${
          mapCollapsed ? 'md:w-full' : 'md:w-[var(--panel-width)]'
        }`}
      >
        <div className="mb-4">
          <p className="inline-block border border-archive-rule bg-archive-paper-deep px-3 py-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.22em] text-archive-ink-soft">
            Case No. {caseNumber}
            {evidence === null ? null : <> · Plate {plateId}</>}
          </p>
        </div>

        <header className="flex items-start justify-between gap-3 border-b border-archive-rule pb-3">
          <div className="min-w-0">
            <p className="font-archive-mono text-[0.625rem] uppercase tracking-[0.28em] text-archive-accent">
              Round {String(roundIndex + 1).padStart(2, '0')} · Revealed
            </p>
            <h1 className="mt-2 font-archive-serif text-2xl leading-tight">
              {evidence?.title ?? 'Round revealed'}
            </h1>
          </div>

          <button
            type="button"
            aria-pressed={mapCollapsed}
            onClick={() => {
              setMapCollapsed((collapsed) => !collapsed);
              setDragging(false);
            }}
            className="shrink-0 border border-archive-rule px-2 py-1 font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft transition-colors hover:border-archive-ink hover:text-archive-ink"
          >
            {mapCollapsed ? 'Show map' : 'Hide map'}
          </button>
        </header>

        {/*
         * `flex-1` alone is not enough: with the dossier stacked above and
         * below it, a short window shrinks the plate to a thumbnail. The
         * minimum is the floor the plate never goes under; past that the panel
         * scrolls, which is the part that can afford to move.
         */}
        {evidence?.mediaUrl !== null && evidence?.mediaUrl !== undefined ? (
          <figure className="mt-4 flex min-h-[55vh] flex-1 flex-col gap-2">
            <div className="relative min-h-0 flex-1 overflow-hidden border border-archive-rule bg-archive-paper p-3">
              <img
                src={evidence.mediaUrl}
                alt={evidence.title}
                className="h-full w-full object-contain"
              />

              {/* Four mounts, the way a print sits in a file. */}
              {[
                'left-2 top-2 border-l-2 border-t-2',
                'right-2 top-2 border-r-2 border-t-2',
                'bottom-2 left-2 border-b-2 border-l-2',
                'bottom-2 right-2 border-b-2 border-r-2',
              ].map((corner) => (
                <span
                  key={corner}
                  aria-hidden="true"
                  className={`pointer-events-none absolute h-3 w-3 border-archive-ink ${corner}`}
                />
              ))}

              {/* Lands with the reveal flash; the screen's one rotation. */}
              <div className="archive-stamp-land absolute right-3 top-3 z-10">
                <Stamp label="Declassified" className="bg-archive-paper" />
              </div>
            </div>

            <figcaption className="flex shrink-0 items-baseline justify-between gap-3 font-archive-mono text-[0.5625rem] uppercase leading-relaxed tracking-[0.16em] text-archive-ink-soft">
              <span>{evidence.mediaCredit}</span>
              <span className="shrink-0">Plate {plateId}</span>
            </figcaption>
          </figure>
        ) : null}

        <div className="mt-4 grid shrink-0 grid-cols-2 gap-4 border-y border-archive-rule py-3">
          <div>
            <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              Your guess
            </p>
            <p className="mt-1 font-archive-mono text-sm">
              {ownGuess === undefined
                ? 'Nothing filed'
                : `${ownGuess.lat.toFixed(2)}, ${ownGuess.lon.toFixed(2)}`}
            </p>
            <p className="font-archive-mono text-sm">
              {ownGuess === undefined ? '—' : ownGuess.year}
            </p>
          </div>

          <div>
            <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent">
              The answer
            </p>
            <p className="mt-1 font-archive-mono text-sm">
              {answer === null
                ? '—'
                : `${answer.lat.toFixed(2)}, ${answer.lon.toFixed(2)}`}
            </p>
            <p className="font-archive-mono text-sm">
              {answer === null ? '—' : answer.year}
            </p>
          </div>
        </div>

        <dl className="mt-4 shrink-0 border-y border-archive-rule py-2 font-archive-mono text-[0.625rem] uppercase tracking-[0.18em]">
          <VerdictRow
            label="Distance"
            value={
              distanceKm === null ? (
                '—'
              ) : (
                <>
                  {formatKilometres(distanceKm)} away
                  {distanceKm < 100 ? (
                    <span className="ml-2 text-archive-accent">Close</span>
                  ) : null}
                </>
              )
            }
          />

          <VerdictRow
            label="Date"
            value={yearDelta === null ? '—' : formatYearDelta(yearDelta)}
          />

          <VerdictRow label="This round" value={`+${String(countedRound)}`} />

          <VerdictRow label="Total" value={String(countedTotal)} />
        </dl>

        {evidence === null ? (
          <p className="mt-4 font-archive-mono text-[0.5625rem] uppercase leading-relaxed tracking-[0.18em] text-archive-ink-soft">
            No dossier for this round — the room was re-entered after the lock
          </p>
        ) : (
          <div className="mt-4 shrink-0 space-y-4">
            <p className="font-archive-serif text-base leading-relaxed text-archive-ink-soft">
              {evidence.description}
            </p>

            <section>
              <h2 className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent">
                The evidence
              </h2>
              <p className="mt-1 font-archive-serif text-base leading-relaxed">
                {evidence.explanation}
              </p>
            </section>

            <section>
              <h2 className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-accent">
                How the date was fixed
              </h2>
              <p className="mt-1 font-archive-serif text-base leading-relaxed">
                {evidence.dateReasoning}
              </p>
            </section>
          </div>
        )}

        <ol className="mt-6 shrink-0 divide-y divide-archive-rule border-t border-archive-rule">
          {rankings.map((player, index) => (
            <li key={player.id} className="flex items-baseline gap-3 py-2">
              <span className="w-6 font-archive-mono text-[0.625rem] text-archive-ink-soft">
                {String(index + 1).padStart(2, '0')}
              </span>

              <span className="min-w-0 flex-1 truncate font-archive-serif text-base">
                {player.displayName}
                {player.id === sessionId ? (
                  <span className="ml-2 font-archive-mono text-[0.5625rem] uppercase tracking-[0.18em] text-archive-ink-soft">
                    you
                  </span>
                ) : null}
              </span>

              <span className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.16em] text-archive-ink-soft">
                +{reveal?.scores[player.id] ?? 0}
              </span>

              <span className="w-14 text-right font-archive-mono text-sm">
                {player.score}
              </span>
            </li>
          ))}
        </ol>

        <div className="mt-6 shrink-0 border-t border-archive-rule pt-4">
          {isHost ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                className={BUTTON_CLASS}
                disabled={!connected}
                onClick={() => {
                  onSend({ type: 'NEXT_ROUND' });
                }}
              >
                Next round
              </button>

              <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
                {connected
                  ? 'Host advances the room'
                  : 'Connection lost — waiting to reconnect'}
              </p>
            </div>
          ) : (
            <p className="font-archive-mono text-[0.5625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
              Waiting for the host…
            </p>
          )}
        </div>
      </section>

      {mapCollapsed ? null : (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the dossier panel"
            aria-valuenow={panelWidth}
            aria-valuemin={MIN_PANEL_WIDTH}
            aria-valuemax={Math.max(
              MIN_PANEL_WIDTH,
              window.innerWidth - MIN_MAP_WIDTH,
            )}
            tabIndex={0}
            title="Drag to resize · double-click to reset"
            onMouseDown={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDoubleClick={() => {
              setPanelWidth(DEFAULT_PANEL_WIDTH);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') {
                event.preventDefault();
                setPanelWidth((width) => clampPanelWidth(width - KEYBOARD_STEP));
              }

              if (event.key === 'ArrowRight') {
                event.preventDefault();
                setPanelWidth((width) => clampPanelWidth(width + KEYBOARD_STEP));
              }
            }}
            className={`hidden w-1 shrink-0 cursor-col-resize focus:outline-none md:order-2 md:block ${
              dragging
                ? 'bg-archive-accent'
                : 'bg-archive-rule hover:bg-archive-accent focus:bg-archive-accent'
            }`}
          />

          <div className="relative h-[38vh] shrink-0 border-b border-archive-rule md:order-3 md:h-auto md:min-w-0 md:flex-1 md:border-b-0">
            {/* The dossier keeps its answer even if the map cannot be drawn. */}
            <ErrorBoundary compact label="The map">
              <GameMap guess={ownGuess ?? null} answer={answer} />
            </ErrorBoundary>
          </div>
        </>
      )}
    </div>
  );
}
