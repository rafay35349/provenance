interface CompassRoseProps {
  readonly className?: string;
}

/**
 * The atlas frontispiece.
 *
 * Hand-drawn rather than imported: rings, ticks and an eight-point star, all
 * strokes in `currentColor`, so the caller sets the weight of the mark by
 * choosing a colour. It is decoration on a title page — the game never asks the
 * reader to use it — so it is hidden from assistive technology.
 *
 * Geometry is fixed at a 240-unit box with the centre at 120,120; the ticks are
 * generated rather than written out, since thirty-two hand-placed lines would be
 * noise to read and to change.
 */
export function CompassRose({ className = '' }: CompassRoseProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 240 240"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
    >
      <circle cx="120" cy="120" r="110" />
      <circle cx="120" cy="120" r="100" strokeWidth="0.5" />
      <circle cx="120" cy="120" r="70" strokeWidth="0.5" />

      {/* One tick every 11.25°, long on the eighths, short between them. */}
      {Array.from({ length: 32 }, (_, index) => index * 11.25).map((angle) => {
        const long = angle % 45 === 0;

        return (
          <line
            key={angle}
            x1="120"
            y1="70"
            x2="120"
            y2={long ? 50 : 58}
            transform={`rotate(${angle} 120 120)`}
          />
        );
      })}

      {/* Secondary rays. */}
      {[45, 135, 225, 315].map((angle) => (
        <line
          key={angle}
          x1="120"
          y1="120"
          x2="120"
          y2="66"
          strokeWidth="0.75"
          transform={`rotate(${angle} 120 120)`}
        />
      ))}

      {/* The four cardinal points, filled so they read at any size. */}
      <g fill="currentColor" stroke="none">
        <path d="M120 62 L129 120 L111 120 Z" />
        <path d="M120 178 L111 120 L129 120 Z" />
        <path d="M178 120 L120 111 L120 129 Z" />
        <path d="M62 120 L120 129 L120 111 Z" />
      </g>

      <circle cx="120" cy="120" r="9" strokeWidth="0.75" />
      <circle cx="120" cy="120" r="3.5" fill="currentColor" stroke="none" />

      <g
        className="font-archive-mono"
        fill="currentColor"
        stroke="none"
        fontSize="12"
        textAnchor="middle"
      >
        <text x="120" y="42">N</text>
        <text x="120" y="207">S</text>
        <text x="200" y="124">E</text>
        <text x="40" y="124">W</text>
      </g>
    </svg>
  );
}
