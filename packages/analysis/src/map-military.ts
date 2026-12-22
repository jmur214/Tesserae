/**
 * Military-flagged aircraft on the map: the live list, one mark per aircraft
 * heard with a recent position; and the newest archive day, counted per
 * cell of about 120 km beside the days before. Each is known by its 24-bit ICAO address;
 * the state of registry is read from the address's ICAO block, the
 * registration and type from adsb.lol's database, and the callsign is shown
 * as broadcast, never used to identify.
 */
import type { ApiGeometry, ApiMapCell, ApiMapPoint } from '@tesserae/core';
import { MIL_POSITION_FRESH_SECONDS, stateOfAddress, type InterferenceDay, type MilNow, type MilSnapshot } from '@tesserae/sources';
import { cellToBoundary, cellToLatLng, cellsToMultiPolygon } from 'h3-js';
import { MilitaryHistory, type MilitaryDayRecord } from './fusion/military';
import type { BuiltLayer } from './map-built';
import { basisOf, type IntelReader } from './reader';
import { date, list, plural } from './text';

type Built = BuiltLayer;

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(3)}° ${v >= 0 ? pos : neg}`;
const hm = (iso: string) => iso.slice(11, 16);

/** How each kind of position was obtained, in words. */
const SOURCE: Record<string, string> = {
  adsb_icao: 'its own broadcast (ADS-B)',
  adsb_icao_nt: 'its own broadcast (ADS-B, non-transponder)',
  adsb_other: 'its own broadcast (ADS-B, anonymised address)',
  adsr_icao: 'relayed by a ground station (ADS-R)',
  adsr_other: 'relayed by a ground station (ADS-R)',
  mlat: 'multilateration between receivers: where it was, less precisely than its own broadcast',
  tisb_icao: 'ground radar, rebroadcast (TIS-B)',
  tisb_other: 'ground radar, rebroadcast (TIS-B)',
  tisb_trackfile: 'ground radar, rebroadcast (TIS-B)',
  mode_s: 'no position: transponder replies only',
};

/** Minutes, for a position over a minute old; seconds under that. */
function age(s: number): string {
  if (s < MIL_POSITION_FRESH_SECONDS) return `${Math.round(s)} s`;
  return `${Math.floor(s / 60)} min`;
}

function altitude(a: MilNow['alt']): string | null {
  if (a === 'ground') return 'on the ground';
  if (a === null) return null;
  return `${n(Math.round(a / 100) * 100)} ft`;
}

const empty = (bases: Built['bases'], summary: string, notes: string[] = [], state: Built['state'] = 'empty'): Built => ({
  id: 'military-live',
  state,
  bases,
  summary,
  points: [],
  countries: [],
  steps: null,
  notes,
});

export function militaryLive(r: IntelReader, countryName: (iso2: string) => string | null, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('adsb-mil');
  const st = r.endpoint<MilSnapshot>('adsb-mil', 'now');
  if (!src || !st?.records[0]) {
    return empty([], 'No list of military aircraft is held.', ['Collect one with “pnpm capture adsb-mil now”: one request to adsb.lol’s live API.'], 'not-held');
  }
  const bases = [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })];
  const snap = st.records[0];
  const at = `${hm(snap.now)} UTC, ${date(snap.now)}`;
  const placed = snap.aircraft.filter((a) => a.lat !== null && a.lon !== null);
  const registry = (hex: string) => {
    const iso = stateOfAddress(hex);
    return iso ? (countryName(iso) ?? iso) : null;
  };

  const points: ApiMapPoint[] = placed.map((a) => {
    const lat = a.lat!;
    const lon = a.lon!;
    const heard = a.positionAge ?? 0;
    const old = heard >= MIL_POSITION_FRESH_SECONDS;
    const state = registry(a.hex);
    const over = countryAt(lat, lon);
    const alt = altitude(a.alt);
    const motion = [alt, a.gs !== null && a.alt !== 'ground' ? `${n(Math.round(a.gs))} kn` : null].filter((s): s is string => !!s).join(', ');
    const facts = [
      { label: 'Address', value: `${a.hex.toUpperCase()}: the 24-bit ICAO address its transponder sends, which identifies it` },
      { label: 'Registered in', value: state ? `${state}, from the ICAO block the address falls in` : 'Not known: the address is in no ICAO block Tesserae holds' },
      { label: 'Registration', value: a.reg ? `${a.reg}, from adsb.lol’s database` : 'None in adsb.lol’s database' },
      { label: 'Type', value: a.type ? `${a.type}, the ICAO type designator from adsb.lol’s database` : 'None in adsb.lol’s database' },
      { label: 'Callsign', value: a.callsign ? `${a.callsign}, as broadcast: set by the crew, not an identity` : 'None broadcast' },
    ];
    if (motion) facts.push({ label: 'Flying', value: `${motion}${a.track !== null && a.alt !== 'ground' ? `, track ${Math.round(a.track)}°` : ''}${typeof a.alt === 'number' ? '; altitude barometric' : ''}` });
    facts.push(
      { label: 'Position from', value: SOURCE[a.source] ?? a.source },
      { label: old ? 'Last heard' : 'Heard', value: `${age(heard)} before the list of ${at}` },
      { label: 'Place', value: `${deg(lat, 'N', 'S')}, ${deg(lon, 'E', 'W')}, ${over ? `over ${over}` : 'over water'}` },
    );
    if (a.squawk) facts.push({ label: 'Squawk', value: a.squawk });
    const name = [a.type ?? 'Type not given', a.reg].filter(Boolean).join(' · ');
    return {
      id: `mil-${a.hex}`,
      lat: Math.round(lat * 1000) / 1000,
      lon: Math.round(lon * 1000) / 1000,
      label: name,
      detail: [motion || null, state ? `registered in ${state}` : null, old ? `last heard ${age(heard)} before the list` : null].filter(Boolean).join(' · ') || null,
      time: new Date(Date.parse(snap.now) - heard * 1000).toISOString(),
      size: 0,
      // The track it broadcast, in the air: on the ground a transponder gives none worth drawing.
      ...(a.track !== null && a.alt !== 'ground' ? { heading: Math.round(a.track) } : {}),
      minor: a.alt === 'ground',
      placed: 'point',
      severity: null,
      open: null,
      members: [],
      facts,
    };
  });

  const byType = new Map<string, number>();
  for (const a of placed) if (a.type) byType.set(a.type, (byType.get(a.type) ?? 0) + 1);
  const top = [...byType].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 3);
  const stale = placed.filter((a) => (a.positionAge ?? 0) >= MIL_POSITION_FRESH_SECONDS).length;
  const notes = [
    'The flag is adsb.lol’s database’s, kept by its maintainers from public registers and reports: a flag, not a verdict. Some military aircraft are not flagged, and some aircraft flown for an air force by contractors are.',
    'Only aircraft whose transponders are on and heard by adsb.lol’s volunteer receivers: dense over North America and Europe, thin or absent over much of Africa, Asia and the oceans. Many military aircraft fly with no position broadcast, or none at all.',
    `${plural(snap.counts.unplaced, 'aircraft', 'aircraft')} in the list had no position in the last half hour and ${snap.counts.unplaced === 1 ? 'is' : 'are'} counted, not drawn.${stale ? ` ${plural(stale, 'mark')} ${stale === 1 ? 'is' : 'are'} a position over a minute old, shown as last heard.` : ''}`,
    snap.counts.privacy
      ? `${plural(snap.counts.privacy, 'aircraft', 'aircraft')} whose owners asked not to be tracked (the FAA’s LADD and PIA programmes) ${snap.counts.privacy === 1 ? 'was' : 'were'} left out, even though flagged military.`
      : 'Aircraft whose owners asked not to be tracked (the FAA’s LADD and PIA programmes) are left out, even when flagged military; this list had none.',
    'The state of registry is read from the block of addresses ICAO allots each state (Annex 10, Volume III), not from the registration or the callsign.',
  ];
  if (!points.length) return empty(bases, `List of ${at}: no military-flagged aircraft with a recent position.`, notes);
  return {
    id: 'military-live',
    state: 'shown',
    bases,
    summary: `List of ${at}: ${plural(points.length, 'military-flagged aircraft', 'military-flagged aircraft')} with a recent position${top.length ? `, most often ${list(top.map(([t, k]) => `${t} (${n(k)})`))}` : ''}.`,
    points: points.sort((x, y) => x.label.localeCompare(y.label) || x.id.localeCompare(y.id)),
    countries: [],
    steps: null,
    notes,
  };
}

/* ------------------------------------------------------------------ */
/* By day, from the archive                                            */
/* ------------------------------------------------------------------ */

/** Shade steps of the daily layer: different flagged aircraft heard in a cell over the UTC day. */
export const MILITARY_STEPS = [
  { step: 1, from: 1, to: 4, label: '1 to 4 aircraft' },
  { step: 2, from: 5, to: 19, label: '5 to 19' },
  { step: 3, from: 20, to: null, label: '20 or more' },
];
const milStep = (k: number) => (k >= 20 ? 3 : k >= 5 ? 2 : 1);

export const MILITARY_TINT = 'Tint: aircraft heard, none flagged. Blank: none heard';

let milCoverage: { key: string; geometry: ApiGeometry } | null = null;

function coverageOf(day: string, cells: string[]): ApiGeometry {
  const k = `${day}:${cells.length}:${cells[0] ?? ''}`;
  if (milCoverage?.key === k) return milCoverage.geometry;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const geometry: ApiGeometry = { type: 'MultiPolygon', coordinates: cellsToMultiPolygon(cells, true).map((poly) => poly.map((ring) => ring.map(([x, y]) => [r2(x!), r2(y!)] as [number, number]))) };
  milCoverage = { key: k, geometry };
  return geometry;
}

const emptyDay = (bases: Built['bases'], summary: string, notes: string[] = [], state: Built['state'] = 'empty'): Built => ({ id: 'military', state, bases, summary, points: [], countries: [], steps: null, notes });

export function militaryDay(r: IntelReader, countryName: (iso2: string) => string | null, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('adsb-history');
  const rows = (r.days?.('adsb-history', 'day') ?? []) as MilitaryDayRecord[];
  const h = rows.length ? new MilitaryHistory('adsb-history', rows) : null;
  const st = r.endpoint<InterferenceDay>('adsb-history', 'day');
  if (!src || !h?.days.length) {
    return emptyDay(
      st ? [basisOf(src!, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })] : [],
      st ? 'The archive day held was reduced before military aircraft were kept.' : 'No day of adsb.lol’s archive is held.',
      ['Collect a day with “pnpm capture adsb-history”. It reads one day of adsb.lol’s open archive, about 3.4 GB, in a few minutes, and keeps the military-flagged aircraft by address with counts per cell.'],
      'not-held',
    );
  }
  const day = h.days.at(-1)!;
  const row = rows.find((x) => x.day === day)!;
  const bases = [basisOf(src, { dataTime: `${day}T00:00:00.000Z`, obtainedAt: row.obtainedAt, stale: st?.stale ?? false })];
  const dayText = date(`${day}T00:00:00Z`);
  const before = h.days.filter((d) => d < day).slice(-7);
  const prior = before.map((d) => h.dayCells(d));
  const byCell = h.dayCells(day);
  const registry = (hex: string) => {
    const iso = stateOfAddress(hex);
    return iso ? (countryName(iso) ?? iso) : 'an address in no ICAO block';
  };
  const drawn: { cell: ApiMapCell; count: number }[] = [];
  for (const [c, set] of byCell) {
    const count = set.size;
    const [lat, lon] = cellToLatLng(c);
    const over = countryAt(lat, lon);
    const all = h.allIn(day, c)!;
    const blocks = [0, 1, 2, 3].map((b) => [...set.values()].filter((x) => x.blocks & (1 << b)).length);
    const types = new Map<string, number>();
    const states = new Map<string, number>();
    for (const { aircraft: a } of set.values()) {
      if (a.type) types.set(a.type, (types.get(a.type) ?? 0) + 1);
      const s = registry(a.hex);
      states.set(s, (states.get(s) ?? 0) + 1);
    }
    const top = (m: Map<string, number>, k: number) => [...m].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, k).map(([t, v]) => `${t} ${v}`);
    const counts = prior.map((p) => p.get(c)?.size ?? 0);
    const facts = [
      { label: 'Flagged aircraft', value: `${n(count)}, by address` },
      { label: 'By six hours (UTC 00, 06, 12, 18)', value: blocks.map(n).join(' · ') },
      { label: 'All aircraft heard, same hours', value: all.map(n).join(' · ') },
    ];
    if (before.length) facts.push({ label: `Flagged, ${plural(before.length, 'day')} before`, value: counts.map(n).join(', ') });
    facts.push(
      { label: 'Types', value: types.size ? `${top(types, 3).join(', ')}${types.size > 3 ? `, ${n(types.size - 3)} more` : ''}` : 'None given' },
      { label: 'Registered in', value: `${top(states, 3).join(', ')}${states.size > 3 ? `, ${n(states.size - 3)} more` : ''}` },
      {
        label: 'Aircraft',
        value: `${[...set.values()]
          .sort((x, y) => x.aircraft.hex.localeCompare(y.aircraft.hex))
          .slice(0, 6)
          .map(({ aircraft: a }) => [a.hex.toUpperCase(), a.type, a.reg].filter(Boolean).join(' '))
          .join(', ')}${count > 6 ? `, ${n(count - 6)} more` : ''}`,
      },
      { label: 'Centre', value: `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}${over ? `, over ${over}` : ', over water'}` },
      { label: 'Cell', value: `H3 ${c}` },
    );
    drawn.push({
      count,
      cell: {
        id: c,
        boundary: cellToBoundary(c, true).map(([x, y]) => [Math.round(x! * 1000) / 1000, Math.round(y! * 1000) / 1000] as [number, number]),
        lat: Math.round(lat * 1e4) / 1e4,
        lon: Math.round(lon * 1e4) / 1e4,
        step: milStep(count),
        label: `${plural(count, 'flagged aircraft', 'flagged aircraft')}, ${over ? `over ${over}` : 'over water'}`,
        detail: `${types.size ? `Most often ${list(top(types, 2).map((t) => t.split(' ')[0]!))}` : 'Types not given'}${before.length ? ` · at most ${n(Math.max(...counts))} on the ${plural(before.length, 'day')} before` : ''}`,
        facts,
        compare: null,
      },
    });
  }
  const cells = drawn.sort((a, b) => b.count - a.count || a.cell.id.localeCompare(b.cell.id)).map((x) => x.cell);
  const c = h.countsOf(day)!;
  const strong = cells.filter((x) => x.step === 3).length;
  const notes = [
    'The flag is adsb.lol’s database’s, kept by its maintainers from public registers and reports: a flag, not a verdict. Many military aircraft fly unheard, with no position broadcast or none at all, so a count is a floor.',
    `Blank is no data, not no military aircraft: only cells where adsb.lol’s volunteer receivers heard aircraft are tinted, and not while deadly fighting shades the land: ${n(h.heardCells(day).length)} cells on ${dayText}. Coverage is dense over North America and Europe, and thin or absent over much of Africa, Asia and the oceans.`,
    `${plural(c.flagged, 'aircraft', 'aircraft')} heard that day were flagged as military${c.privacy ? `; ${n(c.privacy)} whose owners asked not to be tracked (the FAA’s LADD and PIA programmes) ${c.privacy === 1 ? 'was' : 'were'} left out` : ''}. Each is known by its ICAO address; the state of registry is read from the address’s ICAO block.`,
    `Each aircraft is placed at most once a minute, on H3 cells of resolution 3 (about 12,400 km², 120 km across), by any kind of position: its own broadcast, multilateration or ground radar. Each cell gives its flagged aircraft in each six hours of the UTC day, all aircraft heard there in the same hours (how well receivers reach it)${before.length ? `, its flagged aircraft on each of the ${plural(before.length, 'day')} before held` : ''}, their ICAO type designators and registrations from the database, and their states of registry from each address’s ICAO block. A cell busier than usual is examined by the fusion rule “Military aircraft gathering”. Not raised in the brief on its own.`,
  ];
  if (!cells.length) return emptyDay(bases, `${dayText}, UTC day: no military-flagged aircraft heard.`, notes);
  const busiest = cells[0]!;
  return {
    id: 'military',
    state: 'shown',
    bases,
    summary: `${dayText}, UTC day: ${plural(c.flagged - c.privacy, 'military-flagged aircraft', 'military-flagged aircraft')} heard in ${plural(cells.length, 'cell')}; ${n(strong)} with 20 or more. The busiest: ${busiest.label}.`,
    points: [],
    countries: [],
    cells,
    coverage: coverageOf(day, h.heardCells(day)),
    coverageLabel: MILITARY_TINT,
    steps: MILITARY_STEPS,
    notes,
  };
}
