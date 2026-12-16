/**
 * adsb.lol's daily flight archive, reduced by Tesserae to GNSS interference
 * per H3 cell: how many aircraft flew through each cell that day, and how
 * many of them reported a poor position accuracy there after reporting a
 * good one earlier in the day.
 *
 * A day's archive is 3 to 4 GB, so it is read as it arrives and only the
 * reduction is kept, with the size and SHA-256 of every part read, so
 * anyone can fetch the same files and check the result. The method follows
 * GPSJam's published one (one UTC day, H3 resolution 4, its banding), with
 * its choices stated where GPSJam's are unpublished; see INTERFERENCE_RULE.
 *
 * Receive-only data from volunteers' receivers: nothing here contacts an
 * aircraft or anything near one.
 */
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { latLngToCell } from 'h3-js';
import { defineSource } from '../framework/define';
import { TarReader } from '../framework/tar';
import { text } from '../formats';

/** Tesserae's rule, versioned so a stored day says which rule made it. */
export const INTERFERENCE_RULE = {
  version: 1,
  /** H3 resolution 4: cells of about 1,770 km², as GPSJam uses. */
  resolution: 4,
  /** NACp 8 or more: estimated position error under 93 m, what ADS-B mandates require. */
  goodFromNacp: 8,
  /** NACp 6 or less: estimated position error of 185 m (0.1 NM) or more. */
  poorUpToNacp: 6,
  /** Positions from the aircraft's own ADS-B transmissions. */
  positionTypes: ['adsb_icao', 'adsb_icao_nt', 'adsb_other'] as const,
} as const;

export interface InterferenceCounts {
  /** Aircraft trace files read. */
  aircraft: number;
  /** Aircraft with at least one accuracy report used. */
  aircraftUsed: number;
  positions: number;
  /** Positions that carry an accuracy report (NACp), about one in four. */
  accuracyReports: number;
  used: number;
  excluded: {
    /** Rebroadcast by ground stations from another data link (adsr_*): their accuracy is not the aircraft's own. */
    relayed: number;
    /** Radar-derived traffic information (tisb_*). */
    radar: number;
    /** Placed by multilateration between receivers. */
    multilateration: number;
    /** Any other position type. */
    other: number;
    /** On the ground, where buildings and other traffic degrade reception. */
    ground: number;
    /** A position not refreshed for 20 seconds. */
    stale: number;
    /** An accuracy report without NACp. */
    noNacp: number;
    /** A report time outside the day. */
    outsideDay: number;
  };
}

export interface InterferenceDay {
  /** YYYY-MM-DD, UTC. */
  day: string;
  /** The archive's release name, e.g. v2026.12.15-planes-readsb-prod-0. */
  release: string;
  parts: { url: string; bytes: number; sha256: string }[];
  rule: typeof INTERFERENCE_RULE;
  counts: InterferenceCounts;
  /** [H3 index, aircraft, affected], sorted by index. Only cells with at least one aircraft. */
  cells: [string, number, number][];
}

/** One aircraft's trace file, as readsb writes it. */
export interface TraceFile {
  icao: string;
  timestamp: number;
  trace: unknown[][];
}

const POSITION_TYPES = new Set<string>(INTERFERENCE_RULE.positionTypes);

/**
 * Reduces one UTC day, an aircraft at a time. An aircraft is counted in a
 * cell if it made at least one usable accuracy report there, and as
 * affected there if it reported poor accuracy in that cell after it had
 * reported good accuracy somewhere earlier the same day. Requiring the
 * good report first leaves out aircraft whose equipment never reports good
 * accuracy, which would otherwise colour every cell they cross.
 */
export class DayReducer {
  readonly counts: InterferenceCounts = {
    aircraft: 0,
    aircraftUsed: 0,
    positions: 0,
    accuracyReports: 0,
    used: 0,
    excluded: { relayed: 0, radar: 0, multilateration: 0, other: 0, ground: 0, stale: 0, noNacp: 0, outsideDay: 0 },
  };
  private readonly cells = new Map<string, [number, number]>();
  private readonly from: number;
  private readonly to: number;

  constructor(readonly day: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`not a day: ${day}`);
    this.from = Date.parse(`${day}T00:00:00Z`) / 1000;
    this.to = this.from + 86_400;
  }

  add(file: TraceFile): void {
    const c = this.counts;
    const x = c.excluded;
    c.aircraft++;
    let goodSeen = false;
    const here = new Map<string, boolean>();
    for (const p of file.trace) {
      c.positions++;
      const details = p[8];
      if (!details || typeof details !== 'object') continue;
      c.accuracyReports++;
      const nacp = (details as { nac_p?: unknown }).nac_p;
      if (typeof nacp !== 'number') {
        x.noNacp++;
        continue;
      }
      const t = file.timestamp + (p[0] as number);
      if (!(t >= this.from && t < this.to)) {
        x.outsideDay++;
        continue;
      }
      const type = typeof p[9] === 'string' ? p[9] : '';
      if (!POSITION_TYPES.has(type)) {
        if (type.startsWith('adsr')) x.relayed++;
        else if (type.startsWith('tisb')) x.radar++;
        else if (type === 'mlat') x.multilateration++;
        else x.other++;
        continue;
      }
      if (p[3] === 'ground') {
        x.ground++;
        continue;
      }
      if (((p[6] as number) & 1) === 1) {
        x.stale++;
        continue;
      }
      const lat = p[1] as number;
      const lon = p[2] as number;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        x.other++;
        continue;
      }
      c.used++;
      const cell = latLngToCell(lat, lon, INTERFERENCE_RULE.resolution);
      const affected = goodSeen && nacp <= INTERFERENCE_RULE.poorUpToNacp;
      here.set(cell, (here.get(cell) ?? false) || affected);
      if (nacp >= INTERFERENCE_RULE.goodFromNacp) goodSeen = true;
    }
    if (here.size) c.aircraftUsed++;
    for (const [cell, affected] of here) {
      const v = this.cells.get(cell) ?? [0, 0];
      v[0]++;
      if (affected) v[1]++;
      this.cells.set(cell, v);
    }
  }

  result(release: string, parts: InterferenceDay['parts']): InterferenceDay {
    return {
      day: this.day,
      release,
      parts,
      rule: INTERFERENCE_RULE,
      counts: this.counts,
      cells: [...this.cells].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([cell, [n, bad]]) => [cell, n, bad]),
    };
  }
}

/** A trace file's bytes: gzip despite the .json name, though plain JSON is read too. */
export function readTrace(bytes: Uint8Array): TraceFile {
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  const j = JSON.parse(text(raw)) as Partial<TraceFile>;
  if (typeof j.icao !== 'string' || typeof j.timestamp !== 'number' || !Array.isArray(j.trace)) throw new Error('not a readsb trace file');
  return j as TraceFile;
}

const TRACE = /(^|\/)traces\/[0-9a-f]{2}\/trace_full_~?[0-9a-f]{6}\.json$/;

/** The archive's repositories are per year. */
const listOf = (year: number) => `https://raw.githubusercontent.com/adsblol/globe_history_${year}/main/PREFERRED_RELEASES.txt`;

/**
 * The newest day in the archive's own list of preferred releases (it picks
 * prod or staging for each day), with its parts in order.
 */
export function newestDay(list: string): { day: string; release: string; parts: string[] } | null {
  let best: { day: string; release: string; parts: string[] } | null = null;
  for (const line of list.split(/\r?\n/)) {
    const parts = line.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) continue;
    const m = /^https:\/\/github\.com\/adsblol\/globe_history_\d{4}\/releases\/download\/(v(\d{4})\.(\d{2})\.(\d{2})-planes-readsb-[a-z]+-\d+)\//.exec(parts[0]!);
    if (!m) continue;
    // A day held only as a multilateration-only release has no ADS-B accuracy to read.
    if (/mlatonly/.test(m[1]!)) continue;
    if (!parts.every((p) => p.startsWith(`https://github.com/adsblol/globe_history_${m[2]}/releases/download/${m[1]}/`))) continue;
    const day = `${m[2]}-${m[3]}-${m[4]}`;
    if (!best || day > best.day) best = { day, release: m[1]!, parts };
  }
  return best;
}

export const adsbHistory = defineSource<InterferenceDay>({
  manifest: {
    id: 'adsb-history',
    name: 'Aircraft navigation accuracy',
    provider: 'adsb.lol daily archive (globe_history), reduced by Tesserae',
    homepage: 'https://github.com/adsblol/globe_history_2026',
    description:
      'A whole UTC day of aircraft positions from adsb.lol’s volunteer receivers, reduced by Tesserae to H3 cells: how many aircraft flew through each, and how many reported poor position accuracy there after good accuracy earlier that day. Poor accuracy in many aircraft at once is the usual sign of GNSS jamming, but not proof of it.',
    domains: ['geo', 'space'],
    evidenceKind: 'signals',
    milestone: 'M5',
    status: 'live',
    hosts: ['raw.githubusercontent.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 3 * 86_400 },
    licence: {
      name: 'ODbL 1.0 (adsb.lol’s archive; Tesserae’s reduction is shared under the same licence)',
      url: 'https://opendatacommons.org/licenses/odbl/1-0/',
      attribution: 'Contains data from adsb.lol’s globe_history archive, made available under the Open Database License (ODbL 1.0).',
      redistribution: 'bundled',
    },
    storageClass: 'derived',
    dataTimeIsDay: true,
    defaults: {
      order: 'Cells by H3 index.',
      pagination: 'One release per UTC day, split into parts that make one tar archive. The archive lists its preferred release for each day.',
    },
    traps: [
      'A day is 3 to 4 GB (15 December 2026: two parts, 3.42 GB, 64,426 aircraft). It is read as it arrives and only the reduction is kept, so it is captured on request, not on a schedule.',
      'Trace files are gzip despite their .json names.',
      'Accuracy (NACp) is carried by about one position in four, inside a details object; positions between carry none.',
      'Positions rebroadcast by ground stations (ADS-R) and radar-derived traffic (TIS-B) carry accuracy values that are not the aircraft’s own, and positions on the ground are degraded by buildings and traffic; all are left out.',
      'Some fleets routinely report NACp 7: on 15 December 2026, counting NACp 7 as poor coloured 306 extra cells over Japan, almost all from Japanese-registered aircraft. Poor is therefore NACp 6 or less.',
      'An aircraft that never reports good accuracy would colour every cell it crosses: it counts as affected only after a good report the same day.',
      'Coverage is adsb.lol’s volunteer receivers: cells far from receivers, over oceans and in much of Africa and Asia, see few aircraft or none.',
      'Some days are held only as a multilateration-only release, with no ADS-B accuracy at all: those are skipped.',
    ],
  },
  endpoints: [
    {
      name: 'day',
      description: 'The newest day in the archive, reduced to aircraft and affected aircraft per H3 cell.',
      url: listOf(2026),
      format: 'json',
      sample: 'day.json',
      captureOnly: true,
      mayBeEmpty: false,
      newestWithinSeconds: 4 * 86_400,
      async assemble(ctx) {
        const year = ctx.now.getUTCFullYear();
        const lists: string[] = [];
        for (const y of ctx.now.getUTCMonth() === 0 ? [year, year - 1] : [year]) {
          try {
            lists.push(await ctx.fetchText(listOf(y)));
          } catch (err) {
            if (y === year && ctx.now.getUTCMonth() !== 0) throw err;
          }
        }
        const pick = newestDay(lists.join('\n'));
        if (!pick) throw new Error('The archive’s list of preferred releases names no day with ADS-B data');
        const reducer = new DayReducer(pick.day);
        let failed: Error | null = null;
        const tar = new TarReader(
          (e) => TRACE.test(e.name),
          (_e, body) => {
            try {
              reducer.add(readTrace(body));
            } catch (err) {
              failed ??= err as Error;
            }
          },
        );
        const parts: InterferenceDay['parts'] = [];
        for (const url of pick.parts) {
          const s = await ctx.streamBytes(url);
          const hash = createHash('sha256');
          let bytes = 0;
          for await (const chunk of s.body) {
            hash.update(chunk);
            bytes += chunk.length;
            tar.push(chunk);
          }
          if (s.bytes !== null && s.bytes !== bytes) throw new Error(`${url} stopped at ${bytes} of ${s.bytes} bytes`);
          parts.push({ url, bytes, sha256: hash.digest('hex') });
        }
        tar.finish();
        if (failed) throw new Error(`A trace file could not be read: ${(failed as Error).message}`);
        const day = reducer.result(pick.release, parts);
        const total = parts.reduce((n, p) => n + p.bytes, 0);
        return {
          body: new TextEncoder().encode(JSON.stringify(day)),
          contentType: 'application/json',
          url: pick.parts[0]!.replace(/[^/]+$/, ''),
          notes: `Computed by Tesserae (rule ${INTERFERENCE_RULE.version}) from ${pick.release}: ${parts.length} parts, ${(total / 1e9).toFixed(2)} GB, ${day.counts.aircraft.toLocaleString('en-GB')} aircraft. The archive itself is not stored; its parts' SHA-256 are in the file.`,
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const d = JSON.parse(text(body)) as InterferenceDay;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day ?? '')) throw new Error('no day in the reduction');
    if (d.rule?.version !== INTERFERENCE_RULE.version) throw new Error(`made by rule ${String(d.rule?.version)}, this reader is rule ${INTERFERENCE_RULE.version}`);
    if (!Array.isArray(d.cells) || !Array.isArray(d.parts) || !d.parts.length) throw new Error('not a reduction of the archive');
    for (const c of d.cells) {
      if (!Array.isArray(c) || typeof c[0] !== 'string' || !Number.isInteger(c[1]) || !Number.isInteger(c[2]) || c[1] < 1 || c[2] < 0 || c[2] > c[1]) {
        throw new Error(`a cell does not add up: ${JSON.stringify(c)}`);
      }
    }
    // A day that reduces to a few hundred cells is a broken or partial archive, not a quiet day.
    if (d.cells.length < 5_000) throw new Error(`only ${d.cells.length} cells: the archive looks partial`);
    const t = `${d.day}T00:00:00.000Z`;
    return { records: [d], rejected: [], dataTime: t, newest: t };
  },
});
