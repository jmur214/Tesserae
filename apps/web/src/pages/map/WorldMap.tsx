/**
 * The world map: an Equal Earth projection in SVG, so area is shown true
 * and nothing needs a GPU. Countries and disputed areas are projected once;
 * panning and zooming move one transform, and marks keep their screen size.
 */
import { EVIDENCE_KIND_LABEL, type ApiGeometry, type ApiMapArea, type ApiMapCell, type ApiMapCountry, type ApiMapEvidence, type ApiMapImage, type ApiMapLayerInfo, type ApiMapNames, type ApiMapPoint, type ApiMapTowns, type Severity } from '@tesserae/core';
import { geoArea, geoCentroid, geoEqualEarth, geoGraticule10, geoPath } from 'd3-geo';
import type { GeoPermissibleObjects } from 'd3-geo';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { DisputedGeo } from '../../api';
import type { LatLonGrid, ProjectionFrame } from '../../imagery/raster';
import { usePrefs } from '../../prefs';
import { CloudPicture, cloudTip } from './CloudPicture';
import type { At } from './address';
import { NAME_PX, clampView, fitNames, fitView, homeView, nameCandidates, textWidth, zoomLevel, type View } from './names';
import { LABEL_MIN_MAP_W, PIN_R, controlsOn, leader, placeLabels, type Rect } from './pins';
import s from './Map.module.css';

export const W = 960;
export const H = 470;
/** The deepest zoom: a finding's pieces a few kilometres apart stay apart, even on a phone. */
export const K_MAX = 32;

export interface BasemapGeo {
  features: { properties: { iso2: string | null; name: string }; geometry: GeoPermissibleObjects | null }[];
}

export interface DrawnLayer {
  info: ApiMapLayerInfo;
  points: ApiMapPoint[];
  areas: ApiMapArea[];
  cells: ApiMapCell[];
  /** Where a cell layer has data at all. */
  coverage: ApiGeometry | null;
  /** What the tint and blank mean, for the legend. */
  coverageLabel: string | null;
  /** An image layer's picture. */
  image: ApiMapImage | null;
}

/** A picture to lay under everything, once its codes have loaded. */
export interface MapPicture {
  image: ApiMapImage;
  grid: LatLonGrid;
}

export interface Selection {
  layer: string;
  kind: 'point' | 'area' | 'country' | 'cell';
  id: string;
}

/** Something the brief raises: drawn on top of everything, numbered, at the same size whatever the zoom. */
export interface Pin {
  n: number;
  severity: Severity;
  /** The source's position; for a country, null, and the pin goes on its largest piece of land. */
  lat: number | null;
  lon: number | null;
  iso2: string | null;
  what: string;
  /** Where, when and on what evidence, in a line. */
  more: string;
  selection: Selection;
}

/** The busiest activity not raised: a group's name and count, in the data colour, on the map. */
export interface BusyLabel {
  id: string;
  name: string;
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

const same = (a: Selection | null, b: Selection) => !!a && a.layer === b.layer && a.kind === b.kind && a.id === b.id;

/** A small numbered pin, for lists beside the map. */
export function PinBadge({ n, severity }: { n: number; severity: Severity }) {
  return (
    <svg width="22" height="22" viewBox="-11 -11 22 22" aria-hidden className={`${s.pinBadge} ${s[`pin_${severity}`]}`}>
      <circle r={9.5} className={s.pinDot} />
      <text className={s.pinNum} style={{ fontSize: 11 }}>
        {n}
      </text>
    </svg>
  );
}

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
  /** Near the right edge it opens to the left of the pointer. */
  flip?: boolean;
}

/** The tooltip keeps its own state, so moving the pointer re-renders only the tooltip. */
function Tooltip({ bind }: { bind: (set: (h: Hover | null) => void) => void }) {
  const [hover, setHover] = useState<Hover | null>(null);
  useEffect(() => bind(setHover), [bind]);
  if (!hover) return null;
  return (
    <div className={`${s.tooltip} ${hover.flip ? s.tooltipFlip : ''}`} style={{ left: hover.x, top: hover.y }} role="presentation">
      <strong>{hover.title}</strong>
      {hover.text && <span>{hover.text}</span>}
    </div>
  );
}

/** Screen radius of a mark, in viewBox units before zoom. */
export const radius = (p: Pick<ApiMapPoint, 'size' | 'severity'>) => 3 + p.size * 6 + (p.severity ? 1.5 : 0);

export function Glyph({ glyph, x, y, r, className }: { glyph: ApiMapLayerInfo['glyph']; x: number; y: number; r: number; className?: string }) {
  switch (glyph) {
    case 'diamond':
      return <path className={className} d={`M${x},${y - r * 1.2}L${x + r * 1.2},${y}L${x},${y + r * 1.2}L${x - r * 1.2},${y}Z`} />;
    case 'square':
      return <rect className={className} x={x - r * 0.9} y={y - r * 0.9} width={r * 1.8} height={r * 1.8} />;
    case 'cross': {
      // A saltire: a plus sign turned 45 degrees, filled like the other marks.
      const w = r * 0.42;
      const R = r * 1.15;
      const plus: [number, number][] = [[-w, -R], [w, -R], [w, -w], [R, -w], [R, w], [w, w], [w, R], [-w, R], [-w, w], [-R, w], [-R, -w], [-w, -w]];
      const d = plus.map(([px, py], i) => `${i ? 'L' : 'M'}${(x + (px - py) * Math.SQRT1_2).toFixed(2)},${(y + (px + py) * Math.SQRT1_2).toFixed(2)}`).join('');
      return <path className={className} d={`${d}Z`} />;
    }
    case 'triangle':
      return <path className={className} d={`M${x},${y - r * 1.25}L${x + r * 1.1},${y + r * 0.75}L${x - r * 1.1},${y + r * 0.75}Z`} />;
    case 'triangle-down':
      // Pointing at the place, as a position marker does.
      return <path className={className} d={`M${x},${y + r * 1.25}L${x + r * 1.1},${y - r * 0.75}L${x - r * 1.1},${y - r * 0.75}Z`} />;
    case 'hex': {
      const R = r * 1.2;
      const d = [0, 1, 2, 3, 4, 5].map((i) => `${i ? 'L' : 'M'}${(x + R * Math.sin((i * Math.PI) / 3)).toFixed(2)},${(y - R * Math.cos((i * Math.PI) / 3)).toFixed(2)}`).join('');
      return <path className={className} d={`${d}Z`} />;
    }
    case 'ring': {
      // An open circle: one aircraft, where it was heard.
      const R = r * 1.05;
      const ring = (q: number) => `M${x - q},${y}a${q},${q} 0 1,0 ${q * 2},0a${q},${q} 0 1,0 ${-q * 2},0Z`;
      return <path className={className} fillRule="evenodd" d={`${ring(R)}${ring(R * 0.55)}`} />;
    }
    case 'target': {
      // A ring around a dot: a finding linking more than one kind of evidence.
      const ring = (R: number) => `M${x - R},${y}a${R},${R} 0 1,0 ${R * 2},0a${R},${R} 0 1,0 ${-R * 2},0Z`;
      return <path className={className} fillRule="evenodd" d={`${ring(r * 1.3)}${ring(r * 0.82)}${ring(r * 0.45)}`} />;
    }
    default:
      return <circle className={className} cx={x} cy={y} r={r} />;
  }
}

/** Cell layers that measure heat or radio interference from orbit get their own hues, military aircraft a neutral grey (a count of what flies, not of anything wrong); the rest share the data hue. */
const CELL_HUE: Record<string, string> = { hotspots: 'heat', rfi: 'radio', military: 'mil' };
/** The class for a cell layer's shade step. */
export const cellShade = (layer: string | undefined, step: number) => s[`${(layer && CELL_HUE[layer]) ?? 'cell'}${step}`];

/** A small legend icon for a layer's glyph; a cell layer's, at one of its shade steps. */
export function GlyphIcon({ glyph, placed = 'point', step = 2, layer }: { glyph: ApiMapLayerInfo['glyph']; placed?: ApiMapPoint['placed']; step?: number; layer?: string }) {
  const line = LINE_CLASS[glyph];
  if (glyph === 'hex')
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={s.icon}>
        <Glyph glyph="hex" x={8} y={8} r={5.6} className={`${s.cell} ${cellShade(layer, step)}`} />
      </svg>
    );
  if (line)
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={s.icon}>
        <rect x="2" y="3.5" width="12" height="9" rx="1.5" className={`${s.shape} ${s[line]}`} />
      </svg>
    );
  if (glyph === 'fill')
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={s.icon}>
        <rect x="1.5" y="3" width="13" height="10" rx="2" className={s.iconFill} />
      </svg>
    );
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={s.icon}>
      <Glyph glyph={glyph} x={8} y={8} r={4.5} className={`${s.mark} ${s[placed]}`} />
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
  evidence = null,
  start = null,
  onView,
}: {
  basemap: BasemapGeo | null;
  disputed: DisputedGeo | null;
  layers: DrawnLayer[];
  countryLayer: ApiMapLayerInfo | null;
  countries: ApiMapCountry[];
  steps: number;
  selected: Selection | null;
  onSelect: (s: Selection | null) => void;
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
}) {
  const projection = useMemo(() => geoEqualEarth().fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' }), []);
  const frame = useMemo<ProjectionFrame>(() => ({ k: projection.scale(), tx: projection.translate()[0], ty: projection.translate()[1] }), [projection]);
  const { zone } = usePrefs();
  const path = useMemo(() => geoPath(projection), [projection]);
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

  const [viewAsked, setView] = useState<View>({ k: 1, x: 0, y: 0 });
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
    const ro = new ResizeObserver(() => setCssSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const cssWidth = cssSize.w;
  // How tall the map is in its own units: the world's height, or more on a phone's taller map.
  const VH = tall && cssSize.w > 0 && cssSize.h > 0 ? Math.round((W * cssSize.h) / cssSize.w) : H;

  const clamp = useCallback((v: View) => clampView(v, { w: W, h: VH }, { w: W, h: H }, K_MAX), [VH]);
  // The view as shown: kept on the world, whatever the map's size became since it was asked for.
  const view = clamp(viewAsked);
  const fit = (bounds: [number, number, number, number], kMax = K_MAX) => fitView((p) => projection(p), bounds, { w: W, h: VH }, kMax, { w: W, h: H });
  /** Zoom by a factor about a point in viewBox units. */
  const zoomAt = useCallback(
    (factor: number, cx = W / 2, cy = VH / 2) =>
      setView((asked) => {
        const v = clamp(asked);
        const k = Math.min(K_MAX, Math.max(1, v.k * factor));
        const f = k / v.k;
        return clamp({ k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f });
      }),
    [clamp, VH],
  );
  // A place asked for: frame it, once for each time it is asked.
  const [framed, setFramed] = useState<number | null>(null);
  if (goTo && goTo.nonce !== framed && (!tall || VH !== H)) {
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

  // The wheel zooms the map, so it must not also scroll the page: a non-passive listener, on the whole map box, so the labels over the map zoom it too.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = toView(e.clientX, e.clientY);
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), p.x, p.y);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, toView]);

  // Dragging pans; two fingers pinch. A press that moved is not a click.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  // Names are fitted by the width of the page's own type: once a face arrives, fit them again.
  const [, setFaces] = useState(0);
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
  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    sideways.current = 0;
    if (e.pointerType === 'touch' && oneFingerScrolls && pointers.current.size === 0) {
      // One finger scrolls the page at the whole-world view, and always on a phone, where the map is half the screen; two move the map.
      pointers.current.set(e.pointerId, toView(e.clientX, e.clientY));
      moved.current = 0;
      return;
    }
    pointers.current.set(e.pointerId, toView(e.clientX, e.clientY));
    moved.current = 0;
  };
  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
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
  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
  };
  const clicked = () => moved.current < 6;

  // One handler for every mark: each carries its tooltip in data attributes.
  const onHover = (e: RPointerEvent<SVGSVGElement>) => {
    const el = (e.target as Element).closest('[data-tip]');
    const r = box.current?.getBoundingClientRect();
    // A tap selects, and the card says what it is: no tooltip for touch.
    if (!r || e.pointerType === 'touch') return setHover.current(null);
    const land = !!el?.hasAttribute('data-land');
    if (picture && (!el || land) && !pointers.current.size) {
      // Over no mark: what the picture holds there, and the country it is over.
      const p = toView(e.clientX, e.clientY);
      const tip = cloudTip(picture.image, picture.grid, frame, (p.x - view.x) / view.k, (p.y - view.y) / view.k, zone);
      if (tip) {
        const country = el ? [el.getAttribute('data-tip'), el.getAttribute('data-tip-text')].filter(Boolean).join(': ') : '';
        return setHover.current({ x: e.clientX - r.left, y: e.clientY - r.top, flip: e.clientX - r.left > r.width - 300, title: tip.title, text: country ? `${country}. ${tip.text}` : tip.text });
      }
    }
    if (!el) return setHover.current(null);
    setHover.current({ x: e.clientX - r.left, y: e.clientY - r.top, flip: e.clientX - r.left > r.width - 300, title: el.getAttribute('data-tip') ?? '', text: el.getAttribute('data-tip-text') });
  };

  const fillOf = (iso2: string | null) => {
    const c = iso2 ? byIso.get(iso2) : undefined;
    if (!c) return undefined;
    if (c.severity) return s[`sev_${c.severity}`];
    return s[`step${Math.round(((c.step ?? 1) / steps) * 5)}`];
  };

  const k = view.k;

  // The land does not change with pan or zoom: drawn once per change of data or selection.
  const landLayer = useMemo(
    () =>
      land.map((c) => {
        const data = c.iso2 ? byIso.get(c.iso2) : undefined;
        const sel = selected?.kind === 'country' && selected.id === c.iso2;
        return (
          <path
            key={c.key}
            d={c.d}
            data-tip={c.name}
            data-tip-text={data?.label}
            data-land=""
            className={`${s.land} ${fillOf(c.iso2) ?? ''} ${data ? s.hasData : ''} ${sel ? s.selectedLand : ''}`}
            onClick={(e) => {
              if (!data || !countryLayer || !clicked()) return;
              e.stopPropagation();
              onSelect({ layer: countryLayer.id, kind: 'country', id: data.iso2 });
            }}
          />
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [land, byIso, selected, countryLayer, steps],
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

  // Cells are projected once per change of data: the coverage tint first, then the cells, lightest first so the strongest sit on top.
  const cellShapes = useMemo(
    () =>
      layers
        .filter((l) => l.cells.length || l.coverage)
        .map((l) => ({
          layer: l.info,
          coverage: l.coverage ? (path(smallSide(l.coverage)) ?? '') : '',
          cells: [...l.cells]
            .sort((a, b) => a.step - b.step)
            .map((c) => ({ c, d: path(smallSide({ type: 'Polygon', coordinates: [c.boundary] })) ?? '' })),
        })),
    [layers, path],
  );
  const cellMarks = useMemo(
    () =>
      cellShapes.map(({ layer, coverage, cells }) => (
        <g key={layer.id}>
          {coverage && <path d={coverage} className={s.coverage} />}
          {cells.map(({ c, d }) => {
            const sel = selected?.kind === 'cell' && selected.layer === layer.id && selected.id === c.id;
            return (
              <path
                key={c.id}
                d={d}
                className={`${s.cell} ${cellShade(layer.id, c.step)} ${sel ? s.selectedCell : ''}`}
                data-tip={c.label}
                data-tip-text={c.detail ?? undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  if (clicked()) onSelect({ layer: layer.id, kind: 'cell', id: c.id });
                }}
              />
            );
          })}
        </g>
      )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cellShapes, selected],
  );

  // Marks keep roughly their size on screen as the map zooms.
  const scale = Math.pow(k, 0.85);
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
            onClick={(e) => {
              e.stopPropagation();
              if (clicked()) onSelect({ layer: layer.id, kind: 'area', id: a.id });
            }}
          >
            {d && a.shape === 'track' && <path d={d} className={s.trackHit} />}
            {d && <path d={d} className={s.shapePath} />}
            {pts.map((p, i) => (
              <g key={i}>
                <circle cx={p[0]} cy={p[1]} r={8 / scale} className={s.hit} />
                <circle cx={p[0]} cy={p[1]} r={3.4 / scale} className={s.shapePoint} />
              </g>
            ))}
          </g>
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shapes, scale, selected, hidden],
  );
  const marks = useMemo(
    () =>
      layers.map((l) =>
        l.points.map((p) => {
          if (hidden?.has(`${l.info.id}:${p.id}`)) return null;
          const xy = projection([p.lon, p.lat]);
          if (!xy) return null;
          const r = radius(p) / scale;
          const sel = selected?.kind === 'point' && selected.layer === l.info.id && selected.id === p.id;
          return (
            <g
              key={`${l.info.id}:${p.id}`}
              className={`${s.point} ${sel ? s.selectedPoint : ''}`}
              data-tip={p.label}
              data-tip-text={p.detail ?? undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (clicked()) onSelect({ layer: l.info.id, kind: 'point', id: p.id });
              }}
            >
              <circle cx={xy[0]} cy={xy[1]} r={r + 5 / scale} className={s.hit} />
              <Glyph glyph={l.info.glyph} x={xy[0]} y={xy[1]} r={r} className={`${s.mark} ${s[p.placed]} ${p.severity ? s[`sev_${p.severity}`] : ''}`} />
            </g>
          );
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layers, scale, selected, projection, hidden],
  );

  // Where each pin sits before zoom: its position, or the middle of its country's largest piece of land.
  const pinXY = useMemo(
    () =>
      pins.map((p) => {
        if (p.lat !== null && p.lon !== null) return projection([p.lon, p.lat]);
        const f = basemap?.features.find((x) => x.properties.iso2 === p.iso2);
        const g = f?.geometry as { type: string; coordinates: unknown } | null | undefined;
        if (!g) return null;
        const piece =
          g.type === 'MultiPolygon'
            ? (g.coordinates as unknown[]).map((c) => ({ type: 'Polygon', coordinates: c }) as GeoPermissibleObjects).reduce((a, b) => (geoArea(b) > geoArea(a) ? b : a))
            : (g as GeoPermissibleObjects);
        return projection(geoCentroid(piece));
      }),
    [pins, basemap, projection],
  );
  // A tall map opens on what is going on, once its size is known, unless moved already.
  // Where the map opens by itself: the world, or on a phone what is going on. The address is not written while the map is there.
  const [opened, setOpened] = useState<View>({ k: 1, x: 0, y: 0 });
  // A view from the address: its middle put in the middle of the map, once the map's height is known.
  const [started, setStarted] = useState(false);
  if (start && !started && (!tall || VH !== H)) {
    setStarted(true);
    const c = projection([start.lon, start.lat]);
    if (c) setView(clamp({ k: start.k, x: W / 2 - c[0] * start.k, y: VH / 2 - c[1] * start.k }));
  }
  const [homed, setHomed] = useState(false);
  if (tall && home && !homed && VH !== H) {
    setHomed(true);
    const at = pinXY.filter((p): p is [number, number] => !!p);
    const v = homeView((p) => projection(p), home, at, { w: W, h: VH }, { w: W, h: H }, 6);
    setOpened(v);
    if (viewAsked.k === 1 && viewAsked.x === 0 && viewAsked.y === 0) setView(v);
  }
  // The view, told to the page once it has been still for a moment: its middle and zoom, or null where the map opens by itself.
  useEffect(() => {
    // Not before the address's own view is shown: it would be cleared first.
    if (!onView || (start && !started)) return;
    const t = setTimeout(() => {
      const o = clamp(opened);
      if (Math.abs(view.k - o.k) < 0.01 && Math.abs(view.x - o.x) < 0.5 && Math.abs(view.y - o.y) < 0.5) return onView(null);
      const c = projection.invert?.([(W / 2 - view.x) / view.k, (VH / 2 - view.y) / view.k]);
      if (c) onView({ lat: c[1], lon: c[0], k: view.k });
    }, 400);
    return () => clearTimeout(t);
  }, [onView, start, started, opened, view.k, view.x, view.y, VH, clamp, projection]);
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
  // Where the other marks sit before zoom: a label avoids covering them.
  const busy = useMemo(() => {
    const out: [number, number][] = [];
    for (const l of layers) {
      for (const p of l.points) {
        const xy = projection([p.lon, p.lat]);
        if (xy) out.push(xy);
      }
      for (const c of l.cells) {
        const xy = c.boundary[0] && projection(c.boundary[0]);
        if (xy) out.push(xy);
      }
    }
    return out;
  }, [layers, projection]);

  // CSS pixels per viewBox unit: pins and labels keep their size on screen, on a phone as on a laptop.
  const px = cssWidth > 0 ? cssWidth / W : 1;
  const onScreen = pins
    .map((pin, i) => {
      const xy = pinXY[i];
      if (!xy) return null;
      const x = xy[0] * k + view.x;
      const y = xy[1] * k + view.y;
      return x < -PIN_R / px || x > W + PIN_R / px || y < -PIN_R / px || y > VH + PIN_R / px ? null : { pin, x, y };
    })
    .filter((p): p is { pin: Pin; x: number; y: number } => !!p);
  // How much of the map a label would hide: the share of it over land, and the marks under it.
  const hides = (r: Rect) => {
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
    let under = 0;
    for (const [bx, by] of busy) {
      const x = (bx * k + view.x) * px;
      const y = (by * k + view.y) * px;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) under++;
    }
    return cost + Math.min(under, 10) * 0.3;
  };
  const mapH = (cssWidth * VH) / W;
  // The map's own buttons: nothing placed on the map covers them.
  const controls = controlsOn({ w: cssWidth, h: mapH }, tall);
  // Labels where the map is wide enough, or tall: a phone's map is framed on what is going on, so there is room.
  const labels: (Rect | null)[] = cssWidth >= LABEL_MIN_MAP_W || tall ? placeLabels(onScreen.map((p) => ({ x: p.x * px, y: p.y * px, what: p.pin.what })), { w: cssWidth, h: mapH }, hides, controls) : [];

  // What is already on the map, in CSS pixels: the zoom buttons, the pins and their labels. The busiest labels and the place names keep clear of them.
  const taken: Rect[] = [
    ...controls,
    ...onScreen.map((p) => ({ x: p.x * px - PIN_R - 2, y: p.y * px - PIN_R - 2, w: 2 * PIN_R + 4, h: 2 * PIN_R + 4 })),
    ...labels.filter((r): r is Rect => !!r),
  ];
  // The busiest groups: a label above each, else below or beside, where it overlaps nothing; on a phone's whole-world view the list under the map carries them.
  const busyPlaced: { b: BusyLabel; r: Rect; x: number; y: number }[] = [];
  if (cssWidth >= LABEL_MIN_MAP_W || k >= 2) {
    for (const b of busiest) {
      const xy = projection([b.lon, b.lat]);
      if (!xy) continue;
      const x = (xy[0] * k + view.x) * px;
      const y = (xy[1] * k + view.y) * px;
      if (x < 0 || y < 0 || x > cssWidth || y > mapH) continue;
      // The name in bold, then " · " and the count; padding and border either side.
      const w = Math.ceil((textWidth(b.name, 12, 600) ?? b.name.length * 6.2) + (textWidth(` · ${b.amount}`, 12) ?? (b.amount.length + 3) * 5.6) + 18);
      // On a phone the button is as tall as a fingertip; the pill drawn inside it stays small.
      const h = tall ? 44 : 22;
      // Next to the group first; further out, joined to it by a thin line, where the near places are taken.
      const spots: Rect[] = [0, 26, 52].flatMap((d) => [
        { x: x - w / 2, y: y - h - 6 - d, w, h },
        { x: x - w / 2, y: y + 6 + d, w, h },
        { x: x + 8 + d, y: y - h / 2, w, h },
        { x: x - w - 8 - d, y: y - h / 2, w, h },
        ...(d ? [
          { x: x + 4 + d * 0.7, y: y - h - 4 - d * 0.7, w, h },
          { x: x - w - 4 - d * 0.7, y: y - h - 4 - d * 0.7, w, h },
          { x: x + 4 + d * 0.7, y: y + 4 + d * 0.7, w, h },
          { x: x - w - 4 - d * 0.7, y: y + 4 + d * 0.7, w, h },
        ] : []),
      ]);
      const r = spots.find((c) => c.x >= 0 && c.y >= 0 && c.x + c.w <= cssWidth && c.y + c.h <= mapH && !taken.some((t) => c.x < t.x + t.w && t.x < c.x + c.w && c.y < t.y + t.h && t.y < c.y + c.h));
      if (!r) continue;
      taken.push(r);
      busyPlaced.push({ b, r, x, y });
    }
  }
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
          if (!c.at) return [];
          const x = (c.at[0] * k + view.x) * px;
          const y = (c.at[1] * k + view.y) * px;
          return x < -50 || y < -20 || x > cssWidth + 50 || y > mapH + 20 ? [] : [{ text: c.kind === 'country' || c.kind === 'ocean' ? c.text.toUpperCase() : c.text, kind: c.kind, x, y }];
        }),
        taken,
        { w: cssWidth, h: mapH },
      );
  const goToXY = goTo?.point ? projection([goTo.point.lon, goTo.point.lat]) : null;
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
    <div className={`${s.mapBox} ${tall ? s.mapBoxTall : ''}`} ref={box}>
      <svg
        ref={svg}
        className={`${s.svg} ${tall ? s.svgTall : ''}`}
        viewBox={`0 0 ${W} ${VH}`}
        role="img"
        aria-label="World map. The list view gives the same marks as text."
        style={{ touchAction: k > 1 && !tall ? 'none' : 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => {
          onPointerMove(e);
          onHover(e);
        }}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHover.current(null)}
        onClick={() => clicked() && onSelect(null)}
      >
        <defs>
          <pattern id="map-hatch" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="4" className={s.hatchLine} />
          </pattern>
        </defs>
        <g transform={`translate(${view.x},${view.y}) scale(${k})`}>
          <path d={sphere} className={s.water} />
          <path d={graticule} className={s.graticule} />
          {landLayer}
          {picture && <CloudPicture image={picture.image} grid={picture.grid} frame={frame} view={view} size={{ w: W, h: H }} viewH={VH} cssWidth={cssWidth} />}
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
            {cellMarks}
            {areaMarks}
            {marks}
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
        {goToXY && (
          <g aria-hidden className={s.goToMark} transform={`translate(${goToXY[0] * k + view.x},${goToXY[1] * k + view.y})`}>
            <circle r={9 / px} />
            <path d={`M${-15 / px},0H${-5 / px}M${5 / px},0H${15 / px}M0,${-15 / px}V${-5 / px}M0,${5 / px}V${15 / px}`} />
          </g>
        )}
        {evidenceXY && (
          <g className={s.evidence}>
            {evidenceXY.pieces.map((e, i) => (
              <line key={`l${i}`} x1={evidenceXY.x} y1={evidenceXY.y} x2={e.x} y2={e.y} className={s.evidenceLine} />
            ))}
            {evidenceXY.pieces.map((e, i) => (
              <g key={`p${i}`} data-tip={`${EVIDENCE_KIND_LABEL[e.p.kind]}: ${e.p.label}`} data-tip-text={evidenceWords(e.p)}>
                <circle cx={e.x} cy={e.y} r={14 / px} className={s.hit} />
                <circle cx={e.x} cy={e.y} r={(e.p.role === 'anchor' ? 7 : 5.5) / px} className={`${s.evidenceDot} ${e.p.counted ? '' : s.evidenceUncounted}`} />
              </g>
            ))}
          </g>
        )}
        <g aria-hidden className={evidence ? s.faded : undefined}>
          {busyPlaced.map(({ b, r, x, y }) => {
            // To the pill drawn, not the taller button round it.
            const l = leader({ x, y }, { ...r, y: r.y + (r.h - 22) / 2, h: 22 });
            return l && Math.hypot(l.x2 - l.x1, l.y2 - l.y1) > 10 ? <line key={b.id} x1={l.x1 / px} y1={l.y1 / px} x2={l.x2 / px} y2={l.y2 / px} className={s.busyLeader} /> : null;
          })}
        </g>
        {onScreen.length > 0 && (
          <g aria-hidden>
            {onScreen.map(({ pin, x, y }, i) => {
              const r = labels[i];
              const l = r && leader({ x: x * px, y: y * px }, r);
              return l ? <line key={pin.n} x1={l.x1 / px} y1={l.y1 / px} x2={l.x2 / px} y2={l.y2 / px} className={`${s.pinLeader} ${s[`pin_${pin.severity}`]}`} /> : null;
            })}
            {onScreen.map(({ pin, x, y }) => (
              <g
                key={pin.n}
                transform={`translate(${x},${y})`}
                className={`${s.pin} ${s[`pin_${pin.severity}`]} ${same(selected, pin.selection) ? s.pinSelected : ''}`}
                data-tip={`${pin.n}. ${pin.what}`}
                data-tip-text={pin.more}
                onClick={(e) => {
                  e.stopPropagation();
                  if (clicked()) onSelect(pin.selection);
                }}
              >
                <circle r={22 / px} className={s.hit} />
                <circle r={PIN_R / px} className={s.pinDot} />
                <text className={s.pinNum} style={{ fontSize: 12 / px }}>
                  {pin.n}
                </text>
              </g>
            ))}
          </g>
        )}
      </svg>
      {onScreen.map(({ pin }, i) => {
        const r = labels[i];
        if (!r) return null;
        return (
          <button
            key={pin.n}
            type="button"
            className={`${s.pinLabel} ${s[`pin_${pin.severity}`]} ${same(selected, pin.selection) ? s.pinLabelSelected : ''}`}
            style={{ left: r.x, top: r.y, width: r.w }}
            onClick={() => onSelect(pin.selection)}
          >
            <strong>{pin.what}</strong>
            <span>{pin.more}</span>
          </button>
        );
      })}
      {busyPlaced.map(({ b, r }) => (
        <button
          key={b.id}
          type="button"
          className={`${s.busyLabel} ${same(selected, b.selection) ? s.busyLabelSelected : ''} ${evidence ? s.faded : ''}`}
          style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
          onClick={() => {
            setView(fit(b.bounds, Math.min(K_MAX, 8)));
            onSelect(b.selection);
          }}
        >
          <span className={s.busyPill}>
            {b.name} <span>· {b.amount}</span>
          </span>
        </button>
      ))}
      <Tooltip bind={bindTooltip} />
      {corner && <div className={s.mapCorner}>{corner}</div>}
      {twoFingers && (
        <div className={s.mapNotice} role="status">
          Use two fingers to move the map
        </div>
      )}
      <div className={s.zoom}>
        <button type="button" onClick={() => zoomAt(2)} aria-label="Zoom in" disabled={k >= K_MAX}>
          <Plus size={16} aria-hidden />
        </button>
        <button type="button" onClick={() => zoomAt(0.5)} aria-label="Zoom out" disabled={k <= 1}>
          <Minus size={16} aria-hidden />
        </button>
        <button type="button" onClick={() => setView({ k: 1, x: 0, y: 0 })} aria-label="Show the whole world" disabled={k === 1}>
          <RotateCcw size={16} aria-hidden />
        </button>
      </div>
    </div>
  );
}
