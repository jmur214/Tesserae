/**
 * The radar interference layer: where Sentinel-1's radar heard radio
 * interference in its own band, over the newest 30 UTC days held, per H3
 * cell, shaded by how many of the passes over the cell heard it. Something
 * transmitting there or near, not what; and only when a satellite passed.
 */
import type { ApiGeometry, ApiMapCell } from '@tesserae/core';
import type { RfiDay } from '@tesserae/sources';
import { cellArea, cellToBoundary, cellsToMultiPolygon } from 'h3-js';
import { RFI_PLACEMENT, cellCentre, cellCounts, cellName, insideQuad, placeDay, placedPasses, type RfiPass } from './interference';
import type { BuiltLayer } from './map-built';
import { basisOf, type DayRecord, type IntelReader } from './reader';
import { date, plural } from './text';

/** The window: a place is passed over every few days, so one day says little. */
export const RFI_WINDOW_DAYS = 30;
/** A share is stated only over at least this many passes. */
export const RFI_MIN_PASSES = 4;
/** Heard on one pass only is too few to say it recurs: drawn from two. */
export const RFI_MIN_HEARD = 2;
export const RFI_STEPS = [
  { step: 1, from: RFI_MIN_HEARD, to: null, label: `Heard on ${RFI_MIN_HEARD} or more passes` },
  { step: 2, from: 50, to: null, label: `Half or more, of ${RFI_MIN_PASSES}+ passes` },
];

/** 2 when heard on half or more of at least RFI_MIN_PASSES passes, 1 when heard on RFI_MIN_HEARD or more, 0 otherwise. */
export const rfiStep = (measured: number, heard: number) => (heard < RFI_MIN_HEARD ? 0 : measured >= RFI_MIN_PASSES && heard * 2 >= measured ? 2 : 1);

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const MISSION: Record<string, string> = { S1A: 'Sentinel-1A', S1B: 'Sentinel-1B', S1C: 'Sentinel-1C', S1D: 'Sentinel-1D' };
const missionOf = (pass: string) => MISSION[pass.split(':')[0]!] ?? pass.split(':')[0]!;
const hhmm = (iso: string) => `${iso.slice(11, 16)} UTC`;

type Built = BuiltLayer;

const empty = (bases: Built['bases'], summary: string, notes: string[] = [], state: Built['state'] = 'empty'): Built => ({
  id: 'rfi',
  state,
  bases,
  summary,
  points: [],
  countries: [],
  steps: null,
  notes,
});

/** The newest RFI_WINDOW_DAYS days held, oldest first. */
export function rfiWindow(r: IntelReader): DayRecord<RfiDay>[] {
  const rows = [...(r.days?.<RfiDay>('sentinel1-rfi', 'reports') ?? [])].sort((a, b) => a.day.localeCompare(b.day));
  if (!rows.length) return [];
  const newest = Date.parse(`${rows.at(-1)!.day}T00:00:00Z`);
  return rows.filter((d) => newest - Date.parse(`${d.day}T00:00:00Z`) < RFI_WINDOW_DAYS * 86_400_000);
}

/**
 * When each cell was last heard: the newest pass that heard it, and the
 * flagged strip of that pass whose ground holds the cell's centre.
 */
function lastHeardOf(passes: readonly RfiPass[]): (c: number) => { time: string; pass: string } | null {
  const newest = new Map<number, RfiPass>();
  for (let i = passes.length - 1; i >= 0; i--) {
    const p = passes[i]!;
    for (const c of p.heard) if (!newest.has(c)) newest.set(c, p);
  }
  return (c) => {
    const p = newest.get(c);
    if (!p) return null;
    const centre = cellCentre(c);
    const s = p.strips.filter((x) => insideQuad(x.corners, centre)).sort((a, b) => b.time.localeCompare(a.time))[0];
    return { time: s?.time ?? p.stop, pass: p.pass };
  };
}

/**
 * The outline of some cells, made in six bands of longitude so it can be
 * made a slice at a time. It is only filled, so the joins do not show.
 */
function* outlineOf(cells: Iterable<number>): Generator<void, ApiGeometry> {
  const bands: string[][] = [[], [], [], [], [], []];
  for (const c of cells) bands[Math.min(5, Math.floor((cellCentre(c)[0] + 180) / 60))]!.push(cellName(c));
  const coordinates: [number, number][][][] = [];
  for (const band of bands) {
    if (!band.length) continue;
    for (const poly of cellsToMultiPolygon(band, true)) coordinates.push(poly.map((ring) => ring.map(([lon, lat]) => [round(lon!, 2), round(lat!, 2)] as [number, number])));
    yield;
  }
  return { type: 'MultiPolygon', coordinates };
}

/** What the layer draws for one window of days, made once per window. */
interface Prepared {
  key: string;
  cells: ApiMapCell[];
  measured: number;
  once: number;
  strong: number;
  coverage: ApiGeometry;
  reduction: number;
}
let prepared: Prepared | null = null;

const windowKey = (days: readonly DayRecord<RfiDay>[]) => days.map((d) => `${d.day}:${d.version}`).join(',');

/**
 * The work behind the layer, in slices of about a tenth of a second: each
 * day placed, the outline of the cells measured, the cells drawn. Run at
 * once when the layer is asked for, or a slice at a time, between
 * requests, by prepareRfi: the whole takes a few seconds for 30 days.
 */
function* work(days: readonly DayRecord<RfiDay>[], countryAt: (lat: number, lon: number) => string | null): Generator<void, Prepared> {
  const key = windowKey(days);
  const ready = () => (prepared?.key === key ? prepared : null);
  for (const d of days) {
    if (ready()) return ready()!;
    if (placeDay(d)) yield;
  }
  if (ready()) return ready()!;
  const passes = placedPasses(days);
  const counts = cellCounts(passes);
  const coverage = yield* outlineOf(counts.keys());
  if (ready()) return ready()!;
  const lastHeard = lastHeardOf(passes);
  const drawn: { cell: ApiMapCell; heard: number; share: number }[] = [];
  let once = 0;
  for (const [c, x] of counts) {
    const step = rfiStep(x.measured, x.heard);
    if (x.heard === 1) once++;
    if (!step) continue;
    const h = cellName(c);
    const [lon, lat] = cellCentre(c);
    const country = countryAt(lat, lon);
    const when = lastHeard(c);
    const few = x.measured < RFI_MIN_PASSES;
    const facts = [
      { label: 'Passes', value: `${n(x.heard)} of the ${plural(x.measured, 'pass', 'passes')} over the cell heard interference${few ? '' : `: ${Math.round((100 * x.heard) / x.measured)}%`}` },
      { label: 'Last heard', value: when ? `${date(when.time)}, ${hhmm(when.time)}, by ${missionOf(when.pass)}` : 'Not known' },
      { label: 'Centre', value: `${deg(lat, 'N', 'S')}, ${deg(lon, 'E', 'W')}${country ? `, in ${country}` : ', over water'}` },
      { label: 'Cell', value: `H3 ${h}, resolution ${RFI_PLACEMENT.resolution}, about ${n(Math.round(cellArea(h, 'km2') / 10) * 10)} km²` },
    ];
    if (few) facts.push({ label: 'Caution', value: `Only ${plural(x.measured, 'pass', 'passes')} in the ${plural(days.length, 'day')} held: too few to say how often it is heard.` });
    drawn.push({
      heard: x.heard,
      share: x.heard / x.measured,
      cell: {
        id: h,
        boundary: cellToBoundary(h, true).map(([bx, by]) => [round(bx!, 3), round(by!, 3)] as [number, number]),
        lat: round(lat, 4),
        lon: round(lon, 4),
        step,
        label: `Heard on ${n(x.heard)} of ${plural(x.measured, 'pass', 'passes')}, ${country ? `centre in ${country}` : 'centre over water'}`,
        detail: when ? `Last heard ${date(when.time)}, ${hhmm(when.time)}${few ? ' · few passes' : ''}` : null,
        facts,
        compare: null,
      },
    });
    if (drawn.length % 1_500 === 0) yield;
  }
  // Most often heard first, so the list view leads with them.
  drawn.sort((a, b) => b.cell.step - a.cell.step || b.share - a.share || b.heard - a.heard || a.cell.id.localeCompare(b.cell.id));
  const cells = drawn.map((d) => d.cell);
  prepared = { key, cells, measured: counts.size, once, strong: cells.filter((c) => c.step === 2).length, coverage, reduction: days.at(-1)!.record().reduction.version };
  return prepared;
}

/** Makes the layer for the newest window held, a slice at a time, yielding to requests between slices. Does nothing when it is made already. */
export async function prepareRfi(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): Promise<void> {
  const days = rfiWindow(r);
  if (!days.length) return;
  const steps = work(days, countryAt);
  while (!steps.next().done) await new Promise((resolve) => setImmediate(resolve));
}

export function rfi(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('sentinel1-rfi');
  const days = rfiWindow(r);
  if (!src || !days.length) {
    return empty(
      [],
      'No radar interference reports are held.',
      ['Collect a day with “pnpm capture sentinel1-rfi”. It reads one UTC day of ESA’s interference reports from the open Sentinel-1 bucket on AWS, about 2,600 small files, in a minute or two.'],
      'not-held',
    );
  }
  const st = r.endpoint('sentinel1-rfi', 'reports');
  const bases = [basisOf(src, st ? { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale } : {})];
  const first = days[0]!.day;
  const last = days.at(-1)!.day;
  const span = first === last ? date(`${first}T00:00:00Z`) : `${date(`${first}T00:00:00Z`)} to ${date(`${last}T00:00:00Z`)}`;
  const steps = work(days, countryAt);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const { cells, measured, once, strong, coverage, reduction } = step.value;
  const notes = [
    'What Sentinel-1 hears is radio energy in or near its own band, around 5.4 GHz, while it listens between its pulses: something transmitting on the ground or at sea, in the cell or strong enough to reach it from beside the strip. It does not say what transmitted.',
    `Each place is passed over every few days, for well under a minute each time: the passes listen, they do not watch. Blank is not heard on two passes, or not measured; a faint tint marks the ${n(measured)} cells measured, unless deadly fighting shades the land. ${plural(once, 'cell')} heard on one pass only ${once === 1 ? 'is' : 'are'} not drawn: once is too few to say it recurs.`,
    `Heard means ESA’s own flag on a noise measurement, tested on its statistics. Each measurement stands for its sub-swath, about 85 km across and 37 km along the track, and a cell counts when its centre lies in that strip: the strip, not the cell, is the precision.`,
    `Reduced by Tesserae (reduction ${reduction}, placement ${RFI_PLACEMENT.version}) from ESA’s reports for ${plural(days.length, 'UTC day')}. The images are not read or kept. Contains modified Copernicus Sentinel data, processed by ESA.`,
  ];
  if (days.length < RFI_WINDOW_DAYS) notes.push(`Only ${plural(days.length, 'day')} of the ${RFI_WINDOW_DAYS} are held: a cell is passed over fewer times, and how often it is heard is less sure.`);
  return {
    id: 'rfi',
    state: cells.length ? 'shown' : 'empty',
    bases,
    summary: `${span}, ${plural(days.length, 'UTC day')}: Sentinel-1 heard interference in ${plural(cells.length, 'cell')} on ${RFI_MIN_HEARD} or more passes, ${n(strong)} of them on half or more of ${RFI_MIN_PASSES} or more, of ${n(measured)} cells measured.`,
    points: [],
    countries: [],
    cells,
    coverage,
    coverageLabel: 'Tint: measured, heard on fewer than 2 passes. Blank: not measured',
    steps: RFI_STEPS,
    notes,
  };
}
