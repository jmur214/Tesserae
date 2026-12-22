/**
 * Ships on the map. "Ships now": every merchant or state ship Finland's
 * coastal stations heard in the last hour, kept by IMO number, with those a
 * held sanctions list names drawn larger. "Ships stopped": the stops of two
 * hours or more by those ships in Danish waters on the newest day held, judged
 * as the rule "Ship stopped at sea" judges them. Both tint the cells where
 * any ship was heard, so blank reads as no coverage, not empty sea.
 */
import type { ApiGeometry, ApiMapPoint } from '@tesserae/core';
import { FINLAND_FRESH_SECONDS, NAV_STATUS, SANCTION_LIST_NAME, SHIP_GROUP_LABEL, SHIP_RULE, TRADE_GROUPS, type SanctionRecord, type ShipsNow } from '@tesserae/sources';
import { cellsToMultiPolygon } from 'h3-js';
import { SHIP_STOP, ShipHistory, type ShipDayRecord } from './fusion/ships';
import type { BuiltLayer } from './map-built';
import { basisOf, type IntelReader } from './reader';
import { buildSanctionsIndex, listedWhen, type SanctionsIndex } from './sanctions';
import { date, list, plural } from './text';

type Built = BuiltLayer;

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(3)}° ${v >= 0 ? pos : neg}`;
const hm = (iso: string) => iso.slice(11, 16);
const vesselHref = (imo: string) => `/investigate?q=${encodeURIComponent(`vessel:imo:${imo}`)}`;

/** Where ships were heard, as one shape: drawn faintly under the marks. */
let coverageCache: { key: string; geometry: ApiGeometry } | null = null;
function coverageOf(key: string, cells: string[]): ApiGeometry | null {
  if (!cells.length) return null;
  const k = `${key}:${cells.length}:${cells[0]}`;
  if (coverageCache?.key === k) return coverageCache.geometry;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const geometry: ApiGeometry = { type: 'MultiPolygon', coordinates: cellsToMultiPolygon(cells, true).map((poly) => poly.map((ring) => ring.map(([x, y]) => [r2(x!), r2(y!)] as [number, number]))) };
  coverageCache = { key: k, geometry };
  return geometry;
}

const SHIPS_TINT = 'Tint: cells of about 40 km where ships were heard. Blank: no coverage';

/** The lists that name a ship, in words: "OFAC’s SDN list; UK sanctions list (listed 25 Nov 2024)". */
function listings(recs: SanctionRecord[]): string {
  return list([...new Map(recs.map((r) => [r.list, `${SANCTION_LIST_NAME[r.list]} (${listedWhen(r)})`])).values()]);
}

function sanctionsNote(idx: SanctionsIndex): string {
  if (!idx.lists.length) return 'No sanctions list is held, so no ship is marked as listed.';
  return `A ship is marked as listed when a held sanctions list states the IMO number it broadcasts: ${list(idx.lists.map((l) => l.name))}${idx.lists.some((l) => l.subset) ? ', as bundled samples that keep every ship' : ''}. Names never join. A ship can broadcast a false number, and is then not matched.`;
}

const empty = (id: Built['id'], bases: Built['bases'], summary: string, notes: string[] = [], state: Built['state'] = 'empty'): Built => ({ id, state, bases, summary, points: [], countries: [], steps: null, notes });

/* ------------------------------------------------------------------ */
/* Ships now, Finnish waters                                           */
/* ------------------------------------------------------------------ */

export function shipsNow(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('ais-finland');
  const st = r.endpoint<ShipsNow>('ais-finland', 'now');
  if (!src || !st?.records[0]) {
    return empty('ships', [], 'No list of ships from Finland is held.', ['Collect one with “pnpm capture ais-finland now”: two requests to Fintraffic’s open AIS service.'], 'not-held');
  }
  const idx = buildSanctionsIndex(r);
  const bases = [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale }), ...idx.lists.map((l) => l.basis)];
  const snap = st.records[0];
  const T = Date.parse(snap.updated);
  const at = `${hm(snap.updated)} UTC, ${date(snap.updated)}`;
  const fresh = snap.ships.filter((s) => T - Date.parse(s.at) <= FINLAND_FRESH_SECONDS * 1000);
  const points: ApiMapPoint[] = fresh.map((s) => {
    const recs = idx.byImo.get(s.imo) ?? [];
    const over = countryAt(s.lat, s.lon);
    const ageMin = Math.max(0, Math.round((T - Date.parse(s.at)) / 60_000));
    const moving = s.knots !== null && s.knots >= 1;
    const motion = s.knots === null ? 'speed not given' : moving ? `${s.knots.toFixed(1)} kn${s.course !== null ? `, course ${Math.round(s.course)}°` : ''}` : 'under 1 kn';
    const facts = [
      { label: 'IMO number', value: `${s.imo}, as broadcast: the ship’s identity, if the broadcast is true` },
      { label: 'MMSI', value: `${s.mmsi}: its radio identity, which joined the position to the details` },
      { label: 'Type', value: `${SHIP_GROUP_LABEL[s.group]}${s.typeCode !== null ? ` (AIS type ${s.typeCode})` : ''}, as broadcast` },
      { label: 'Moving', value: motion },
      { label: 'Status', value: s.nav !== null && NAV_STATUS[s.nav] ? `${NAV_STATUS[s.nav]}, as the crew set it` : 'Not set' },
    ];
    if (s.destination) facts.push({ label: 'Destination', value: `${s.destination}, as the crew set it` });
    if (s.draughtM) facts.push({ label: 'Draught', value: `${s.draughtM.toFixed(1)} m, as the crew set it` });
    facts.push(
      { label: 'Heard', value: `${ageMin < 1 ? 'under a minute' : `${ageMin} min`} before the list of ${at}` },
      { label: 'Place', value: `${deg(s.lat, 'N', 'S')}, ${deg(s.lon, 'E', 'W')}, ${over ? `in ${over}` : 'at sea'}` },
      { label: 'Sanctions lists', value: recs.length ? `Named on ${listings(recs)}` : 'On no list held' },
    );
    const name = s.name ?? 'No name broadcast';
    return {
      id: `ship-${s.imo}-${s.mmsi}`,
      lat: Math.round(s.lat * 1e4) / 1e4,
      lon: Math.round(s.lon * 1e4) / 1e4,
      label: `${name} · ${SHIP_GROUP_LABEL[s.group]}`,
      detail: [motion, s.destination ? `to ${s.destination}` : null, recs.length ? `on ${list([...new Set(recs.map((x) => SANCTION_LIST_NAME[x.list]))])}` : null].filter(Boolean).join(' · ') || null,
      time: s.at,
      size: recs.length ? 0.6 : 0,
      ...(moving && s.course !== null ? { heading: Math.round(s.course) } : {}),
      minor: !moving && !recs.length,
      placed: 'point',
      severity: null,
      open: null,
      members: [{ id: `vessel:imo:${s.imo}`, label: `IMO ${s.imo}: lists and where it was heard`, detail: recs.length ? `Named on ${listings(recs)}` : null, time: null, open: null, href: vesselHref(s.imo) }],
      facts,
      sources: [src.id, ...idx.lists.filter((l) => recs.some((x) => x.list === l.list)).map((l) => l.sourceId)],
    };
  });
  const listed = fresh.filter((s) => idx.byImo.has(s.imo));
  const byGroup = new Map<string, number>();
  for (const s of listed) byGroup.set(SHIP_GROUP_LABEL[s.group].toLowerCase(), (byGroup.get(SHIP_GROUP_LABEL[s.group].toLowerCase()) ?? 0) + 1);
  const c = snap.counts;
  const sample = st.mode === 'sample';
  const notes = [
    `Finland’s coastal stations hear the Gulf of Finland, the Archipelago Sea, the Gulf of Bothnia and the northern Baltic, and only so far out to sea. Beyond them nothing is heard: no free live feed covers the world’s seas.`,
    `Only cargo ships, tankers, passenger ships and state ships with a valid IMO number are kept by that number. Fishing vessels, pleasure craft, sailing vessels and ships with no valid number are counted, never named: ${n(c.notKept)} in this list${c.noDetails ? `, and ${n(c.noDetails)} heard with no details broadcast in the last day` : ''}.`,
    `${plural(snap.ships.length - fresh.length, 'ship')} kept ${snap.ships.length - fresh.length === 1 ? 'was' : 'were'} last heard over an hour before the list, in port out of range or gone from coverage, and ${snap.ships.length - fresh.length === 1 ? 'is' : 'are'} counted, not drawn.`,
    sanctionsNote(idx),
    ...(sample ? ['This is the bundled sample: it keeps only the ships kept by IMO number, so the counts of other ships and the tint come from those alone.'] : []),
    'Positions and details are what each ship broadcasts. Read every 10 minutes while collecting. Not raised in the brief.',
  ];
  const coverage = coverageOf(`now:${snap.updated}`, snap.cells.map(([cell]) => cell));
  if (!points.length) return { ...empty('ships', bases, `List of ${at}: no ship kept by IMO number heard in the last hour.`, notes), coverage, coverageLabel: SHIPS_TINT };
  return {
    id: 'ships',
    state: 'shown',
    bases,
    summary: `List of ${at}: ${plural(points.length, 'ship')} heard in the last hour, kept by IMO number; ${listed.length ? `${n(listed.length)} named on a sanctions list held, most of them ${[...byGroup].sort((a, b) => b[1] - a[1])[0]![0]}s` : 'none named on a sanctions list held'}.`,
    points: points.sort((a, b) => b.size - a.size || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)),
    countries: [],
    coverage,
    coverageLabel: SHIPS_TINT,
    steps: null,
    notes,
  };
}

/* ------------------------------------------------------------------ */
/* Ships stopped, Danish waters, by day                                */
/* ------------------------------------------------------------------ */

/** How the rule judged a stop, in words, and whether it would start the rule. */
type Judged = { words: string; unusual: boolean };

export function shipStops(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('ais-denmark');
  const rows = (r.days?.('ais-denmark', 'day') ?? []) as ShipDayRecord[];
  const h = rows.length ? new ShipHistory('ais-denmark', rows) : null;
  if (!src || !h?.days.length) {
    return empty(
      'ship-stops',
      [],
      'No day of ships in Danish waters is held.',
      ['Collect a day with “pnpm capture ais-denmark”. It reads the newest day of the Danish Maritime Authority’s archive, about 600 MB, in a minute or two, and keeps where ships were heard, the merchant ships by IMO number, and every stop.'],
      'not-held',
    );
  }
  const day = h.days.at(-1)!;
  const row = rows.find((x) => x.day === day)!;
  const rec = h.record(day)!;
  const idx = buildSanctionsIndex(r);
  const bases = [basisOf(src, { dataTime: `${day}T00:00:00.000Z`, obtainedAt: row.obtainedAt, stale: false }), ...idx.lists.map((l) => l.basis)];
  const dayText = date(`${day}T00:00:00Z`);
  // Every long stop that ends on the newest day, joined across midnight, judged as the rule judges it.
  const ships = new Map(rec.ships.map((s) => [s.imo, s]));
  const points: ApiMapPoint[] = [];
  const trade = new Set<string>(TRADE_GROUPS);
  for (const j of h.joinedStops()) {
    const s = j.stop;
    if (s.to - s.from < SHIP_STOP.minSeconds || new Date(s.to * 1000).toISOString().slice(0, 10) !== day) continue;
    const ship = ships.get(s.imo);
    if (!ship) continue;
    const recs = idx.byImo.get(s.imo) ?? [];
    const judged = judge(h.verdict(j), trade.has(s.group));
    if (!judged) continue;
    const over = countryAt(s.lat, s.lon);
    const hours = (s.to - s.from) / 3600;
    const name = ship.name ?? 'No name broadcast';
    const facts = [
      { label: 'IMO number', value: `${s.imo}, as broadcast` },
      { label: 'MMSI', value: `${ship.mmsi}: its radio identity` },
      { label: 'Type', value: `${SHIP_GROUP_LABEL[s.group]}${ship.lengthM ? `, ${ship.lengthM} m` : ''}, as broadcast` },
      { label: 'Stopped', value: `Under ${SHIP_RULE.stop.maxKnots} knot from ${j.day === day ? '' : `${date(`${j.day}T00:00:00Z`)} `}${hm(new Date(s.from * 1000).toISOString())} to ${hm(new Date(s.to * 1000).toISOString())} UTC (${hours.toFixed(1)} hours)` },
      { label: 'Status', value: s.nav !== null && NAV_STATUS[s.nav] ? `${NAV_STATUS[s.nav]}, for most of it` : 'Not set' },
      { label: 'Judged', value: judged.words },
      { label: 'Place', value: `${deg(s.lat, 'N', 'S')}, ${deg(s.lon, 'E', 'W')}, the mean of its positions${over ? `, in ${over}` : ''}` },
      { label: 'Sanctions lists', value: recs.length ? `Named on ${listings(recs)}` : 'On no list held' },
    ];
    if (ship.destination) facts.splice(3, 0, { label: 'Destination', value: `${ship.destination}, as the crew set it` });
    points.push({
      id: `stop-${s.imo}-${s.from}`,
      lat: Math.round(s.lat * 1e4) / 1e4,
      lon: Math.round(s.lon * 1e4) / 1e4,
      label: `${name} · ${SHIP_GROUP_LABEL[s.group]}, ${hours.toFixed(1)} h`,
      detail: [judged.unusual ? 'where ships seldom stop' : judged.words.split(':')[0]!.toLowerCase(), recs.length ? `on ${list([...new Set(recs.map((x) => SANCTION_LIST_NAME[x.list]))])}` : null].filter(Boolean).join(' · '),
      time: new Date(s.from * 1000).toISOString(),
      size: (judged.unusual ? 0.5 : 0) + (recs.length ? 0.4 : 0),
      minor: !judged.unusual && !recs.length,
      placed: 'point',
      severity: null,
      open: null,
      members: [{ id: `vessel:imo:${s.imo}`, label: `IMO ${s.imo}: lists and where it was heard`, detail: recs.length ? `Named on ${listings(recs)}` : null, time: null, open: null, href: vesselHref(s.imo) }],
      facts,
      sources: [src.id, ...idx.lists.filter((l) => recs.some((x) => x.list === l.list)).map((l) => l.sourceId)],
    });
  }
  const c = rec.counts;
  const seldom = points.filter((p) => p.size >= 0.5).length;
  const notes = [
    `The Danish Maritime Authority’s archive for ${dayText}, read whole: ${n(c.rows)} reports from ${n(c.shipsA)} class A ships (merchant and larger) and ${n(c.shipsB)} class B (small craft), heard by Denmark’s shore stations from the North Sea to east of Bornholm. Published three days later.`,
    `Drawn: stops of ${SHIP_STOP.minSeconds / 3600} hours or more, under ${SHIP_RULE.stop.maxKnots} knot with no gap over ${SHIP_RULE.stop.maxGapSeconds / 60} minutes, by the ${n(c.kept)} ships kept by IMO number, outside ports (where some ship reported being moored within about 2 km). Larger: where no other ship stopped within ${SHIP_STOP.usualKm} km on the ${SHIP_STOP.daysBefore} days before, nor this one on an earlier visit, and a ship named on a sanctions list held.`,
    `Fishing vessels, pleasure craft, sailing vessels, small craft and ships with no valid IMO number are never named: ${n(c.notKept)} class A ships that day, counted only.`,
    sanctionsNote(idx),
    'A cargo ship, tanker or passenger ship stopped where ships seldom stop starts the fusion rule “Ship stopped at sea”. Not raised in the brief on its own.',
  ];
  const coverage = coverageOf(`day:${day}`, rec.cells.map(([cell]) => cell));
  const base = { coverage, coverageLabel: SHIPS_TINT };
  if (!points.length) return { ...empty('ship-stops', bases, `${dayText}, UTC day: no ship kept by IMO number stopped for ${SHIP_STOP.minSeconds / 3600} hours or more outside a port.`, notes), ...base };
  const listedPts = points.filter((p) => p.facts.at(-1)!.value.startsWith('Named'));
  return {
    id: 'ship-stops',
    state: 'shown',
    bases,
    summary: `${dayText}, UTC day: ${plural(points.length, 'stop')} of ${SHIP_STOP.minSeconds / 3600} hours or more outside ports by ships kept by IMO number; ${n(seldom)} where ships seldom stop; ${listedPts.length ? `${n(listedPts.length)} by ${listedPts.length === 1 ? 'a ship' : 'ships'} on a sanctions list held` : 'none by a ship on a sanctions list held'}.`,
    points: points.sort((a, b) => b.size - a.size || a.label.localeCompare(b.label) || a.id.localeCompare(b.id)),
    countries: [],
    ...base,
    steps: null,
    notes,
  };
}

/** The rule's judgement of one stop, in words, or null for a stop in or by a port (not drawn). */
function judge(v: ReturnType<ShipHistory['verdict']>, trade: boolean): Judged | null {
  if (v.verdict === 'port') return null;
  if (!trade) return { words: 'Not examined: the rule looks only at cargo ships, tankers and passenger ships, which do not stop at sea by trade', unusual: false };
  if (v.verdict === 'working') return { words: 'Not examined: it said it was restricted in its ability to manoeuvre, as working ships do', unusual: false };
  if (v.verdict === 'unknown') return { words: `Not judged: the ${SHIP_STOP.daysBefore} days before are not all held`, unusual: false };
  const near = v.nearest ? `the nearest stop on the ${SHIP_STOP.daysBefore} days before, its own earlier visits included, was ${v.nearest.km.toLocaleString('en-GB')} km away` : `no stop within 50 km on the ${SHIP_STOP.daysBefore} days before, its own earlier visits included`;
  if (v.verdict === 'usual') return { words: `A usual place to stop: ${near}`, unusual: false };
  return { words: `Where ships seldom stop: ${near}`, unusual: true };
}

/* ------------------------------------------------------------------ */
/* Where a ship was heard, for its dossier                            */
/* ------------------------------------------------------------------ */

/** What the ship data held say of one IMO number, in sentences: where and when it was heard. */
export function shipHeard(r: IntelReader, imo: string): string[] {
  const out: string[] = [];
  const now = r.endpoint<ShipsNow>('ais-finland', 'now')?.records[0];
  if (now) {
    const s = now.ships.filter((x) => x.imo === imo);
    const at = `${hm(now.updated)} UTC, ${date(now.updated)}`;
    if (!s.length) out.push(`Not in Finland’s list of ${at}: not heard by its coastal stations in the day before, or heard with no valid IMO number.`);
    for (const x of s) {
      const age = Math.round((Date.parse(now.updated) - Date.parse(x.at)) / 60_000);
      out.push(
        `Heard by Finland’s coastal stations ${age < 60 ? `${age} min` : `${Math.round(age / 60)} hours`} before the list of ${at}, as ${x.name ?? 'no name'} (MMSI ${x.mmsi}), at ${deg(x.lat, 'N', 'S')}, ${deg(x.lon, 'E', 'W')}${x.knots !== null ? `, ${x.knots < 1 ? 'under 1 knot' : `${x.knots.toFixed(1)} knots`}` : ''}${x.destination ? `, bound for “${x.destination}” as the crew set it` : ''}.`,
      );
    }
  }
  const rows = (r.days?.('ais-denmark', 'day') ?? []) as ShipDayRecord[];
  if (rows.length) {
    const h = new ShipHistory('ais-denmark', rows);
    const heard: { day: string; first: number; last: number; mmsi: string; name: string | null }[] = [];
    for (const d of h.days) {
      const s = h.record(d)!.ships.find((x) => x.imo === imo);
      if (s) heard.push({ day: d, first: s.first, last: s.last, mmsi: s.mmsi, name: s.name });
    }
    const span = h.days.length === 1 ? date(`${h.days[0]}T00:00:00Z`) : `${date(`${h.days[0]}T00:00:00Z`)} to ${date(`${h.days.at(-1)}T00:00:00Z`)}`;
    const region = h.region;
    if (!heard.length) out.push(`Not heard by Denmark’s shore stations on the ${plural(h.days.length, 'day')} held (${span})${region ? `, within ${region.km} km of one place` : ''}.`);
    else {
      const stops = h.joinedStops().filter((j) => j.stop.imo === imo && j.stop.to - j.stop.from >= SHIP_STOP.minSeconds);
      const last = heard.at(-1)!;
      out.push(
        `Heard by Denmark’s shore stations on ${plural(heard.length, 'day')} of the ${n(h.days.length)} held (${span}): ${list(heard.slice(-5).map((x) => date(`${x.day}T00:00:00Z`)))}${heard.length > 5 ? ` and ${n(heard.length - 5)} more` : ''}. Last heard ${hm(new Date(last.last * 1000).toISOString())} UTC on ${date(`${last.day}T00:00:00Z`)}${last.name ? `, as ${last.name}` : ''}. ${stops.length ? `Stopped for 2 hours or more ${plural(stops.length, 'time')}: ${list(stops.slice(-3).map((j) => `${date(`${j.day}T00:00:00Z`)} at ${j.stop.lat.toFixed(3)}° N, ${j.stop.lon.toFixed(3)}° E, ${((j.stop.to - j.stop.from) / 3600).toFixed(1)} h`))}.` : 'No stop of 2 hours or more.'}`,
      );
    }
  }
  if (!out.length) out.push('Tesserae holds no ship positions, so it cannot say where the ship is.');
  else out.push('Heard means a coastal station received what the ship broadcast under this IMO number. Beyond the stations’ range nothing is heard: no free feed covers the world’s seas.');
  return out;
}
