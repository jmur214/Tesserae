/**
 * The GNSS interference layer: one UTC day of aircraft reports, reduced to
 * counts per H3 cell, shaded by the share of aircraft whose reported
 * position accuracy dropped from good to poor there. What aircraft report,
 * not proof of jamming; and only where adsb.lol's receivers hear aircraft.
 */
import type { ApiGeometry, ApiMapCell } from '@tesserae/core';
import type { InterferenceDay } from '@tesserae/sources';
import { cellArea, cellToBoundary, cellToLatLng, cellsToMultiPolygon } from 'h3-js';
import type { BuiltLayer } from './map-built';
import { basisOf, type IntelReader } from './reader';
import { date, plural } from './text';

/** Light from 2 to 10 per cent, strong above 10, as GPSJam bands its map. Under 2 is only tinted as seen. */
export const GNSS_STEPS = [
  { step: 1, from: 2, to: 10, label: '2 to 10% of aircraft' },
  { step: 2, from: 10, to: null, label: 'Over 10%' },
];

/** Cells with fewer aircraft than this get a word of caution: one aircraft moves the share a lot. */
const FEW = 10;

/** The share GPSJam uses: one affected aircraft is left out, so a lone fault does not colour a cell. */
export const gnssShare = (aircraft: number, affected: number) => (aircraft > 0 ? (affected - 1) / aircraft : 0);

/** 0 for under 2 per cent, 1 for 2 to 10, 2 for over 10. */
export const gnssStep = (share: number) => (share > 0.1 ? 2 : share >= 0.02 ? 1 : 0);

/** A whole per cent, or one decimal where rounding would put it in the other band. */
export function gnssPercent(share: number): string {
  const whole = Math.round(share * 100);
  const step = gnssStep(share);
  const crosses = (step === 2 && whole <= 10) || (step === 1 && (whole < 2 || whole > 10)) || (step === 0 && whole >= 2);
  return crosses ? `${(Math.floor(share * 1000) / 10).toFixed(1)}%` : `${whole}%`;
}

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

type Built = BuiltLayer;

const empty = (bases: Built['bases'], summary: string, notes: string[] = [], state: Built['state'] = 'empty'): Built => ({
  id: 'gnss',
  state,
  bases,
  summary,
  points: [],
  countries: [],
  steps: null,
  notes,
});

/** The outline of every cell with aircraft, kept for the day it was made from: it takes a few hundred milliseconds. */
/** The tint is every cell where aircraft were seen; a shaded cell lies over it. */
export const GNSS_TINT = 'Tint: aircraft seen, under 2%. Blank: none heard';

let coverageCache: { key: string; geometry: ApiGeometry } | null = null;

function coverageOf(d: InterferenceDay): ApiGeometry {
  const key = `${d.release}:${d.day}:${d.cells.length}`;
  if (coverageCache?.key === key) return coverageCache.geometry;
  const polys = cellsToMultiPolygon(
    d.cells.map((c) => c[0]),
    true,
  );
  const geometry: ApiGeometry = {
    type: 'MultiPolygon',
    coordinates: polys.map((poly) => poly.map((ring) => ring.map(([lon, lat]) => [round(lon!, 2), round(lat!, 2)] as [number, number]))),
  };
  coverageCache = { key, geometry };
  return geometry;
}

export function gnss(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('adsb-history');
  const st = r.endpoint<InterferenceDay>('adsb-history', 'day');
  if (!src || !st?.records[0]) {
    return empty(
      [],
      'No aircraft accuracy data is held.',
      ['Collect a day with “pnpm capture adsb-history”. It reads one day of adsb.lol’s open archive, about 3.4 GB, in a few minutes, and keeps only the counts per cell.'],
      'not-held',
    );
  }
  const bases = [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })];
  const d = st.records[0];
  const dayText = date(`${d.day}T00:00:00Z`);
  if (!d.cells.length) return empty(bases, `No aircraft accuracy reports in adsb.lol’s archive for ${dayText}.`);

  const drawn: { cell: ApiMapCell; share: number }[] = [];
  let low = 0;
  for (const [h, aircraft, affected] of d.cells) {
    const share = gnssShare(aircraft, affected);
    const step = gnssStep(share);
    if (!step) {
      low++;
      continue;
    }
    const [lat, lon] = cellToLatLng(h);
    const country = countryAt(lat, lon);
    const pct = gnssPercent(share);
    const facts = [
      { label: 'Aircraft seen', value: n(aircraft) },
      { label: 'Good, then poor', value: `${n(affected)} reported accuracy dropping from good to poor` },
      { label: 'Share', value: `${pct}: ${n(affected - 1)} of ${n(aircraft)}, one left out as GPSJam does` },
      { label: 'Centre', value: `${deg(lat, 'N', 'S')}, ${deg(lon, 'E', 'W')}${country ? `, in ${country}` : ', over water'}` },
      { label: 'Cell', value: `H3 ${h}, resolution ${d.rule.resolution}, about ${n(Math.round(cellArea(h, 'km2') / 10) * 10)} km²` },
    ];
    if (aircraft < FEW) facts.push({ label: 'Caution', value: `Only ${plural(aircraft, 'aircraft', 'aircraft')}: one more or fewer moves the share a lot.` });
    drawn.push({
      share,
      cell: {
        id: h,
        boundary: cellToBoundary(h, true).map(([x, y]) => [round(x!, 3), round(y!, 3)] as [number, number]),
        lat: round(lat, 4),
        lon: round(lon, 4),
        step,
        label: `${pct} of aircraft, ${country ? `centre in ${country}` : 'centre over water'}`,
        detail: `${n(affected)} of ${plural(aircraft, 'aircraft', 'aircraft')} reported accuracy dropping from good to poor; the share leaves one out${aircraft < FEW ? ' · few aircraft' : ''}`,
        facts,
        compare: { label: 'Same day at GPSJam', url: `https://gpsjam.org/?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&z=6&date=${d.day}` },
      },
    });
  }
  // Highest share first, so the list view leads with them.
  const cells = drawn.sort((a, b) => b.share - a.share || a.cell.id.localeCompare(b.cell.id)).map((x) => x.cell);
  const strong = cells.filter((c) => c.step === 2).length;
  const light = cells.length - strong;
  const c = d.counts;
  const x = c.excluded;
  const left = [
    x.relayed ? `${n(x.relayed)} relayed by ground stations (ADS-R)` : null,
    x.radar ? `${n(x.radar)} from radar (TIS-B)` : null,
    x.multilateration ? `${n(x.multilateration)} placed by multilateration` : null,
    x.other ? `${n(x.other)} of other kinds` : null,
    x.ground ? `${n(x.ground)} on the ground` : null,
    x.stale ? `${n(x.stale)} stale` : null,
    x.noNacp ? `${n(x.noNacp)} with no accuracy value` : null,
    x.outsideDay ? `${n(x.outsideDay)} outside the day` : null,
  ].filter((s): s is string => !!s);
  return {
    id: 'gnss',
    state: cells.length ? 'shown' : 'empty',
    bases,
    summary: `${dayText}, UTC day: ${plural(strong, 'cell')} where over 10% of aircraft reported their position accuracy dropping from good to poor, and ${n(light)} where 2 to 10% did, of ${n(d.cells.length)} cells with aircraft.`,
    points: [],
    countries: [],
    cells,
    coverage: coverageOf(d),
    coverageLabel: GNSS_TINT,
    steps: GNSS_STEPS,
    notes: [
      'What aircraft report, not proof of jamming: faulty equipment also reports poor accuracy, and spoofing can leave reported accuracy looking good.',
      `Blank is no data, not clear: only cells where adsb.lol’s volunteer receivers heard aircraft are counted, and a faint tint marks them unless deadly fighting shades the land. ${n(low)} of the ${n(d.cells.length)} were under 2%.`,
      `Only positions carrying the aircraft’s own accuracy report count: ${n(c.accuracyReports)} of the ${n(c.positions)} positions held. ${n(c.used)} reports from ${n(c.aircraftUsed)} of ${n(c.aircraft)} aircraft were used${left.length ? `; left out were ${left.join(', ')}` : ''}.`,
      `Computed by Tesserae from adsb.lol’s archive release ${d.release} with rule ${d.rule.version}. The archive itself is not kept; the SHA-256 of each of its ${plural(d.parts.length, 'part')} is in the stored file.`,
    ],
  };
}
