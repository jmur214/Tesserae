/**
 * The FAA's temporary flight restrictions (TFRs): US airspace closed or
 * restricted for space launches and re-entries, VIP movements, security,
 * disasters and special events. Read from the three services the FAA's own
 * TFR pages use: the list, the map service's shapes, and one XML file per
 * restriction with its times, altitudes and NOTAM text.
 */
import { XMLParser } from 'fast-xml-parser';
import { latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId, note } from '../framework/normalise';
import type { EventRecord } from '../framework/types';
import { collect, json, str, text, toIso, unzip, zip } from '../formats';
import { inSentence } from './nav-warnings';

const BASE = 'https://tfr.faa.gov';
const LIST = `${BASE}/tfrapi/exportTfrList`;
const SHAPES = `${BASE}/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&maxFeatures=1000&outputFormat=application/json&srsname=EPSG:4326`;

/** One shape from the FAA's map service. Rings are [lon, lat], as GeoJSON writes them. */
export interface TfrShape {
  /** "6/3494": the NOTAM number. */
  notamId: string;
  title: string;
  /** The FAA's own type: SECURITY, SPACE OPERATIONS, VIP, HAZARDS, SPECIAL… */
  type: string;
  modified: string | null;
  state: string | null;
  facility: string | null;
  /** Polygons, each a list of rings. */
  polygons: [number, number][][][];
}

export interface TfrArea {
  name: string | null;
  floor: string | null;
  ceiling: string | null;
}

export interface TfrNotam {
  notamId: string;
  type: string;
  /** The list's description: the place and dates, in local time. */
  title: string;
  facility: string | null;
  state: string | null;
  /** The regulation it is issued under (14 CFR 91.143 for space operations). */
  cfr: string | null;
  /** The FAA's own short name for it, when given ("SpaceX FCS X4151"). */
  name: string | null;
  city: string | null;
  issued: string | null;
  /** In force from, UTC; null when the NOTAM gives no start (in force on issue). */
  effective: string | null;
  /** In force until, UTC; null when it stands until further notice. */
  expires: string | null;
  /** The local zone the NOTAM text also quotes times in. */
  localZone: string | null;
  areas: TfrArea[];
  /** The NOTAM text as the FAA publishes it. */
  text: string | null;
  /** A rough position from the XML's own points, for search and listing. */
  centre: { lat: number; lon: number } | null;
  /** False when the detail file could not be obtained: only the list's entry is known. */
  detail: boolean;
}

export const TFR_TYPE_LABEL: Record<string, string> = {
  'SPACE OPERATIONS': 'Space operations',
  SECURITY: 'Security',
  VIP: 'VIP movement',
  HAZARDS: 'Hazard',
  SPECIAL: 'Special',
};

export const tfrEventId = (notamId: string) => eventId('faa-tfr', notamId.replace('/', '-'));
export const tfrPage = (notamId: string) => `${BASE}/tfr3/?page=detail_${notamId.replace('/', '_')}`;

/* ------------------------------------------------------------------ */

const ARRAYS = new Set(['Group', 'Add', 'Not', 'TFRAreaGroup', 'Avx', 'txtInstr', 'abdMergedArea', 'aseShapes', 'Abd']);
const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true, isArray: (name) => ARRAYS.has(name) });

type Node = Record<string, unknown>;
const arr = (v: unknown): Node[] => (Array.isArray(v) ? (v as Node[]) : v && typeof v === 'object' ? [v as Node] : []);
const obj = (v: unknown): Node => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Node) : {});

/** "28.85444444N" or "080.70527778W" to signed degrees. */
function coord(v: unknown): number | null {
  const m = /^(\d+(?:\.\d+)?)([NSEW])$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'S' || m[2] === 'W' ? -n : n;
}

/** "Surface", "FL180", "3,000 ft above sea level". */
function level(code: unknown, val: unknown, uom: unknown): string | null {
  const v = Number(val);
  if (val === undefined || val === null || val === '' || !Number.isFinite(v)) return null;
  if (uom === 'FL') return `FL${String(v).padStart(3, '0')}`;
  if (code === 'HEI' && v === 0) return 'the surface';
  const ft = `${v.toLocaleString('en-GB')} ft`;
  return code === 'HEI' ? `${ft} above ground` : code === 'ALT' ? `${ft} above sea level` : ft;
}

/** "CDT", "Guam", "UTC". */
const zoneOf = (v: unknown) => str(v);

export function parseDetail(body: Uint8Array): Omit<TfrNotam, 'type' | 'title' | 'facility' | 'state' | 'detail'> & { facility: string | null; state: string | null } {
  const doc = obj(parser.parse(text(body)));
  const root = obj(doc['XNOTAM-Update']);
  const not = arr(arr(arr(root.Group)[0]?.Add)[0]?.Not)[0];
  if (!not) throw new Error('No NOTAM in the detail file');
  const uid = obj(not.NotUid);
  const year = String(uid.dateIndexYear ?? '');
  const seq = String(uid.noSeqNo ?? '');
  if (!/^\d{4}$/.test(year) || !/^\d+$/.test(seq)) throw new Error('No NOTAM number in the detail file');
  const tfr = obj(not.TfrNot);
  const groups = arr(tfr.TFRAreaGroup);
  const areas = groups.map((g): TfrArea => {
    const a = obj(g.aseTFRArea);
    return {
      name: str(a.txtName),
      floor: level(a.codeDistVerLower, a.valDistVerLower, a.uomDistVerLower),
      ceiling: level(a.codeDistVerUpper, a.valDistVerUpper, a.uomDistVerUpper),
    };
  });
  const pts = groups
    .flatMap((g) => arr(g.abdMergedArea).flatMap((m) => arr(m.Avx)))
    .map((v) => [coord(v.geoLat), coord(v.geoLong)] as const)
    .filter((p): p is readonly [number, number] => p[0] !== null && p[1] !== null);
  const centre = pts.length ? { lat: Math.round((pts.reduce((n, p) => n + p[0], 0) / pts.length) * 1e4) / 1e4, lon: Math.round((pts.reduce((n, p) => n + p[1], 0) / pts.length) * 1e4) / 1e4 } : null;
  const loc = obj(not.AffLocGroup);
  return {
    notamId: `${year.slice(-1)}/${seq.padStart(4, '0')}`,
    facility: str(not.codeFacility),
    state: str(loc.txtNameUSState),
    cfr: str(tfr.codeType),
    name: str(uid.txtLocalName),
    city: str(loc.txtNameCity),
    // The XML's times are UTC whatever codeTimeZone says: it names the local zone the text also quotes.
    issued: toIso(uid.dateIssued),
    effective: toIso(not.dateEffective),
    expires: toIso(not.dateExpire),
    localZone: zoneOf(not.codeTimeZone),
    areas,
    text: str(not.txtDescrTraditional),
    centre,
  };
}

interface ListItem {
  notam_id?: unknown;
  type?: unknown;
  description?: unknown;
  facility?: unknown;
  state?: unknown;
}

const fileOf = (notamId: string) => `detail_${notamId.replace('/', '_')}.xml`;
const validId = (v: unknown): v is string => typeof v === 'string' && /^\d\/\d{1,5}$/.test(v);

/** "YYYYMMDDHHmm" to ISO. */
function compact(v: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(v ?? ''));
  return m ? toIso(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z`) : null;
}

/* ------------------------------------------------------------------ */

export const faaTfr = defineSource<TfrShape | TfrNotam>({
  manifest: {
    id: 'faa-tfr',
    name: 'Temporary flight restrictions',
    provider: 'US Federal Aviation Administration',
    homepage: 'https://tfr.faa.gov/',
    description:
      'US airspace closed or restricted by NOTAM: for space launches and re-entries, VIP movements, security, disasters and special events, with each restriction’s area, times, altitudes and text.',
    domains: ['geo', 'space'],
    evidenceKind: 'published',
    milestone: 'M5',
    status: 'live',
    hosts: ['tfr.faa.gov'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 900, fetchEverySeconds: 900, staleAfterSeconds: 2 * 86_400 },
    licence: {
      name: 'US Government work (public domain)',
      url: 'https://www.usa.gov/government-copyright',
      attribution: 'Temporary flight restrictions: US Federal Aviation Administration.',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: { order: 'List: newest NOTAM first. Map service: unordered.', pagination: 'None. The map service is asked for up to 1,000 shapes.' },
    traps: [
      'Undocumented: the list, the map service and the per-restriction XML are the services the FAA’s own TFR pages use, and may change without notice.',
      'The list carries no shapes. Shapes come from the map service, and some restrictions have none: in the first capture 16 of 64, almost all nationwide notices with no area.',
      'The XML’s start and end times are UTC whatever its time-zone field says: that field names the local zone the NOTAM text also quotes.',
      'The XML file’s “created” attribute has no zone and runs six hours behind the issue time (it is US Central time). It is not used.',
      'Some restrictions stand for years (one from 2016). No end time means until further notice, not expired.',
      'Only US airspace: other countries publish their own NOTAMs, and no free worldwide source was found.',
    ],
  },
  endpoints: [
    {
      name: 'shapes',
      description: 'The area of every restriction that has one, from the FAA’s map service.',
      url: SHAPES,
      format: 'json',
      sample: 'shapes.json',
      minRecords: 10,
      pageLimit: 1000,
      newestWithinSeconds: 14 * 86_400,
    },
    {
      name: 'notams',
      description: 'The restriction list and each restriction’s XML: times, altitudes and NOTAM text.',
      url: LIST,
      format: 'zip',
      sample: 'notams.zip',
      minRecords: 10,
      fetchEverySeconds: 3_600,
      newestWithinSeconds: 14 * 86_400,
      mayContainFuture: true,
      async assemble(ctx) {
        const listBytes = await ctx.fetchBytes(LIST);
        const ids = json<ListItem[]>(listBytes)
          .map((x) => x.notam_id)
          .filter(validId);
        const files: Record<string, Uint8Array> = { 'list.json': listBytes };
        const missing: string[] = [];
        for (const id of ids) {
          try {
            files[fileOf(id)] = await ctx.fetchBytes(`${BASE}/download/${fileOf(id)}`);
          } catch {
            missing.push(id);
          }
        }
        return {
          body: zip(files),
          url: `${BASE}/`,
          notes: `The restriction list and the detail file for each of its ${ids.length} restrictions, each byte-exact; the zip container is ours.${missing.length ? ` ${missing.length} detail files could not be fetched (${missing.slice(0, 5).join(', ')}).` : ''}`,
        };
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'shapes') {
      const fc = json<{ timeStamp?: string; features?: { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } | null }[] }>(body);
      const { records, rejected } = collect(fc.features ?? [], (f): TfrShape | null => {
        const p = f.properties ?? {};
        const notamId = String(p.NOTAM_KEY ?? '').split('-')[0];
        const g = f.geometry;
        if (!validId(notamId) || !g) return null;
        const polygons = g.type === 'Polygon' ? [g.coordinates as [number, number][][]] : g.type === 'MultiPolygon' ? (g.coordinates as [number, number][][][]) : null;
        if (!polygons?.length || !polygons.every((poly) => poly.every((ring) => ring.length >= 4 && ring.every((c) => Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90)))) return null;
        return {
          notamId,
          title: String(p.TITLE ?? '').trim(),
          type: String(p.LEGAL ?? '').trim(),
          modified: compact(p.LAST_MODIFICATION_DATETIME),
          state: str(p.STATE),
          facility: str(p.CNS_LOCATION_ID),
          polygons,
        };
      });
      const newest = latest(records.map((r) => r.modified).filter((x): x is string => !!x));
      return { records, rejected, dataTime: toIso(fc.timeStamp) ?? newest, newest };
    }
    const files = unzip(body);
    const listBytes = files['list.json'];
    if (!listBytes) throw new Error('The archive holds no list.json');
    const { records, rejected } = collect(json<ListItem[]>(listBytes), (x): TfrNotam | null => {
      if (!validId(x.notam_id)) return null;
      const id = x.notam_id;
      const base = {
        notamId: id,
        type: String(x.type ?? '').trim(),
        title: String(x.description ?? '')
          .replace(/\s+/g, ' ')
          .trim(),
        facility: str(x.facility),
        state: str(x.state),
      };
      const xmlBytes = files[fileOf(id)];
      if (!xmlBytes) return { ...base, cfr: null, name: null, city: null, issued: null, effective: null, expires: null, localZone: null, areas: [], text: null, centre: null, detail: false };
      const d = parseDetail(xmlBytes);
      if (d.notamId !== id) throw new Error(`Detail file for ${id} describes ${d.notamId}`);
      return { ...d, ...base, facility: base.facility ?? d.facility, detail: true };
    });
    const newest = latest(records.map((r) => r.issued).filter((x): x is string => !!x));
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(endpoint, records, ctx) {
    if (endpoint !== 'notams') return { entities: [], events: [], links: [] };
    // The list holds every restriction in force or scheduled: one it no longer lists has ended or been withdrawn.
    const lastSeen = ctx.obtainedAt.toISOString();
    return {
      entities: [],
      links: [],
      complete: true,
      events: (records as TfrNotam[]).map(
        (t): EventRecord => ({
          id: tfrEventId(t.notamId),
          type: 'airspace-restriction',
          domain: t.type === 'SPACE OPERATIONS' ? 'space' : 'geo',
          time: t.effective ?? t.issued ?? '',
          endTime: t.expires,
          title: `TFR ${t.notamId}: ${inSentence(TFR_TYPE_LABEL[t.type] ?? t.type)}, ${placeOf(t)}`,
          location: t.centre,
          entities: [],
          body: { ...t, url: tfrPage(t.notamId), lastSeen },
        }),
      ),
    };
  },
  compare(subject, before, after) {
    if (before) return [];
    const t = after as unknown as TfrNotam;
    if (t.type !== 'SPACE OPERATIONS') return [];
    return [note('added', `New FAA space-operations restriction ${t.notamId}: ${placeOf(t)}.`, 'routine')];
  },
});

/** "Cape Canaveral, FL": the place in the list's description, before its dates. */
export function placeOf(t: Pick<TfrNotam, 'title' | 'city' | 'state'>): string {
  const head = t.title.split(/,\s*(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/)[0]!.trim();
  return head || [t.city, t.state].filter(Boolean).join(', ') || 'place not stated';
}
