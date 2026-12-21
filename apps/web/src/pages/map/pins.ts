/**
 * Where the labels of the numbered pins go: near each pin, inside the
 * map, clear of the other labels and pins and of the zoom buttons, and
 * over as little as possible of what the map shows. A pin whose label
 * fits nowhere keeps its number only; the list under the map has every
 * item in full. All in CSS pixels.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A label's width, and how many characters fit on one of its lines. */
export const LABEL_W = 236;
const LINE_CHARS = 31;
/** The pin's radius, and the gap between a pin and its label. */
export const PIN_R = 11;
const GAP = 16;
/** How much further from its pin a label may go to find a clear place. */
const FURTHER = [0, 48, 96];
/** Labels are drawn only on a map at least this wide; below it, the numbers alone. */
export const LABEL_MIN_MAP_W = 600;
/** At most this many labels; the rest show their numbers. */
export const MAX_LABELS = 6;
/** The zoom buttons, top right on a wide map. */
const ZOOM: Omit<Rect, 'x'> = { y: 0, w: 52, h: 120 };
/** The map's own buttons, which nothing placed on the map may cover: on a wide map, the zoom buttons top right; on a phone, the zoom buttons bottom right and Layers top left. */
export function controlsOn(box: { w: number; h: number }, tall: boolean): Rect[] {
  return tall
    ? [
        { x: box.w - 3 * 44 - 12, y: box.h - 44 - 12, w: 3 * 44 + 12, h: 44 + 12 },
        { x: 0, y: 0, w: 116, h: 60 },
      ]
    : [{ ...ZOOM, x: box.w - ZOOM.w }];
}

/** A label's height: its first line wraps to two at most, the second never wraps. */
export function labelHeight(what: string): number {
  return 10 + (what.length > LINE_CHARS ? 2 : 1) * 17 + 17;
}

const overlaps = (a: Rect, b: Rect, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/**
 * The places a label may go round its pin: beside it, above, below and at
 * the corners, near first. Above and below, it slides sideways to stay in
 * the map: on a phone a label is two thirds of the map's width, and a pin
 * near the middle has room on neither side.
 */
function candidates(p: { x: number; y: number }, w: number, h: number, box: { w: number }): Rect[] {
  const out: Rect[] = [];
  for (const d of FURTHER) {
    const g = GAP + d;
    const right = p.x + g;
    const left = p.x - g - w;
    const mid = Math.max(4, Math.min(box.w - 4 - w, p.x - w / 2));
    const up = p.y - g / 2 - h;
    const down = p.y + g / 2;
    const level = p.y - h / 2;
    out.push(
      { x: right, y: level, w, h },
      { x: left, y: level, w, h },
      { x: right, y: up, w, h },
      { x: left, y: up, w, h },
      { x: right, y: down, w, h },
      { x: left, y: down, w, h },
    );
    // Straight above or below only when close: a long line down the middle of the map crosses too much.
    if (d === 0) out.push({ x: mid, y: p.y - g - h, w, h }, { x: mid, y: p.y + g, w, h });
  }
  return out;
}

/**
 * One rectangle or null for each pin, in order: the first pins choose
 * first. `hides` says how much of the map a place would cover (land and
 * other marks, say); the label goes where that, plus the length of its
 * line, is least. Without it, the nearest place that fits.
 */
export function placeLabels(
  pins: { x: number; y: number; what: string }[],
  box: { w: number; h: number },
  hides: (r: Rect) => number = () => 0,
  controls: Rect[] = controlsOn(box, false),
): (Rect | null)[] {
  const placed: Rect[] = [];
  const dots: Rect[] = pins.map((p) => ({ x: p.x - PIN_R - 2, y: p.y - PIN_R - 2, w: 2 * PIN_R + 4, h: 2 * PIN_R + 4 }));
  const fits = (r: Rect) =>
    r.x >= 4 && r.y >= 4 && r.x + r.w <= box.w - 4 && r.y + r.h <= box.h - 4 && !controls.some((c) => overlaps(r, c)) && !placed.some((o) => overlaps(r, o, 6)) && !dots.some((d) => overlaps(r, d));
  return pins.map((p, i) => {
    if (i >= MAX_LABELS) return null;
    let best: Rect | null = null;
    let bestCost = Infinity;
    for (const r of candidates(p, LABEL_W, labelHeight(p.what), box)) {
      if (!fits(r)) continue;
      const cost = hides(r) + distance(p, r) / 25;
      if (cost < bestCost) {
        best = r;
        bestCost = cost;
      }
    }
    if (best) placed.push(best);
    return best;
  });
}

/** From a pin to the nearest point of a rectangle. */
function distance(p: { x: number; y: number }, r: Rect): number {
  const x = Math.max(r.x, Math.min(p.x, r.x + r.w));
  const y = Math.max(r.y, Math.min(p.y, r.y + r.h));
  return Math.hypot(x - p.x, y - p.y);
}

/** The line from a pin's edge to the nearest point of its label. */
export function leader(p: { x: number; y: number }, r: Rect): { x1: number; y1: number; x2: number; y2: number } | null {
  const x2 = Math.max(r.x, Math.min(p.x, r.x + r.w));
  const y2 = Math.max(r.y, Math.min(p.y, r.y + r.h));
  const d = Math.hypot(x2 - p.x, y2 - p.y);
  if (d <= PIN_R + 2) return null;
  return { x1: p.x + ((x2 - p.x) / d) * PIN_R, y1: p.y + ((y2 - p.y) / d) * PIN_R, x2, y2 };
}
