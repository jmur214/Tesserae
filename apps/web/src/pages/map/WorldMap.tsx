/**
 * The world map: an Equal Earth projection in SVG, so area is shown true
 * and nothing needs a GPU. Countries and disputed areas are projected once;
 * panning and zooming move one transform, and marks keep their screen size.
 */
import { EVIDENCE_KIND_LABEL, type ApiGeometry, type ApiMapArea, type ApiMapCell, type ApiMapCountry, type ApiMapEvidence, type ApiMapImage, type ApiMapLayerInfo, type ApiMapNames, type ApiMapPoint, type ApiMapRaisedKind, type ApiMapSymbol, type ApiMapTowns, type Severity } from '@tesserae/core';
import { geoArea, geoCentroid, geoCircle, geoEqualEarth, geoGraticule10, geoPath } from 'd3-geo';
import type { GeoPermissibleObjects } from 'd3-geo';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, useId } from 'react';
import type { DisputedGeo } from '../../api';
import type { LatLonGrid, ProjectionFrame } from '../../imagery/raster';
import { usePrefs } from '../../prefs';
import { formatTime, formatUtcDay } from '../../time';
import { CloudPicture, cloudTip } from './CloudPicture';
import { MarkPicture, hexPath, pictureHits, pictureItems, type PictureBadge, type PictureItem, type PicturePoint } from './MarkPicture';
import { PinBadge, SymbolMark, SymbolPath } from './SymbolMark';
import { FAMILY, countryR, lookOf, roomFor, tagsFor, type Look } from './symbols';
import { formatSel, parseSel, type At } from './address';
import type { YourPlace } from './yours';
import { NAME_PX, clampView, fitNames, fitView, homeView, nameCandidates, textWidth, zoomLevel, type View } from './names';
import { LABEL_H, LABEL_H1, LABEL_MAX_W, LABEL_MIN_MAP_W, PIN_R, controlsOn, crosses, leader, meet, placeLabels, sameSpot, type Line, type Rect } from './pins';
import s from './Map.module.css';

export const W = 960;
export const H = 470;
/** The deepest zoom: a finding's pieces a few kilometres apart stay apart, even on a phone. */
export const K_MAX = 32;
/** A busiest label's height, with its two lines of words. */
const BUSY_H = 32;
/** With its name alone, and what that costs beside the whole of it. */
const NAME_H = 18;
const NAME_ONLY = 2.5;
/** A busy label beside its mark may stand this much higher or lower, to clear a neighbour's. */
const ASLANT = 14;
/** A label is joined to a small mark from this far from its middle. */
const DOT_R = 9;
const TAP_H = 44;
/** The weight of a country's mark from which its label is placed before the pins' own: about 1,000 deaths in a month. */
const GRAVE = 5.49;
/** From this weight, about 250 deaths, a country's label may go further out for a clear place: a lesser one far from its mark would name somewhere else. */
const FAR_FROM = 5.2;
/** How fast marks grow with the zoom: not at all at 1, a little under it. */
const GROWS = 0.93;
/** From this many CSS pixels to one of the map's units a layer's minor marks have their pictures too: about three times zoomed on a laptop, more on a phone. */
const MINOR_FROM = 3.4;
/** The side, in the map's units, of the squares the marks a label would cover are kept in. */
const BUSY_GRID = 8;

export interface BasemapGeo {
  features: { properties: { iso2: string | null; name: string }; geometry: GeoPermissibleObjects | null }[];
}

export interface DrawnLayer {
  info: ApiMapLayerInfo;
  points: ApiMapPoint[];
  areas: ApiMapArea[];
  cells: ApiMapCell[];
  /** In a layer of points: the countries one mark each stands for, and those shaded for their count. */
  countries: ApiMapCountry[];
  /** Where a cell layer has data at all. */
  coverage: ApiGeometry | null;
  /** What the tint and blank mean, for the legend. */
  coverageLabel: string | null;
  /** An image layer's picture. */
  image: ApiMapImage | null;
}

/** A country layer with a mark on each country, while another shades them. */
export interface MarkedCountries {
  info: ApiMapLayerInfo;
  countries: ApiMapCountry[];
}

/** The countries shaded behind the marks, by code: none where a layer of countries already shades them by a count of its own. */
export function tintsOf(layers: Pick<DrawnLayer, 'info' | 'countries'>[], countries: Pick<ApiMapCountry, 'step'>[]): Map<string, { layer: ApiMapLayerInfo; c: ApiMapCountry }> {
  if (countries.some((c) => c.step)) return new Map();
  return new Map(layers.flatMap((l) => l.countries.filter((c) => c.step).flatMap((c) => [c.iso2, ...(c.with ?? [])].map((iso) => [iso, { layer: l.info, c }] as const))));
}

/** A layer with data over more than this many square kilometres covers much of the world's land, not a stretch of sea or a few circles. */
const WIDE_KM2 = 10_000_000;
const KM_PER_DEG = 111.2;
/** Whether the tint showing where a layer has data would lie over much of the world's land: two shades on one country can't both be read, so while countries are shaded it is not drawn. */
export function spansTheWorld(g: ApiGeometry | null): boolean {
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return false;
  let km2 = 0;
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
    const ring = poly[0] ?? [];
    // Its size to within a few percent, which is all this asks: each slice of the outline narrows with its latitude.
    let sum = 0;
    for (let i = 1; i < ring.length; i++) {
      const [[x1, y1], [x2, y2]] = [ring[i - 1]!, ring[i]!];
      if (Math.abs(x2 - x1) < 180) sum += (x2 - x1) * (Math.sin((y1 * Math.PI) / 180) + Math.sin((y2 * Math.PI) / 180));
    }
    km2 += (Math.abs(sum) / 2) * (180 / Math.PI) * KM_PER_DEG ** 2;
    if (km2 > WIDE_KM2) return true;
  }
  return false;
}

/** A picture to lay under everything, once its codes have loaded. */
export interface MapPicture {
  image: ApiMapImage;
  grid: LatLonGrid;
  /** Drawn fainter, over countries that are shaded. */
  faint?: boolean;
  /** Each satellite's part named on the map, with its scan's time. */
  labelled?: boolean;
}

export interface Selection {
  layer: string;
  kind: 'point' | 'area' | 'country' | 'cell';
  id: string;
}

/** The card laid over a wide map: its width, and the room kept clear of it for the zoom buttons. */
const ASIDE_W = 344;
const ASIDE_RIGHT = 56;
/** Of the world's height that a short map cannot show, how much is cut from the top: the rest is Antarctica's and the Southern Ocean's. */
const CUT_TOP = 0.22;

/** Something the brief raises: drawn on top of everything, with an icon for what it is, at the same size whatever the zoom. */
export interface Pin {
  n: number;
  severity: Severity;
  kind: ApiMapRaisedKind;
  /** Its label: what it is; where and when; and its place alone, for when only that fits. */
  label: { tag: string; line: string; brief: string };
  /** The source's position; for a country, null, and the pin goes on its largest piece of land. */
  lat: number | null;
  lon: number | null;
  iso2: string | null;
  what: string;
  /** Where, when and on what evidence, in a line. */
  more: string;
  selection: Selection;
  /** New since yesterday: a thin ring round it, and "New" in its label. */
  isNew?: boolean;
}

/** The busiest activity not raised: where, and what is going on there, in its layer's colour, on the map. */
export interface BusyLabel {
  id: string;
  name: string;
  /** "GPS interference", "~6,200 killed, Oct". */
  says: string;
  symbol: ApiMapSymbol;
  /** The count in full, for its accessible name: "104 cells". */
  amount: string;
  lat: number;
  lon: number;
  /** West, south, east, north: choosing it shows the whole group. */
  bounds: [number, number, number, number];
  selection: Selection;
}

/** A place asked for with "Go to place": the map frames it, and marks a town or position. */
export interface GoTo {
  name: string;
  bounds: [number, number, number, number];
  point: { lat: number; lon: number } | null;
  /** Changes each time, so asking for the same place again frames it again. */
  nonce: number;
  /** The closest zoom to frame it at: a picked mark is shown with its surroundings. */
  kMax?: number;
}

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const around = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });
const same = (a: Selection | null, b: Selection) => !!a && a.layer === b.layer && a.kind === b.kind && a.id === b.id;

export { PinBadge };

/**
 * Rings in the order d3 reads as the smaller side. A source can write an
 * area either way round; on the sphere the other way round is the whole
 * world outside it.
 */
function smallSide(g: ApiGeometry): GeoPermissibleObjects {
  if (g.type === 'Polygon') {
    return (geoArea(g as GeoPermissibleObjects) > 2 * Math.PI ? { type: 'Polygon', coordinates: g.coordinates.map((r) => [...r].reverse()) } : g) as GeoPermissibleObjects;
  }
  if (g.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: g.coordinates.map((poly) => (geoArea({ type: 'Polygon', coordinates: poly } as GeoPermissibleObjects) > 2 * Math.PI ? poly.map((r) => [...r].reverse()) : poly)),
    } as GeoPermissibleObjects;
  }
  return g as GeoPermissibleObjects;
}

const LINE_CLASS: Partial<Record<ApiMapLayerInfo['glyph'], string>> = {
  'outline-solid': 'lineSolid',
  'outline-dashed': 'lineDashed',
  'outline-dotted': 'lineDotted',
};

interface Hover {
  x: number;
  y: number;
  title: string;
  text: string | null;
  /** The layer, the time and the source, in a line. */
  meta?: string | null;
  /** Other marks at the same place, by name. */
  more?: string[];
  /** Near the right edge it opens to the left of the pointer. */
  flip?: boolean;
}

/** A mark under the pointer or a finger: what choosing it opens, and what the hover box says of it. */
export interface Here {
  sel: Selection;
  title: string;
  text: string | null;
  meta: string | null;
}

const selOf = (m: PictureItem): Selection => (m.kind === 'point' ? { layer: m.layer.id, kind: 'point', id: m.p.id } : m.kind === 'cell' ? { layer: m.layer.id, kind: 'cell', id: m.c.id } : { layer: m.layer.id, kind: m.of, id: m.id });

/** A mark of the picture's under the pointer, outlined over it. Its own state, so moving the pointer re-renders only it. */
function HoverMark({ bind, draw }: { bind: (set: (m: PictureItem | null) => void) => void; draw: (m: PictureItem) => ReactNode }) {
  const [m, setM] = useState<PictureItem | null>(null);
  useEffect(() => bind(setM), [bind]);
  return m ? <g aria-hidden className={s.hoverMark}>{draw(m)}</g> : null;
}

/** Said while the wheel scrolls the page past the map: how to zoom it instead. Its own state, so scrolling re-renders only it. */
function WheelHint({ bind, mac }: { bind: (show: () => void) => void; mac: boolean }) {
  const [on, setOn] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () =>
      bind(() => {
        setOn(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setOn(false), 1400);
      }),
    [bind],
  );
  useEffect(() => () => clearTimeout(timer.current), []);
  return on ? (
    <div className={s.mapNotice} role="status">
      To zoom, hold {mac ? '⌘' : 'Ctrl'} as you scroll, or click the map first
    </div>
  ) : null;
}

/** The tooltip keeps its own state, so moving the pointer re-renders only the tooltip. */
function Tooltip({ bind }: { bind: (set: (h: Hover | null) => void) => void }) {
  const [hover, setHover] = useState<Hover | null>(null);
  useEffect(() => bind(setHover), [bind]);
  const box = useRef<HTMLDivElement>(null);
  // Measured once drawn: where it would run past the map's bottom edge, it slides up beside the pointer just enough to
  // stay inside, never above the map's top.
  useLayoutEffect(() => {
    const el = box.current;
    const map = el?.offsetParent as HTMLElement | null;
    if (!el || !map || !hover) return;
    const over = hover.y + 12 + el.offsetHeight - (map.clientHeight - 4);
    const dy = over > 0 ? Math.max(4 - hover.y, 12 - over) : 12;
    el.style.transform = `translate(${hover.flip ? 'calc(-100% - 12px)' : '12px'}, ${dy}px)`;
  }, [hover]);
  if (!hover) return null;
  return (
    <div ref={box} className={`${s.tooltip} ${hover.flip ? s.tooltipFlip : ''}`} style={{ left: hover.x, top: hover.y }} role="presentation" data-tooltip="">
      <strong>{hover.title}</strong>
      {hover.text && <span>{hover.text}</span>}
      {hover.meta && <span className={s.tooltipMeta}>{hover.meta}</span>}
      {hover.more && hover.more.length > 0 && (
        <span className={s.tooltipMore}>
          {hover.more.length === 1 ? '1 more here: ' : `${hover.more.length} more here: `}
          {hover.more.slice(0, 4).join('; ')}
          {hover.more.length > 4 ? `; and ${hover.more.length - 4} more` : ''}. Click to choose; the card lists them all.
        </span>
      )}
    </div>
  );
}

/** Cell layers that measure heat or radio interference from orbit get their own hues, military aircraft a neutral grey (a count of what flies, not of anything wrong); the rest share the data hue. Each is its picture's colour. */
const CELL_HUE: Record<string, string> = { hotspots: 'heat', rfi: 'radio', military: 'mil' };
/** The class for a cell layer's shade step. */
export const cellShade = (layer: string | undefined, step: number) => s[`${(layer && CELL_HUE[layer]) ?? 'cell'}${step}`];

/** A small key icon for a cell at one of its layer's shade steps, or an area's outline. */
export function GlyphIcon({ glyph, step = 2, layer }: { glyph: ApiMapLayerInfo['glyph']; step?: number; layer?: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={s.icon}>
      {glyph === 'hex' ? <path d={hexPath(8, 8, 6.7)} className={`${s.cell} ${cellShade(layer, step)}`} /> : <rect x="2" y="3.5" width="12" height="9" rx="1.5" className={`${s.shape} ${s[LINE_CLASS[glyph] ?? 'lineSolid']}`} />}
    </svg>
  );
}

/** A piece's place in its finding, in words: how far from the anchor, and whether it adds a kind. */
export function evidenceWords(p: ApiMapEvidence): string {
  const where = p.role === 'anchor' ? 'Where the finding started' : p.distanceKm === null ? 'Distance not known' : `${p.distanceKm.toLocaleString('en-GB')} km from where the finding started`;
  return `${where} · ${p.counted ? 'counted' : 'not counted: it adds no kind of its own'}`;
}

export function WorldMap({
  basemap,
  disputed,
  layers,
  countryLayer,
  countries,
  steps,
  marked = [],
  selected,
  onSelect,
  picture = null,
  pins = [],
  hidden,
  names = null,
  towns = null,
  busiest = [],
  goTo = null,
  onZoom,
  tall = false,
  home = null,
  corner = null,
  aside = null,
  asideKey = null,
  note = null,
  evidence = null,
  start = null,
  onView,
  yourPlaces = [],
  onEmpty,
  near = null,
  centre = 0,
}: {
  basemap: BasemapGeo | null;
  disputed: DisputedGeo | null;
  layers: DrawnLayer[];
  countryLayer: ApiMapLayerInfo | null;
  countries: ApiMapCountry[];
  steps: number;
  /** Country layers that are on beside the one that shades. */
  marked?: MarkedCountries[];
  selected: Selection | null;
  /** A mark chosen, with every mark at the same place (the chosen one first) when there are several. */
  onSelect: (s: Selection | null, here?: Here[]) => void;
  picture?: MapPicture | null;
  /** What the brief raises, drawn last, over everything. */
  pins?: Pin[];
  /** Marks a pin stands for, as layer:id: not drawn again under it. */
  hidden?: Set<string>;
  /** Natural Earth's country and sea names, and its towns once zoomed in. */
  names?: ApiMapNames | null;
  towns?: ApiMapTowns | null;
  /** The busiest activity not raised, labelled in the data colour where there is room. */
  busiest?: BusyLabel[];
  goTo?: GoTo | null;
  /** The web-map zoom the view matches, as it changes: towns are fetched from zoom 4. */
  onZoom?: (z: number) => void;
  /** Taller than the world's shape, as on a phone: the map then opens on `home`, not the whole world. */
  tall?: boolean;
  /** Where the map opens when tall: what is going on, as west, south, east, north. */
  home?: [number, number, number, number] | null;
  /** A button the page puts on the map, top left: Layers, on a phone. */
  corner?: ReactNode;
  /** A chosen finding and its pieces, each where its source places it: drawn joined to it, with everything else faded. */
  evidence?: { lat: number; lon: number; pieces: ApiMapEvidence[] } | null;
  /** Where the map opens, from the address: its middle and how far zoomed. Applied once, before `home`. */
  start?: At | null;
  /** The view, once it has stayed still a moment: null when it is where the map opens by itself (the world, or `home` on a phone). */
  onView?: (at: At | null) => void;
  /** Your followed places, from Yours: a quiet dashed ring each. */
  yourPlaces?: YourPlace[];
  /** A click or tap on no mark, with its position; null off the globe. In place of choosing nothing. */
  onEmpty?: (at: { lat: number; lon: number } | null) => void;
  /** A spot asked about, and how far round it was looked at: marked, with its circle. */
  near?: { lat: number; lon: number; km: number } | null;
  /** The longitude in the middle: 0, or 150 to centre on the Pacific. */
  centre?: number;
  /** The chosen item's card, laid over the map on a wide screen, on the side away from the item. */
  aside?: ReactNode;
  /** Changes with what the card is about, so its side is chosen once for each. */
  asideKey?: string | null;
  /** Said on the map, bottom left: a layer drawn from an older day, with its date. */
  note?: ReactNode;
}) {
  // Equal Earth, turned so `centre` is in the middle: 0°, or 150° E to keep the Pacific whole (map audit, item 22).
  const projection = useMemo(() => geoEqualEarth().rotate([-centre, 0]).fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' }), [centre]);
  const frame = useMemo<ProjectionFrame>(() => ({ k: projection.scale(), tx: projection.translate()[0], ty: projection.translate()[1], c: centre }), [projection, centre]);
  const { zone, theme } = usePrefs();
  // A mark's layer, its time and its own sources, in a line for the hover box.
  const metaOf = (layer: ApiMapLayerInfo, time: string | null, own?: string[] | null) => {
    const names = (own ? layer.sources.filter((x) => own.includes(x.id)) : layer.sources).map((x) => x.name);
    const from = names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
    return [layer.title, time ? formatTime(time, zone) : null, from ? `from ${from}` : null].filter(Boolean).join(' · ');
  };

  const path = useMemo(() => geoPath(projection), [projection]);
  const nearRing = useMemo(() => (near ? (path(geoCircle().center([near.lon, near.lat]).radius(near.km / 111.2).precision(2)()) ?? '') : null), [near, path]);
  const nearXY = near ? projection([near.lon, near.lat]) : null;
  // Your places: the circle of each, as stated on Yours, drawn true on the ground.
  const rings = useMemo(() => yourPlaces.map((p) => ({ p, d: path(geoCircle().center([p.lon, p.lat]).radius(p.radiusKm / 111.2).precision(2)()) ?? '' })), [yourPlaces, path]);
  const sphere = useMemo(() => path({ type: 'Sphere' }) ?? '', [path]);
  const graticule = useMemo(() => path(geoGraticule10()) ?? '', [path]);
  const land = useMemo(
    () => (basemap?.features ?? []).map((f, i) => ({ key: `${f.properties.iso2 ?? 'x'}-${i}`, iso2: f.properties.iso2, name: f.properties.name, d: f.geometry ? (path(f.geometry) ?? '') : '' })),
    [basemap, path],
  );
  const hatched = useMemo(
    () => (disputed?.features ?? []).map((f) => ({ id: f.properties.id, name: f.properties.name, note: f.properties.note, d: f.geometry ? (path(f.geometry as GeoPermissibleObjects) ?? '') : '' })),
    [disputed, path],
  );
  const byIso = useMemo(() => new Map(countries.map((c) => [c.iso2, c])), [countries]);

  // Null until the map is moved: it then shows where it opens by itself, whatever its size becomes.
  const [viewAsked, setViewAsked] = useState<View | null>(null);
  const setHover = useRef<(h: Hover | null) => void>(() => {});
  const bindTooltip = useCallback((set: (h: Hover | null) => void) => {
    setHover.current = set;
  }, []);
  const svg = useRef<SVGSVGElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // How large the map is on screen: a picture is drawn at that resolution when zoomed in.
  const [cssSize, setCssSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    // The exact size, not whole pixels: the place read under the pointer is worked out from it.
    const ro = new ResizeObserver(([e]) => e && setCssSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cssWidth = cssSize.w;
  const sized = cssSize.w > 0 && cssSize.h > 0;
  // How tall the map is in its own units: the world's height, more on a phone's taller map, less on a wide, short one.
  const VH = sized ? Math.round((100 * W * cssSize.h) / cssSize.w) / 100 : H;
  // Where the map opens by itself: the world, cut mostly from the far south where it is short; on a phone, what is going on (set below).
  const [homeAt, setHomeAt] = useState<View | null>(null);
  const world = useMemo<View>(() => ({ k: 1, x: 0, y: VH < H ? -(H - VH) * CUT_TOP : 0 }), [VH]);
  const opened = homeAt ?? world;
  const setView = useCallback((v: View | ((asked: View) => View)) => setViewAsked((a) => (typeof v === 'function' ? v(a ?? opened) : v)), [opened]);

  const clamp = useCallback((v: View) => clampView(v, { w: W, h: VH }, { w: W, h: H }, K_MAX), [VH]);
  // The view as shown: kept on the world, whatever the map's size became since it was asked for.
  const view = clamp(viewAsked ?? opened);
  const atOpened = (() => {
    const o = clamp(opened);
    return Math.abs(view.k - o.k) < 0.01 && Math.abs(view.x - o.x) < 0.5 && Math.abs(view.y - o.y) < 0.5;
  })();
  /** The middle of a country's largest piece of land, before zoom. */
  const countryXY = useCallback(
    (iso2: string | null) => {
      const g = basemap?.features.find((x) => x.properties.iso2 === iso2)?.geometry as { type: string; coordinates: unknown } | null | undefined;
      if (!g) return null;
      const piece =
        g.type === 'MultiPolygon'
          ? (g.coordinates as unknown[]).map((c) => ({ type: 'Polygon', coordinates: c }) as GeoPermissibleObjects).reduce((a, b) => (geoArea(b) > geoArea(a) ? b : a))
          : (g as GeoPermissibleObjects);
      return projection(geoCentroid(piece));
    },
    [basemap, projection],
  );
  /** Where what is chosen, or a spot asked about, sits before zoom. */
  const chosenXY = (): [number, number] | null => {
    if (!selected) return nearXY;
    const l = layers.find((x) => x.info.id === selected.layer);
    if (selected.kind === 'country') {
      const mark = l?.countries.find((c) => c.iso2 === selected.id)?.mark;
      return mark ? projection([mark.lon, mark.lat]) : countryXY(selected.id);
    }
    const pin = pins.find((p) => same(selected, p.selection));
    const at = pin?.lat != null && pin.lon != null ? { lat: pin.lat, lon: pin.lon } : selected.kind === 'point' ? l?.points.find((p) => p.id === selected.id) : selected.kind === 'cell' ? l?.cells.find((c) => c.id === selected.id) : undefined;
    if (at) return projection([at.lon, at.lat]);
    const area = selected.kind === 'area' ? l?.areas.find((a) => a.id === selected.id) : undefined;
    return area ? projection(geoCentroid(smallSide(area.geometry) as GeoPermissibleObjects)) : null;
  };
  // The card goes on the side away from what it is about, chosen once for each: it does not jump as the map moves.
  const [asideAt, setAsideAt] = useState<{ key: string | null; left: boolean }>({ key: null, left: false });
  let asideLeft = asideAt.left;
  if (sized && (aside ? asideKey : null) !== asideAt.key) {
    const xy = aside ? chosenXY() : null;
    asideLeft = !!xy && xy[0] * view.k + view.x > W * 0.6;
    setAsideAt({ key: aside ? asideKey : null, left: asideLeft });
  }
  const asideW = aside && sized ? ((ASIDE_W + (asideLeft ? 8 : ASIDE_RIGHT)) * W) / cssSize.w : 0;
  /** Frame a place in the part of the map no card covers. */
  const fit = (bounds: [number, number, number, number], kMax = K_MAX): View => {
    const v = fitView((p) => projection(p), bounds, { w: W - asideW, h: VH }, kMax, { w: W, h: H });
    return asideLeft ? { ...v, x: v.x + asideW } : v;
  };
  /** Zoom by a factor about a point in viewBox units. */
  const zoomAt = useCallback(
    (factor: number, cx = W / 2, cy = VH / 2) =>
      setView((asked) => {
        const v = clamp(asked);
        const k = Math.min(K_MAX, Math.max(1, v.k * factor));
        const f = k / v.k;
        return clamp({ k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f });
      }),
    [clamp, VH, setView],
  );
  // A place asked for: frame it, once for each time it is asked.
  const [framed, setFramed] = useState<number | null>(null);
  if (goTo && goTo.nonce !== framed && sized) {
    setFramed(goTo.nonce);
    setView(fit(goTo.bounds, goTo.kMax ?? K_MAX));
  }
  const toView = useCallback(
    (clientX: number, clientY: number) => {
      const m = svg.current?.getScreenCTM();
      if (!m) return { x: W / 2, y: VH / 2 };
      const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
      return { x: p.x, y: p.y };
    },
    [VH],
  );

  // The wheel scrolls the page past the map, unless the map was clicked (until the pointer leaves it) or Ctrl or Cmd is held,
  // as a trackpad's pinch does: then it zooms the map, and does not also scroll the page. On the whole map box, so the labels over it count too.
  const armed = useRef(false);
  const showHint = useRef<() => void>(() => {});
  const bindHint = useCallback((show: () => void) => {
    showHint.current = show;
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // Over the card, the wheel scrolls the card.
      if ((e.target as Element | null)?.closest?.('[data-aside]')) return;
      if (!armed.current && !e.ctrlKey && !e.metaKey) {
        showHint.current();
        return;
      }
      e.preventDefault();
      const p = toView(e.clientX, e.clientY);
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), p.x, p.y);
    };
    const disarm = () => {
      armed.current = false;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerleave', disarm);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerleave', disarm);
    };
  }, [zoomAt, toView]);
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  // Dragging pans; two fingers pinch. A press that moved is not a click.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  // Names are fitted by the width of the page's own type: once a face arrives, fit them again.
  const [faces, setFaces] = useState(0);
  useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!fonts) return;
    const again = () => setFaces((n) => n + 1);
    fonts.addEventListener('loadingdone', again);
    return () => fonts.removeEventListener('loadingdone', again);
  }, []);
  const oneFingerScrolls = tall || view.k === 1;
  // On a phone, a finger dragged sideways across the map is told how to move it.
  const sideways = useRef(0);
  const [twoFingers, setTwoFingers] = useState(false);
  useEffect(() => {
    if (!twoFingers) return;
    const t = setTimeout(() => setTwoFingers(false), 2000);
    return () => clearTimeout(t);
  }, [twoFingers]);
  // What last pressed on the map: a finger is given more room to hit a mark than a mouse.
  const lastPointer = useRef('mouse');
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    sideways.current = 0;
    lastPointer.current = e.pointerType;
    if (e.pointerType === 'mouse') armed.current = true;
    if (e.pointerType === 'touch' && oneFingerScrolls && pointers.current.size === 0) {
      // One finger scrolls the page at the whole-world view, and always on a phone, where the map is half the screen; two move the map.
      pointers.current.set(e.pointerId, toView(e.clientX, e.clientY));
      moved.current = 0;
      return;
    }
    pointers.current.set(e.pointerId, toView(e.clientX, e.clientY));
    moved.current = 0;
  };
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const now = toView(e.clientX, e.clientY);
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.entries()];
      const other = a![0] === e.pointerId ? b![1] : a![1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(now.x - other.x, now.y - other.y);
      // The map follows the point between the fingers, and zooms round it.
      const dx = (now.x - prev.x) / 2;
      const dy = (now.y - prev.y) / 2;
      setView((asked) => {
        const v = clamp(asked);
        return clamp({ ...v, x: v.x + dx, y: v.y + dy });
      });
      if (before > 0) zoomAt(after / before, (now.x + other.x) / 2, (now.y + other.y) / 2);
      moved.current += 10;
    } else if (e.pointerType === 'touch' && oneFingerScrolls) {
      moved.current += Math.abs(now.x - prev.x) + Math.abs(now.y - prev.y);
      sideways.current += Math.abs(now.x - prev.x);
      if (tall && sideways.current > 40 && !twoFingers) setTwoFingers(true);
    } else {
      const dx = now.x - prev.x;
      const dy = now.y - prev.y;
      moved.current += Math.abs(dx) + Math.abs(dy);
      // Captured only once it is a drag, so a plain click still reaches the mark under it.
      const el = e.currentTarget as Element;
      if (moved.current >= 3 && !el.hasPointerCapture?.(e.pointerId)) el.setPointerCapture?.(e.pointerId);
      // The point under the pointer moves with it: in viewBox units the shift is direct.
      setView((asked) => {
        const v = clamp(asked);
        return clamp({ ...v, x: v.x + dx, y: v.y + dy });
      });
    }
    pointers.current.set(e.pointerId, now);
  };
  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
  };
  const clicked = () => moved.current < 6;

  const tints = useMemo(() => tintsOf(layers, countries), [layers, countries]);
  const fillOf = (iso2: string | null) => {
    const c = iso2 ? byIso.get(iso2) : undefined;
    const tint = iso2 ? tints.get(iso2)?.c.step : undefined;
    if (!c) return tint ? s[`fought${tint}`] : undefined;
    if (c.severity) return s[`sev_${c.severity}`];
    return s[`step${Math.round(((c.step ?? 1) / steps) * 5)}`];
  };

  const k = view.k;

  // The land does not change with pan or zoom: drawn once per change of data or selection.
  const landLayer = useMemo(
    () =>
      land.map((c) => {
        const data = c.iso2 ? byIso.get(c.iso2) : undefined;
        const tint = c.iso2 ? tints.get(c.iso2)?.c : undefined;
        // A count its source gives for two countries together names both.
        const counted = tint && (tint.name === c.name ? tint.label : `${tint.name}: ${tint.label}`);
        const sel = selected?.kind === 'country' && (selected.id === c.iso2 || (selected.id === tint?.iso2 && !data));
        return (
          <path
            key={c.key}
            d={c.d}
            data-tip={c.name}
            data-tip-text={data?.label ?? counted}
            data-land=""
            data-iso={data && countryLayer ? c.iso2 : undefined}
            className={`${s.land} ${fillOf(c.iso2) ?? ''} ${data ? s.hasData : ''} ${sel ? s.selectedLand : ''}`}
          />
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [land, byIso, tints, selected, countryLayer, steps],
  );

  // Shapes are projected once per change of data; drawn under the point marks, largest first.
  const shapes = useMemo(
    () =>
      layers.flatMap((l) =>
        l.areas.map((a) => ({
          layer: l.info,
          a,
          d: a.geometry.type === 'MultiPoint' ? '' : (path(smallSide(a.geometry)) ?? ''),
          pts: a.geometry.type === 'MultiPoint' ? a.geometry.coordinates.map((c) => projection(c)).filter((p): p is [number, number] => !!p) : [],
        })),
      ),
    [layers, path, projection],
  );

  // Where each cell layer has data at all, tinted faintly under its cells.
  const coverage = useMemo(() => layers.flatMap((l) => (l.coverage ? [{ id: l.info.id, wide: spansTheWorld(l.coverage), d: path(smallSide(l.coverage)) ?? '' }] : [])), [layers, path]);
  // The cells, and every point the brief does not raise, go into one picture, projected once per change of data.
  // Areas, and the countries a count shades most, carry a picture at their middle where there is room.
  const badges = useMemo(() => {
    const out: PictureBadge[] = [];
    const add = (layer: ApiMapLayerInfo, of: PictureBadge['of'], id: string, symbol: ApiMapSymbol, xy: [number, number] | null | undefined, title: string, text: string | null, weight: number, tag?: string, placed?: PictureBadge['placed']) => {
      if (!xy || !Number.isFinite(xy[0]) || !Number.isFinite(xy[1])) return;
      const look: Look = { form: 'badge', symbol, family: FAMILY[symbol], r: 8.5, dot: 0, heading: 0 };
      out.push({ kind: 'badge', layer, of, id, title, text, look, x: xy[0], y: xy[1], r: look.r, weight, ...(tag ? { tag } : {}), ...(placed ? { placed } : {}) });
    };
    for (const l of layers)
      l.areas.forEach((a, i) => {
        // The brief's own have a pin.
        if (a.severity || hidden?.has(`${l.info.id}:${a.id}`)) return;
        const at = a.geometry.type === 'MultiPoint' ? (a.geometry.coordinates[0] ? projection(a.geometry.coordinates[0]) : null) : path.centroid(smallSide(a.geometry));
        add(l.info, 'area', a.id, a.symbol ?? l.info.symbol, at, a.label, [a.detail, a.when].filter(Boolean).join(' · ') || null, 1.6 - i * 0.001);
      });
    // One mark for each country, at its largest place, until the map is zoomed in to its places.
    for (const l of layers)
      for (const c of l.countries) {
        const mark = c.mark;
        if (!mark) continue;
        const r = countryR(mark.size);
        const look: Look = { form: 'badge', symbol: mark.symbol, family: FAMILY[mark.symbol], r, dot: 0, heading: 0 };
        [[mark.lon, mark.lat] as [number, number], ...mark.others].forEach((at, i) => {
          const xy = projection(at);
          // Where its largest place is under a pin or a graver country's mark, it stands at the next.
          if (xy) out.push({ kind: 'badge', stands: true, one: `${l.info.id}:${c.iso2}`, layer: l.info, of: 'country', id: c.iso2, title: c.name, text: c.label, look, x: xy[0], y: xy[1], r, weight: 5 + mark.size - i * 1e-4, placed: mark.placed });
        });
      }
    if (countryLayer) for (const c of countries) if (!c.severity && (c.step ?? 0) >= steps - 1) add(countryLayer, 'country', c.iso2, countryLayer.symbol, countryXY(c.iso2), c.name, c.label, 2 + (c.step ?? 0) * 0.01, c.value.toLocaleString('en-GB'));
    // The highest counts stand with the other pictures; the rest only where nothing else wants the room.
    for (const l of marked) {
      const top = Math.max(...l.countries.map((c) => c.step ?? 0));
      for (const c of l.countries) add(l.info, 'country', c.iso2, l.info.symbol, countryXY(c.iso2), c.name, c.label, ((c.step ?? 0) >= top - 1 ? 2 : 0) + (c.step ?? 0) * 0.01, c.value.toLocaleString('en-GB'), 'country');
    }
    return out;
  }, [layers, countries, countryLayer, marked, steps, projection, path, hidden, countryXY]);
  const items = useMemo(
    () => pictureItems(layers, projection, (c) => path(smallSide({ type: 'Polygon', coordinates: [c.boundary] })) ?? '', (layer, step) => `${s.cell} ${cellShade(layer, step)}`, hidden, badges),
    [layers, projection, path, hidden, badges],
  );

  // Marks keep roughly their size on screen as the map zooms: sized again once a zoom has stopped for a moment, not on every step,
  // so a step only moves the drawing. A big jump (framing a place, a finding or what is going on) sizes them at once.
  const [sizedK, setSizedK] = useState(k);
  if (Math.abs(Math.log(k / sizedK)) > Math.log(4)) setSizedK(k);
  useEffect(() => {
    if (k === sizedK) return;
    const t = setTimeout(() => setSizedK(k), 160);
    return () => clearTimeout(t);
  }, [k, sizedK]);
  // CSS pixels per viewBox unit: marks, pins and labels keep their size on screen, on a phone as on a laptop.
  const px = cssWidth > 0 ? cssWidth / W : 1;
  // CSS pixels in one of the map's own units, as the marks were last sized: they grow a little with the zoom.
  const unit = px * Math.pow(sizedK, GROWS);
  // Where each pin sits before zoom: its position, or the middle of its country's largest piece of land.
  const pinXY = useMemo(
    () =>
      pins.map((p) => {
        if (p.lat !== null && p.lon !== null) return projection([p.lon, p.lat]);
        return countryXY(p.iso2);
      }),
    [pins, countryXY, projection],
  );
  // The marks with room for their picture at this size, the gravest first and none under a pin; the rest are dots until the map is zoomed in.
  const minorToo = px * sizedK >= MINOR_FROM;
  // Layers whose countries have a mark each: seen whole, their places are the dots under it.
  const stoodFor = useMemo(() => new Set<string>(minorToo ? [] : layers.filter((l) => l.countries.some((c) => c.mark)).map((l) => l.info.id)), [layers, minorToo]);
  const whole = useMemo(
    () =>
      roomFor<PicturePoint | PictureBadge>(
        [...items.points.filter((m) => m.look.form !== 'dot' && (minorToo || !m.p.minor) && !stoodFor.has(m.layer.id)), ...items.badges.filter((m) => !m.stands || !minorToo)],
        unit,
        pinXY.flatMap((xy) => (xy ? [{ x: xy[0], y: xy[1], r: PIN_R }] : [])),
      ),
    [items, unit, minorToo, stoodFor, pinXY],
  );
  // What is written beside them, where there is room: an earthquake's magnitude, with its day where that fits too.
  const tags = useMemo(
    () =>
      tagsFor(
        whole,
        (m) => {
          const tag = m.kind === 'point' ? m.p.tag : m.tag;
          if (!tag) return [];
          if (m.kind !== 'point' || !m.p.time) return [tag];
          const day = (iso: string) => formatUtcDay(iso).replace(/ UTC$/, '');
          // What lasts, as a drought does, is dated by its start, or by its end: said, so that its first day is not read as news.
          const when = m.p.until === null ? `, since ${day(m.p.time)}` : m.p.until && m.p.until !== m.p.time ? `, to ${day(m.p.until)}` : ` · ${day(m.p.time)}`;
          return [`${tag}${when}`, tag];
        },
        (t) => textWidth(t, 11.5, 600) ?? t.length * 6.4,
        unit,
        // Inside the map; seen whole, clear of its buttons too.
        (r) => r.x >= 2 && r.x + r.w <= W * unit - 2 && (minorToo || !controlsOn({ w: W * unit, h: VH * unit }, tall).some((c) => overlap(c, r))),
      ),
    // The words are measured again once the page's own typeface has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [whole, unit, minorToo, tall, VH, faces],
  );
  // Seen whole, a country's mark and its label are what to read first: the brief's labels keep off them where they can.
  const standing = useMemo(() => [...whole].flatMap((m) => (m.kind === 'badge' && m.stands ? [m] : [])), [whole]);
  /** Zoom in: from the whole world, on what is going on nearest its middle, as the middle itself is empty sea. What is raised comes first. */
  const zoomIn = (factor: number) => {
    if (view.k > 1) return zoomAt(factor);
    const raised = pinXY.flatMap((xy) => (xy ? [{ x: xy[0], y: xy[1] }] : []));
    const from = raised.length ? raised : standing;
    const far = (m: { x: number; y: number }) => Math.hypot(m.x + view.x - W / 2, m.y + view.y - VH / 2);
    const to = from.length ? from.reduce((a, b) => (far(b) < far(a) ? b : a)) : null;
    if (!to) return zoomAt(factor);
    setView(clamp({ k: factor, x: W / 2 - to.x * factor, y: VH / 2 - to.y * factor }));
  };
  // The areas whose picture is drawn: a position is not marked twice.
  const pictures = useMemo(() => new Set([...whole].flatMap((m) => (m.kind === 'badge' && m.of === 'area' ? [`${m.layer.id}:${m.id}`] : []))), [whole]);
  const areaMarks = useMemo(
    () =>
      shapes.map(({ layer, a, d, pts }) => {
        if (hidden?.has(`${layer.id}:${a.id}`)) return null;
        const sel = selected?.kind === 'area' && selected.layer === layer.id && selected.id === a.id;
        const line = LINE_CLASS[layer.glyph] ?? 'lineSolid';
        return (
          <g
            key={`${layer.id}:${a.id}`}
            className={[s.shape, s[line], a.shape === 'track' && s.track, sel && s.selectedShape, a.severity && s[`sev_${a.severity}`]].filter(Boolean).join(' ')}
            data-tip={a.label}
            data-tip-text={[a.detail, a.when].filter(Boolean).join(' · ') || undefined}
            data-meta={metaOf(layer, a.time, [a.sourceId])}
            data-sel={formatSel({ layer: layer.id, kind: 'area', id: a.id })}
            // The brief's own areas can be reached with the keyboard; the list view gives the rest.
            tabIndex={a.severity ? 0 : undefined}
            role={a.severity ? 'button' : undefined}
            aria-label={a.severity ? `${a.label}. ${layer.title}` : undefined}
          >
            {d && a.shape === 'track' && <path d={d} className={s.trackHit} />}
            {d && <path d={d} className={s.shapePath} />}
            {pts.map((p, i) => (
              <g key={i}>
                <circle cx={p[0]} cy={p[1]} r={9 / unit} className={s.hit} />
                {!(i === 0 && pictures.has(`${layer.id}:${a.id}`)) && <circle cx={p[0]} cy={p[1]} r={3.6 / unit} className={s.shapePoint} />}
              </g>
            ))}
          </g>
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shapes, unit, selected, hidden, zone, pictures],
  );
  const marks = useMemo(
    () =>
      layers.map((l) =>
        l.points.map((p) => {
          // The rest are in the picture.
          if (!p.severity || hidden?.has(`${l.info.id}:${p.id}`)) return null;
          const xy = projection([p.lon, p.lat]);
          if (!xy) return null;
          const look = lookOf(l.info, p);
          const sel = selected?.kind === 'point' && selected.layer === l.info.id && selected.id === p.id;
          // Drawn at its size on screen round its own place; the zoom shrinks it through one value on the marks' group (--inv), so nothing is drawn again.
          return (
            <g
              key={`${l.info.id}:${p.id}`}
              className={`${s.point} ${sel ? s.selectedPoint : ''}`}
              data-tip={p.label}
              data-tip-text={p.detail ?? undefined}
              data-meta={metaOf(l.info, p.time, p.sources)}
              data-sel={formatSel({ layer: l.info.id, kind: 'point', id: p.id })}
              transform={`translate(${xy[0].toFixed(2)},${xy[1].toFixed(2)})`}
              tabIndex={0}
              role="button"
              aria-label={`${p.label}. ${l.info.title}`}
            >
              <g className={s.sized}>
                <circle r={look.r + 5} className={s.hit} />
                <SymbolMark look={look} placed={p.placed} severity={p.severity} />
              </g>
            </g>
          );
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layers, selected, projection, hidden, zone],
  );

  // A mark of the picture's, chosen or under the pointer, drawn again on the page over it: outlined, and found by the tests and the hover box.
  const picMark = (m: PictureItem, chosen: boolean) =>
    m.kind === 'cell' ? (
      <path
        d={path(smallSide({ type: 'Polygon', coordinates: [m.c.boundary] })) ?? ''}
        className={`${s.cell} ${cellShade(m.layer.id, m.c.step)} ${chosen ? s.selectedCell : s.cellHover}`}
        {...(chosen ? { 'data-tip': m.c.label, 'data-tip-text': m.c.detail ?? undefined, 'data-meta': metaOf(m.layer, null), 'data-sel': formatSel({ layer: m.layer.id, kind: 'cell', id: m.c.id }) } : {})}
      />
    ) : (
      <g
        transform={`translate(${m.x.toFixed(2)},${m.y.toFixed(2)})`}
        className={`${s.point} ${chosen ? s.selectedPoint : ''}`}
        {...(chosen && m.kind === 'point' ? { 'data-tip': m.p.label, 'data-tip-text': m.p.detail ?? undefined, 'data-meta': metaOf(m.layer, m.p.time, m.p.sources), 'data-sel': formatSel({ layer: m.layer.id, kind: 'point', id: m.p.id }) } : {})}
      >
        <g className={s.sized}>
          <circle r={m.look.r + 5} className={s.hit} />
          {/* A chosen dot is shown as its picture. */}
          <SymbolMark look={m.look} placed={m.kind === 'point' ? m.p.placed : 'point'} dot={!chosen && !whole.has(m)} />
          {(chosen || whole.has(m)) && <circle r={m.look.r + (chosen ? 3 : 1.5)} className={s.markRing} />}
        </g>
      </g>
    );
  const chosenPic = useMemo(() => {
    if (selected?.kind === 'cell') return items.cells.find((c) => c.layer.id === selected.layer && c.c.id === selected.id) ?? null;
    if (selected?.kind === 'point') return items.points.find((m) => m.layer.id === selected.layer && m.p.id === selected.id) ?? null;
    return null;
  }, [items, selected]);
  const setHoverMark = useRef<(m: PictureItem | null) => void>(() => {});
  const bindHoverMark = useCallback((set: (m: PictureItem | null) => void) => {
    setHoverMark.current = set;
  }, []);
  const stack = useRef<HTMLDivElement>(null);
  const hintId = useId();

  // Everything under a point on screen, the top first: the page's marks, then the picture's, then the land or a disputed area under them.
  const hitsAt = (clientX: number, clientY: number, touch = false) => {
    const marks: (Here | (Omit<Here, 'sel'> & { sel: null }))[] = [];
    const seen = new Set<string>();
    let base: Element | null = null;
    let top: PictureItem | null = null;
    for (const el of typeof document === 'undefined' ? [] : document.elementsFromPoint(clientX, clientY)) {
      const m = el.closest('[data-tip]');
      if (!m || !stack.current?.contains(m)) continue;
      if (m.closest('[data-base]')) {
        base ??= m;
        continue;
      }
      const key = m.getAttribute('data-sel') ?? `tip:${m.getAttribute('data-tip')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      marks.push({ sel: parseSel(m.getAttribute('data-sel')), title: m.getAttribute('data-tip') ?? '', text: m.getAttribute('data-tip-text'), meta: m.getAttribute('data-meta') });
    }
    const p = toView(clientX, clientY);
    for (const h of pictureHits(items, whole, (p.x - view.x) / view.k, (p.y - view.y) / view.k, unit, 1 / (px * view.k), touch)) {
      const sel = selOf(h);
      const key = formatSel(sel);
      if (!marks.length) top ??= h;
      if (seen.has(key)) continue;
      seen.add(key);
      marks.push(
        h.kind === 'point'
          ? { sel, title: h.p.label, text: h.p.detail, meta: metaOf(h.layer, h.p.time, h.p.sources) }
          : h.kind === 'cell'
            ? { sel, title: h.c.label, text: h.c.detail, meta: metaOf(h.layer, null) }
            : { sel, title: h.title, text: h.text, meta: metaOf(h.layer, null) },
      );
    }
    return { marks, base, top };
  };

  // The hover box: the top mark's name, its detail, and its layer, time and source; then how many more are there.
  const onHover = (e: RPointerEvent<HTMLDivElement>) => {
    const r = box.current?.getBoundingClientRect();
    // A tap chooses, and the card says what it is: no hover box for touch, nor while the map is dragged.
    if (!r || e.pointerType === 'touch' || pointers.current.size) {
      setHover.current(null);
      setHoverMark.current(null);
      return;
    }
    const { marks, base, top } = hitsAt(e.clientX, e.clientY);
    setHoverMark.current(top);
    if (stack.current) stack.current.style.cursor = marks.some((m) => m.sel) || base?.hasAttribute('data-iso') ? 'pointer' : '';
    const at = { x: e.clientX - r.left, y: e.clientY - r.top, flip: e.clientX - r.left > r.width - 300 };
    const [first, ...rest] = marks;
    if (first) return setHover.current({ ...at, title: first.title, text: first.text, meta: first.meta, more: rest.map((m) => m.title) });
    if (picture) {
      // Over no mark: what the picture holds there, and the country it is over.
      const p = toView(e.clientX, e.clientY);
      const tip = cloudTip(picture.image, picture.grid, frame, (p.x - view.x) / view.k, (p.y - view.y) / view.k, zone);
      if (tip) {
        const country = base ? [base.getAttribute('data-tip'), base.getAttribute('data-tip-text')].filter(Boolean).join(': ') : '';
        return setHover.current({ ...at, title: tip.title, text: country ? `${country}. ${tip.text}` : tip.text });
      }
    }
    if (!base) return setHover.current(null);
    setHover.current({ ...at, title: base.getAttribute('data-tip') ?? '', text: base.getAttribute('data-tip-text') });
  };

  // A click or a tap: the top mark there, with any others at the same place; else the country; else nothing chosen.
  const onMapClick = (e: { clientX: number; clientY: number }) => {
    if (!clicked()) return;
    // What the box said is now the card's to say, and the map may move from under it.
    setHover.current(null);
    setHoverMark.current(null);
    const { marks, base } = hitsAt(e.clientX, e.clientY, lastPointer.current === 'touch');
    const chosen = marks.filter((m): m is Here => !!m.sel);
    if (chosen[0]) return onSelect(chosen[0].sel, chosen.length > 1 ? chosen : undefined);
    // A piece of the chosen finding: its card stays.
    if (marks.length) return;
    const data = byIso.get(base?.getAttribute('data-iso') ?? '');
    if (data && countryLayer) return onSelect({ layer: countryLayer.id, kind: 'country', id: data.iso2 });
    // Seen whole, a shaded country's land opens its card, as its mark does; zoomed in, what is near that spot.
    const fought = tints.get(base?.getAttribute('data-iso') ?? '');
    if (fought && stoodFor.has(fought.layer.id)) return onSelect({ layer: fought.layer.id, kind: 'country', id: fought.c.iso2 });
    if (!onEmpty) return onSelect(null);
    // Where on the globe: a point off its edge projects back elsewhere, and is no place.
    const p = toView(e.clientX, e.clientY);
    const x = (p.x - view.x) / view.k;
    const y = (p.y - view.y) / view.k;
    const ll = projection.invert?.([x, y]);
    const back = ll && projection(ll);
    onEmpty(ll && back && Math.hypot(back[0] - x, back[1] - y) < 0.5 && Math.abs(ll[1]) <= 90 ? { lat: ll[1], lon: ((((ll[0] + 180) % 360) + 360) % 360) - 180 } : null);
  };

  // The keyboard, with the map in focus: arrows move it, plus and minus zoom, 0 shows the whole world; Enter chooses the mark in focus; Escape closes the card.
  const onKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    const sel = (e.target as Element).getAttribute?.('data-sel');
    if ((e.key === 'Enter' || e.key === ' ') && sel) {
      e.preventDefault();
      return onSelect(parseSel(sel));
    }
    const pan = (dx: number, dy: number) =>
      setView((asked) => {
        const v = clamp(asked);
        return clamp({ ...v, x: v.x + dx, y: v.y + dy });
      });
    const step = W / 10;
    switch (e.key) {
      case 'ArrowLeft':
        pan(step, 0);
        break;
      case 'ArrowRight':
        pan(-step, 0);
        break;
      case 'ArrowUp':
        pan(0, step);
        break;
      case 'ArrowDown':
        pan(0, -step);
        break;
      case '+':
      case '=':
        zoomIn(1.5);
        break;
      case '-':
      case '_':
        zoomAt(1 / 1.5);
        break;
      case '0':
        setView(world);
        break;
      case 'Escape':
        // The chosen mark's card, or what is held near a spot.
        if (selected) onSelect(null);
        else if (near && onEmpty) onEmpty(null);
        else return;
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  // A view from the address: its middle put in the middle of the map, once the map's height is known.
  const [started, setStarted] = useState(false);
  if (start && !started && sized) {
    setStarted(true);
    const c = projection([start.lon, start.lat]);
    if (c) setView(clamp({ k: start.k, x: W / 2 - c[0] * start.k, y: VH / 2 - c[1] * start.k }));
  }
  // A tall map opens on what is going on, once its size is known; one moved already stays where it is.
  if (tall && home && !homeAt && sized) {
    const at = pinXY.filter((p): p is [number, number] => !!p);
    setHomeAt(homeView((p) => projection(p), home, at, { w: W, h: VH }, { w: W, h: H }, 6));
  }
  // The view, told to the page once it has been still for a moment: its middle and zoom, or null where the map opens by itself.
  useEffect(() => {
    // Not before the address's own view is shown: it would be cleared first.
    if (!onView || (start && !started)) return;
    const t = setTimeout(() => {
      if (atOpened) return onView(null);
      const c = projection.invert?.([(W / 2 - view.x) / view.k, (VH / 2 - view.y) / view.k]);
      if (c) onView({ lat: c[1], lon: c[0], k: view.k });
    }, 400);
    return () => clearTimeout(t);
  }, [onView, start, started, atOpened, view.k, view.x, view.y, VH, projection]);
  // Land, drawn once into a small picture, so a label can tell whether it would cover land or sea.
  const landMask = useMemo(() => {
    if (!basemap || typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = W / 2;
    c.height = Math.ceil(H / 2);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.scale(0.5, 0.5);
    for (const f of land) if (f.d) ctx.fill(new Path2D(f.d));
    const px4 = ctx.getImageData(0, 0, c.width, c.height).data;
    const mask = new Uint8Array(c.width * c.height);
    for (let i = 0; i < mask.length; i++) mask[i] = (px4[i * 4 + 3] ?? 0) > 127 ? 1 : 0;
    return { mask, w: c.width, h: c.height };
  }, [basemap, land]);
  // Where the other marks sit before zoom, a label avoids covering them. Kept in squares of the map, so a label looks only at
  // the marks near it: with every layer on there are some 16,000, and labels are placed again at each step of a move.
  const busy = useMemo(() => {
    const cols = Math.ceil(W / BUSY_GRID);
    const grid = new Map<number, number[]>();
    const add = (xy: [number, number] | null | undefined) => {
      if (!xy) return;
      const key = Math.max(0, Math.floor(xy[1] / BUSY_GRID)) * cols + Math.min(cols - 1, Math.max(0, Math.floor(xy[0] / BUSY_GRID)));
      const at = grid.get(key);
      if (at) at.push(xy[0], xy[1]);
      else grid.set(key, [xy[0], xy[1]]);
    };
    for (const l of layers) {
      for (const p of l.points) add(projection([p.lon, p.lat]));
      for (const c of l.cells) add(c.boundary[0] && projection(c.boundary[0]));
    }
    return { cols, grid };
  }, [layers, projection]);

  const onScreen = pins
    .map((pin, i) => {
      const xy = pinXY[i];
      if (!xy) return null;
      const x = xy[0] * k + view.x;
      const y = xy[1] * k + view.y;
      return x < -PIN_R / px || x > W + PIN_R / px || y < -PIN_R / px || y > VH + PIN_R / px ? null : { pin, x, y };
    })
    .filter((p): p is { pin: Pin; x: number; y: number } => !!p);
  /** A mark's box on screen, in CSS pixels. */
  const boxOn = (m: { x: number; y: number; r: number }): Rect => {
    const r = (m.r * px * k) / unit;
    return { x: (m.x * k + view.x) * px - r, y: (m.y * k + view.y) * px - r, w: 2 * r, h: 2 * r };
  };
  // How much of the map a label would hide: the share of it over land, and the marks under it.
  const hides = (r: Rect, line: Line | null) => {
    let cost = 0;
    if (landMask) {
      let on = 0;
      for (let i = 0; i < 8; i++)
        for (let j = 0; j < 3; j++) {
          const bx = ((r.x + ((i + 0.5) * r.w) / 8) / px - view.x) / k;
          const by = ((r.y + ((j + 0.5) * r.h) / 3) / px - view.y) / k;
          const mx = Math.floor(bx / 2);
          const my = Math.floor(by / 2);
          if (mx >= 0 && my >= 0 && mx < landMask.w && my < landMask.h && landMask.mask[my * landMask.w + mx]) on++;
        }
      cost += (on / 24) * 4;
    }
    // The label's box in the map's units, and the marks in the squares it touches: ten or more cost the same.
    const x0 = (r.x / px - view.x) / k;
    const x1 = ((r.x + r.w) / px - view.x) / k;
    const y0 = (r.y / px - view.y) / k;
    const y1 = ((r.y + r.h) / px - view.y) / k;
    let under = 0;
    const gx1 = Math.min(busy.cols - 1, Math.floor(x1 / BUSY_GRID));
    const gy1 = Math.floor(y1 / BUSY_GRID);
    for (let gy = Math.max(0, Math.floor(y0 / BUSY_GRID)); gy <= gy1 && under < 10; gy++)
      for (let gx = Math.max(0, Math.floor(x0 / BUSY_GRID)); gx <= gx1 && under < 10; gx++) {
        const at = busy.grid.get(gy * busy.cols + gx);
        if (!at) continue;
        for (let i = 0; i < at.length && under < 10; i += 2) if (at[i]! >= x0 && at[i]! <= x1 && at[i + 1]! >= y0 && at[i + 1]! <= y1) under++;
      }
    // A country's mark costs more the larger its count, under the label or its line; so does the room beside it, where its own label goes.
    const marks = standing.reduce((n, m) => {
      const size = m.weight - 5;
      const box = boxOn(m);
      if (overlap(r, box) || (line && crosses(line, box))) return n + 10 + 8 * size;
      return m.weight < GRAVE && overlap(r, { x: box.x + box.w, y: box.y + box.h / 2 - 16, w: 110, h: 32 }) ? n + 1.5 + 3 * size : n;
    }, 0);
    // The pictures and what is written by them: the largest things not raised must not be lost under what is.
    const shown = pictured.filter((q) => overlap(r, q)).length;
    return cost + under * 0.3 + marks + shown * 2.5;
  };
  const mapH = (cssWidth * VH) / W;
  // The map's own buttons, and the card over it: nothing placed on the map goes under them.
  // On a phone the map opens on part of the world: what is raised outside it is counted, and a tap away.
  const offView = tall && !selected ? pinXY.filter((xy) => xy).length - onScreen.length : 0;
  const controls = [...controlsOn({ w: cssWidth, h: mapH }, tall), ...(offView ? [{ x: 0, y: mapH - 60, w: 170, h: 60 }] : []), ...(aside ? [{ x: asideLeft ? 0 : cssWidth - ASIDE_W - ASIDE_RIGHT, y: 0, w: ASIDE_W + 16, h: mapH }] : []), ...(note && !tall ? [{ x: aside && asideLeft ? cssWidth - 420 : 0, y: mapH - 40, w: 420, h: 40 }] : [])];
  const grown = (px * k) / unit;
  // The pictures in view, as boxes on screen: labels and names keep off them where they can.
  const pictured = [...whole].flatMap((m) => {
    const x = (m.x * k + view.x) * px;
    const y = (m.y * k + view.y) * px;
    const r = m.look.r * grown;
    const tag = tags.get(m);
    const beside = tag ? 4 + tag.w : 0;
    return x < -r || y < -r || x > cssWidth + r || y > mapH + r ? [] : [{ x: x - r - (tag?.side === -1 ? beside : 0), y: y - r, w: 2 * r + beside, h: 2 * r }];
  });
  // What is already on the map, in CSS pixels: the zoom buttons, the pins and the labels placed so far. Each label keeps clear of them.
  const taken: Rect[] = [...controls, ...onScreen.map((p) => ({ x: p.x * px - PIN_R - 2, y: p.y * px - PIN_R - 2, w: 2 * PIN_R + 4, h: 2 * PIN_R + 4 }))];
  // Lines from pins and groups to their labels: no label lies over another's line, and no line crosses a label, a pin or another line.
  const leaders: Line[] = [];
  /** From a label's box to a mark's edge, in CSS pixels. */
  const gapTo = (c: Rect, m: { x: number; y: number; r: number }) => {
    const x = (m.x * k + view.x) * px;
    const y = (m.y * k + view.y) * px;
    return Math.hypot(Math.max(c.x - x, 0, x - c.x - c.w), Math.max(c.y - y, 0, y - c.y - c.h)) - m.r * grown;
  };
  /** The line from a group's mark to its label; none where they are close. */
  const busyLine = (x: number, y: number, c: Rect, from: number) => {
    const l = leader({ x, y }, c, from);
    return l && Math.hypot(l.x2 - l.x1, l.y2 - l.y1) > 8 ? l : null;
  };
  // The busiest groups and the countries one mark stands for: a label beside each, else a little further out, joined to it by a thin line. On a phone's whole-world view the list under the map carries them.
  const busyPlaced: { b: BusyLabel; full: boolean; r: Rect; x: number; y: number; line: Line | null }[] = [];
  const ownOf = (b: BusyLabel) => (b.selection.kind === 'country' ? standing.find((m) => m.layer.id === b.selection.layer && m.id === b.selection.id) : undefined);
  /** Where a tap finds a label: on a phone, as tall as a fingertip. No two of them overlap. */
  const tapBox = (r: Rect): Rect => (tall ? { x: r.x, y: r.y + (r.h - TAP_H) / 2, w: r.w, h: TAP_H } : r);
  const placeBusy = (b: BusyLabel) => {
    // A place is not named twice. A country's label goes by its mark, wherever that stands; one with no room for its mark is shaded, and in the list under the map.
    if (busyPlaced.some((o) => o.b.name === b.name)) return;
    const own = ownOf(b);
    if (!own && b.selection.kind === 'country' && stoodFor.has(b.selection.layer)) return;
    const xy = own ? ([own.x, own.y] as const) : projection([b.lon, b.lat]);
    if (!xy) return;
    const x = (xy[0] * k + view.x) * px;
    const y = (xy[1] * k + view.y) * px;
    if (x < 0 || y < 0 || x > cssWidth || y > mapH) return;
    // Under a pin, a label or a country's mark, what it names cannot be seen: its label would be read as something else's.
    if (!own && standing.some((m) => overlap(boxOn(m), { x, y, w: 0, h: 0 }))) return;
    if (taken.some((t) => x > t.x && x < t.x + t.w && y > t.y && y < t.y + t.h)) return;
    const near = own ? own.r * grown + 3 : 11;
    const at = { x: xy[0], y: xy[1], r: own?.r ?? 0 };
    let best: { r: Rect; full: boolean; line: Line | null; cost: number } | null = null;
    // Two lines: where, in bold, and what, always with its month: last month's deaths must not read as this week's. Where only the name fits, it stands alone, by its mark.
    const nameW = Math.ceil(textWidth(b.name, 13, 700) ?? b.name.length * 7) + 8;
    const fullW = Math.max(nameW, Math.ceil(textWidth(b.says, 12, 400) ?? b.says.length * 5.8) + 8);
    for (const full of own ? [true, false] : [true]) {
      const [w, h] = full ? [fullW, BUSY_H] : [nameW, NAME_H];
      for (const d of own && own.weight < FAR_FROM ? [0, 16] : [0, 16, 34]) {
        // Never far: a country's name must not sit on another.
        const o = (near + d) * 0.71;
        for (const c of [
          { x: x + near + d, y: y - h / 2, w, h },
          { x: x - w - near - d, y: y - h / 2, w, h },
          { x: x + near + d, y: y - h / 2 - ASLANT, w, h },
          { x: x + near + d, y: y - h / 2 + ASLANT, w, h },
          { x: x - w - near - d, y: y - h / 2 - ASLANT, w, h },
          { x: x - w - near - d, y: y - h / 2 + ASLANT, w, h },
          { x: x - w / 2, y: y + near - 1 + d, w, h },
          { x: x - w / 2, y: y - h - near + 1 - d, w, h },
          { x: x + o, y: y - h - o, w, h },
          { x: x - w - o, y: y - h - o, w, h },
          { x: x + o, y: y + o, w, h },
          { x: x - w - o, y: y + o, w, h },
        ]) {
          if (c.x < 0 || c.y < 0 || c.x + c.w > cssWidth || c.y + c.h > mapH || taken.some((t) => overlap(tapBox(c), t)) || leaders.some((l) => crosses(l, c))) continue;
          const line = busyLine(x, y, c, own ? own.r * grown : DOT_R);
          // Its own group may lie under a pin's edge: only what the line passes on its way counts.
          if (line && (taken.some((t) => crosses(line, t) && !(x > t.x && x < t.x + t.w && y > t.y && y < t.y + t.h)) || leaders.some((l) => meet(l, line)))) continue;
          const mine = gapTo(c, at);
          const amiss = standing.some((m) => {
            if (m === own) return false;
            const gap = gapTo(c, m);
            // Over a country's mark, or a line across it, it would hide it. Nearer to another's than to its own, it would be read as that one's, unless a line joins it to its own.
            if (gap < 0 || (line && crosses(line, boxOn(m)))) return true;
            return gap < (line ? Math.min(mine, 6) : mine);
          });
          const over = pictured.filter((q) => overlap(c, q)).length;
          if (amiss || over > (own && own.weight >= GRAVE ? 1 : 0)) continue;
          // Without a line, a wider area's label is not put nearer to another picture than to its own, where there is a choice.
          const beside = own || line ? 0 : pictured.filter((q) => !(x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h) && overlap(around(c, mine), q)).length;
          // A line across another picture reads as that one's; and the room round a country's mark not yet named is left to its own label where there is a choice.
          const across = line ? pictured.filter((q) => crosses(line, q) && !(x > q.x && x < q.x + q.w && y > q.y && y < q.y + q.h)).length : 0;
          const crowds = own ? standing.filter((m) => m !== own && !busyPlaced.some((o) => o.b.selection.id === m.id) && overlap(c, around(boxOn(m), 24))).length : 0;
          const cost = over * 3 + across * 2 + crowds * 0.9 + beside * 1.5 + d / 12 + (full ? 0 : NAME_ONLY);
          if (!best || cost < best.cost) best = { r: c, full, line, cost };
        }
      }
    }
    if (!best) return;
    taken.push(tapBox(best.r));
    if (best.line) leaders.push(best.line);
    busyPlaced.push({ b, full: best.full, r: best.r, x, y, line: best.line });
  };
  const busyShown = cssWidth >= LABEL_MIN_MAP_W || k >= 2 ? busiest : [];
  // The gravest first, before what the brief raises: a war that kills a thousand a month is never without its name.
  for (const b of busyShown) if ((ownOf(b)?.weight ?? 0) >= GRAVE) placeBusy(b);

  // Pins at one spot on screen share a label: the first one's, with how many more are there.
  const spot = sameSpot(onScreen.map((p) => ({ x: p.x * px, y: p.y * px })));
  const moreAt = (i: number) => spot.filter((l, j) => l === i && j !== i).length;
  const lines = onScreen.map(({ pin }, i) => ({ ...pin.label, tag: moreAt(i) ? `${pin.label.tag}, +${moreAt(i)} here` : pin.label.tag }));
  // Labels where the map is wide enough, or tall: a phone's map is framed on what is going on, so there is room.
  const leads = onScreen.map((_, i) => i).filter((i) => spot[i] === i);
  const w1 = (t: string, size: number, weight: number) => textWidth(t, size, weight) ?? t.length * size * 0.55;
  const placedLabels =
    cssWidth >= LABEL_MIN_MAP_W || tall
      ? placeLabels(
          leads.map((i) => {
            const t = lines[i]!;
            const news = onScreen[i]!.pin.isNew ? w1('New: ', 13, 700) : 0;
            const pad = 24;
            return {
              x: onScreen[i]!.x * px,
              y: onScreen[i]!.y * px,
              sizes: [
                { w: Math.min(tall ? 180 : LABEL_MAX_W, Math.ceil(Math.max(news + w1(t.tag, 13, 600), w1(t.line, 12, 400)) + pad)), h: LABEL_H },
                { w: Math.min(172, Math.ceil(w1(t.brief, 13, 600) + 20)), h: LABEL_H1 },
              ],
            };
          }),
          { w: cssWidth, h: mapH },
          hides,
          // Never over the gravest countries' marks or names.
          [...controls, ...busyPlaced.map((o) => tapBox(o.r)), ...standing.filter((m) => m.weight >= GRAVE).map(boxOn)],
        )
      : [];
  const labels: ((Rect & { size: number }) | null)[] = onScreen.map((_, i) => placedLabels[leads.indexOf(i)] ?? null);

  taken.push(...labels.filter((r): r is Rect & { size: number } => !!r));
  leaders.push(...onScreen.flatMap((p, i) => (labels[i] ? (leader({ x: p.x * px, y: p.y * px }, labels[i]) ?? []) : [])));
  // A place asked for is always named, beside its ring: it is what the map was moved for, so the other labels make way.
  const goToXY = goTo?.point ? projection([goTo.point.lon, goTo.point.lat]) : null;
  const goToName = (() => {
    if (!goTo?.name || !goToXY) return null;
    const [x, y] = [(goToXY[0] * k + view.x) * px, (goToXY[1] * k + view.y) * px];
    if (x < 0 || y < 0 || x > cssWidth || y > mapH) return null;
    const w = Math.ceil(textWidth(goTo.name, 13, 700) ?? goTo.name.length * 7) + 8;
    const spots: Rect[] = [
      { x: x + 17, y: y - 10, w, h: 20 },
      { x: x - 17 - w, y: y - 10, w, h: 20 },
      { x: x - w / 2, y: y + 17, w, h: 20 },
      { x: x - w / 2, y: y - 37, w, h: 20 },
    ].filter((c) => c.x >= 0 && c.y >= 0 && c.x + c.w <= cssWidth && c.y + c.h <= mapH);
    const over = (c: Rect) => 100 * taken.filter((t) => overlap(c, t)).length + pictured.filter((t) => overlap(c, t)).length;
    const r = spots.sort((a, b) => over(a) - over(b))[0];
    if (!r) return null;
    taken.push(r, { x: x - 15, y: y - 15, w: 30, h: 30 });
    return { x: r.x, y: r.y + r.h / 2, w: r.w, name: goTo.name };
  })();
  // Then the countries with a mark, before the wider areas: a group in one of them must not take its name.
  for (const b of busyShown) if (ownOf(b)) placeBusy(b);
  for (const b of busyShown) placeBusy(b);
  // A tag half under a label or a button says nothing: it is left out while they are there.
  const underLabels = [...tags]
    .flatMap(([m, t], i) => {
      const o = boxOn(m);
      const words = { x: t.side === 1 ? o.x + o.w + 3 : o.x - 3 - t.w, y: o.y + o.h / 2 - 7, w: t.w, h: 14 };
      return taken.some((q) => overlap(q, words)) ? [i] : [];
    })
    .join();
  const tagsShown = useMemo(() => {
    const out = new Set(underLabels.split(',').filter(Boolean).map(Number));
    return new Map([...tags].filter((_, i) => !out.has(i)));
  }, [tags, underLabels]);
  // Place names, most important first, where they fit.
  const z = zoomLevel(cssWidth || W, k);
  const zStep = Math.floor(z * 2) / 2;
  useEffect(() => {
    onZoom?.(zStep);
  }, [onZoom, zStep]);
  const nameCands = useMemo(
    () => nameCandidates(names, towns, zStep).map((c) => ({ ...c, at: projection([c.lon, c.lat]) })),
    [names, towns, zStep, projection],
  );
  // Placed afresh on each render: a few hundred candidates against a few dozen boxes.
  const placeNames = !cssWidth
    ? []
    : fitNames(
        nameCands.flatMap((c) => {
          // A country named by its label already is not named twice.
          if (!c.at || (c.kind === 'country' && busyPlaced.some((o) => o.b.name === c.text))) return [];
          const x = (c.at[0] * k + view.x) * px;
          const y = (c.at[1] * k + view.y) * px;
          return x < -50 || y < -20 || x > cssWidth + 50 || y > mapH + 20 ? [] : [{ text: c.kind === 'country' || c.kind === 'ocean' ? c.text.toUpperCase() : c.text, kind: c.kind, x, y }];
        }),
        [...taken, ...pictured],
        { w: cssWidth, h: mapH },
      );
  // A chosen finding's pieces, in the map's own units on screen, as the pins are.
  const evidenceXY = (() => {
    const at = evidence && projection([evidence.lon, evidence.lat]);
    if (!evidence || !at) return null;
    const pieces = evidence.pieces.flatMap((p) => {
      const xy = projection([p.lon, p.lat]);
      return xy ? [{ p, x: xy[0] * k + view.x, y: xy[1] * k + view.y }] : [];
    });
    return pieces.length ? { x: at[0] * k + view.x, y: at[1] * k + view.y, pieces } : null;
  })();

  return (
    // Keys from anywhere in the map's box: the map itself, a mark in focus, or a pin's label.
    <div className={`${s.mapBox} ${tall ? s.mapBoxTall : s.mapBoxWide}`} ref={box} onKeyDown={onKey}>
      {/* Three layers: the land, the picture of the dense marks, and over them the marks that can be clicked, focused and read out. */}
      <div
        ref={stack}
        className={s.stack}
        role="application"
        aria-roledescription="map"
        aria-label="World map"
        aria-describedby={hintId}
        tabIndex={0}
        style={{ touchAction: k > 1 && !tall ? 'none' : 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => {
          onPointerMove(e);
          onHover(e);
        }}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => {
          setHover.current(null);
          setHoverMark.current(null);
        }}
        onClick={onMapClick}
      >
      <p id={hintId} className="visually-hidden">
        Arrow keys move the map, plus and minus zoom, and 0 shows the whole world. Tab steps through what the brief raises; Enter chooses, Escape closes the card. The list view gives every mark as text.
      </p>
      <svg ref={svg} className={s.svg} viewBox={`0 0 ${W} ${VH}`} aria-hidden data-base="">
        <defs>
          <pattern id="map-hatch" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="4" className={s.hatchLine} />
          </pattern>
        </defs>
        <g transform={`translate(${view.x},${view.y}) scale(${k})`}>
          <path d={sphere} className={s.water} />
          <path d={graticule} className={s.graticule} />
          {landLayer}
          {picture && <CloudPicture image={picture.image} grid={picture.grid} faint={picture.faint} labelled={picture.labelled} frame={frame} view={view} size={{ w: W, h: H }} viewH={VH} cssWidth={cssWidth} />}
          {picture && (
            // Borders again over the picture, so a place can be found under cloud.
            <g className={s.bordersOver} aria-hidden>
              {land.map((c) => (
                <path key={c.key} d={c.d} />
              ))}
            </g>
          )}
          {hatched.map((a) => (
            <path
              key={a.id}
              d={a.d}
              className={s.disputed}
              data-tip={`${a.name}: disputed or breakaway area`}
              data-tip-text={a.note ? `Natural Earth: ${a.note}.` : 'Natural Earth gives no note.'}
            />
          ))}
          <g className={evidence ? s.faded : undefined}>
            {/* Only where nothing else shades the land: two greys would say two things. */}
            {coverage.filter((c) => !tints.size || !c.wide).map((c) => (
              <path key={c.id} d={c.d} className={s.coverage} />
            ))}
          </g>
        </g>
      </svg>
      <MarkPicture items={items} view={view} css={{ w: cssSize.w, h: cssSize.h }} whole={whole} tags={tagsShown} stoodFor={stoodFor} px={px} unit={unit} theme={theme} faded={!!evidence} />
      <svg className={s.overlay} viewBox={`0 0 ${W} ${VH}`} data-overlay="">
        <g transform={`translate(${view.x},${view.y}) scale(${k})`}>
          <g className={evidence ? s.faded : undefined} style={{ '--inv': 1 / unit } as CSSProperties}>
            {rings.map(({ p, d }) => (
              <path key={p.id} d={d} className={s.yourPlace} data-tip={`Yours: ${p.label}`} data-tip-text={`A place you follow, ${p.radiusKm} km round. From Yours, drawn in this browser only.`} />
            ))}
            {areaMarks}
            {marks}
            {chosenPic && picMark(chosenPic, true)}
            <HoverMark bind={bindHoverMark} draw={(m) => (same(selected, selOf(m)) ? null : picMark(m, false))} />
          </g>
        </g>
        <g className={s.names} aria-hidden>
          {placeNames.map((n) =>
            n.kind === 'town' ? (
              <g key={`t:${n.text}:${n.x.toFixed(0)}`}>
                <circle cx={n.x / px} cy={n.y / px} r={2.2 / px} className={s.townDot} />
                <text x={(n.x + 6) / px} y={n.y / px} className={s.name_town} style={{ fontSize: NAME_PX.town / px }}>
                  {n.text}
                </text>
              </g>
            ) : (
              <text key={`${n.kind}:${n.text}`} x={n.x / px} y={n.y / px} className={s[`name_${n.kind}`]} style={{ fontSize: NAME_PX[n.kind] / px }}>
                {n.text}
              </text>
            ),
          )}
        </g>
        {nearRing && nearXY && (
          <g aria-hidden className={s.nearMark} data-near="">
            <path d={nearRing} transform={`translate(${view.x},${view.y}) scale(${k})`} />
            <circle cx={nearXY[0] * k + view.x} cy={nearXY[1] * k + view.y} r={4 / px} />
          </g>
        )}
        {goToXY && (
          <g aria-hidden className={s.goToMark} transform={`translate(${goToXY[0] * k + view.x},${goToXY[1] * k + view.y})`}>
            <circle r={9 / px} />
            <path d={`M${-15 / px},0H${-5 / px}M${5 / px},0H${15 / px}M0,${-15 / px}V${-5 / px}M0,${5 / px}V${15 / px}`} />
          </g>
        )}
        {goToName && (
          <text aria-hidden x={(goToName.x + goToName.w / 2) / px} y={goToName.y / px} className={s.goToName} style={{ fontSize: 13 / px }}>
            {goToName.name}
          </text>
        )}
        {evidenceXY && (
          <g className={s.evidence}>
            {evidenceXY.pieces.map((e, i) => (
              <line key={`l${i}`} x1={evidenceXY.x} y1={evidenceXY.y} x2={e.x} y2={e.y} className={s.evidenceLine} />
            ))}
            {evidenceXY.pieces.map((e, i) => (
              <g key={`p${i}`} className={s.evidencePiece} data-tip={`${EVIDENCE_KIND_LABEL[e.p.kind]}: ${e.p.label}`} data-tip-text={evidenceWords(e.p)}>
                <circle cx={e.x} cy={e.y} r={14 / px} className={s.hit} />
                <circle cx={e.x} cy={e.y} r={(e.p.role === 'anchor' ? 7 : 5.5) / px} className={`${s.evidenceDot} ${e.p.counted ? '' : s.evidenceUncounted}`} />
              </g>
            ))}
          </g>
        )}
        <g aria-hidden className={evidence ? s.faded : undefined}>
          {busyPlaced.map(({ b, line: l }) => l && <line key={b.id} x1={l.x1 / px} y1={l.y1 / px} x2={l.x2 / px} y2={l.y2 / px} className={`${s.busyLeader} ${s[`fam_${FAMILY[b.symbol]}`]}`} />)}
        </g>
        {onScreen.length > 0 && (
          <g>
            {onScreen.map(({ pin, x, y }, i) => {
              const r = labels[i];
              const l = r && leader({ x: x * px, y: y * px }, r);
              return l ? <line key={pin.n} x1={l.x1 / px} y1={l.y1 / px} x2={l.x2 / px} y2={l.y2 / px} className={`${s.pinLeader} ${s[`pin_${pin.severity}`]}`} aria-hidden /> : null;
            })}
            {/* Those sharing a spot first, so the one that carries its label is on top. */}
            {[...onScreen.keys()].sort((a, b) => Number(spot[a] === a) - Number(spot[b] === b)).map((i) => {
              const { pin, x, y } = onScreen[i]!;
              return (
              <g
                key={pin.n}
                transform={`translate(${x},${y})`}
                className={`${s.pin} ${s[`pin_${pin.severity}`]} ${same(selected, pin.selection) ? s.pinSelected : ''}`}
                data-tip={`${pin.isNew ? 'New: ' : ''}${pin.what}`}
                data-tip-text={pin.more}
                data-new={pin.isNew ? '' : undefined}
                data-sel={formatSel(pin.selection)}
                // Its label beside it is a button already: one stop for the keyboard, not two.
                tabIndex={labels[i] ? -1 : 0}
                role="button"
                aria-label={`${pin.isNew ? 'New since yesterday: ' : ''}${pin.what}. ${pin.more}`}
              >
                <circle r={22 / px} className={s.hit} />
                {pin.isNew && <circle r={(PIN_R + 4) / px} className={s.pinNew} />}
                <circle r={PIN_R / px} className={s.pinDot} />
                <SymbolPath symbol={pin.kind} size={17 / px} className={s.pinIcon} />
              </g>
              );
            })}
          </g>
        )}
      </svg>
      </div>
      {onScreen.map(({ pin }, i) => {
        const r = labels[i];
        if (!r) return null;
        const t = lines[i]!;
        // Its label chooses it, and offers the others at its spot, as a click on the pin does.
        const all = onScreen.flatMap((o, j) => (spot[j] === i ? [{ sel: o.pin.selection, title: o.pin.what, text: o.pin.more, meta: null }] : []));
        return (
          <button
            key={pin.n}
            type="button"
            className={`${s.pinLabel} ${s[`pin_${pin.severity}`]} ${same(selected, pin.selection) ? s.pinLabelSelected : ''}`}
            style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
            // What it shows, then the whole of it.
            aria-label={`${pin.isNew ? 'New since yesterday: ' : ''}${r.size === 0 ? `${t.tag}, ${t.line}` : t.brief}. ${pin.what}. ${pin.more}`}
            onClick={() => onSelect(pin.selection, all.length > 1 ? all : undefined)}
          >
            {r.size === 0 ? (
              <>
                <strong>
                  {pin.isNew && <span className={s.newWord}>New: </span>}
                  {t.tag}
                </strong>
                <span>{t.line}</span>
              </>
            ) : (
              <strong>{t.brief}</strong>
            )}
          </button>
        );
      })}
      {busyPlaced.map(({ b, full, r, x }) => (
        <button
          key={b.id}
          type="button"
          className={`${s.busyLabel} ${s[`fam_${FAMILY[b.symbol]}`]} ${r.x + r.w <= x ? s.busyLeft : r.x >= x ? '' : s.busyMid} ${same(selected, b.selection) ? s.busyLabelSelected : ''} ${evidence ? s.faded : ''}`}
          // On a phone the button is as tall as a fingertip, round the same words.
          style={{ left: tapBox(r).x, top: tapBox(r).y, width: r.w, height: tapBox(r).h }}
          aria-label={`${b.name}: ${b.says}, ${b.amount}`}
          onClick={() => {
            setView(fit(b.bounds, Math.min(K_MAX, 8)));
            onSelect(b.selection);
          }}
        >
          <strong>{b.name}</strong>
          {full && <span>{b.says}</span>}
        </button>
      ))}
      <Tooltip bind={bindTooltip} />
      <WheelHint bind={bindHint} mac={mac} />
      {corner && <div className={s.mapCorner}>{corner}</div>}
      {offView > 0 && (
        <button type="button" className={s.offView} onClick={() => setView(world)}>
          {offView} more raised elsewhere
        </button>
      )}
      {note && !tall && <p className={`${s.mapNote} ${aside && asideLeft ? s.mapNoteAside : ''}`}>{note}</p>}
      {aside && (
        <div
          className={`${s.mapAside} ${asideLeft ? s.mapAsideLeft : ''}`}
          data-aside=""
          // Its own keys (scrolling, its links) are not the map's; Escape still closes it.
          onKeyDown={(e) => {
            if (e.key !== 'Escape') e.stopPropagation();
          }}
        >
          {aside}
        </div>
      )}
      {twoFingers && (
        <div className={s.mapNotice} role="status">
          Use two fingers to move the map
        </div>
      )}
      <div className={s.zoom}>
        <button type="button" onClick={() => zoomIn(2)} aria-label="Zoom in" disabled={k >= K_MAX}>
          <Plus size={16} aria-hidden />
        </button>
        <button type="button" onClick={() => zoomAt(0.5)} aria-label="Zoom out" disabled={k <= 1}>
          <Minus size={16} aria-hidden />
        </button>
        <button type="button" onClick={() => setView(world)} aria-label="Show the whole world" disabled={tall ? k === 1 : atOpened}>
          <RotateCcw size={16} aria-hidden />
        </button>
      </div>
    </div>
  );
}
