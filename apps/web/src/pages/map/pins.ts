/**
 * Where the labels of the pins go: near each pin, inside the map, clear of
 * the other labels and pins and of the map's buttons, and over as little as
 * possible of what the map shows. Each says what the item is and where. A
 * pin with no room near it takes a shorter one, its place alone; failing
 * that its icon stands by itself, and the list under the map has every item
 * in full. All in CSS pixels.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A label's largest width, and its height with two lines and with one. */
export const LABEL_MAX_W = 216;
export const LABEL_H = 40;
export const LABEL_H1 = 24;
/** The pin's radius, and the gap between a pin and its label. */
export const PIN_R = 13;
const GAP = 17;
/** How much further from its pin a label may go to find a clear place. */
const FURTHER = [0, 22, 44, 66];
/** On a phone's map, never so far: it would lie over another continent. */
const FURTHER_NARROW = [0, 22, 44];
/** What a shorter label costs, in the measure `hides` uses: it is taken when the full one would be far from its pin. */
const SHORTER = 4.5;
/** Labels are drawn only on a map at least this wide; below it, the pins alone. */
export const LABEL_MIN_MAP_W = 600;
/** At most this many labels: past it the map would be covered by its own words. */
export const MAX_LABELS = 16;
/** Pins closer than this on screen share the first one's label, which says how many more are there. */
export const SAME_SPOT = 15;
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

const overlaps = (a: Rect, b: Rect, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/**
 * The places a label may go round its pin: beside it, above, below and at
 * the corners, near first. Above and below, it slides sideways to stay in
 * the map: on a phone a label is half of the map's width, and a pin near
 * the middle has little room on either side.
 */
function candidates(p: { x: number; y: number }, w: number, h: number, box: { w: number }): Rect[] {
  const out: Rect[] = [];
  for (const d of box.w < LABEL_MIN_MAP_W ? FURTHER_NARROW : FURTHER) {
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
      { x: right, y: level - h * 0.45, w, h },
      { x: left, y: level - h * 0.45, w, h },
      { x: right, y: level + h * 0.45, w, h },
      { x: left, y: level + h * 0.45, w, h },
      { x: right, y: up, w, h },
      { x: left, y: up, w, h },
      { x: right, y: down, w, h },
      { x: left, y: down, w, h },
      { x: mid, y: p.y - g - h, w, h },
      { x: mid, y: p.y + g, w, h },
    );
  }
  return out;
}

export interface Labelled {
  x: number;
  y: number;
  /** Its sizes, the fullest first: the first that fits is used. */
  sizes: { w: number; h: number }[];
}

/**
 * One place or null for each pin, in order: the first pins choose first,
 * and `size` says which of its sizes fitted. `hides` says how much of the
 * map a place and its line would cover (land and other marks, say); the label goes where
 * that, plus the length of its line, is least. Without it, the nearest
 * place that fits.
 */
export function placeLabels(
  pins: Labelled[],
  box: { w: number; h: number },
  hides: (r: Rect, line: Line | null) => number = () => 0,
  controls: Rect[] = controlsOn(box, false),
  dotsToo: { x: number; y: number }[] = [],
): ((Rect & { size: number }) | null)[] {
  const placed: Rect[] = [];
  const lines: Line[] = [];
  const dots: Rect[] = [...pins, ...dotsToo].map((p) => ({ x: p.x - PIN_R - 2, y: p.y - PIN_R - 2, w: 2 * PIN_R + 4, h: 2 * PIN_R + 4 }));
  const fits = (r: Rect) =>
    r.x >= 4 && r.y >= 4 && r.x + r.w <= box.w - 4 && r.y + r.h <= box.h - 4 && !controls.some((c) => overlaps(r, c)) && !placed.some((o) => overlaps(r, o, 4)) && !dots.some((d) => overlaps(r, d));
  return pins.map((p, i) => {
    // A pin under a card or a button is not labelled: its label would point at nothing seen.
    if (i >= MAX_LABELS || controls.some((c) => p.x > c.x && p.x < c.x + c.w && p.y > c.y && p.y < c.y + c.h)) return null;
    let best: (Rect & { size: number }) | null = null;
    let bestCost = Infinity;
    for (const [size, { w, h }] of p.sizes.entries()) {
      for (const r of candidates(p, w, h, box)) {
        if (!fits(r)) continue;
        // Its line crosses no other label, pin or button, and it covers no other label's line: each reads as its own pin's.
        const l = leader(p, r);
        if (lines.some((o) => crosses(o, r)) || (l && (placed.some((o) => crosses(l, o)) || controls.some((c) => crosses(l, c)) || dots.some((d, j) => j !== i && crosses(l, d))))) continue;
        const cost = hides(r, l) + distance(p, r) / 10 + size * SHORTER;
        if (cost < bestCost) {
          best = { ...r, size };
          bestCost = cost;
        }
      }
    }
    if (!best) return null;
    placed.push(best);
    const l = leader(p, best);
    if (l) lines.push(l);
    return best;
  });
}

/** Pins at the same spot on screen: for each pin, the index of the first one there (its own when it stands alone or leads). */
export function sameSpot(pins: { x: number; y: number }[]): number[] {
  const lead: number[] = [];
  pins.forEach((p, i) => {
    const at = lead.findIndex((l, j) => l === j && Math.hypot(pins[j]!.x - p.x, pins[j]!.y - p.y) < SAME_SPOT);
    lead.push(at >= 0 ? at : i);
  });
  return lead;
}

export interface Line {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Whether a line passes through a rectangle: clipped to each side in turn, is any of it left. */
export function crosses(l: Line, r: Rect): boolean {
  let from = 0;
  let to = 1;
  for (const [p, d, lo, hi] of [
    [l.x1, l.x2 - l.x1, r.x, r.x + r.w],
    [l.y1, l.y2 - l.y1, r.y, r.y + r.h],
  ] as const) {
    if (d === 0) {
      if (p <= lo || p >= hi) return false;
      continue;
    }
    const a = (lo - p) / d;
    const b = (hi - p) / d;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  return from < to;
}

/** Whether two lines cross. */
export function meet(a: Line, b: Line): boolean {
  const side = (l: Line, x: number, y: number) => Math.sign((l.x2 - l.x1) * (y - l.y1) - (l.y2 - l.y1) * (x - l.x1));
  return side(a, b.x1, b.y1) !== side(a, b.x2, b.y2) && side(b, a.x1, a.y1) !== side(b, a.x2, a.y2);
}

/** From a pin to the nearest point of a rectangle. */
function distance(p: { x: number; y: number }, r: Rect): number {
  const x = Math.max(r.x, Math.min(p.x, r.x + r.w));
  const y = Math.max(r.y, Math.min(p.y, r.y + r.h));
  return Math.hypot(x - p.x, y - p.y);
}

/** The line from the edge of a pin, or of a mark of another size, to the nearest point of its label. */
export function leader(p: { x: number; y: number }, r: Rect, from = PIN_R): Line | null {
  const x2 = Math.max(r.x, Math.min(p.x, r.x + r.w));
  const y2 = Math.max(r.y, Math.min(p.y, r.y + r.h));
  const d = Math.hypot(x2 - p.x, y2 - p.y);
  if (d <= from + 5) return null;
  return { x1: p.x + ((x2 - p.x) / d) * from, y1: p.y + ((y2 - p.y) / d) * from, x2, y2 };
}
