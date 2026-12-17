/**
 * Radar interference held per UTC day, read for fusion: the passes placed
 * on H3 cells (see ../interference), and the cells a pass heard that the
 * passes before it had measured and found quiet. A pass listens over a
 * place for well under a minute, every few days: "quiet" means quiet when
 * a satellite passed.
 */
import type { RfiDay, RfiRegion } from '@tesserae/sources';
import { cellArea, gridDisk } from 'h3-js';
import { cellCentre, cellName, insideQuad, knownCell, placedDays, type RfiPass, type RfiStrip } from '../interference';
import type { DayRecord } from '../reader';
import { km, type Place } from './geo';

const DAY = 86_400_000;

/** Cells one pass heard, new to each of them, touching each other. */
export interface RadarGroup {
  pass: string;
  /** The first and last flagged strip over its cells. */
  first: string;
  last: string;
  /** Cell numbers, sorted (see cellName). */
  cells: number[];
  /** H3 indexes of the cells, sorted. */
  names: string[];
  /** Their area together, in km². */
  areaKm2: number;
  centre: Place;
  /** How far the furthest cell centre lies from the centre. */
  spanKm: number;
  /** The fewest passes, among its cells, that measured a cell in the days before and heard nothing there. */
  quiet: number;
  /** When the last of those passes began. */
  lastQuiet: string;
  /** The passes held after it that measured one of its cells, and how many of those heard something in one. */
  later: { measured: number; heard: number };
  /** The flagged strips whose ground holds one of its cells. */
  strips: RfiStrip[];
}

/** Binary search in a sorted cell list. */
export function holds(list: Uint32Array, c: number): boolean {
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = list[mid]!;
    if (v === c) return true;
    if (v < c) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

const placeOf = (c: number): Place => ({ lat: cellCentre(c)[1], lon: cellCentre(c)[0] });

const centreOf = (cells: number[]): Place => {
  // Cells of one group lie within a few hundred kilometres: a plain mean, kept on one side of the antimeridian.
  const ref = cellCentre(cells[0]!)[0];
  let lat = 0;
  let lon = 0;
  for (const c of cells) {
    const [x, y] = cellCentre(c);
    lat += y;
    lon += x + 360 * Math.round((ref - x) / 360);
  }
  lon /= cells.length;
  return { lat: lat / cells.length, lon: ((((lon + 180) % 360) + 360) % 360) - 180 };
};

/** What the passes on the days examined heard, cell by cell: new, heard before, or measured too few times to say. */
export interface NewGroups {
  groups: RadarGroup[];
  /** Cells heard by a pass, counted once per pass: new to the place, heard there before, or measured too few times before to say. */
  fresh: number;
  recurring: number;
  unknown: number;
}

export class RadarHistory {
  readonly passes: RfiPass[];
  /** The UTC days held, oldest first. */
  readonly days: string[];
  /** Set when the days hold only the products near one place (a replay): only cells within its distance are measured by every pass. */
  readonly region: RfiRegion | null;
  private starts: number[];

  constructor(
    readonly sourceId: string,
    rows: readonly DayRecord<RfiDay>[],
  ) {
    const sorted = [...rows].sort((a, b) => a.day.localeCompare(b.day));
    this.days = sorted.map((r) => r.day);
    const placed = placedDays(sorted);
    this.passes = placed.passes;
    this.region = placed.region;
    this.starts = this.passes.map((p) => Date.parse(p.start));
  }

  /** Index of the first pass starting at or after t. */
  private at(t: number): number {
    let lo = 0;
    let hi = this.starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.starts[mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The passes that started from `from` (inclusive) to `to` (exclusive), ms. */
  between(from: number, to: number): RfiPass[] {
    return this.passes.slice(this.at(from), this.at(to));
  }

  /**
   * On the passes that started on or after `fromDay`, the cells heard that
   * had been measured on at least `minQuiet` passes in the `days` days
   * before and heard on none, as groups of touching cells per pass.
   */
  newGroups(fromDay: string, minQuiet: number, days: number): NewGroups {
    const out: NewGroups = { groups: [], fresh: 0, recurring: 0, unknown: 0 };
    const region = this.region;
    const covered = (c: number) => !region || km(region, placeOf(c)) <= region.km;
    for (const p of this.between(Date.parse(`${fromDay}T00:00:00Z`), Infinity)) {
      const t0 = Date.parse(p.start);
      const before = this.between(t0 - days * DAY, t0);
      // Per cell heard: the passes before that measured it, whether any heard it, and the last to measure it.
      const fresh = new Map<number, { quiet: number; last: number }>();
      for (const c of p.heard) {
        if (!covered(c)) continue;
        let measured = 0;
        let heard = false;
        let last = 0;
        for (const q of before) {
          if (!holds(q.measured, c)) continue;
          measured++;
          last = Date.parse(q.start);
          if (holds(q.heard, c)) {
            heard = true;
            break;
          }
        }
        if (heard) out.recurring++;
        else if (measured < minQuiet) out.unknown++;
        else fresh.set(c, { quiet: measured, last });
      }
      out.fresh += fresh.size;
      const left = new Set(fresh.keys());
      const after = this.between(t0 + 1, Infinity).filter((q) => q.pass !== p.pass);
      for (const seed of fresh.keys()) {
        if (!left.has(seed)) continue;
        left.delete(seed);
        const cells = [seed];
        for (let k = 0; k < cells.length; k++) {
          for (const nb of gridDisk(cellName(cells[k]!), 1)) {
            const c = knownCell(nb);
            if (c !== undefined && left.delete(c)) cells.push(c);
          }
        }
        cells.sort((a, b) => a - b);
        const strips = p.strips.filter((s) => cells.some((c) => insideQuad(s.corners, cellCentre(c)))).sort((a, b) => a.time.localeCompare(b.time));
        const centre = centreOf(cells);
        const names = cells.map(cellName).sort();
        let measured = 0;
        let heard = 0;
        for (const q of after) {
          if (!cells.some((c) => holds(q.measured, c))) continue;
          measured++;
          if (cells.some((c) => holds(q.heard, c))) heard++;
        }
        out.groups.push({
          pass: p.pass,
          first: strips[0]?.time ?? p.start,
          last: strips.at(-1)?.time ?? p.stop,
          cells,
          names,
          areaKm2: names.reduce((a, n) => a + cellArea(n, 'km2'), 0),
          centre,
          spanKm: Math.max(0, ...cells.map((c) => km(centre, placeOf(c)))),
          quiet: Math.min(...cells.map((c) => fresh.get(c)!.quiet)),
          lastQuiet: new Date(Math.max(...cells.map((c) => fresh.get(c)!.last))).toISOString(),
          later: { measured, heard },
          strips,
        });
      }
    }
    out.groups.sort((a, b) => a.first.localeCompare(b.first) || a.names[0]!.localeCompare(b.names[0]!));
    return out;
  }
}
