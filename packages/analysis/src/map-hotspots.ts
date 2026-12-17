/**
 * The thermal hotspot layer: the newest whole UTC day of hotspots held,
 * counted per H3 cell. A hotspot is heat a satellite saw, not always a
 * fire; and only what two passes a day could see.
 */
import type { ApiMapCell } from '@tesserae/core';
import type { HotspotDay } from '@tesserae/sources';
import { cellArea, cellToBoundary, cellToLatLng, latLngToCell } from 'h3-js';
import type { BuiltLayer } from './map-built';
import { basisOf, type IntelReader } from './reader';
import { date, plural } from './text';

/** Cells of about 12,400 km²: a day of the world's hotspots is about 3,000 of them. */
const RESOLUTION = 3;
const STRONG = 50;
export const HOTSPOT_STEPS = [
  { step: 1, from: 1, to: STRONG - 1, label: `1 to ${STRONG - 1} hotspots` },
  { step: 2, from: STRONG, to: null, label: `${STRONG} or more` },
];

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

type Built = BuiltLayer;

const empty = (bases: Built['bases'], summary: string, notes: string[] = [], state: Built['state'] = 'empty'): Built => ({
  id: 'hotspots',
  state,
  bases,
  summary,
  points: [],
  countries: [],
  steps: null,
  notes,
});

/** The cells of the day drawn last, kept while its record is unchanged: a few thousand country lookups. */
let cache: { key: string; cells: ApiMapCell[] } | null = null;

function cellsOf(d: HotspotDay, key: string, countryAt: (lat: number, lon: number) => string | null): ApiMapCell[] {
  if (cache?.key === key) return cache.cells;
  const byCell = new Map<string, { detections: number; places: number; frp: number; first: number; last: number }>();
  for (const [la, lo, det, frp, first, last] of d.cells) {
    const h = latLngToCell(la / 100, lo / 100, RESOLUTION);
    const c = byCell.get(h) ?? { detections: 0, places: 0, frp: 0, first: Infinity, last: -Infinity };
    c.detections += det;
    c.places++;
    c.frp += frp / 10;
    c.first = Math.min(c.first, first);
    c.last = Math.max(c.last, last);
    byCell.set(h, c);
  }
  const cells = [...byCell.entries()]
    // Most hotspots first, so the list view leads with them.
    .sort(([ha, a], [hb, b]) => b.detections - a.detections || ha.localeCompare(hb))
    .map(([h, c]): ApiMapCell => {
      const [lat, lon] = cellToLatLng(h);
      const country = countryAt(lat, lon);
      return {
        id: h,
        boundary: cellToBoundary(h, true).map(([x, y]) => [round(x!, 3), round(y!, 3)] as [number, number]),
        lat: round(lat, 4),
        lon: round(lon, 4),
        step: c.detections >= STRONG ? 2 : 1,
        label: `${plural(c.detections, 'thermal hotspot')}, ${country ? `centre in ${country}` : 'centre over water'}`,
        detail: `In ${plural(c.places, 'place')} of about 1 km · seen ${c.first === c.last ? hhmm(c.first) : `${hhmm(c.first)} to ${hhmm(c.last)}`} UTC`,
        facts: [
          { label: 'Hotspots', value: `${n(c.detections)}, of nominal or high confidence` },
          { label: 'Places', value: `${n(c.places)} of 0.01°, about 1 km` },
          { label: 'Fire radiative power', value: `${c.frp < 1 ? 'under 1' : n(Math.round(c.frp))} MW, summed over the hotspots` },
          { label: 'Seen', value: `${c.first === c.last ? hhmm(c.first) : `${hhmm(c.first)} to ${hhmm(c.last)}`} UTC, ${date(`${d.day}T00:00:00Z`)}` },
          { label: 'Centre', value: `${deg(lat, 'N', 'S')}, ${deg(lon, 'E', 'W')}${country ? `, in ${country}` : ', over water'}` },
          { label: 'Cell', value: `H3 ${h}, resolution ${RESOLUTION}, about ${n(Math.round(cellArea(h, 'km2') / 100) * 100)} km²` },
        ],
        compare: null,
      };
    });
  cache = { key, cells };
  return cells;
}

export function hotspots(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('firms');
  const rows = r.days?.<HotspotDay>('firms', 'hotspots') ?? [];
  if (!src || !rows.length) return empty([], 'No thermal hotspot data is held.', [], 'not-held');
  const st = r.endpoint('firms', 'hotspots');
  const bases = [basisOf(src, st ? { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale } : {})];
  // The newest whole day: the newest held is still filling as passes come in.
  const newest = rows.at(-1)!;
  const whole = [...rows].reverse().find((x) => x.record().complete) ?? newest;
  const d = whole.record();
  const dayText = date(`${d.day}T00:00:00Z`);
  if (!d.cells.length) return empty(bases, `No thermal hotspots held for ${dayText}.`);
  const cells = cellsOf(d, `${whole.version}/${d.day}`, countryAt);
  const strong = cells.filter((c) => c.step === 2).length;
  const sats = Object.entries(d.bySatellite)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([s, k]) => `${SATELLITE[s] ?? s} ${n(k)}`);
  const notes = [
    'A hotspot is a pixel of about 375 m that a VIIRS instrument saw hotter than its surroundings: a fire, a gas flare, a volcano or a furnace, not always a fire. Only those of nominal or high confidence are kept.',
    'Each satellite crosses a place about twice a day, in the early afternoon and after midnight, local time. A fire that starts and ends between passes is not seen, and cloud and thick smoke hide fires: blank is nothing seen, not nothing burning.',
    `Reduced by Tesserae to places of 0.01° per UTC day, and drawn here in H3 cells of resolution ${RESOLUTION}. ${sats.length ? `Hotspots by satellite: ${sats.join(', ')}.` : ''} The files themselves are not kept; their SHA-256 are in the stored reduction.`,
  ];
  if (whole !== newest) notes.push(`${date(`${newest.day}T00:00:00Z`)} is held too, but is not yet whole: its later passes are still to come, so it is not drawn.`);
  else if (!d.complete) notes.push(`${dayText} is not yet whole: its later passes are still to come.`);
  return {
    id: 'hotspots',
    state: 'shown',
    bases,
    summary: `${dayText}, UTC day: ${plural(d.detections, 'thermal hotspot')} in ${n(d.cells.length)} places of about 1 km, in ${plural(cells.length, 'cell')}; ${n(strong)} with ${STRONG} or more.`,
    points: [],
    countries: [],
    cells,
    coverage: null,
    steps: HOTSPOT_STEPS,
    notes,
  };
}

const SATELLITE: Record<string, string> = { N20: 'NOAA-20', N21: 'NOAA-21', N: 'Suomi NPP', J1: 'NOAA-20', J2: 'NOAA-21' };
