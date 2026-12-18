/**
 * WSPR reports, counted. WSPR is an amateur radio mode: thousands of
 * low-power beacons send every two minutes, and receivers report what they
 * heard to WSPRnet. wspr.live keeps every report since 2008 in a public
 * database that answers SQL with no sign-in.
 *
 * Tesserae asks for counts only: for each UTC day, the reports in each
 * 10-minute slot on each band from 3.5 to 28 MHz, split by the Sun's height
 * at both ends of the path. A report names its stations by callsign, which
 * identifies a person: no callsign is ever asked for, so none is received.
 * The request is kept beside the counts, with the size and SHA-256 of what
 * came back, so anyone can ask again and check.
 */
import { createHash } from 'node:crypto';
import { defineSource } from '../framework/define';
import { text } from '../formats';

export const WSPR_DB = 'https://db1.wspr.live/';

/** The bands counted, as wspr.live numbers them (MHz, rounded down): 80, 60, 40, 30, 20, 17, 15, 12 and 10 m. */
export const WSPR_BANDS = [3, 5, 7, 10, 14, 18, 21, 24, 28] as const;
export type WsprBand = (typeof WSPR_BANDS)[number];

/** Which side of the Earth a path lies on, by the Sun's height at both ends. */
export const WSPR_SIDES = ['sunlit', 'dark', 'mixed'] as const;
export type WsprSide = (typeof WSPR_SIDES)[number];

/** Ten-minute slots in a UTC day. */
export const WSPR_SLOTS = 144;

/**
 * How a day is counted; a change makes held days unreadable rather than
 * wrong. Sunlit: the cosine of the Sun's zenith angle at least 0.2 at both
 * ends (the Sun 11.5° or more above the horizon). Dark: at most -0.1 at both
 * ends (5.7° or more below). The Sun's place is worked out from the date and
 * time: declination from the day of the year, longitude from the hour, the
 * equation of time left out (up to 4° of longitude).
 */
export const WSPR_COUNTING = { version: 1, slotMinutes: 10, sunlitCos: 0.2, darkCos: -0.1 } as const;

export interface WsprDay {
  day: string;
  counting: typeof WSPR_COUNTING;
  /** Slots held, from 00:00 UTC: 144 for a whole day; fewer for the day still being reported. */
  slots: number;
  /** Reports per slot (index 0 is 00:00 to 00:10 UTC), by side and then by band. */
  counts: Record<WsprSide, Record<string, number[]>>;
  totals: { reports: number; rows: number };
  /** The request as sent, and what came back. */
  file: { url: string; bytes: number; sha256: string };
}

const sun = (lat: string, lon: string) => `sin(radians(${lat})) * sin(dec) + cos(radians(${lat})) * cos(dec) * cos(radians(${lon} - lons))`;

/** The SQL for one UTC day: counts by slot, band and side, nothing else. */
export function wsprDayQuery(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`not a day: ${day}`);
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const c = WSPR_COUNTING;
  return [
    `SELECT intDiv(toHour(time) * 60 + toMinute(time), ${c.slotMinutes}) AS slot, band,`,
    `multiIf(least(ct, cr) >= ${c.sunlitCos}, 'sunlit', greatest(ct, cr) <= ${c.darkCos}, 'dark', 'mixed') AS side, count() AS n`,
    'FROM (SELECT time, band,',
    'radians(-23.44 * cos(2 * pi() * (toDayOfYear(time) + 10) / 365)) AS dec,',
    '-15 * (toHour(time) + toMinute(time) / 60 - 12) AS lons,',
    `${sun('tx_lat', 'tx_lon')} AS ct,`,
    `${sun('rx_lat', 'rx_lon')} AS cr`,
    `FROM wspr.rx WHERE time >= '${day} 00:00:00' AND time < '${next} 00:00:00' AND band IN (${WSPR_BANDS.join(', ')}))`,
    'GROUP BY slot, band, side ORDER BY slot, band, side FORMAT TSV',
  ].join(' ');
}

export const wsprDayUrl = (day: string) => `${WSPR_DB}?query=${encodeURIComponent(wsprDayQuery(day))}`;

const emptyCounts = (): WsprDay['counts'] => Object.fromEntries(WSPR_SIDES.map((s) => [s, Object.fromEntries(WSPR_BANDS.map((b) => [String(b), Array<number>(WSPR_SLOTS).fill(0)]))])) as WsprDay['counts'];

/** Reads wspr.live's answer (slot, band, side, count per line) into a day. Anything unexpected stops the read. */
export function reduceWsprTsv(day: string, tsv: string, slots: number, file: WsprDay['file']): WsprDay {
  const counts = emptyCounts();
  let reports = 0;
  let rows = 0;
  for (const line of tsv.split('\n')) {
    if (!line) continue;
    const f = line.split('\t');
    if (f.length !== 4) throw new Error(`wspr: a line with ${f.length} fields: ${line.slice(0, 60)}`);
    const [slot, band, side, n] = [Number(f[0]), f[1]!, f[2]!, Number(f[3])];
    if (!Number.isInteger(slot) || slot < 0 || slot >= WSPR_SLOTS) throw new Error(`wspr: slot ${f[0]}`);
    if (!(WSPR_BANDS as readonly number[]).includes(Number(band))) throw new Error(`wspr: band ${band}`);
    if (!(WSPR_SIDES as readonly string[]).includes(side)) throw new Error(`wspr: side ${side}`);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`wspr: count ${f[3]}`);
    const row = counts[side as WsprSide][band]!;
    if (row[slot]) throw new Error(`wspr: slot ${slot}, band ${band}, ${side} given twice`);
    if (slot >= slots) continue;
    row[slot] = n;
    reports += n;
    rows++;
  }
  return { day, counting: WSPR_COUNTING, slots, counts, totals: { reports, rows }, file };
}

/** Checks a held day: its shape, and that its totals add up. */
export function checkWsprDay(d: WsprDay): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day)) throw new Error(`wspr: not a day: ${d.day}`);
  if (d.counting?.version !== WSPR_COUNTING.version) throw new Error(`wspr: ${d.day} was counted another way (version ${d.counting?.version})`);
  if (!Number.isInteger(d.slots) || d.slots < 1 || d.slots > WSPR_SLOTS) throw new Error(`wspr: ${d.day} holds ${d.slots} slots`);
  let reports = 0;
  let rows = 0;
  for (const side of WSPR_SIDES) {
    for (const band of WSPR_BANDS) {
      const row = d.counts?.[side]?.[String(band)];
      if (!Array.isArray(row) || row.length !== WSPR_SLOTS) throw new Error(`wspr: ${d.day} has no row for ${side}, band ${band}`);
      row.forEach((n, i) => {
        if (!Number.isInteger(n) || n < 0) throw new Error(`wspr: ${d.day} ${side} band ${band} slot ${i}: ${n}`);
        if (n && i >= d.slots) throw new Error(`wspr: ${d.day} counts a slot it does not hold`);
        reports += n;
        if (n) rows++;
      });
    }
  }
  if (reports !== d.totals.reports || rows !== d.totals.rows) throw new Error(`wspr: ${d.day} totals do not add up`);
}

/** The end of the newest slot held, as an ISO time. */
export function newestWsprSlot(d: WsprDay): string {
  return new Date(Date.parse(`${d.day}T00:00:00Z`) + d.slots * WSPR_COUNTING.slotMinutes * 60_000).toISOString();
}

/** Reports reach WSPRnet within minutes, a few later: the newest slots of the day being reported are left out until this long after they end. */
export const WSPR_SETTLE_MS = 20 * 60_000;

/** The UTC days a live fetch reads, and how many slots of each are settled: today, and yesterday too in the first two hours. */
export function liveWsprDays(now: Date): { day: string; slots: number }[] {
  const settled = now.getTime() - WSPR_SETTLE_MS;
  const out: { day: string; slots: number }[] = [];
  for (const back of [2 * 3_600_000, 0]) {
    const day = new Date(now.getTime() - back).toISOString().slice(0, 10);
    if (out.some((d) => d.day === day)) continue;
    const start = Date.parse(`${day}T00:00:00Z`);
    const slots = Math.min(WSPR_SLOTS, Math.floor((settled - start) / (WSPR_COUNTING.slotMinutes * 60_000)));
    if (slots > 0) out.push({ day, slots });
  }
  return out;
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export const wspr = defineSource<WsprDay>({
  manifest: {
    id: 'wspr',
    name: 'Short-wave radio reports (WSPR)',
    provider: 'WSPRnet, through wspr.live',
    homepage: 'https://wspr.live/',
    description:
      'How many short-wave signals were heard: reports from thousands of amateur WSPR receivers, every two minutes, counted by 10-minute slot and band and split by whether the Sun was up at both ends of the path. Counts only: no station is named.',
    domains: ['space'],
    evidenceKind: 'signals',
    milestone: 'M8',
    status: 'live',
    hosts: ['db1.wspr.live'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 120, fetchEverySeconds: 1_800, staleAfterSeconds: 3 * 3_600 },
    licence: {
      name: 'wspr.live’s terms: own research and projects, results free for everyone, no commercial use',
      url: 'https://wspr.live/',
      attribution: 'WSPR data: wspr.live, from the reports sent to WSPRnet (wsprnet.org).',
      redistribution: 'bundled',
      note: 'Counts only: callsigns identify people and are never asked for. The results must stay free of charge for everyone, and nothing commercial may be made with them.',
    },
    storageClass: 'derived',
    defaults: {
      order: 'As asked: by slot, then band, then side.',
      pagination: 'None: one request returns a day’s counts. wspr.live caps answers at 100,000 rows; a day is under 4,000.',
    },
    traps: [
      'Only a ?query= parameter is accepted: other parameters and most headers are removed, and POST is refused.',
      'About 20 requests a minute at most, and queries should filter by time and band to stay fast.',
      'Reports are as sent to WSPRnet: duplicates and false reports are in them. Counts are compared with the same slot on other days, never read as exact.',
      'In 2024 the first seven minutes of every hour held about 5% of the reports of other minutes (2 October 2024: 749 to 1,549 against about 20,000). By December 2026 the gap was gone.',
      'Stations are placed by their grid square, about 1° by 2° when given with four characters.',
      'The newest minutes are still arriving: a slot is counted only once it ended 20 minutes before.',
    ],
  },
  hostPolicies: { 'db1.wspr.live': { minIntervalMs: 4_000, maxPerHour: 120 } },
  endpoints: [
    {
      name: 'day',
      description: 'Reports per 10-minute slot, band and side of the Earth for the UTC day so far (and the day before, in the first two hours).',
      url: WSPR_DB,
      format: 'json',
      sample: 'day.json',
      mayBeEmpty: false,
      newestWithinSeconds: 3 * 3_600,
      // The 7 days a usual level is taken over, 7 days of flares examined, and a margin.
      byDay: { keepDays: 16, size: (r) => (r as WsprDay).slots },
      async assemble(ctx) {
        const days = ctx.pastDay !== undefined ? [{ day: ctx.pastDay, slots: WSPR_SLOTS }] : liveWsprDays(ctx.now);
        const out: WsprDay[] = [];
        for (const { day, slots } of days) {
          const url = wsprDayUrl(day);
          const body = await ctx.fetchBytes(url);
          const d = reduceWsprTsv(day, text(body), slots, { url, bytes: body.length, sha256: sha256(body) });
          checkWsprDay(d);
          if (d.totals.reports > 0) out.push(d);
        }
        if (!out.length) throw new Error(`wspr.live gave no reports for ${days.map((d) => d.day).join(' or ')}`);
        return {
          body: new TextEncoder().encode(JSON.stringify({ days: out })),
          contentType: 'application/json',
          url: out[out.length - 1]!.file.url,
          notes: `Counted by wspr.live at Tesserae’s request (counting ${WSPR_COUNTING.version}): ${out.map((d) => `${d.day}, ${d.totals.reports.toLocaleString('en-GB')} reports in ${d.slots} slots`).join('; ')}. No callsign was asked for.`,
        };
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'day') {
      const doc = JSON.parse(text(body)) as { days?: WsprDay[] };
      if (!Array.isArray(doc.days) || !doc.days.length) throw new Error('no days of reports');
      for (const d of doc.days) checkWsprDay(d);
      const newest = doc.days.map(newestWsprSlot).sort().at(-1)!;
      return { records: doc.days, rejected: [], dataTime: newest, newest };
    }
    throw new Error(`wspr has no endpoint ${endpoint}`);
  },
});
