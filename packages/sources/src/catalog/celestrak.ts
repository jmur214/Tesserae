import { alpha5ToNumber, entityId, iso, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note, within } from '../framework/normalise';
import type { HostPolicy } from '../framework/egress';
import { collect, csv, json, num, str, text, toIso, unzip, zip } from '../formats';
import type { AssembleContext, Assembled } from '../framework/types';

function jsonOrNothing(b: Uint8Array): Record<string, unknown>[] {
  try {
    const v = json<unknown>(b);
    return Array.isArray(v) ? (v as Record<string, unknown>[]) : [{}];
  } catch {
    return [{}];
  }
}

/* ------------------------------------------------------------------ */
/* Orbital elements (OMM)                                              */
/* ------------------------------------------------------------------ */

/**
 * Mean elements in the CCSDS OMM keyword set, as CelesTrak publishes them.
 * This is the canonical input to SGP4 here: since 2026-07-11 objects
 * numbered 100000 and above exist only in this form.
 */
export interface OmmRecord {
  noradId: number;
  name: string;
  intlDes: string | null;
  /** ISO 8601 to the millisecond, for data times and display. */
  epoch: string;
  /** The epoch exactly as published, microseconds and all: what propagation uses. */
  epochText: string;
  meanMotion: number;
  eccentricity: number;
  inclination: number;
  raan: number;
  argPericenter: number;
  meanAnomaly: number;
  bstar: number;
  meanMotionDot: number;
  meanMotionDdot: number;
  elementSetNo: number | null;
  revAtEpoch: number | null;
  classification: string;
  ephemerisType: number;
}

function toOmm(r: Record<string, unknown>): OmmRecord | null {
  const noradId = num(r.NORAD_CAT_ID);
  const epoch = toIso(r.EPOCH);
  const n = num(r.MEAN_MOTION);
  const e = num(r.ECCENTRICITY);
  const i = num(r.INCLINATION);
  const raan = num(r.RA_OF_ASC_NODE);
  const w = num(r.ARG_OF_PERICENTER);
  const m = num(r.MEAN_ANOMALY);
  if (noradId === null || !epoch || n === null || e === null || i === null || raan === null || w === null || m === null) {
    return null;
  }
  return {
    noradId,
    name: str(r.OBJECT_NAME) ?? String(noradId),
    intlDes: str(r.OBJECT_ID),
    epoch,
    epochText: String(r.EPOCH).trim(),
    meanMotion: n,
    eccentricity: e,
    inclination: i,
    raan,
    argPericenter: w,
    meanAnomaly: m,
    bstar: num(r.BSTAR) ?? 0,
    meanMotionDot: num(r.MEAN_MOTION_DOT) ?? 0,
    meanMotionDdot: num(r.MEAN_MOTION_DDOT) ?? 0,
    elementSetNo: num(r.ELEMENT_SET_NO),
    revAtEpoch: num(r.REV_AT_EPOCH),
    classification: str(r.CLASSIFICATION_TYPE) ?? 'U',
    ephemerisType: num(r.EPHEMERIS_TYPE) ?? 0,
  };
}

/* ------------------------------------------------------------------ */
/* Two-line elements                                                   */
/* ------------------------------------------------------------------ */

export interface TleRecord {
  noradId: number;
  name: string;
  /** Stored byte-exact. Never trimmed, never whitespace-normalised. */
  line1: string;
  line2: string;
  epoch: string;
}

/** Modulo-10 checksum over columns 1–68: digits count their value, a minus sign counts 1. */
export function tleChecksum(line: string): number {
  let sum = 0;
  for (let i = 0; i < 68; i++) {
    const c = line[i]!;
    if (c >= '0' && c <= '9') sum += c.charCodeAt(0) - 48;
    else if (c === '-') sum += 1;
  }
  return sum % 10;
}

export function validateTleLine(line: string, expectedLineNo: '1' | '2'): string | null {
  if (line.length !== 69) return `line ${expectedLineNo} is ${line.length} characters, not 69`;
  if (line[0] !== expectedLineNo || line[1] !== ' ') return `line ${expectedLineNo} does not start with "${expectedLineNo} "`;
  const want = Number(line[68]);
  if (!Number.isInteger(want) || tleChecksum(line) !== want) return `line ${expectedLineNo} fails its checksum`;
  return null;
}

/** Epoch field: two-digit year and fractional day of year (columns 19–32). */
export function tleEpoch(line1: string): string {
  const yy = Number(line1.slice(18, 20));
  const doy = Number(line1.slice(20, 32));
  const year = yy < 57 ? 2000 + yy : 1900 + yy;
  return iso(Date.UTC(year, 0, 1) + (doy - 1) * 86_400_000);
}

export function parseTle(input: string): { records: TleRecord[]; rejected: { index: number; reason: string }[] } {
  // Only line endings are normalised. Spaces inside lines are significant.
  const lines = input.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.length > 0);
  const records: TleRecord[] = [];
  const rejected: { index: number; reason: string }[] = [];
  for (let i = 0; i < lines.length; ) {
    let name = '';
    if (!lines[i]!.startsWith('1 ')) name = lines[i++]!.trimEnd();
    const l1 = lines[i] ?? '';
    const l2 = lines[i + 1] ?? '';
    i += 2;
    const err = validateTleLine(l1, '1') ?? validateTleLine(l2, '2');
    if (err) {
      rejected.push({ index: records.length + rejected.length, reason: `${name || 'unnamed'}: ${err}` });
      continue;
    }
    const noradId = alpha5ToNumber(l1.slice(2, 7));
    if (noradId === null || noradId !== alpha5ToNumber(l2.slice(2, 7))) {
      rejected.push({ index: records.length + rejected.length, reason: `${name}: catalogue numbers on the two lines differ` });
      continue;
    }
    records.push({ noradId, name: name.replace(/^0 /, ''), line1: l1, line2: l2, epoch: tleEpoch(l1) });
  }
  return { records, rejected };
}

/* ------------------------------------------------------------------ */
/* Sources                                                             */
/* ------------------------------------------------------------------ */

/**
 * CelesTrak's usage policy: one download per update (data changes a few
 * times a day), and addresses that repeat errors get firewalled. So: long
 * gaps, a small hourly cap, and a full stop after any HTTP error.
 */
const CELESTRAK_POLICY: Record<string, HostPolicy> = {
  'celestrak.org': { minIntervalMs: 10_000, maxPerHour: 20, haltOnHttpError: true },
};

const CELESTRAK_TRAPS = [
  'Five-digit catalogue numbers ran out on 2026-07-11. Objects numbered 100000 and above are absent from the two-line format: use OMM (JSON or CSV).',
  'The default format is CSV since 2026-05. Always ask for a format explicitly.',
  'One download per update is enforced; a repeat gets HTTP 403. Repeated errors get the address blocked.',
  'Epochs have microseconds and no time-zone suffix. They are UTC.',
  'Names are not unique: one debris name is shared by thousands of objects. Identify by catalogue number.',
  'A few high orbits (Chandra, XMM-Newton) have epochs set a day or more ahead. They are valid; they are not the data time.',
];

const gp = (group: string, format: 'json' | 'csv' | 'tle') =>
  `https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=${format}`;

/**
 * Single-object requests per run. CelesTrak allows 20 requests an hour from
 * one address, and the group downloads need some of those.
 */
export const CONJUNCTION_OBJECTS_MAX = 8;
const GP_BY_NUMBER = 'https://celestrak.org/NORAD/elements/gp.php';

async function conjunctionObjects(ctx: AssembleContext): Promise<Assembled> {
  const wanted = [...new Set(ctx.interest.objects ?? [])].slice(0, CONJUNCTION_OBJECTS_MAX);
  if (!wanted.length) throw new Error('No objects to fetch: the close-approach list names none that the group downloads leave out.');
  const files: Record<string, Uint8Array> = {};
  for (const id of wanted) files[`${id}.json`] = await ctx.fetchBytes(`${GP_BY_NUMBER}?CATNR=${id}&FORMAT=json`);
  return {
    body: zip(files),
    url: GP_BY_NUMBER,
    notes: `${wanted.length} objects, one request each, byte-exact; the zip container is ours. Chosen from CelesTrak's close-approach list: objects near the crewed stations first, then the radio satellites.`,
  };
}

export const celestrakGp = defineSource<OmmRecord | TleRecord>({
  manifest: {
    id: 'celestrak-gp',
    name: 'Orbital elements',
    provider: 'CelesTrak',
    homepage: 'https://celestrak.org/NORAD/documentation/gp-data-formats.php',
    description: 'Current mean orbital elements for tracked objects, from the US Space Force catalogue via CelesTrak.',
    domains: ['space'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'changed',
    hosts: ['celestrak.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 8 * 3_600, fetchEverySeconds: 4 * 3_600, staleAfterSeconds: 3 * 86_400 },
    licence: {
      name: 'No licence stated; underlying US Space Force data is cleared for redistribution with citation.',
      url: 'https://celestrak.org/NORAD/documentation/gp-data-formats.php',
      attribution: 'Orbital data from CelesTrak (celestrak.org), derived from 18th Space Defense Squadron data.',
      redistribution: 'bundled',
    },
    storageClass: 'history',
    defaults: { order: 'By catalogue number.', pagination: 'None: one file per group.' },
    traps: CELESTRAK_TRAPS,
  },
  hostPolicies: CELESTRAK_POLICY,
  endpoints: [
    { name: 'stations', description: 'Crewed stations and visiting vehicles.', url: gp('stations', 'json'), format: 'json', sample: 'stations.json', newestWithinSeconds: 7 * 86_400 },
    { name: 'amateur', description: 'Amateur-radio satellites.', url: gp('amateur', 'json'), format: 'json', sample: 'amateur.json', newestWithinSeconds: 7 * 86_400 },
    { name: 'weather', description: 'Weather satellites.', url: gp('weather', 'json'), format: 'json', sample: 'weather.json', newestWithinSeconds: 7 * 86_400 },
    { name: 'active', description: 'Every active satellite.', url: gp('active', 'csv'), format: 'csv', sample: 'active.csv', newestWithinSeconds: 7 * 86_400 },
    {
      name: 'stations-tle',
      description: 'The stations group in the two-line format, kept to show what that format now omits.',
      url: gp('stations', 'tle'),
      format: 'text',
      sample: 'stations.tle',
      captureOnly: true,
      newestWithinSeconds: 7 * 86_400,
    },
    {
      name: 'conjunction-objects',
      description: 'Objects the close-approach list puts near the crewed stations and radio satellites that no group above includes: mostly debris and rocket bodies.',
      url: GP_BY_NUMBER,
      format: 'zip',
      sample: 'conjunction-objects.zip',
      newestWithinSeconds: 7 * 86_400,
      assemble: conjunctionObjects,
    },
  ],
  parse(endpoint, body, ctx) {
    // Some high orbits (Chandra, XMM-Newton) carry epochs set days ahead.
    // Those are valid elements, but the newest epoch is not the data time.
    const notAhead = (epochs: string[]) => latest(epochs.filter((e) => Date.parse(e) <= ctx.obtainedAt.getTime()));
    if (endpoint === 'stations-tle') {
      const { records, rejected } = parseTle(text(body));
      const newest = notAhead(records.map((r) => r.epoch));
      return { records, rejected, dataTime: newest, newest };
    }
    const rows: Record<string, unknown>[] =
      endpoint === 'active'
        ? csv(body).rows
        : endpoint === 'conjunction-objects'
          ? // An object that has re-entered gets the text "No GP data found", not JSON: it counts as rejected.
            Object.entries(unzip(body)).flatMap(([name, b]) => (name.endsWith('.json') ? jsonOrNothing(b) : []))
          : json<Record<string, unknown>[]>(body);
    const { records, rejected } = collect(rows, toOmm);
    const newest = notAhead(records.map((r) => r.epoch));
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(endpoint, records) {
    // The two-line copy repeats the stations group; the JSON is the record.
    if (endpoint === 'stations-tle') return { entities: [], events: [], links: [] };
    return {
      entities: (records as OmmRecord[]).map((r) => ({
        id: entityId('sat', String(r.noradId)),
        kind: 'sat',
        label: r.name,
        labelRank: 2,
        searchTerms: r.intlDes ? [r.intlDes] : [],
        dataTime: r.epoch,
        body: { ...r },
      })),
      events: [],
      links: [],
    };
  },
});

/* ------------------------------------------------------------------ */
/* Satellite catalogue                                                 */
/* ------------------------------------------------------------------ */

export interface SatcatRecord {
  noradId: number;
  name: string;
  intlDes: string | null;
  /** PAY payload, R/B rocket body, DEB debris, UNK unknown. */
  objectType: string;
  /** + operational, - not, P partial, B backup, S spare, X extended, D decayed, ? unknown, empty: not recorded. */
  opsStatus: string | null;
  /** CelesTrak's own owner code, not an ISO country code. */
  owner: string | null;
  launchDate: string | null;
  launchSite: string | null;
  decayDate: string | null;
  periodMin: number | null;
  inclination: number | null;
  apogeeKm: number | null;
  perigeeKm: number | null;
  /** Radar cross-section, m². Empty for about half the catalogue. */
  rcs: number | null;
  orbitCenter: string | null;
  orbitType: string | null;
}

export const celestrakSatcat = defineSource<SatcatRecord>({
  manifest: {
    id: 'celestrak-satcat',
    name: 'Satellite catalogue',
    provider: 'CelesTrak',
    homepage: 'https://celestrak.org/satcat/satcat-format.php',
    description: 'Owner, type, status, launch, decay and size of every catalogued object.',
    domains: ['space'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'live',
    hosts: ['celestrak.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 12 * 3_600, fetchEverySeconds: 12 * 3_600, staleAfterSeconds: 4 * 86_400 },
    licence: {
      name: 'No licence stated; underlying US Space Force data is cleared for redistribution with citation.',
      url: 'https://celestrak.org/satcat/satcat-format.php',
      attribution: 'Satellite catalogue from CelesTrak (celestrak.org).',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'By catalogue number.', pagination: 'None: one 7 MB file.' },
    traps: [
      ...CELESTRAK_TRAPS.slice(0, 1),
      'Numbers jump from 69999 to 100000: nothing in between.',
      'The file states no time of its own; its Last-Modified header is used.',
      'Owner and launch-site codes are CelesTrak’s own tables, not ISO codes.',
    ],
  },
  hostPolicies: CELESTRAK_POLICY,
  endpoints: [
    {
      name: 'satcat',
      description: 'The whole catalogue.',
      url: 'https://celestrak.org/pub/satcat.csv',
      format: 'csv',
      sample: 'satcat.csv',
      newestWithinSeconds: 30 * 86_400,
    },
  ],
  parse(_endpoint, body, ctx) {
    const { records, rejected } = collect(csv(body).rows, (r) => {
      const noradId = num(r.NORAD_CAT_ID);
      if (noradId === null || !r.OBJECT_TYPE) return null;
      return {
        noradId,
        name: str(r.OBJECT_NAME) ?? String(noradId),
        intlDes: str(r.OBJECT_ID),
        objectType: r.OBJECT_TYPE,
        opsStatus: str(r.OPS_STATUS_CODE),
        owner: str(r.OWNER),
        launchDate: str(r.LAUNCH_DATE),
        launchSite: str(r.LAUNCH_SITE),
        decayDate: str(r.DECAY_DATE),
        periodMin: num(r.PERIOD),
        inclination: num(r.INCLINATION),
        apogeeKm: num(r.APOGEE),
        perigeeKm: num(r.PERIGEE),
        rcs: num(r.RCS),
        orbitCenter: str(r.ORBIT_CENTER),
        orbitType: str(r.ORBIT_TYPE),
      } satisfies SatcatRecord;
    });
    const newestLaunch = latest(records.map((r) => (r.launchDate ? `${r.launchDate}T00:00:00Z` : null)));
    return {
      records,
      rejected,
      dataTime: ctx.lastModified ? iso(ctx.lastModified) : newestLaunch,
      newest: newestLaunch,
    };
  },
  normalise(_endpoint, records, ctx) {
    return {
      entities: records.map((r) => ({
        id: entityId('sat', String(r.noradId)),
        kind: 'sat',
        label: r.name,
        labelRank: 3,
        searchTerms: [r.intlDes, r.owner].filter((x): x is string => !!x),
        dataTime: ctx.dataTime,
        body: { ...r },
      })),
      events: [],
      links: [],
    };
  },
  compare(_subject, before, after, ctx) {
    const a = after as unknown as SatcatRecord;
    if (!before) {
      // Only an object launched recently is a new arrival; anything else is a wider capture.
      return within(a.launchDate, ctx.obtainedAt, 60 * 86_400)
        ? [note('added', `Catalogued: ${a.name}${a.intlDes ? ` (${a.intlDes})` : ''}, launched ${a.launchDate!.slice(0, 10)}.`, 'routine')]
        : [];
    }
    const b = before as unknown as SatcatRecord;
    return !b.decayDate && a.decayDate ? [note('decayDate', `Re-entered: ${a.name} (${a.noradId}), ${a.decayDate.slice(0, 10)}.`, 'routine', null, a.decayDate)] : [];
  },
});
