/**
 * The dense marks, drawn into one picture under the map's clickable marks:
 * every cell, and every point the brief does not raise (the third level).
 * Each point is a picture of what it is where there is room, else a dot at
 * its true place; cells, areas and countries carry a few pictures too.
 * Tens of thousands of shapes as page elements make each zoom step slow;
 * as one picture, a step only moves it. It is drawn again, sharp, once the
 * view has been still a moment, and only the part in view with a margin
 * round it. What is under the pointer is found from the same list the
 * picture is drawn from, so hovering and choosing work as on the rest.
 */
import type { ApiMapCell, ApiMapLayerInfo, ApiMapPoint } from '@tesserae/core';
import type { GeoProjection } from 'd3-geo';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { View } from './names';
import { SYMBOL_BOX, SYMBOL_PATHS } from './symbol-paths';
import { FAMILIES, FAMILY, lookOf, type Family, type Look, type Tag, type Wants } from './symbols';
import s from './Map.module.css';

/** How much is drawn beyond each edge of the view, as a share of the map's size: room to pan before it is drawn again. */
const MARGIN = 0.25;
/** How long the view must be still before the picture is drawn again. */
const SETTLE_MS = 140;

export interface PicturePoint extends Wants {
  kind: 'point';
  layer: ApiMapLayerInfo;
  p: ApiMapPoint;
  look: Look;
}

/** A picture standing on something larger: a cell, an area or a country. Choosing it chooses that. */
export interface PictureBadge extends Wants {
  kind: 'badge';
  layer: ApiMapLayerInfo;
  of: 'cell' | 'area' | 'country';
  id: string;
  title: string;
  text: string | null;
  look: Look;
  tag?: string;
  /** It stands for all its country's places until the map is zoomed in to them. */
  stands?: boolean;
  placed?: 'point' | 'country';
}

export interface PictureCell {
  kind: 'cell';
  layer: ApiMapLayerInfo;
  c: ApiMapCell;
  /** Its corners in the map's units, for finding what is under the pointer. */
  ring: Float64Array;
  box: [number, number, number, number];
  style: string;
}

/** Cells of one layer and shade, as one shape: a grid's cells never overlap, so they are filled in one go. */
interface CellGroup {
  style: string;
  path: Path2D;
}

export type PictureItem = PicturePoint | PictureBadge | PictureCell;

export interface PictureItems {
  cells: PictureCell[];
  groups: CellGroup[];
  points: PicturePoint[];
  badges: PictureBadge[];
  /** For the tests: how many marks each layer put in the picture. */
  drawn: string;
}

/** A cell's outline for the key: a hexagon round x, y. */
export function hexPath(x: number, y: number, R: number): string {
  return `${[0, 1, 2, 3, 4, 5].map((i) => `${i ? 'L' : 'M'}${(x + R * Math.sin((i * Math.PI) / 3)).toFixed(2)},${(y - R * Math.cos((i * Math.PI) / 3)).toFixed(2)}`).join('')}Z`;
}

/** How much a layer's marks matter when they contend for room: the gravest and least noisy first, by size within a layer. */
const WEIGHT: Partial<Record<ApiMapLayerInfo['id'], number>> = { findings: 6, hazards: 5, quakes: 3, violence: 3.5, radiation: 3, launches: 3, spoofing: 2.5, 'hazards-year': 2, conflict: 1 };
/** Pictures on a layer's cells stand this far apart on screen, and there are at most this many. */
const CELL_APART = 120;
const CELL_PICTURES = 60;

/** The picture's marks, projected once for each change of data. */
export function pictureItems(
  layers: { info: ApiMapLayerInfo; points: ApiMapPoint[]; cells: ApiMapCell[] }[],
  projection: GeoProjection,
  cellD: (c: ApiMapCell) => string,
  cellStyle: (layer: string, step: number) => string,
  hidden: Set<string> | undefined,
  more: PictureBadge[] = [],
): PictureItems {
  const counts = new Map<string, number>();
  const cells: PictureCell[] = [];
  const groups: CellGroup[] = [];
  for (const l of layers) {
    // Lightest first, so the strongest sit on top.
    let shape: string[] = [];
    let style = '';
    const close = () => {
      if (shape.length) groups.push({ style, path: new Path2D(shape.join('')) });
      shape = [];
    };
    for (const c of [...l.cells].sort((a, b) => a.step - b.step)) {
      const d = cellD(c);
      if (!d) continue;
      const cs = cellStyle(l.info.id, c.step);
      if (cs !== style) {
        close();
        style = cs;
      }
      shape.push(d);
      const ring = new Float64Array(c.boundary.length * 2);
      let box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      c.boundary.forEach((b, i) => {
        const xy = projection(b);
        if (!xy) return;
        ring[i * 2] = xy[0];
        ring[i * 2 + 1] = xy[1];
        box = [Math.min(box[0], xy[0]), Math.min(box[1], xy[1]), Math.max(box[2], xy[0]), Math.max(box[3], xy[1])];
      });
      // A cell cut by the map's edge is drawn in two pieces by its path, but its corners land on both sides: it is not found under the pointer.
      if (box[2] - box[0] > 480) box = [Infinity, Infinity, -Infinity, -Infinity];
      cells.push({ kind: 'cell', layer: l.info, c, ring, box, style: cs });
      counts.set(l.info.id, (counts.get(l.info.id) ?? 0) + 1);
    }
    close();
  }
  const badges: PictureBadge[] = [...more];
  for (const l of layers) {
    // On the strongest cells, which the layer lists first: a few pictures say what the shading is.
    const top = Math.max(0, ...l.cells.map((c) => c.step));
    l.cells
      .filter((c) => c.step === top)
      .slice(0, CELL_PICTURES)
      .forEach((c, i) => {
        const xy = projection([c.lon, c.lat]);
        if (!xy) return;
        const look: Look = { form: 'badge', symbol: l.info.symbol, family: FAMILY[l.info.symbol], r: 8.5, dot: 0, heading: 0 };
        badges.push({ kind: 'badge', layer: l.info, of: 'cell', id: c.id, title: c.label, text: c.detail, x: xy[0], y: xy[1], r: look.r, look, weight: 2.4 - i * 0.01, group: l.info.id, apart: CELL_APART });
      });
  }
  const points: PicturePoint[] = [];
  for (const l of layers)
    for (const p of l.points) {
      // The brief's own marks stay on the page, where they can be reached with the keyboard.
      if (p.severity || hidden?.has(`${l.info.id}:${p.id}`)) continue;
      const xy = projection([p.lon, p.lat]);
      if (!xy) continue;
      const look = lookOf(l.info, p);
      points.push({ kind: 'point', layer: l.info, p, x: xy[0], y: xy[1], r: look.r, look, weight: (WEIGHT[l.info.id] ?? 0) + p.size });
      counts.set(l.info.id, (counts.get(l.info.id) ?? 0) + 1);
    }
  // Smaller first, so the larger sit on top.
  points.sort((a, b) => a.weight - b.weight);
  return { cells, groups, points, badges, drawn: [...counts].map(([id, n]) => `${id}:${n}`).join(' ') };
}

/** What the marks drawn whole say, for the tests and the key: how many of each picture. */
export function picturedWords(whole: ReadonlySet<PicturePoint | PictureBadge>): string {
  const n = new Map<string, number>();
  for (const m of whole) if (m.look.form !== 'dot') n.set(m.look.symbol, (n.get(m.look.symbol) ?? 0) + 1);
  return [...n].map(([k, v]) => `${k}:${v}`).join(' ');
}

interface Paint {
  fill: string;
  fillOpacity: number;
  stroke: string | null;
  /** In CSS pixels on screen. */
  strokeWidth: number;
  dash: number[];
  /** The element's own colour: a family's for what is drawn on its disc. */
  colour: string;
}

const familyClass = (f: Family) => `${s.famProbe} ${s[`fam_${f}`]}`;

/** How a class draws, read from the page's own styles, so the picture follows the theme and the style sheet. */
function readPaints(host: Element, classes: string[]): Map<string, Paint> {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  // Set through the style object: the page's content rules refuse a style attribute.
  Object.assign(svg.style, { position: 'absolute', width: '0', height: '0', overflow: 'hidden', visibility: 'hidden' });
  host.appendChild(svg);
  const probe = document.createElement('canvas').getContext('2d');
  const colour = (c: string | null) => {
    if (!c || c === 'none') return null;
    if (!probe) return c;
    // A colour the picture cannot take keeps the one before: then the plain ink.
    probe.fillStyle = '#010203';
    probe.fillStyle = c;
    return probe.fillStyle === '#010203' ? null : c;
  };
  const out = new Map<string, Paint>();
  for (const cls of classes) {
    const el = document.createElementNS(ns, 'path');
    el.setAttribute('class', cls);
    svg.appendChild(el);
    const cs = getComputedStyle(el);
    const dash = cs.strokeDasharray && cs.strokeDasharray !== 'none' ? cs.strokeDasharray.split(/[\s,]+/).map((x) => parseFloat(x)).filter((x) => Number.isFinite(x)) : [];
    out.set(cls, {
      fill: colour(cs.fill) ?? 'transparent',
      fillOpacity: parseFloat(cs.fillOpacity || '1'),
      stroke: colour(cs.stroke),
      strokeWidth: parseFloat(cs.strokeWidth || '1') || 1,
      dash,
      colour: cs.color,
    });
  }
  svg.remove();
  return out;
}

/** Draw the picture for a view: the part in view and a margin round it, at the screen's resolution. */
function draw(canvas: HTMLCanvasElement, items: PictureItems, whole: ReadonlySet<PicturePoint | PictureBadge>, tags: ReadonlyMap<PicturePoint | PictureBadge, Tag>, stoodFor: ReadonlySet<string>, paints: Map<string, Paint>, view: View, css: { w: number; h: number }, px: number, unit: number, pictures: Map<string, Path2D>, font: string) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const mx = css.w * MARGIN;
  const my = css.h * MARGIN;
  const w = Math.round((css.w + 2 * mx) * dpr);
  const h = Math.round((css.h + 2 * my) * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // From the map's units to the picture's pixels.
  const a = dpr * px * view.k;
  const ex = dpr * (px * view.x + mx);
  const ey = dpr * (px * view.y + my);
  // One CSS pixel, in the map's units at this zoom.
  const one = 1 / (px * view.k);
  ctx.lineJoin = 'round';
  ctx.setTransform(a, 0, 0, a, ex, ey);
  ctx.setLineDash([]);
  for (const g of items.groups) {
    const p = paints.get(g.style);
    if (!p) continue;
    ctx.fillStyle = p.fill;
    ctx.globalAlpha = p.fillOpacity;
    ctx.fill(g.path);
    if (p.stroke) {
      // Outlined in their own colour, so a cell a pixel wide at the whole-world view still shows.
      ctx.globalAlpha = 1;
      ctx.strokeStyle = p.stroke;
      ctx.lineWidth = p.strokeWidth * one;
      ctx.stroke(g.path);
    }
  }
  // The marks, in the picture's pixels, at their size on screen: `z` is how much the view has grown since they were sized.
  const z = (dpr * px * view.k) / unit;
  ctx.setLineDash([]);
  const at = (m: { x: number; y: number; r: number }) => {
    const x = ex + a * m.x;
    const y = ey + a * m.y;
    const r = m.r * z * 1.3 + 4 * dpr;
    return x + r < 0 || x - r > w || y + r < 0 || y - r > h ? null : { x, y };
  };
  const rings = (r: number, x: number, y: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
  };
  const place = (x: number, y: number, size: number, turn: number) => {
    const c = Math.cos((turn * Math.PI) / 180) * (size / SYMBOL_BOX);
    const n = Math.sin((turn * Math.PI) / 180) * (size / SYMBOL_BOX);
    ctx.setTransform(c, n, -n, c, x - (c * SYMBOL_BOX) / 2 - (n * SYMBOL_BOX) / 2, y - (n * SYMBOL_BOX) / 2 + (c * SYMBOL_BOX) / 2);
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Dots first, under every picture.
  for (const m of items.points) {
    if (whole.has(m) && m.look.form !== 'dot') continue;
    const o = at(m);
    const p = paints.get(familyClass(m.look.family));
    if (!o || !p) continue;
    const quiet = m.look.form === 'dot';
    const under = stoodFor.has(m.layer.id);
    rings((under ? 1.6 : m.look.dot) * z, o.x, o.y);
    // Places one mark stands for together are the ground under it.
    ctx.globalAlpha = quiet ? 0.45 : under ? 0.32 : 0.8;
    if (m.p.placed === 'point') {
      ctx.fillStyle = p.fill;
      ctx.fill();
    } else {
      // Not at a point: hollow.
      ctx.strokeStyle = p.fill;
      ctx.lineWidth = 1.1 * dpr;
      ctx.stroke();
    }
  }
  const marks: (PicturePoint | PictureBadge)[] = [...items.badges.filter((m) => whole.has(m)), ...items.points.filter((m) => m.look.form !== 'dot' && whole.has(m))];
  for (const m of marks) {
    const o = at(m);
    const p = paints.get(familyClass(m.look.family));
    if (!o || !p) continue;
    const r = m.look.r * z;
    const placed = m.kind === 'point' ? m.p.placed : (m.placed ?? 'point');
    ctx.globalAlpha = 1;
    if (m.look.form === 'ripple') {
      rings(r, o.x, o.y);
      ctx.fillStyle = p.fill;
      ctx.globalAlpha = 0.12;
      ctx.fill();
      ctx.strokeStyle = p.fill;
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.1 * dpr;
      ctx.stroke();
      rings(r * 0.62, o.x, o.y);
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 1.4 * dpr;
      ctx.stroke();
      rings(Math.max(2 * z, r * 0.22), o.x, o.y);
      ctx.globalAlpha = 1;
      ctx.fill();
    } else if (m.look.form === 'craft') {
      const path = pictures.get(m.look.symbol === 'ship' ? 'hull' : m.look.symbol)!;
      place(o.x, o.y, 2 * r, m.look.heading);
      ctx.strokeStyle = p.stroke ?? 'transparent';
      ctx.lineJoin = 'round';
      ctx.lineWidth = (3 * dpr * SYMBOL_BOX) / (2 * r);
      ctx.stroke(path);
      ctx.fillStyle = p.fill;
      ctx.fill(path);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      rings(r, o.x, o.y);
      const solid = placed === 'point';
      ctx.fillStyle = solid ? p.fill : (p.stroke ?? '#fff');
      ctx.fill();
      ctx.strokeStyle = solid ? (p.stroke ?? '#fff') : p.fill;
      ctx.lineWidth = (solid ? 1.2 : 1.6) * dpr;
      if (placed === 'country') ctx.setLineDash([2.6 * dpr, 2 * dpr]);
      ctx.stroke();
      ctx.setLineDash([]);
      place(o.x, o.y, r * 1.4, 0);
      ctx.fillStyle = solid ? p.colour : p.fill;
      ctx.fill(pictures.get(m.look.symbol)!);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }
  // What a mark says beside it, where there is room: an earthquake's magnitude and day.
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = `600 ${11.5 * dpr}px ${font}`;
  for (const m of marks) {
    const tag = tags.get(m);
    const o = tag ? at(m) : null;
    const p = paints.get(familyClass(m.look.family));
    if (!tag || !o || !p) continue;
    const x = o.x + tag.side * (m.look.r * z + 3 * dpr);
    ctx.textAlign = tag.side === 1 ? 'left' : 'right';
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = p.stroke ?? '#fff';
    ctx.lineWidth = 3 * dpr;
    ctx.strokeText(tag.text, x, o.y);
    ctx.globalAlpha = 1;
    ctx.fillStyle = p.fill;
    ctx.fillText(tag.text, x, o.y);
  }
  ctx.globalAlpha = 1;
}

/**
 * The picture, under the page's own marks. Between drawings it is moved and
 * scaled as it stands, so a pan or zoom step costs almost nothing; once the
 * view has been still a moment it is drawn again, sharp, at the marks' size.
 */
export function MarkPicture({ items, whole, tags, stoodFor, view, css, px, unit, theme, faded }: { items: PictureItems; whole: ReadonlySet<PicturePoint | PictureBadge>; tags: ReadonlyMap<PicturePoint | PictureBadge, Tag>; /** Layers whose places one mark for each country stands for at this zoom. */ stoodFor: ReadonlySet<string>; view: View; css: { w: number; h: number }; px: number; unit: number; theme: string; faded: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // How the classes in use draw: read again when the theme changes.
  const [paints, setPaints] = useState<{ theme: string; key: string; map: Map<string, Paint> } | null>(null);
  // The classes drawn, worked out once per set of marks, not at each step of a move.
  const classes = useMemo(() => [...new Set([...items.cells.map((c) => c.style), ...FAMILIES.map(familyClass)])].sort(), [items]);
  const key = classes.join('|');
  useEffect(() => {
    const host = canvas.current?.parentElement;
    if (!host || (paints && paints.theme === theme && paints.key === key)) return;
    // Read once the theme's colours are in place.
    const t = requestAnimationFrame(() => setPaints({ theme, key, map: readPaints(host, classes) }));
    return () => cancelAnimationFrame(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, key]);
  const [pictures] = useState(() => (typeof Path2D === 'undefined' ? new Map<string, Path2D>() : new Map(Object.entries(SYMBOL_PATHS).map(([k, d]) => [k, new Path2D(d)]))));
  // The view the picture was last drawn for.
  const [drawnAt, setDrawnAt] = useState<View | null>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !paints || css.w <= 0 || css.h <= 0) return;
    const go = () => {
      draw(el, items, whole, tags, stoodFor, paints.map, view, css, px, unit, pictures, getComputedStyle(el).fontFamily);
      setDrawnAt(view);
    };
    // The first drawing at once; later ones once the view is still.
    if (!drawnAt) {
      go();
      return;
    }
    const t = setTimeout(go, SETTLE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, whole, tags, stoodFor, paints, view.k, view.x, view.y, css.w, css.h, px, unit]);
  // Placed for the view it was drawn for, then moved and scaled to the view shown.
  const mx = css.w * MARGIN;
  const my = css.h * MARGIN;
  const d = drawnAt ?? view;
  const f = view.k / d.k;
  const tx = px * (view.x - f * d.x) + mx * (1 - f);
  const ty = px * (view.y - f * d.y) + my * (1 - f);
  return (
    <canvas
      ref={canvas}
      className={`${s.markPicture} ${faded ? s.faded : ''}`}
      aria-hidden
      data-drawn={drawnAt ? items.drawn : undefined}
      data-pictured={drawnAt ? picturedWords(whole) : undefined}
      style={{ left: -mx, top: -my, width: css.w + 2 * mx, height: css.h + 2 * my, transform: `translate(${tx}px, ${ty}px) scale(${f})` }}
    />
  );
}

/**
 * The picture's marks under a point in the map's units, the top one first.
 * unit is the CSS pixels in one of the map's units as the marks were sized;
 * perPx the map's units in one CSS pixel at this zoom. A finger is given
 * more room than a mouse pointer.
 */
export function pictureHits(items: PictureItems, whole: ReadonlySet<PicturePoint | PictureBadge>, x: number, y: number, unit: number, perPx: number, touch = false): PictureItem[] {
  const out: PictureItem[] = [];
  const slack = (touch ? 14 : 3) * perPx;
  const under = (m: PicturePoint | PictureBadge, r: number) => Math.abs(m.x - x) <= r && Math.abs(m.y - y) <= r && Math.hypot(m.x - x, m.y - y) <= r;
  // As they are drawn: the pictures lie over the dots, whatever they stand for.
  const points = (full: boolean, skip?: ReadonlySet<string>) => {
    for (let i = items.points.length - 1; i >= 0; i--) {
      const m = items.points[i]!;
      if (whole.has(m) !== full || skip?.has(m.layer.id)) continue;
      if (under(m, (full ? m.look.r : m.look.dot + 1) / unit + slack)) out.push(m);
    }
  };
  points(true);
  // A country's mark stands for the places under it: they are on its card, and are not found beside it.
  const stoodFor = new Set<string>();
  for (const m of items.badges)
    if (whole.has(m) && under(m, m.look.r / unit + slack)) {
      out.push(m);
      if (m.stands) stoodFor.add(m.layer.id);
    }
  points(false, stoodFor);
  // A cell a pixel wide at the whole-world view is still found: its box widened to a few pixels.
  const near = (touch ? 8 : 3) * perPx;
  for (let i = items.cells.length - 1; i >= 0; i--) {
    const c = items.cells[i]!;
    if (x < c.box[0] - near || x > c.box[2] + near || y < c.box[1] - near || y > c.box[3] + near) continue;
    if (inside(c.ring, x, y) || c.box[2] - c.box[0] < near * 2) out.push(c);
  }
  return out;
}

function inside(ring: Float64Array, x: number, y: number): boolean {
  let hit = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2]!;
    const yi = ring[i * 2 + 1]!;
    const xj = ring[j * 2]!;
    const yj = ring[j * 2 + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
