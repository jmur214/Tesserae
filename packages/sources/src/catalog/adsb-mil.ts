/**
 * The aircraft adsb.lol's receivers hear now that its aircraft database
 * flags as military, from its /v2/mil list: each known by its 24-bit ICAO
 * transponder address, with the registration and ICAO type designator the
 * database gives, and the callsign it broadcast, shown as broadcast and
 * never used to identify it.
 *
 * Receive-only data from volunteers' receivers: nothing here contacts an
 * aircraft or anything near one. Many military aircraft broadcast no
 * position, or nothing at all, and the database's flag is its maintainers'
 * judgement: the list is what is heard and flagged, not what flies.
 */
import { defineSource } from '../framework/define';
import { text } from '../formats';
import { MILITARY_RULE } from './adsb-history';

/** A snapshot every half hour: 48 requests a day, beside the GNSS areas' 192 at most, of the 500 the API allows. */
export const MIL_EVERY_SECONDS = 1_800;

/** A position older than this is shown as last heard, not as where the aircraft is. */
export const MIL_POSITION_FRESH_SECONDS = 60;

export interface MilNow {
  /** The 24-bit ICAO address, six hex digits. */
  hex: string;
  reg: string | null;
  type: string | null;
  desc: string | null;
  /** As broadcast, trimmed: a label, not an identity. */
  callsign: string | null;
  lat: number | null;
  lon: number | null;
  /** Seconds between the last position heard and the snapshot. */
  positionAge: number | null;
  /** Barometric altitude in feet, or on the ground. */
  alt: number | 'ground' | null;
  /** Ground speed in knots, track in degrees. */
  gs: number | null;
  track: number | null;
  /** How the position was obtained: adsb_icao (its own broadcast), mlat (multilateration between receivers), tisb_* (radar), adsr_* (relayed). */
  source: string;
  squawk: string | null;
}

export interface MilSnapshot {
  /** The API's own time for the list. */
  now: string;
  counts: {
    /** Rows in the list. */
    listed: number;
    /** Flagged also as not to be tracked (LADD or PIA) by their owners: left out. */
    privacy: number;
    /** Rows with no position in the last half hour, kept: heard but not placed. */
    unplaced: number;
  };
  aircraft: MilNow[];
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The API's list, reduced to what the map shows: rows not flagged military, or flagged as not to be tracked, are left out. */
export function readMilList(body: string): MilSnapshot {
  const j = JSON.parse(body) as { now?: unknown; ac?: unknown; msg?: unknown };
  if (typeof j.now !== 'number' || !Array.isArray(j.ac)) throw new Error(`not an aircraft list: ${String(j.msg ?? body.slice(0, 80))}`);
  const out: MilNow[] = [];
  let privacy = 0;
  let unplaced = 0;
  for (const raw of j.ac as Record<string, unknown>[]) {
    const hex = typeof raw.hex === 'string' ? raw.hex.toLowerCase() : '';
    const flags = num(raw.dbFlags) ?? 0;
    // The list is of flagged aircraft; a row that is not, or has no ICAO address, does not belong in it.
    if (!/^[0-9a-f]{6}$/.test(hex) || (flags & MILITARY_RULE.militaryFlag) === 0) throw new Error(`a row that is not a flagged aircraft: ${JSON.stringify(raw).slice(0, 80)}`);
    if (flags & MILITARY_RULE.privacyFlags) {
      privacy++;
      continue;
    }
    // A position heard in the last minute is in lat/lon; an older one moves to lastPosition, used while it is no older than a snapshot's interval.
    const last = (raw.lastPosition ?? null) as Record<string, unknown> | null;
    const lastAge = last ? num(last.seen_pos) : null;
    const fromLast = num(raw.lat) === null && last !== null && lastAge !== null && lastAge <= MIL_EVERY_SECONDS;
    const lat = fromLast ? num(last.lat) : num(raw.lat);
    const lon = fromLast ? num(last.lon) : num(raw.lon);
    const placed = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
    if (!placed) unplaced++;
    out.push({
      hex,
      reg: str(raw.r),
      type: str(raw.t),
      desc: str(raw.desc),
      callsign: str(raw.flight),
      lat: placed ? lat : null,
      lon: placed ? lon : null,
      positionAge: placed ? (fromLast ? lastAge : num(raw.seen_pos)) : null,
      alt: raw.alt_baro === 'ground' ? 'ground' : num(raw.alt_baro),
      gs: num(raw.gs),
      track: num(raw.track),
      source: str(raw.type) ?? 'unknown',
      squawk: str(raw.squawk),
    });
  }
  out.sort((a, b) => (a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0));
  return { now: new Date(j.now).toISOString(), counts: { listed: (j.ac as unknown[]).length, privacy, unplaced }, aircraft: out };
}

export const adsbMil = defineSource<MilSnapshot>({
  manifest: {
    id: 'adsb-mil',
    name: 'Military aircraft now',
    provider: 'adsb.lol live API (/v2/mil)',
    homepage: 'https://api.adsb.lol/docs',
    description:
      'The aircraft adsb.lol’s volunteer receivers hear now that its aircraft database flags as military, each known by its ICAO transponder address, with the registration and type the database gives. Many military aircraft broadcast no position or switch their transponders off, so this is what is heard and flagged, not what flies.',
    domains: ['geo'],
    evidenceKind: 'signals',
    milestone: 'M8',
    status: 'live',
    hosts: ['api.adsb.lol'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 1, fetchEverySeconds: MIL_EVERY_SECONDS, staleAfterSeconds: 3 * MIL_EVERY_SECONDS },
    licence: {
      name: 'ODbL 1.0 (adsb.lol’s data)',
      url: 'https://opendatacommons.org/licenses/odbl/1-0/',
      attribution: 'Contains data from adsb.lol, made available under the Open Database License (ODbL 1.0).',
      redistribution: 'bundled',
    },
    storageClass: 'stream',
    defaults: {
      order: 'Rows in no stated order; Tesserae keeps them by address.',
      pagination: 'None: one request returns every flagged aircraft heard.',
    },
    traps: [
      'The flag is the aircraft database’s (dbFlags bit 1), kept by its maintainers from public registers and reports: some military aircraft are not flagged, and some aircraft flown for an air force by contractors are.',
      'Owners can ask not to be tracked (the FAA’s LADD and PIA programmes, dbFlags 8 and 4): any such row is left out, even when it is also flagged military.',
      'About one row in four has no position heard in the last minute, mostly transponders heard without one (type mode_s). The API moves an older position to lastPosition: Tesserae places it while it is under half an hour old and shows it as last heard; anything else is counted, not placed.',
      'Each position carries its age (seen_pos): one over a minute old is shown as last heard, not as where the aircraft is.',
      'Positions of type mlat are placed by multilateration between receivers, and tisb_* by ground radar; they are where the aircraft was, but not its own broadcast.',
      'The callsign is whatever the crew set: it is shown, never used to identify the aircraft.',
      'Without a key the API allows 500 requests a day per address, shared with the GNSS sampling: one snapshot every half hour spends 48.',
      'Coverage is adsb.lol’s volunteer receivers: dense over North America and Europe, thin or absent over much of Africa, Asia and the oceans.',
    ],
  },
  hostPolicies: { 'api.adsb.lol': { minIntervalMs: 5_000, maxPerHour: 20 } },
  endpoints: [
    {
      name: 'now',
      description: 'Every aircraft heard now that the database flags as military.',
      url: 'https://api.adsb.lol/v2/mil',
      format: 'json',
      sample: 'now.json',
      newestWithinSeconds: 600,
    },
  ],
  parse(_endpoint, body) {
    const snap = readMilList(text(body));
    if (snap.counts.listed < 20) throw new Error(`only ${snap.counts.listed} aircraft listed: the list looks broken, not quiet`);
    return { records: [snap], rejected: [], dataTime: snap.now, newest: snap.now };
  },
});
