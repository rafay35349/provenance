interface StampProps {
  readonly label: string;
  /** Accent for a live condition, ink for one that has settled. */
  readonly tone?: 'accent' | 'ink';
  readonly className?: string;
}

/**
 * A rubber stamp.
 *
 * One per screen. The rotation is the only one in the design, which is what
 * keeps it reading as a mark someone pressed rather than as a style choice.
 * The condition it reports is always also written in prose beside it, so the
 * stamp itself is decorative and hidden from assistive technology.
 */
export function Stamp({ label, tone = 'accent', className = '' }: StampProps) {
  const palette =
    tone === 'accent'
      ? 'border-archive-accent text-archive-accent'
      : 'border-archive-ink text-archive-ink';

  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none inline-block -rotate-[2.5deg] select-none border-2 px-1 py-1 font-archive-mono text-[0.5rem] uppercase leading-none tracking-[0.24em] ${palette} ${className}`}
    >
      <span className="block border border-current px-2 py-1">{label}</span>
    </span>
  );
}
