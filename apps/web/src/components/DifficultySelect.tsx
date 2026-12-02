import { DIFFICULTIES, difficultySettings } from '@heg/game-core';
import type { Difficulty } from '@heg/game-core';

interface DifficultySelectProps {
  readonly value: Difficulty;
  readonly onChange: (value: Difficulty) => void;
  readonly disabled?: boolean;
}

const LABELS: Readonly<Record<Difficulty, string>> = {
  easy: 'Easy',
  normal: 'Normal',
  hard: 'Hard',
};

/**
 * How hard the next game plays.
 *
 * The structure follows the 8bitcn difficulty block — a titled group with one
 * control per level, the chosen one visibly marked, value owned by the caller.
 * The rendering is ours: ledger rows instead of pixel buttons, and the numbers
 * are printed from `difficultySettings`, so the lobby cannot advertise a round
 * length the authority does not actually run.
 *
 * Semantics are a real `radiogroup` rather than selected styling on three
 * buttons: arrow keys move between the levels, the group announces itself as a
 * choice, and the value is readable without seeing which row is darker.
 */
export function DifficultySelect({
  value,
  onChange,
  disabled = false,
}: DifficultySelectProps) {
  return (
    <fieldset className="mt-7" disabled={disabled}>
      <legend className="font-archive-mono text-[0.625rem] uppercase tracking-[0.2em] text-archive-ink-soft">
        Difficulty
      </legend>

      <div className="mt-2 grid gap-1.5">
        {DIFFICULTIES.map((level) => {
          const settings = difficultySettings(level);
          const active = value === level;

          return (
            <label
              key={level}
              className={`archive-focus-row grid cursor-pointer grid-cols-[1.25rem_1fr_auto] items-center gap-3 border px-3 py-2 transition-colors ${
                active
                  ? 'border-archive-ink bg-archive-ink text-archive-paper'
                  : 'border-archive-rule text-archive-ink hover:border-archive-ink'
              } ${disabled ? 'cursor-not-allowed opacity-70' : ''}`}
            >
              <input
                type="radio"
                name="difficulty"
                value={level}
                checked={active}
                disabled={disabled}
                onChange={() => {
                  onChange(level);
                }}
                className="sr-only"
              />

              <span
                aria-hidden="true"
                className={`font-archive-mono text-[0.625rem] ${
                  active ? 'text-archive-paper' : 'text-archive-accent'
                }`}
              >
                {active ? '■' : '□'}
              </span>

              <span className="font-archive-mono text-[0.6875rem] uppercase tracking-[0.2em]">
                {LABELS[level]}
              </span>

              <span
                className={`font-archive-mono text-[0.5625rem] uppercase tracking-[0.14em] ${
                  active ? 'text-archive-paper' : 'text-archive-ink-soft'
                }`}
              >
                {Math.round(settings.durationMs / 1_000)}s · ±
                {settings.toleranceYears}y
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
