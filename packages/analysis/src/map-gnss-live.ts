/**
 * Recent GNSS interference in the areas you chose: the newest sampling run
 * of adsb.lol's live API, shaded as the daily layer is, with each area's
 * circle and what its run found. Minutes of traffic, not a day: a sample.
 */
import type { ApiMapArea, ApiMapCell } from '@tesserae/core';
import type { AreaRun, SampledRun } from '@tesserae/sources';
import { cellArea, cellToBoundary, cellToLatLng, cellsToMultiPolygon } from 'h3-js';
import { circleRing } from './map-areas';
import type { BuiltLayer } from './map-built';
import { GNSS_TINT, gnssPercent, gnssShare, gnssStep, GNSS_STEPS } from './map-gnss';
import { basisOf, type IntelReader } from './reader';
import { plural } from './text';

const FEW = 10;
const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
/** Where readsb says GNSS was last good, kept to 0.1° and shown so, once per place with how many. */
function lastGood(places: [number, number][]): string {
  const at = new Map<string, number>();
  for (const [la, lo] of places) {
    const k = `${Math.abs(la).toFixed(1)}° ${la >= 0 ? 'N' : 'S'}, ${Math.abs(lo).toFixed(1)}° ${lo >= 0 ? 'E' : 'W'}`;
    at.set(k, (at.get(k) ?? 0) + 1);
  }
  return [...at].map(([k, c]) => (c > 1 ? `${k} (${c} aircraft)` : k)).join('; ');
}

/** "23:10" in UTC, for times within one run. */
const hm = (iso: string) => iso.slice(11, 16);

const empty = (bases: BuiltLayer['bases'], summary: string, notes: string[] = [], state: BuiltLayer['state'] = 'empty'): BuiltLayer => ({
  id: 'gnss-live',
  state,
  bases,
  summary,
  points: [],
  countries: [],
  steps: null,
  notes,
});

/** "from 23:10 to 23:16 UTC on 16 Dec 2026" */
export function runSpan(run: { started: string; ended: string }): string {
  const day = new Date(run.ended).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `from ${hm(run.started)} to ${hm(run.ended)} UTC on ${day}`;
}

/** What one area's run found, in a sentence. */
export function areaSentence(a: AreaRun): string {
  const missed = a.missed ? ` ${n(a.missed)} of ${n(a.snapshots.length + a.missed)} snapshots got no answer.` : '';
  if (!a.snapshots.length) return `${a.name}: no snapshot was received, so nothing is known.`;
  if (!a.aircraft) return `${a.name}: no aircraft reported their accuracy in ${plural(a.snapshots.length, 'snapshot')}.${missed}`;
  const parts = [`${plural(a.aircraft, 'aircraft', 'aircraft')} reported their accuracy`, `${a.affected ? n(a.affected) : 'none'} reported it dropping from good to poor`];
  if (a.unjudged) parts.push(`${n(a.unjudged)} reported poor accuracy with no good report before it, so ${a.unjudged === 1 ? 'is' : 'are'} not judged`);
  return `${a.name}: ${parts.join('; ')}.${missed}`;
}

function areaOf(a: AreaRun, i: number, run: SampledRun): ApiMapArea {
  const facts = [
    {
      label: 'Snapshots',
      value: [a.snapshots.length ? a.snapshots.map((s) => `${hm(s.at)} (${plural(s.rows, 'row')})`).join(', ') : 'none received', a.missed ? `${n(a.missed)} got no answer` : null]
        .filter(Boolean)
        .join('; '),
    },
    { label: 'Aircraft', value: `${n(a.aircraft)} with an accuracy report used` },
    { label: 'Good, then poor', value: n(a.affected) },
    { label: 'Not judged', value: a.unjudged ? `${n(a.unjudged)}: poor accuracy with no good report earlier in the run` : '0' },
    {
      label: 'readsb says',
      value: a.readsbLost
        ? `${plural(a.readsbLost, 'aircraft', 'aircraft')} lost GNSS or had it badly degraded within 15 minutes before a snapshot${a.readsbLastGood.length ? `; last good at ${lastGood(a.readsbLastGood)}` : ''}`
        : 'no aircraft marked as having lost GNSS',
    },
    { label: 'Circle', value: `${n(a.radiusNm)} nautical miles around ${deg(a.lat, 'N', 'S')}, ${deg(a.lon, 'E', 'W')}` },
  ];
  return {
    id: `gnss-area:${i}`,
    sourceId: 'adsb-live',
    label: a.name,
    detail: areaSentence(a).slice(a.name.length + 2),
    time: run.ended,
    from: a.snapshots[0]?.at ?? run.started,
    until: a.snapshots.at(-1)?.at ?? run.ended,
    when: null,
    shape: 'circle',
    geometry: { type: 'Polygon', coordinates: [circleRing(a.lat, a.lon, a.radiusNm)] },
    drawn: 'chosen',
    words: '',
    facts,
    severity: null,
    open: null,
    url: null,
  };
}

export function gnssLive(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): BuiltLayer {
  const src = r.source('adsb-live');
  const st = r.endpoint<SampledRun>('adsb-live', 'areas');
  const run = st?.records[0];
  if (!src || !run) {
    return empty(
      [],
      'No sampling run is held.',
      ['While collecting live, Tesserae samples the chosen areas every two hours: four snapshots of each, two minutes apart. Capture one now with “pnpm capture adsb-live”.'],
      'not-held',
    );
  }
  const bases = [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })];
  if (!run.areas.length) return empty(bases, 'No areas were chosen, so nothing was sampled.');
  const areas = run.areas.map((a, i) => areaOf(a, i, run));
  const cells: ApiMapCell[] = [];
  for (const [h, aircraft, affected, unjudged, lost] of run.cells) {
    const share = gnssShare(aircraft, affected);
    const step = gnssStep(share);
    if (!step) continue;
    const [lat, lon] = cellToLatLng(h);
    const country = countryAt(lat, lon);
    const pct = gnssPercent(share);
    const facts = [
      { label: 'Aircraft seen', value: n(aircraft) },
      { label: 'Good, then poor', value: `${n(affected)} reported accuracy dropping from good to poor within the run` },
      { label: 'Share', value: `${pct}: ${n(affected - 1)} of ${n(aircraft)}, one left out as GPSJam does` },
    ];
    if (unjudged) facts.push({ label: 'Not judged', value: `${n(unjudged)} reported poor accuracy with no good report earlier in the run` });
    if (lost) facts.push({ label: 'readsb says', value: `${plural(lost, 'aircraft', 'aircraft')} lost GNSS or had it badly degraded within 15 minutes before a snapshot` });
    facts.push(
      { label: 'Run', value: `${runSpan(run)}, ${plural(run.rule.snapshots, 'snapshot')}` },
      { label: 'Centre', value: `${deg(lat, 'N', 'S')}, ${deg(lon, 'E', 'W')}${country ? `, in ${country}` : ', over water'}` },
      { label: 'Cell', value: `H3 ${h}, resolution ${run.rule.resolution}, about ${n(Math.round(cellArea(h, 'km2') / 10) * 10)} km²` },
    );
    if (aircraft < FEW) facts.push({ label: 'Caution', value: `Only ${plural(aircraft, 'aircraft', 'aircraft')}: one more or fewer moves the share a lot.` });
    cells.push({
      id: h,
      boundary: cellToBoundary(h, true).map(([x, y]) => [round(x!, 3), round(y!, 3)] as [number, number]),
      lat: round(lat, 4),
      lon: round(lon, 4),
      step,
      label: `${pct} of aircraft, ${country ? `centre in ${country}` : 'centre over water'}`,
      detail: `${n(affected)} of ${plural(aircraft, 'aircraft', 'aircraft')} reported accuracy dropping from good to poor; the share leaves one out${aircraft < FEW ? ' · few aircraft' : ''}`,
      facts,
      // GPSJam is daily: its newest day is the nearest thing to compare with.
      compare: { label: 'Same place at GPSJam, its newest day', url: `https://gpsjam.org/?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}&z=6` },
    });
  }
  cells.sort((a, b) => b.step - a.step || a.id.localeCompare(b.id));
  const total = run.areas.reduce((s, a) => s + a.aircraft, 0);
  const affected = run.areas.reduce((s, a) => s + a.affected, 0);
  const unjudged = run.areas.reduce((s, a) => s + a.unjudged, 0);
  const x = run.counts.excluded;
  const left = [
    x.multilateration ? `${n(x.multilateration)} placed by multilateration` : null,
    x.relayed ? `${n(x.relayed)} relayed by ground stations` : null,
    x.radar ? `${n(x.radar)} from radar` : null,
    x.other ? `${n(x.other)} of other kinds` : null,
    x.ground ? `${n(x.ground)} on the ground` : null,
    x.stale ? `${n(x.stale)} with a position over a minute old` : null,
    x.noNacp ? `${n(x.noNacp)} with no accuracy value` : null,
  ].filter((s): s is string => !!s);
  return {
    id: 'gnss-live',
    state: 'shown',
    bases,
    summary: `${plural(run.areas.length, 'area')} sampled ${runSpan(run)}: ${plural(affected, 'aircraft', 'aircraft')} of ${n(total)} reported their position accuracy dropping from good to poor${
      cells.length ? `, shading ${plural(cells.length, 'cell')}` : affected ? ', too few in any one cell to shade it' : ''
    }.`,
    points: [],
    countries: [],
    areas,
    cells,
    coverage: run.cells.length
      ? {
          type: 'MultiPolygon',
          coordinates: cellsToMultiPolygon(
            run.cells.map((c) => c[0]),
            true,
          ).map((poly) => poly.map((ring) => ring.map(([lon, lat]) => [round(lon!, 2), round(lat!, 2)] as [number, number]))),
        }
      : null,
    coverageLabel: GNSS_TINT,
    steps: GNSS_STEPS,
    notes: [
      ...run.areas.map(areaSentence),
      `A sample of minutes, not a day: ${plural(run.rule.snapshots, 'snapshot')} of each area, ${run.rule.intervalSeconds / 60} minutes apart. An aircraft already reporting poor accuracy when the run began has no good report to compare and is not judged${unjudged ? ` (${n(unjudged)} this run)` : ''}, so a run undercounts where interference is widespread.`,
      ...(affected && !cells.length ? ['A cell is shaded from 2%, counted as GPSJam does with one affected aircraft left out: one affected aircraft alone never shades a cell, so a run of minutes shades few.'] : []),
      `Rows used: ${n(run.counts.used)} of ${n(run.counts.rows)}${left.length ? `; left out were ${left.join(', ')}` : ''}.`,
      'What aircraft report, not proof of jamming. readsb’s own mark of lost GNSS uses a coarser test (accuracy of 4 nautical miles or worse soon after 1 nautical mile or better) and is shown apart.',
    ],
  };
}
