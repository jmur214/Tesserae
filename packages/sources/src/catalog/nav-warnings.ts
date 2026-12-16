/**
 * NGA's navigational warnings: the broadcasts in force for NAVAREA IV and XII
 * (the areas the United States coordinates) and the HYDROLANT, HYDROPAC and
 * HYDROARC series, read from NGA's daily in-force files.
 *
 * A warning is free text written for a ship's radio operator. Its areas are
 * read from the coordinates it writes ("25-58.00N 097-13.00W"), and each
 * shape keeps the exact words it was read from, so it can always be checked
 * against them. Times inside a warning usually carry no year and are shown
 * as written; only the issue time and the cancellation time are read.
 */
import { latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId, note } from '../framework/normalise';
import type { EventRecord, Endpoint, Rejected } from '../framework/types';
import { text } from '../formats';

/** A shape read from a warning's text. Points are [lat, lon] in decimal degrees, in the order written. */
export interface TextShape {
  /** The letter the warning gives this part ("A"), or null. */
  part: string | null;
  /** An area bound by the points; a track joining them; circles round each; or positions only. */
  kind: 'area' | 'track' | 'circle' | 'points';
  points: [number, number][];
  /**
   * For circles, the radius; for a corridor along a track, its half-width. In nautical miles,
   * converted when written in metres, yards or cables; the words keep the original.
   */
  radiusNm: number | null;
  /** The words this shape was read from, as the warning writes them. */
  text: string;
  /** The times this part of the warning gives, as written, or null. */
  when: string | null;
}

export type WarningCategory =
  | 'launch'
  | 'debris'
  | 'missile'
  | 'gunnery'
  | 'hazardous'
  | 'gnss'
  | 'security'
  | 'restricted'
  | 'cable'
  | 'survey'
  | 'ice'
  | 'aid'
  | 'obstruction'
  | 'service'
  | 'other';

export const WARNING_CATEGORY_LABEL: Record<WarningCategory, string> = {
  launch: 'Rocket launch',
  debris: 'Space debris',
  missile: 'Missile firing',
  gunnery: 'Gunnery',
  hazardous: 'Hazardous operations',
  gnss: 'GNSS interference',
  security: 'Security incident',
  restricted: 'Navigation prohibited',
  cable: 'Cable or pipeline work',
  survey: 'Survey',
  ice: 'Ice',
  aid: 'Aid to navigation',
  obstruction: 'Obstruction, wreck or shoal',
  service: 'Broadcast service notice',
  other: 'Other',
};

const SMALL_WORDS = new Set(['OF', 'AND', 'THE', 'DE', 'DU', 'LA']);

/** "GULF OF AMERICA" to "Gulf of America"; abbreviations such as "U.A.E." are kept. */
export function regionName(r: string): string {
  return r
    .split(' ')
    .map((w, i) => (/\./.test(w) && w.length <= 6 ? w : i > 0 && SMALL_WORDS.has(w) ? w.toLowerCase() : w.charAt(0) + w.slice(1).toLowerCase()))
    .join(' ');
}

/** A label inside a sentence: "GNSS interference" keeps its capitals, "Security incident" becomes "security incident". */
export const inSentence = (label: string): string =>
  label
    .split(' ')
    .map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase()))
    .join(' ');

export interface NavWarning {
  /** The broadcast series: NAVAREA IV, NAVAREA XII, HYDROLANT, HYDROPAC or HYDROARC. */
  series: string;
  /** "HYDROPAC 3711/26": the series, number and two-digit year, as NGA writes it. */
  id: string;
  /** When it was issued, from its date-time group; null for the older messages that carry none. */
  issued: string | null;
  /** The sea areas and places it names, in order ("NORTH PACIFIC", "MIDWAY ISLANDS"). */
  regions: string[];
  category: WarningCategory;
  /** When NGA says it will cancel this warning, if stated. */
  cancelAt: string | null;
  /** Other warnings this one cancels. */
  cancels: string[];
  shapes: TextShape[];
  /** Coordinates written in the warning that no shape holds. */
  unplaced: number;
  /** The warning as broadcast, without its date-time group. */
  text: string;
  /** The in-force file's own time. */
  inForceAsOf: string;
}

/* ------------------------------------------------------------------ */
/* Reading the text                                                    */
/* ------------------------------------------------------------------ */

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const SERIES = String.raw`NAVAREA (?:IV|XII)|HYDROLANT|HYDROPAC|HYDROARC`;
const DTG_LINE = /^(\d{2})(\d{2})(\d{2})Z ([A-Z]{3}) (\d{2})\s*$/;
const ID_LINE = new RegExp(String.raw`^(${SERIES}) (\d{1,4})\/(\d{2})(?:\(([A-Z0-9]+)\))?\.?\s*$`);
const HEADER = new RegExp(String.raw`^\s*(${SERIES}) IN FORCE AS OF (\d{2})(\d{2})(\d{2})Z ([A-Z]{3})`, 'm');

/**
 * A latitude and longitude as NGA writes them: degrees and minutes
 * ("25-58.00N 097-13.00W", "50-25N 056-25W") or degrees, minutes and seconds
 * ("20-03-44N 072-58-02W").
 */
const COORD = /(\d{1,2})-(\d{1,2}(?:\.\d+)?)(?:-(\d{1,2}(?:\.\d+)?))?([NS])[\s,]+(\d{1,3})-(\d{1,2}(?:\.\d+)?)(?:-(\d{1,2}(?:\.\d+)?))?([EW])/g;

function degrees(d: string, m: string, s: string | undefined, hemi: string, max: number): number | null {
  const deg = Number(d);
  const min = Number(m);
  const sec = s ? Number(s) : 0;
  if (!(deg <= max && min < 60 && sec < 60)) return null;
  const v = deg + min / 60 + sec / 3600;
  if (v > max) return null;
  return Math.round((hemi === 'S' || hemi === 'W' ? -v : v) * 1e6) / 1e6;
}

/** Every coordinate pair written in the text, in order, as [lat, lon]. */
export function coordinates(s: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of s.matchAll(COORD)) {
    const lat = degrees(m[1]!, m[2]!, m[3], m[4]!, 90);
    const lon = degrees(m[5]!, m[6]!, m[7], m[8]!, 180);
    if (lat !== null && lon !== null) out.push([lat, lon]);
  }
  return out;
}

const WORD_NUMBERS: Record<string, number> = {
  ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10,
  ELEVEN: 11, TWELVE: 12, FIFTEEN: 15, TWENTY: 20, 'TWENTY-FIVE': 25, THIRTY: 30, FIFTY: 50,
  HALF: 0.5, 'ONE HALF': 0.5, 'ONE-HALF': 0.5,
};

const CIRCLE = /\bWITHIN\s+([\d.]+|[A-Z-]+(?: HALF)?)\s+(NAUTICAL\s+MILES?|MILES?|NM|METERS|METRES|YARDS|CABLES?)\s+(?:RADIUS\s+)?OF\b/;

/** Nautical miles per unit. A warning's "mile" is a nautical mile. */
const PER_UNIT: [RegExp, number][] = [
  [/^(?:NAUTICAL|MILE|NM)/, 1],
  [/^MET/, 1 / 1852],
  [/^YARD/, 0.9144 / 1852],
  [/^CABLE/, 0.1],
];

/** A circle's radius in nautical miles, from "WITHIN THREE MILES OF" or "WITHIN 600 METERS OF". */
function radiusOf(s: string): number | null {
  const m = CIRCLE.exec(s);
  if (!m) return null;
  const n = /^[\d.]+$/.test(m[1]!) ? Number(m[1]) : WORD_NUMBERS[m[1]!];
  const per = PER_UNIT.find(([re]) => re.test(m[2]!))?.[1];
  if (!n || !per || !Number.isFinite(n)) return null;
  const nm = Math.round(n * per * 1000) / 1000;
  return nm > 0 && nm <= 500 ? nm : null;
}

const CORRIDOR = /\bWITHIN\b[^.]*?\bOF\s+(?:A\s+|THE\s+)?(?:TRACK\s?LINES?|LINE)\b/;

/** What a passage says its coordinates describe, or null when it does not say. */
function kindOf(s: string): TextShape['kind'] | null {
  // "WITHIN FIVE MILES OF TRACKLINE JOINING": a corridor along the line, not circles round its points.
  if (radiusOf(s) !== null) return CORRIDOR.test(s) ? 'track' : 'circle';
  if (/\bBOUND(?:ED)?\s+BY\b/.test(s)) return 'area';
  if (/\bTRACK\s?LINES?\b|\bJOINING\b/.test(s)) return 'track';
  return null;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The times a passage gives, as written: from the first time it states to where its place begins. */
export function whenOf(s: string): string | null {
  const t = oneLine(s);
  const start = t.search(/\b\d{4}(?:\d{2})?Z\b|\bSUNRISE\b|\bIN PROGRESS\b|\bUNTIL FURTHER NOTICE\b|\bINTERMITTENT\b|\bPERIODICALLY\b|\bCONTINUOUS(?:LY)?\b/);
  if (start < 0) return null;
  const rest = t.slice(start);
  const end = rest.search(/\bIN AREAS?\b|\bALONG\b|\bWITHIN\b|\bBOUND\b|\bVICINITY\b|\d{1,2}-\d{1,2}(?:\.\d+)?[NS]/);
  const w = (end > 0 ? rest.slice(0, end) : rest).replace(/[\s,.:;]+$/, '').trim();
  return w || null;
}

/** Remove the indent the lines share, keep their breaks. */
function dedent(lines: string[]): string {
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => /^ */.exec(l)![0].length));
  return lines
    .map((l) => l.slice(Number.isFinite(ind) ? ind : 0).trimEnd())
    .join('\n')
    .trim();
}

/** Split lines at those a pattern starts, keeping any lines before the first as the lead. */
function splitAt(lines: string[], start: RegExp): { lead: string[]; parts: { label: string; lines: string[] }[] } {
  const lead: string[] = [];
  const parts: { label: string; lines: string[] }[] = [];
  for (const l of lines) {
    const m = start.exec(l);
    if (m) parts.push({ label: m[1]!, lines: [l] });
    else if (parts.length) parts[parts.length - 1]!.lines.push(l);
    else lead.push(l);
  }
  return { lead, parts };
}

/**
 * The shapes a warning's body describes. Each numbered paragraph is read on
 * its own; within it, each lettered part with coordinates is one shape (or
 * one circle per position), of the kind its own words or the paragraph's
 * lead say. Where nothing says what the positions are, they are kept as
 * positions only, never guessed into an area.
 */
export function readShapes(body: string): { shapes: TextShape[]; unplaced: number } {
  const lines = body.split('\n');
  const paras = splitAt(lines, /^\s*(\d{1,2})\.\s/);
  const paragraphs = [paras.lead, ...paras.parts.map((p) => p.lines)].filter((p) => p.some((l) => l.trim()));
  const shapes: TextShape[] = [];
  let written = 0;
  let used = 0;
  for (const para of paragraphs) {
    const coords = coordinates(para.join('\n'));
    written += coords.length;
    if (!coords.length) continue;
    // Lettered parts start a line: "A. 25-58.00N …" or "   B. 2336Z TO …". "U.S." and "U.A.E." are not letters.
    const { lead, parts } = splitAt(para, /^\s*(?:\d{1,2}\.\s+)?([A-Z])\.\s/);
    const leadText = lead.join('\n');
    const pieces = parts.some((p) => coordinates(p.lines.join('\n')).length) ? parts : [{ label: null as string | null, lines: para }];
    for (const piece of pieces) {
      const own = piece.lines.join('\n');
      const pts = coordinates(own);
      if (!pts.length) continue;
      used += pts.length;
      const lettered = piece.label !== null;
      const kind = kindOf(own) ?? (lettered ? kindOf(leadText) : null) ?? 'points';
      const source = lettered ? `${dedent(lead)}\n${dedent(piece.lines)}`.trim() : dedent(piece.lines);
      const when = whenOf(own) ?? (lettered ? whenOf(leadText) : null);
      if (kind === 'circle') {
        const r = radiusOf(own) ?? radiusOf(leadText);
        for (const p of pts) shapes.push({ part: piece.label, kind, points: [p], radiusNm: r, text: source, when });
        continue;
      }
      // A ring written closed ends where it starts: the repeat is dropped.
      const closed = pts.length > 3 && pts[0]![0] === pts.at(-1)![0] && pts[0]![1] === pts.at(-1)![1];
      const ring = kind === 'area' && closed ? pts.slice(0, -1) : pts;
      const enough = kind === 'area' ? ring.length >= 3 : kind === 'track' ? ring.length >= 2 : true;
      // A track's radius is the corridor's half-width, where the warning gives one.
      const halfWidth = kind === 'track' ? (radiusOf(own) ?? (lettered ? radiusOf(leadText) : null)) : null;
      shapes.push({ part: piece.label, kind: enough ? kind : 'points', points: ring, radiusNm: enough ? halfWidth : null, text: source, when });
    }
  }
  return { shapes, unplaced: written - used };
}

const CATEGORIES: [RegExp, WarningCategory][] = [
  [/\bSPACE DEBRIS\b/, 'debris'],
  [/\bROCKET LAUNCH/, 'launch'],
  [/\bMISSILE/, 'missile'],
  [/\bGUNNERY\b|\bLIVE FIRING\b|\bFIRING (?:EXERCISES?|PRACTICE)\b/, 'gunnery'],
  [/\b(?:GNSS|GPS)\b[\s\S]*\bINTERFERENCE\b|\bJAMMING\b|\bSPOOFING\b/, 'gnss'],
  [/\bMINES?\b|\bATTACKS?\b|\bSECURITY INCIDENT\b|\bPIRACY\b|\bARMED ROBBERY\b|\bHOSTILE\b/, 'security'],
  [/\b(?:NAVIGATION|ENTRY|TRANSIT|ANCHORING) (?:IS )?(?:PROHIBITED|RESTRICTED|FORBIDDEN)\b|\bEXCLUSION ZONE\b/, 'restricted'],
  [/\bHAZARDOUS OPERATIONS\b|\b(?:MILITARY|NAVAL) EXERCISES?\b|\bSUBMARINE OPERATIONS\b|\bUNDERWATER OPERATIONS\b/, 'hazardous'],
  [/\bCABLE\b|\bPIPELINE\b/, 'cable'],
  [/\bSURVEY\b|\bSEISMIC\b/, 'survey'],
  [/\bICEBERGS?\b|\bSEA ICE\b|\bICE (?:LIMIT|EDGE)\b/, 'ice'],
  [/\bOFF AIR\b|\bUNRELIABLE\b|\bNAVTEX\b|\bBROADCAST SERVICES?\b|\bVOBRA\b|\bWARNINGS IN FORCE\b|\bINFORCE NAVIGATIONAL WARNINGS\b|\bDISSEMINATION ADVISORY\b/, 'service'],
  [/\bUNLIT\b|\bLIGHT\b|\bBUOY\b|\bBEACON\b|\bRACON\b|\bOFF STATION\b|\bINOPERATIVE\b/, 'aid'],
  [/\bWRECK\b|\bDERELICT\b|\bADRIFT\b|\bDRIF[A-Z]*\b|\bAGROUND\b|\bSUNK(?:EN)?\b|\bSANK\b|\bDISABLED\b|\bOBSTRUCTION\b|\bMOORINGS?\b|\bFOUL GROUND\b|\bDEPTHS? (?:REPORTED|LESS THAN)\b|\bSHOAL/, 'obstruction'],
];

/** What a warning is about, from its own words; cancellation lines are left out so they do not decide it. */
export function categoryOf(body: string): WarningCategory {
  const words = body
    .split('\n')
    .filter((l) => !/^\s*(?:\d{1,2}\.\s+)?CANCEL\b/.test(l))
    .join('\n');
  return CATEGORIES.find(([re]) => re.test(words))?.[1] ?? 'other';
}

/** "122207Z DEC 26" to ISO. */
function dtg(day: string, hh: string, mm: string, mon: string, yy: string): string | null {
  const m = MONTHS.indexOf(mon);
  if (m < 0) return null;
  const t = Date.UTC(2000 + Number(yy), m, Number(day), Number(hh), Number(mm));
  const d = new Date(t);
  return d.getUTCDate() === Number(day) && Number(hh) < 24 && Number(mm) < 60 ? d.toISOString() : null;
}

/**
 * A day-time-month with no year ("151445Z DEC"), placed in the year that
 * puts it nearest to, and not after, a reference time (plus a day's grace).
 */
function dtgNear(day: string, hh: string, mm: string, mon: string, ref: Date): string | null {
  const y = ref.getUTCFullYear() % 100;
  const options = [y, y - 1].map((yy) => dtg(day, hh, mm, mon, String((yy + 100) % 100).padStart(2, '0'))).filter((x): x is string => !!x);
  return options.find((x) => Date.parse(x) <= ref.getTime() + 86_400_000) ?? options[0] ?? null;
}

function cancelAtOf(body: string, issued: string | null): string | null {
  const m = /CANCEL THIS MSG (\d{2})(\d{2})(\d{2})Z ([A-Z]{3})(?: (\d{2}))?/.exec(body);
  if (!m) return null;
  if (m[5]) return dtg(m[1]!, m[2]!, m[3]!, m[4]!, m[5]);
  if (!issued) return null;
  // No year: the first such time after the warning was issued.
  const y = new Date(issued).getUTCFullYear() % 100;
  return [y, y + 1].map((yy) => dtg(m[1]!, m[2]!, m[3]!, m[4]!, String(yy % 100).padStart(2, '0'))).find((x) => x && x >= issued) ?? null;
}

/** Parse one in-force file. */
export function parseInForce(file: string, ref: Date): { records: NavWarning[]; rejected: Rejected[]; asOf: string | null } {
  const t = file.replace(/\r/g, '');
  const h = HEADER.exec(t);
  const asOf = h ? dtgNear(h[2]!, h[3]!, h[4]!, h[5]!, ref) : null;
  const lines = t.split('\n');
  // A message starts at its date-time group, or at "MSGID/" for the older ones that carry none.
  const starts: number[] = [];
  lines.forEach((l, i) => {
    if (DTG_LINE.test(l) || /^MSGID\//.test(l)) starts.push(i);
  });
  const records: NavWarning[] = [];
  const rejected: Rejected[] = [];
  starts.forEach((s, n) => {
    const chunk = lines.slice(s, starts[n + 1] ?? lines.length);
    while (chunk.length && !chunk.at(-1)!.trim()) chunk.pop();
    const d = DTG_LINE.exec(chunk[0]!);
    const issued = d ? dtg(d[1]!, d[2]!, d[3]!, d[4]!, d[5]!) : null;
    let i = 1;
    while (i < chunk.length && (/^(?:MSGID|RMKS)\//.test(chunk[i]!) || !chunk[i]!.trim())) i++;
    const id = ID_LINE.exec((chunk[i] ?? '').trim());
    if (!id || !asOf) {
      rejected.push({ index: n, reason: !asOf ? 'The file states no in-force time' : `No warning number on "${(chunk[i] ?? '').trim().slice(0, 60)}"` });
      return;
    }
    const regions: string[] = [];
    let j = i + 1;
    for (; j < chunk.length; j++) {
      const l = chunk[j]!.trim();
      if (/^(?:CHART|DNC)\s[\d\s,]+\.?$/.test(l)) continue;
      // "U.A.E." keeps its last stop; "NORTH PACIFIC." loses it.
      if (/^[A-Z][A-Z .,'()/&-]*\.$/.test(l) && !/\d/.test(l) && l.length <= 48) regions.push(/(?:^|\.)[A-Z]\.$/.test(l) ? l : l.replace(/\.$/, ''));
      else break;
    }
    const body = chunk.slice(j).join('\n');
    const { shapes, unplaced } = readShapes(body);
    records.push({
      series: id[1]!,
      id: `${id[1]} ${Number(id[2])}/${id[3]}`,
      issued,
      regions,
      category: categoryOf(body),
      cancelAt: cancelAtOf(body, issued),
      cancels: [...body.matchAll(new RegExp(String.raw`CANCEL (${SERIES}) (\d{1,4})\/(\d{2})`, 'g'))].map((m) => `${m[1]} ${Number(m[2])}/${m[3]}`),
      shapes,
      unplaced,
      text: chunk
        .slice(d ? 1 : 0)
        .join('\n')
        .trim(),
      inForceAsOf: asOf,
    });
  });
  return { records, rejected, asOf };
}

/* ------------------------------------------------------------------ */
/* Source                                                              */
/* ------------------------------------------------------------------ */

const BASE = 'https://msi.nga.mil/apology_objects';

const FILES: { name: string; series: string; file: string; minRecords: number }[] = [
  { name: 'navarea-iv', series: 'NAVAREA IV', file: 'DailyMemIV.txt', minRecords: 20 },
  { name: 'navarea-xii', series: 'NAVAREA XII', file: 'DailyMemXII.txt', minRecords: 5 },
  { name: 'hydrolant', series: 'HYDROLANT', file: 'DailyMemLAN.txt', minRecords: 20 },
  { name: 'hydropac', series: 'HYDROPAC', file: 'DailyMemPAC.txt', minRecords: 20 },
  { name: 'hydroarc', series: 'HYDROARC', file: 'DailyMemARC.txt', minRecords: 5 },
];

/** Warnings drawn on the map: hazards to shipping from launches, firing, operations and attacks. */
export const LAUNCH_CATEGORIES: ReadonlySet<WarningCategory> = new Set(['launch', 'debris']);
export const SEA_HAZARD_CATEGORIES: ReadonlySet<WarningCategory> = new Set(['missile', 'gunnery', 'hazardous', 'gnss', 'security', 'restricted']);

export const navWarningId = (id: string) => eventId('nga-warnings', id.replace(/[ /]/g, '-'));

/** A rough position for the warning, for search and listing: the middle of its first shape. */
function centreOf(w: NavWarning): { lat: number; lon: number } | null {
  const pts = w.shapes[0]?.points;
  if (!pts?.length) return null;
  const lat = pts.reduce((n, p) => n + p[0], 0) / pts.length;
  // Longitudes are averaged across the dateline by unwrapping round the first.
  const lon0 = pts[0]![1];
  const lon = pts.reduce((n, p) => n + (p[1] - lon0 > 180 ? p[1] - 360 : p[1] - lon0 < -180 ? p[1] + 360 : p[1]), 0) / pts.length;
  return { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round((((lon + 540) % 360) - 180) * 1e4) / 1e4 };
}

export const ngaWarnings = defineSource<NavWarning>({
  manifest: {
    id: 'nga-warnings',
    name: 'Navigational warnings',
    provider: 'US National Geospatial-Intelligence Agency (NGA), Maritime Safety Information',
    homepage: 'https://msi.nga.mil/NavWarnings',
    description:
      'Broadcast warnings to shipping in force for NAVAREA IV and XII and the HYDROLANT, HYDROPAC and HYDROARC series: rocket-launch and space-debris hazard areas, missile and gunnery firing, military operations, attacks on shipping and reported GNSS interference, among routine notices.',
    domains: ['geo', 'space'],
    evidenceKind: 'published',
    milestone: 'M5',
    status: 'degraded',
    hosts: ['msi.nga.mil'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 3 * 86_400 },
    licence: {
      name: 'US Government work (public domain)',
      url: 'https://www.usa.gov/government-copyright',
      attribution: 'Navigational warnings: US National Geospatial-Intelligence Agency.',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: { order: 'By series, then newest first by warning number; older messages without a date-time group last.', pagination: 'None: one file per series.' },
    traps: [
      'NGA’s portal and its JSON service have been down or on and off since late October 2026. Tesserae reads the daily in-force files the maintenance page links; they may move when the portal returns.',
      'The files are a text broadcast, not data. Areas exist only as coordinates in the text: Tesserae reads them, and shows the words beside every shape so it can be checked.',
      'Coordinates come in three forms: degrees and decimal minutes (25-58.00N), whole minutes (50-25N) and degrees, minutes and seconds (20-03-44N).',
      'Radii are written as numbers or words ("WITHIN THREE MILES OF"). "12 MILE BERTH REQUESTED" is a request, not the area.',
      'Times inside a warning carry no year and come in many forms ("2345Z TO 0316Z DAILY 20 THRU 22 DEC"). They are shown as written, not converted.',
      'The file header gives a day and month only ("IN FORCE AS OF 151445Z DEC"); the year is taken from the file’s Last-Modified date.',
      'Older messages start with "MSGID/GENADMIN" and have no date-time group, so no issue time is known for them.',
      'Areas cross the 180° meridian (space-debris areas in the Pacific) and are drawn on the sphere, not on a flat map.',
    ],
  },
  endpoints: FILES.map(
    (f): Endpoint => ({
      name: f.name,
      description: `${f.series} warnings in force, from NGA’s daily file.`,
      url: `${BASE}/${f.file}`,
      format: 'text',
      sample: `${f.name}.txt`,
      minRecords: f.minRecords,
      newestWithinSeconds: 5 * 86_400,
    }),
  ),
  parse(endpoint, body, ctx) {
    const ref = ctx.lastModified ?? ctx.obtainedAt;
    const series = FILES.find((f) => f.name === endpoint)?.series;
    const { records, rejected, asOf } = parseInForce(text(body), ref);
    const mine = records.filter((r) => r.series === series);
    for (let k = 0; k < records.length; k++) if (records[k]!.series !== series) rejected.push({ index: k, reason: `${records[k]!.id} is not a ${series} warning` });
    return { records: mine, rejected, dataTime: asOf, newest: asOf ?? latest(mine.map((r) => r.issued).filter((x): x is string => !!x)) };
  },
  normalise(_endpoint, records, ctx) {
    // The file lists every warning in force: one it no longer lists has been cancelled.
    const lastSeen = ctx.dataTime ?? ctx.obtainedAt.toISOString();
    return {
      entities: [],
      links: [],
      complete: true,
      events: records.map(
        (w): EventRecord => ({
          id: navWarningId(w.id),
          type: 'nav-warning',
          domain: LAUNCH_CATEGORIES.has(w.category) ? 'space' : 'geo',
          time: w.issued ?? w.inForceAsOf,
          endTime: w.cancelAt,
          title: `${w.id}: ${inSentence(WARNING_CATEGORY_LABEL[w.category])}${w.regions.length ? `, ${w.regions.slice(0, 2).map(regionName).join(', ')}` : ''}`,
          location: centreOf(w),
          entities: [],
          body: { ...w, dated: !!w.issued, lastSeen },
        }),
      ),
    };
  },
  compare(subject, before, after) {
    if (before) return [];
    const w = after as unknown as NavWarning;
    if (!LAUNCH_CATEGORIES.has(w.category) && !SEA_HAZARD_CATEGORIES.has(w.category)) return [];
    return [note('added', `New warning ${w.id}: ${inSentence(WARNING_CATEGORY_LABEL[w.category])}${w.regions.length ? ` (${w.regions.slice(0, 2).map(regionName).join(', ')})` : ''}.`, 'routine')];
  },
});
