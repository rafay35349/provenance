import type { StyleSpecification } from 'maplibre-gl';

/**
 * The archival basemap.
 *
 * Geometry comes from MapLibre's demo tiles, which are Natural Earth country
 * polygons (public domain, no OSM, no raster). The demo *style* is not used:
 * only its TileJSON is, so every colour below is ours. That matters because the
 * stock style paints bright blue oceans and cyan coasts, which would undo the
 * paper palette in one glance.
 *
 * The style spec cannot read CSS variables, so these hexes mirror the tokens in
 * `src/index.css` one for one. Those two files are the only places the palette
 * exists; change them together.
 *
 * No text layers, deliberately: the tiles ship a single "Open Sans Semibold"
 * glyph stack, and a system sans on this map would be the one modern note in an
 * otherwise period surface. Labels arrive in 5C-2 with our own glyphs.
 */
const PAPER = '#f4ebd8';
const PAPER_DEEP = '#e9dfc8';
const RULE = '#cfc4ae';

export const MAP_STYLE: StyleSpecification = {
  version: 8,
  name: 'Archival · Natural Earth',
  sources: {
    /**
     * Spelled out rather than pointed at the demo TileJSON. The remote document
     * is one more asynchronous hop before the first tile, and when that hop
     * stalls the map simply paints the background with no error — the source
     * never resolves and every layer above it stays invisible. These three
     * facts (tiles template, zoom range, layer name) are the whole of what we
     * used from it.
     */
    naturalEarth: {
      type: 'vector',
      tiles: ['https://demotiles.maplibre.org/tiles/{z}/{x}/{y}.pbf'],
      minzoom: 0,
      maxzoom: 6,
    },
  },
  layers: [
    // Sea: bare paper, so the sheet reads as unprinted rather than as water.
    {
      id: 'sea',
      type: 'background',
      paint: { 'background-color': PAPER },
    },
    // Land: a tint of the sheet, not a colour of its own.
    {
      id: 'land',
      type: 'fill',
      source: 'naturalEarth',
      'source-layer': 'countries',
      paint: { 'fill-color': PAPER_DEEP, 'fill-antialias': true },
    },
    // Graticule: the faint ruled grid of a printed atlas.
    {
      id: 'graticule',
      type: 'line',
      source: 'naturalEarth',
      'source-layer': 'geolines',
      paint: {
        'line-color': RULE,
        'line-width': 0.5,
        'line-opacity': 0.35,
        'line-dasharray': [2, 3],
      },
    },
    // Country outlines. One layer, because this tileset cannot tell a coast from
    // a shared border: both are edges of the same polygon, so a separate dashed
    // "border" layer would only draw a dash pattern on top of the coast.
    {
      id: 'country-outline',
      type: 'line',
      source: 'naturalEarth',
      'source-layer': 'countries',
      paint: { 'line-color': RULE, 'line-width': 0.8, 'line-opacity': 0.9 },
    },
  ],
};
