/**
 * The dense marks, drawn into one picture under the map's clickable marks:
 * every cell, and every point the brief does not raise (the third level).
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
import s from './Map.module.css';

/** How much is drawn beyond each edge of the view, as a share of the map's size: room to pan before it is drawn again. */
const MARGIN = 0.25;
/** How long the view must be still before the picture is drawn again. */
const SETTLE_MS = 140;

export interface PicturePoint {
  kind: 'point';
  layer: ApiMapLayerInfo;
  p: ApiMapPoint;
  /** Where it sits before zoom, in the map's units. */
  x: number;
  y: number;
  /** Its radius on screen, in the map's units before zoom. */
  r: number;
  style: string;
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

export type PictureItem = PicturePoint | PictureCell;

export interface PictureItems {
  cells: PictureCell[];
  groups: CellGroup[];
  points: PicturePoint[];
  /** For the tests: how many marks each layer put in the picture. */
  drawn: string;
}

/** A glyph's outline as path data, centred on x, y: for the page's marks and the picture alike. */
export function glyphPath(glyph: ApiMapLayerInfo['glyph'], x: number, y: number, r: number): { d: string; evenodd: boolean } {
  const circle = (q: number) => `M${x - q},${y}a${q},${q} 0 1,0 ${q * 2},0a${q},${q} 0 1,0 ${-q * 2},0Z`;
  switch (glyph) {
    case 'diamond':
      return { d: `M${x},${y - r * 1.2}L${x + r * 1.2},${y}L${x},${y + r * 1.2}L${x - r * 1.2},${y}Z`, evenodd: false };
    case 'square':
      return { d: `M${x - r * 0.9},${y - r * 0.9}h${r * 1.8}v${r * 1.8}h${-r * 1.8}Z`, evenodd: false };
    case 'cross': {
      // A saltire: a plus sign turned 45 degrees, filled like the other marks.
      const w = r * 0.42;
      const R = r * 1.15;
      const plus: [number, number][] = [[-w, -R], [w, -R], [w, -w], [R, -w], [R, w], [w, w], [w, R], [-w, R], [-w, w], [-R, w], [-R, -w], [-w, -w]];
      return { d: `${plus.map(([px, py], i) => `${i ? 'L' : 'M'}${(x + (px - py) * Math.SQRT1_2).toFixed(2)},${(y + (px + py) * Math.SQRT1_2).toFixed(2)}`).join('')}Z`, evenodd: false };
    }
    case 'triangle':
      return { d: `M${x},${y - r * 1.25}L${x + r * 1.1},${y + r * 0.75}L${x - r * 1.1},${y + r * 0.75}Z`, evenodd: false };
    case 'triangle-down':
      // Pointing at the place, as a position marker does.
      return { d: `M${x},${y + r * 1.25}L${x + r * 1.1},${y - r * 0.75}L${x - r * 1.1},${y - r * 0.75}Z`, evenodd: false };
    case 'hex': {
      const R = r * 1.2;
      return { d: `${[0, 1, 2, 3, 4, 5].map((i) => `${i ? 'L' : 'M'}${(x + R * Math.sin((i * Math.PI) / 3)).toFixed(2)},${(y - R * Math.cos((i * Math.PI) / 3)).toFixed(2)}`).join('')}Z`, evenodd: false };
    }
    case 'ring':
      // An open circle: one aircraft, where it was heard.
      return { d: `${circle(r * 1.05)}${circle(r * 1.05 * 0.55)}`, evenodd: true };
    case 'target':
      // A ring around a dot: a finding linking more than one kind of evidence.
      return { d: `${circle(r * 1.3)}${circle(r * 0.82)}${circle(r * 0.45)}`, evenodd: true };
    default:
      return { d: circle(r), evenodd: false };
  }
}

/** The picture's marks, projected once for each change of data. */
export function pictureItems(
  layers: { info: ApiMapLayerInfo; points: ApiMapPoint[]; cells: ApiMapCell[] }[],
  projection: GeoProjection,
  cellD: (c: ApiMapCell) => string,
  radius: (p: ApiMapPoint) => number,
  styles: { cell: (layer: string, step: number) => string; point: (p: ApiMapPoint) => string },
  hidden: Set<string> | undefined,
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
      const cs = styles.cell(l.info.id, c.step);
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
  const points: PicturePoint[] = [];
  for (const l of layers)
    for (const p of l.points) {
      // The brief's own marks stay on the page, where they can be reached with the keyboard.
      if (p.severity || hidden?.has(`${l.info.id}:${p.id}`)) continue;
      const xy = projection([p.lon, p.lat]);
      if (!xy) continue;
      points.push({ kind: 'point', layer: l.info, p, x: xy[0], y: xy[1], r: radius(p), style: styles.point(p) });
      counts.set(l.info.id, (counts.get(l.info.id) ?? 0) + 1);
    }
  return { cells, groups, points, drawn: [...counts].map(([id, n]) => `${id}:${n}`).join(' ') };
}

interface Paint {
  fill: string;
  fillOpacity: number;
  stroke: string | null;
  /** In CSS pixels on screen. */
  strokeWidth: number;
  dash: number[];
}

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
    });
  }
  svg.remove();
  return out;
}

/** Draw the picture for a view: the part in view and a margin round it, at the screen's resolution. */
function draw(canvas: HTMLCanvasElement, items: PictureItems, paints: Map<string, Paint>, view: View, css: { w: number; h: number }, px: number, scale: number, glyphs: Map<string, { path: Path2D; evenodd: boolean }>) {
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
  // What is drawn, in the map's units: nothing outside it is.
  const x0 = -ex / a;
  const y0 = -ey / a;
  const x1 = (w - ex) / a;
  const y1 = (h - ey) / a;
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
  let last = '';
  let dashed = false;
  for (const m of items.points) {
    const rr = m.r / scale;
    if (m.x + rr * 2 < x0 || m.x - rr * 2 > x1 || m.y + rr * 2 < y0 || m.y - rr * 2 > y1) continue;
    const p = paints.get(m.style);
    const g = glyphs.get(m.layer.glyph);
    if (!p || !g) continue;
    // Each glyph is drawn at radius 1, scaled to the mark's.
    ctx.setTransform(a * rr, 0, 0, a * rr, ex + a * m.x, ey + a * m.y);
    const unit = 1 / (px * view.k * rr);
    if (m.style !== last) {
      last = m.style;
      ctx.fillStyle = p.fill;
      if (p.stroke) ctx.strokeStyle = p.stroke;
    }
    ctx.lineWidth = p.strokeWidth * unit;
    if (p.dash.length || dashed) {
      ctx.setLineDash(p.dash.map((d) => d * unit));
      dashed = p.dash.length > 0;
    }
    ctx.globalAlpha = p.fillOpacity;
    if (p.fill !== 'transparent') ctx.fill(g.path, g.evenodd ? 'evenodd' : 'nonzero');
    if (p.stroke) {
      ctx.globalAlpha = 1;
      ctx.stroke(g.path);
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * The picture, under the page's own marks. Between drawings it is moved and
 * scaled as it stands, so a pan or zoom step costs almost nothing; once the
 * view has been still a moment it is drawn again, sharp, at the marks' size.
 */
export function MarkPicture({ items, view, css, px, scale, theme, faded }: { items: PictureItems; view: View; css: { w: number; h: number }; px: number; scale: number; theme: string; faded: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // How the classes in use draw: read again when the theme changes.
  const [paints, setPaints] = useState<{ theme: string; key: string; map: Map<string, Paint> } | null>(null);
  // The classes drawn, worked out once per set of marks, not at each step of a move.
  const classes = useMemo(() => [...new Set([...items.cells.map((c) => c.style), ...items.points.map((p) => p.style)])].sort(), [items]);
  const key = classes.join('|');
  useEffect(() => {
    const host = canvas.current?.parentElement;
    if (!host || (paints && paints.theme === theme && paints.key === key)) return;
    // Read once the theme's colours are in place.
    const t = requestAnimationFrame(() => setPaints({ theme, key, map: readPaints(host, classes) }));
    return () => cancelAnimationFrame(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, key]);
  const [glyphs] = useState(() => new Map<string, { path: Path2D; evenodd: boolean }>());
  // The view the picture was last drawn for.
  const [drawnAt, setDrawnAt] = useState<View | null>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !paints || css.w <= 0 || css.h <= 0) return;
    const go = () => {
      for (const m of items.points)
        if (!glyphs.has(m.layer.glyph)) {
          const g = glyphPath(m.layer.glyph, 0, 0, 1);
          glyphs.set(m.layer.glyph, { path: new Path2D(g.d), evenodd: g.evenodd });
        }
      draw(el, items, paints.map, view, css, px, scale, glyphs);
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
  }, [items, paints, view.k, view.x, view.y, css.w, css.h, px, scale]);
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
      style={{ left: -mx, top: -my, width: css.w + 2 * mx, height: css.h + 2 * my, transform: `translate(${tx}px, ${ty}px) scale(${f})` }}
    />
  );
}

/**
 * The picture's marks under a point in the map's units, the top one first.
 * perPx is the map's units in one CSS pixel at this zoom; a finger is given
 * more room than a mouse pointer.
 */
export function pictureHits(items: PictureItems, x: number, y: number, scale: number, perPx: number, touch = false): PictureItem[] {
  const out: PictureItem[] = [];
  const slack = (touch ? 14 : 4) * perPx;
  for (let i = items.points.length - 1; i >= 0; i--) {
    const m = items.points[i]!;
    const r = m.r / scale + slack;
    if (Math.abs(m.x - x) <= r && Math.abs(m.y - y) <= r && Math.hypot(m.x - x, m.y - y) <= r) out.push(m);
  }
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
