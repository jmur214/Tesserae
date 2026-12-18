/**
 * Ships heard now by Finland's coastal AIS stations, from Fintraffic's
 * Digitraffic service: the latest position of every ship heard in the last
 * 24 hours, and what each ship broadcasts about itself (name, IMO number,
 * type, destination). Both are asked for together and joined by the ship's
 * radio identity (MMSI).
 *
 * The stations cover the Gulf of Finland, the Archipelago Sea, the Gulf of
 * Bothnia and the northern Baltic Sea. Beyond them nothing is heard: no free
 * live feed covers the world's seas.
 *
 * Only merchant and state ships with a valid IMO number are kept by
 * identity; the rest are counted (see ./ships). Receive-only: positions the
 * ships broadcast, heard by the stations, and nothing sent to any ship.
 */
import { latLngToCell } from 'h3-js';
import { defineSource } from '../framework/define';
import type { Subset } from '../framework/types';
import { text, unzip, zip } from '../formats';
import { SHIP_RULE, groupOfCode, keptByIdentity, knots, placed, type ShipGroup } from './ships';

const BASE = 'https://meri.digitraffic.fi/api/ais/v1';
export const FINLAND_LOCATIONS = `${BASE}/locations`;
export const FINLAND_VESSELS = `${BASE}/vessels`;

/** Digitraffic asks each client to name itself; this names the software, never its user. */
const CLIENT = { 'Digitraffic-User': 'osint-collector/0.1' };

/** Every ten minutes: two requests of about 40 KB compressed each, 288 a day. */
export const FINLAND_EVERY_SECONDS = 600;

/** A position older than this is shown as last heard, not as where the ship is. */
export const FINLAND_FRESH_SECONDS = 3_600;

/** Positions this recent mark where the stations hear: the coverage drawn on the map. */
export const FINLAND_COVERAGE_SECONDS = 3_600;

export interface ShipNow {
  /** The identity: a valid IMO number. */
  imo: string;
  /** The radio identity the position and details were joined by. */
  mmsi: number;
  /** As broadcast: a label, not an identity. */
  name: string | null;
  group: ShipGroup;
  /** The AIS ship type number broadcast. */
  typeCode: number | null;
  /** As broadcast, free text the crew sets. */
  destination: string | null;
  /** Metres, as broadcast. */
  draughtM: number | null;
  lat: number;
  lon: number;
  knots: number | null;
  /** Course over ground and heading, degrees; null where not available. */
  course: number | null;
  heading: number | null;
  /** Navigational status as the ship sets it (0 to 15). */
  nav: number | null;
  /** When the stations heard this position. */
  at: string;
}

export interface ShipsNow {
  /** Fintraffic's own time for the position list. */
  updated: string;
  ships: ShipNow[];
  counts: {
    /** Positions in the list: every ship heard in the last 24 hours. */
    heard: number;
    kept: number;
    /** No valid IMO number, or of a group often privately owned: counted, never kept by identity. */
    notKept: number;
    /** Heard, with no details broadcast in the last day: type and IMO number unknown, counted only. */
    noDetails: number;
    /** No position available (91°, 181°). */
    unplaced: number;
  };
  /** H3 cells (resolution 4) where any ship was heard in the last hour before the list's time, with how many: where the stations hear. */
  cells: [string, number][];
}

interface Feature {
  mmsi?: unknown;
  geometry?: { coordinates?: unknown };
  properties?: Record<string, unknown>;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null);

/** Joins the position list and the details list. Throws on anything that is not those two lists. */
export function readShipsNow(locationsBody: string, vesselsBody: string): ShipsNow {
  const loc = JSON.parse(locationsBody) as { type?: unknown; dataUpdatedTime?: unknown; features?: unknown };
  if (loc.type !== 'FeatureCollection' || !Array.isArray(loc.features) || typeof loc.dataUpdatedTime !== 'string') throw new Error('not a position list');
  const vessels = JSON.parse(vesselsBody) as unknown;
  if (!Array.isArray(vessels)) throw new Error('not a list of ship details');
  const details = new Map<number, Record<string, unknown>>();
  for (const v of vessels as Record<string, unknown>[]) {
    const m = num(v.mmsi);
    if (m !== null) details.set(m, v);
  }
  const updated = new Date(loc.dataUpdatedTime).toISOString();
  const coverFrom = Date.parse(updated) - FINLAND_COVERAGE_SECONDS * 1000;
  const ships: ShipNow[] = [];
  const cells = new Map<string, number>();
  const counts = { heard: 0, kept: 0, notKept: 0, noDetails: 0, unplaced: 0 };
  for (const f of loc.features as Feature[]) {
    counts.heard++;
    const p = f.properties ?? {};
    const mmsi = num(p.mmsi) ?? num(f.mmsi);
    const c = Array.isArray(f.geometry?.coordinates) ? (f.geometry.coordinates as unknown[]) : [];
    const lon = num(c[0]);
    const lat = num(c[1]);
    const t = num(p.timestampExternal);
    if (mmsi === null || t === null) throw new Error(`a position with no ship or time: ${JSON.stringify(f).slice(0, 80)}`);
    if (!placed(lat, lon)) {
      counts.unplaced++;
      continue;
    }
    if (t >= coverFrom) {
      const cell = latLngToCell(lat!, lon!, SHIP_RULE.resolution);
      cells.set(cell, (cells.get(cell) ?? 0) + 1);
    }
    const d = details.get(mmsi);
    if (!d) {
      counts.noDetails++;
      continue;
    }
    const imoN = num(d.imo);
    const imo = imoN !== null && imoN > 0 ? String(imoN).padStart(7, '0') : null;
    const typeCode = num(d.shipType);
    const group = groupOfCode(typeCode);
    if (!keptByIdentity(imo, group)) {
      counts.notKept++;
      continue;
    }
    counts.kept++;
    const draught = num(d.draught);
    const course = num(p.cog);
    const heading = num(p.heading);
    ships.push({
      imo,
      mmsi,
      name: str(d.name),
      group,
      typeCode,
      destination: str(d.destination),
      draughtM: draught !== null && draught > 0 ? draught / 10 : null,
      lat: lat!,
      lon: lon!,
      knots: knots(num(p.sog)),
      course: course !== null && course >= 0 && course < 360 ? course : null,
      heading: heading !== null && heading >= 0 && heading < 360 ? heading : null,
      nav: num(p.navStat),
      at: new Date(t).toISOString(),
    });
  }
  ships.sort((a, b) => (a.imo < b.imo ? -1 : a.imo > b.imo ? 1 : a.mmsi - b.mmsi));
  return { updated, ships, counts, cells: [...cells.entries()].sort(([a], [b]) => (a < b ? -1 : 1)) };
}

/**
 * The items of the top-level array that starts at `open` (a '['), each as
 * its exact text, with where the array ends. Strings are skipped whole, so
 * a bracket inside a ship's name cannot end an item early.
 */
function arrayItems(s: string, open: number): { items: string[]; close: number } {
  if (s[open] !== '[') throw new Error('not an array');
  const items: string[] = [];
  let depth = 0;
  let start = -1;
  for (let i = open + 1; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) if (s[i] === '\\') i++;
      continue;
    }
    if (ch === '{' || ch === '[') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' || ch === ']') {
      if (depth === 0 && ch === ']') return { items, close: i };
      depth--;
      if (depth === 0) items.push(s.slice(start, i + 1));
    }
  }
  throw new Error('the array never ends');
}

/** The same text with only the kept items of the array at `open`, each unchanged. */
function keepItems(s: string, open: number, keep: (item: string) => boolean): { text: string; kept: number; of: number } {
  const { items, close } = arrayItems(s, open);
  const sep = /\}(\s*,\s*)\{/.exec(s.slice(open, close))?.[1] ?? ', ';
  const kept = items.filter(keep);
  const inner = kept.length ? `${/^\[(\s*)/.exec(s.slice(open))![1]}${kept.join(sep)}${/(\s*)$/.exec(s.slice(open + 1, close))![1]}` : ' ';
  return { text: `${s.slice(0, open + 1)}${inner}${s.slice(close)}`, kept: kept.length, of: items.length };
}

/**
 * For the repository: only the ships kept by identity, in both lists, each
 * row unchanged. Fishing vessels, pleasure craft, sailing vessels and ships
 * with no valid IMO number are left out, as the app never keeps them.
 */
export function finlandSubset(body: Uint8Array): Subset | null {
  const files = unzip(body);
  const locText = text(files['locations.json'] ?? new Uint8Array());
  const vesText = text(files['vessels.json'] ?? new Uint8Array());
  const keep = new Set(readShipsNow(locText, vesText).ships.map((s) => s.mmsi));
  const mmsiOf = (item: string) => Number(/"mmsi"\s*:\s*(\d+)/.exec(item)?.[1]);
  const v = keepItems(vesText, vesText.indexOf('['), (item) => keep.has(mmsiOf(item)));
  const featuresAt = locText.indexOf('[', locText.search(/"features"\s*:/));
  const l = keepItems(locText, featuresAt, (item) => keep.has(mmsiOf(item)));
  return {
    body: zip({ 'locations.json': new TextEncoder().encode(l.text), 'vessels.json': new TextEncoder().encode(v.text) }),
    kept: `${l.kept} of ${l.of} positions and ${v.kept} of ${v.of} ship details, each row unchanged: the ships kept by a valid IMO number. Fishing vessels, pleasure craft, sailing vessels and ships with no valid IMO number are left out, as the app never keeps them.`,
    original: `${l.of} positions (${locText.length.toLocaleString('en-GB')} bytes) and ${v.of} ship details (${vesText.length.toLocaleString('en-GB')} bytes)`,
  };
}

export const aisFinland = defineSource<ShipsNow>({
  manifest: {
    id: 'ais-finland',
    name: 'Ships now, Finnish waters',
    provider: 'Fintraffic, Digitraffic marine AIS (meri.digitraffic.fi)',
    homepage: 'https://www.digitraffic.fi/en/marine-traffic/',
    description:
      'The latest position of every ship Finland’s coastal AIS stations heard in the last 24 hours, with what each ship broadcasts about itself: name, IMO number, type and destination. The stations cover the Gulf of Finland, the Archipelago Sea, the Gulf of Bothnia and the northern Baltic; nothing beyond them is heard. Merchant and state ships with a valid IMO number are kept by that number; fishing vessels, pleasure craft, sailing vessels and ships with no valid number are counted only.',
    domains: ['geo'],
    evidenceKind: 'signals',
    milestone: 'M8',
    status: 'live',
    hosts: ['meri.digitraffic.fi'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 60, fetchEverySeconds: FINLAND_EVERY_SECONDS, staleAfterSeconds: 3 * FINLAND_EVERY_SECONDS },
    licence: {
      name: 'CC BY 4.0',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      attribution: 'Source: Fintraffic / digitraffic.fi, licence CC 4.0 BY.',
      redistribution: 'bundled',
    },
    storageClass: 'stream',
    defaults: {
      order: 'Positions in no stated order; Tesserae keeps ships by IMO number.',
      pagination: 'None: one request returns every ship heard in the last 24 hours.',
    },
    traps: [
      'Asking for a time span (from, to) returns each ship’s latest position in it, not its track: a track is made by asking again.',
      'Positions are as old as 24 hours: ships in port or out of range stay in the list with their last position. Measured at 01:50 UTC on 18 December 2026: half under 3 minutes old, one in ten over 9 hours.',
      'Times are milliseconds since 1970 (timestampExternal), when the station heard the ship; `timestamp` is only the second within the minute the ship sent.',
      'A speed of 102.3 knots means "not available", a heading of 511 likewise; both are read as no value. 102.2 knots means "102.2 or more": sent by a tanker at anchor on 18 December, it is read as no value too.',
      'Positions and details are two lists joined by MMSI; about one ship in ten heard has sent no details in the last day, and is counted, not kept.',
      'The IMO number is what the ship broadcasts: a ship can send a false one, so a match on a sanctions list holds only as far as the broadcast does.',
      'Digitraffic asks clients to send a Digitraffic-User header and to accept gzip; the header names the software, never its user.',
    ],
  },
  hostPolicies: { 'meri.digitraffic.fi': { minIntervalMs: 2_000, maxPerHour: 30 } },
  endpoints: [
    {
      name: 'now',
      description: 'Every ship heard in the last 24 hours, its latest position joined to what it broadcasts about itself.',
      url: FINLAND_LOCATIONS,
      format: 'zip',
      sample: 'now.zip',
      newestWithinSeconds: 1_800,
      async assemble(ctx) {
        const get = async (url: string) => {
          const r = await ctx.request(url, { headers: CLIENT, accept: 'application/json' });
          if (r.status !== 200) throw new Error(`${url} answered ${r.status}`);
          return r.body;
        };
        const locations = await get(FINLAND_LOCATIONS);
        const vessels = await get(FINLAND_VESSELS);
        return {
          body: zip({ 'locations.json': locations, 'vessels.json': vessels }),
          url: `${BASE}/`,
          notes: 'The position list and the ship details list as received, put in a zip container by Tesserae.',
        };
      },
      bundleSubset: (body) => finlandSubset(body),
    },
  ],
  parse(_endpoint, body) {
    const files = unzip(body);
    const loc = files['locations.json'];
    const ves = files['vessels.json'];
    if (!loc || !ves) throw new Error('The capture holds no position list or no ship details');
    const snap = readShipsNow(text(loc), text(ves));
    if (snap.counts.heard < 100) throw new Error(`only ${snap.counts.heard} ships heard: the list looks broken, not quiet`);
    const newest = snap.ships.reduce<string | null>((m, s) => (m === null || s.at > m ? s.at : m), null);
    return { records: [snap], rejected: [], dataTime: snap.updated, newest: newest ?? snap.updated };
  },
});
