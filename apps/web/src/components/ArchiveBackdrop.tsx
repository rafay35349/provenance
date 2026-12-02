/**
 * The paper behind the page.
 *
 * One fixed layer, a long way behind everything, carrying the grain tile. It is
 * mounted once in `App` rather than per screen, so the texture is continuous
 * through a navigation instead of restarting.
 *
 * The grain no longer drifts. A translated texture was mathematically seamless
 * but visually still: at 1.3px a second nobody could see it move, and the tile
 * has no edges to catch the eye.
 *
 * The dust used to live here too, floating in front of the grain. That put it
 * under an opaque shell, so it only ever showed in the page margins — a
 * background texture with extra dependencies. It now has its own layer above
 * the content (`DustLayer`), which is why this file is grain and paper only.
 *
 * `-inset-48` overscans the viewport by 192px on every edge, so the tile covers
 * the overscroll area and no seam appears when the page bounces. `-z-10` puts
 * the whole layer under the content but above the canvas. Nothing here is
 * focusable, readable or clickable, hence `aria-hidden` and `pointer-events-none`.
 */
export function ArchiveBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="archive-backdrop pointer-events-none fixed -inset-48 -z-10"
    />
  );
}
