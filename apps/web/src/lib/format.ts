/**
 * Numbers, as a reader sees them.
 *
 * Shared by the reveal and the clock so a kilometre and a second are spelled
 * the same way everywhere, and so `Intl` is constructed once rather than per
 * render.
 */

const KILOMETRES = new Intl.NumberFormat('en-GB', {
  maximumFractionDigits: 0,
});

const YEARS = new Intl.NumberFormat('en-GB');

/** "under 1 km", "12 km", "1,240 km". */
export function formatKilometres(km: number): string {
  if (!Number.isFinite(km) || km < 0) {
    return '—';
  }

  if (km < 1) {
    return 'under 1 km';
  }

  return `${KILOMETRES.format(Math.round(km))} km`;
}

/** "exact year", "1 year off", "43 years off". */
export function formatYearDelta(years: number): string {
  if (!Number.isFinite(years) || years < 0) {
    return '—';
  }

  const whole = Math.round(years);

  if (whole === 0) {
    return 'exact year';
  }

  return `${YEARS.format(whole)} ${whole === 1 ? 'year' : 'years'} off`;
}

/** "01:23". Counts up rather than down, so the last second reads 00:00. */
export function formatClock(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
