/**
 * Military-flagged aircraft held per UTC day, read for fusion: how many
 * different flagged aircraft were heard in each H3 cell (resolution 3,
 * about 120 km across) in each six-hour block of the day, against the same
 * cell and block on the days before. Heard means heard by adsb.lol's
 * volunteer receivers with a transponder on: many military aircraft fly
 * unheard, so a count is a floor, and a cell's coverage can change.
 */
import type { MilitaryAircraft, MilitaryDay } from '@tesserae/sources';
import { cellArea, cellToLatLng, gridDisk } from 'h3-js';
import type { DayRecord } from '../reader';
import { km, type Place } from './geo';

/** The rule's thresholds, kept with the rule (see correlate.ts). */
export interface GatheringRule {
  /** Different flagged aircraft in a cell and block, at least. */
  min: number;
  /** And at least this many times the most in the same cell and block on any of the days before. */
  factor: number;
  /** The days before it compares with; each must be held. */
  daysBefore: number;
  /** Other aircraft heard there no more than this many times their median on the days before, and no more than `coverageSlack` above it: more is a change of coverage, not a gathering. */
  coverageFactor: number;
  coverageSlack: number;
}

/** One flagged aircraft in a group: where it was heard first and last in the group's cells and block. */
export interface GatheringAircraft {
  hex: string;
  reg: string | null;
  type: string | null;
  desc: string | null;
  /** Seconds after 00:00 UTC of the day. */
  from: number;
  to: number;
}

/** Cells of one day and block where flagged aircraft gathered, touching each other. */
export interface MilitaryGroup {
  day: string;
  /** 0 to 3: 00:00, 06:00, 12:00, 18:00 UTC. */
  block: number;
  /** H3 indexes, sorted. */
  cells: string[];
  centre: Place;
  spanKm: number;
  areaKm2: number;
  /** Different flagged aircraft heard in its cells in the block. */
  count: number;
  /** Per cell: flagged aircraft then, the most on any day before, other aircraft then, their median before. */
  perCell: { cell: string; count: number; before: number; others: number; othersBefore: number }[];
  aircraft: GatheringAircraft[];
  /** The days before it compared with. */
  daysBefore: string[];
}

export interface GatheringScan {
  groups: MilitaryGroup[];
  /** Cell-blocks with enough flagged aircraft, judged: a gathering, usual for the place, a change of coverage, or not judged for want of the days before. */
  judged: number;
  usual: number;
  coverage: number;
  unknown: number;
}

const BLOCK = 6 * 3_600;
const key = (cell: string, block: number) => `${cell}|${block}`;

/** Per cell and block: the flagged aircraft heard there, with their first and last second. */
function flaggedByCellBlock(aircraft: readonly MilitaryAircraft[]): Map<string, Map<string, GatheringAircraft>> {
  const out = new Map<string, Map<string, GatheringAircraft>>();
  for (const a of aircraft) {
    for (const [cell, from, to] of a.visits) {
      for (let b = Math.floor(from / BLOCK); b <= Math.min(3, Math.floor(to / BLOCK)); b++) {
        const k = key(cell, b);
        let m = out.get(k);
        if (!m) out.set(k, (m = new Map()));
        const lo = Math.max(from, b * BLOCK);
        const hi = Math.min(to, (b + 1) * BLOCK - 1);
        const had = m.get(a.hex);
        if (had) {
          had.from = Math.min(had.from, lo);
          had.to = Math.max(had.to, hi);
        } else m.set(a.hex, { hex: a.hex, reg: a.reg, type: a.type, desc: a.desc, from: lo, to: hi });
      }
    }
  }
  return out;
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : 0;
};

interface DayView {
  day: string;
  flagged: Map<string, Map<string, GatheringAircraft>>;
  /** Aircraft of any kind per cell and block. */
  all: Map<string, number>;
  region: { lat: number; lon: number; km: number } | null;
  counts: MilitaryDay['counts'];
}

/** A day's counts, kept by the record's version: reading a day's record takes a while, and the same days are read again on each request. */
const viewCache = new Map<string, DayView | null>();

/** A day held: the whole day's reduction, or a replay's, limited to one place. */
export type MilitaryDayRecord = DayRecord<{ day: string; military?: MilitaryDay }>;

function viewOf(r: MilitaryDayRecord): DayView | null {
  const k = `${r.day}:${r.version}`;
  if (viewCache.has(k)) return viewCache.get(k)!;
  const rec = r.record();
  let view: DayView | null = null;
  if (rec.military) {
    const all = new Map<string, number>();
    for (const [cell, ...blocks] of rec.military.cells) blocks.forEach((v, b) => v && all.set(key(cell, b), v));
    view = { day: r.day, flagged: flaggedByCellBlock(rec.military.aircraft), all, region: rec.military.region ?? null, counts: rec.military.counts };
  }
  // A few weeks of days at most are held: drop the oldest entries beyond that.
  if (viewCache.size >= 64) viewCache.delete(viewCache.keys().next().value!);
  viewCache.set(k, view);
  return view;
}

export class MilitaryHistory {
  /** UTC days held with a military reduction, oldest first. */
  readonly days: string[];
  /** Set when the days hold only the cells near one place (a replay). */
  readonly region: { lat: number; lon: number; km: number } | null = null;
  private views = new Map<string, DayView>();

  constructor(
    readonly sourceId: string,
    rows: readonly MilitaryDayRecord[],
  ) {
    for (const r of rows) {
      const view = viewOf(r);
      if (!view) continue;
      this.views.set(r.day, view);
      if (view.region) this.region = view.region;
    }
    this.days = [...this.views.keys()].sort();
  }

  /** On one day, per cell: the flagged aircraft heard there, by address, with the blocks they were heard in. */
  dayCells(day: string): Map<string, Map<string, { aircraft: GatheringAircraft; blocks: number }>> {
    const out = new Map<string, Map<string, { aircraft: GatheringAircraft; blocks: number }>>();
    const v = this.views.get(day);
    if (!v) return out;
    for (const [k, set] of v.flagged) {
      const [cell, b] = k.split('|') as [string, string];
      let m = out.get(cell);
      if (!m) out.set(cell, (m = new Map()));
      for (const a of set.values()) {
        const had = m.get(a.hex);
        if (had) {
          had.blocks |= 1 << Number(b);
          had.aircraft = { ...had.aircraft, from: Math.min(had.aircraft.from, a.from), to: Math.max(had.aircraft.to, a.to) };
        } else m.set(a.hex, { aircraft: { ...a }, blocks: 1 << Number(b) });
      }
    }
    return out;
  }

  /** The day's counts: aircraft heard, flagged, and flagged but left out for privacy. */
  countsOf(day: string): MilitaryDay['counts'] | null {
    return this.views.get(day)?.counts ?? null;
  }

  /** The cells where aircraft of any kind were heard on a day: where the receivers reach. */
  heardCells(day: string): string[] {
    const v = this.views.get(day);
    return v ? [...new Set([...v.all.keys()].map((k) => k.split('|')[0]!))].sort() : [];
  }

  /** Aircraft of any kind heard in a cell in each block of a day, or null when the day is not held. */
  allIn(day: string, cell: string): [number, number, number, number] | null {
    const v = this.views.get(day);
    if (!v) return null;
    return [0, 1, 2, 3].map((b) => v.all.get(key(cell, b)) ?? 0) as [number, number, number, number];
  }

  /** Flagged aircraft in a cell and block on a day: undefined when the day is not held. */
  count(day: string, cell: string, block: number): number | undefined {
    const v = this.views.get(day);
    return v ? (v.flagged.get(key(cell, block))?.size ?? 0) : undefined;
  }

  /** On the days from `fromDay`, the cell and block where the most flagged aircraft were heard, the earliest on a tie; null when none were heard. */
  busiest(fromDay: string): { day: string; block: number; cell: string; count: number } | null {
    let best: { day: string; block: number; cell: string; count: number } | null = null;
    for (const day of this.days) {
      if (day < fromDay) continue;
      for (const [k, set] of this.views.get(day)!.flagged) {
        const [cell, b] = k.split('|') as [string, string];
        const c = { day, block: Number(b), cell, count: set.size };
        if (!best || c.count > best.count || (c.count === best.count && (c.day < best.day || (c.day === best.day && (c.block < best.block || (c.block === best.block && c.cell < best.cell)))))) best = c;
      }
    }
    return best;
  }

  /** On the days from `fromDay`, cell-blocks where flagged aircraft gathered, as groups of touching cells per day and block. */
  gatherings(fromDay: string, rule: GatheringRule): GatheringScan {
    const scan: GatheringScan = { groups: [], judged: 0, usual: 0, coverage: 0, unknown: 0 };
    for (const [i, day] of this.days.entries()) {
      if (day < fromDay) continue;
      const v = this.views.get(day)!;
      const before = this.days.slice(Math.max(0, i - rule.daysBefore), i);
      const complete = before.length === rule.daysBefore && Date.parse(`${day}T00:00:00Z`) - Date.parse(`${before[0]}T00:00:00Z`) === rule.daysBefore * 86_400_000;
      const hits = new Map<number, Map<string, MilitaryGroup['perCell'][number]>>();
      for (const [k, set] of v.flagged) {
        if (set.size < rule.min) continue;
        scan.judged++;
        if (!complete) {
          scan.unknown++;
          continue;
        }
        const [cell, b] = k.split('|') as [string, string];
        const block = Number(b);
        const prior = before.map((d) => this.views.get(d)!.flagged.get(k)?.size ?? 0);
        const most = Math.max(...prior);
        if (set.size < rule.factor * Math.max(1, most)) {
          scan.usual++;
          continue;
        }
        const others = (v.all.get(k) ?? 0) - set.size;
        const othersBefore = median(before.map((d, j) => (this.views.get(d)!.all.get(k) ?? 0) - prior[j]!));
        if (others > rule.coverageFactor * othersBefore && others - othersBefore > rule.coverageSlack) {
          scan.coverage++;
          continue;
        }
        let m = hits.get(block);
        if (!m) hits.set(block, (m = new Map()));
        m.set(cell, { cell, count: set.size, before: most, others, othersBefore });
      }
      for (const [block, cells] of hits) {
        const left = new Set(cells.keys());
        for (const start of [...cells.keys()].sort()) {
          if (!left.has(start)) continue;
          const group: string[] = [];
          const queue = [start];
          left.delete(start);
          while (queue.length) {
            const c = queue.pop()!;
            group.push(c);
            for (const nb of gridDisk(c, 1))
              if (left.has(nb)) {
                left.delete(nb);
                queue.push(nb);
              }
          }
          group.sort();
          scan.groups.push(this.group(v, block, group, cells, before));
        }
      }
    }
    scan.groups.sort((a, b) => a.day.localeCompare(b.day) || a.block - b.block || a.cells[0]!.localeCompare(b.cells[0]!));
    return scan;
  }

  private group(v: DayView, block: number, cells: string[], hits: Map<string, MilitaryGroup['perCell'][number]>, before: string[]): MilitaryGroup {
    const aircraft = new Map<string, GatheringAircraft>();
    for (const c of cells)
      for (const a of v.flagged.get(key(c, block))!.values()) {
        const had = aircraft.get(a.hex);
        if (had) {
          had.from = Math.min(had.from, a.from);
          had.to = Math.max(had.to, a.to);
        } else aircraft.set(a.hex, { ...a });
      }
    // Cells of one group lie within a few hundred kilometres: a plain mean, kept on one side of the antimeridian.
    const pts = cells.map((c) => cellToLatLng(c));
    const ref = pts[0]![1];
    let lat = 0;
    let lon = 0;
    for (const [y, x] of pts) {
      lat += y;
      lon += x + 360 * Math.round((ref - x) / 360);
    }
    lat /= pts.length;
    lon = ((((lon / pts.length + 180) % 360) + 360) % 360) - 180;
    // To 4 decimals: the centre of cells about 120 km across.
    const centre = { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 };
    return {
      day: v.day,
      block,
      cells,
      centre,
      spanKm: Math.max(...pts.map(([y, x]) => km(centre, { lat: y, lon: x }))),
      areaKm2: cells.reduce((s, c) => s + cellArea(c, 'km2'), 0),
      count: aircraft.size,
      perCell: cells.map((c) => hits.get(c)!),
      aircraft: [...aircraft.values()].sort((a, b) => a.from - b.from || a.hex.localeCompare(b.hex)),
      daysBefore: before,
    };
  }
}
