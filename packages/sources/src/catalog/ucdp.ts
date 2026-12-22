/**
 * UCDP Candidate Events: deadly organised violence, coded by researchers at
 * Uppsala University from news and local sources and released monthly, one
 * to two months behind. Each monthly file covers one month; the yearly
 * GED that later replaces it is reviewed further.
 *
 * Kept as UCDP publishes it: its precision codes for place and date, its
 * own flags for events still being checked, and its three death estimates,
 * even where they disagree with one another.
 */
import { iso } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId, note } from '../framework/normalise';
import type { EventRecord } from '../framework/types';
import { collect, csvRows, text, unzip, zip } from '../formats';

const DOWNLOADS = 'https://ucdp.uu.se/downloads/';

export type ViolenceType = 1 | 2 | 3;

export const VIOLENCE_TYPE_LABEL: Record<ViolenceType, string> = {
  1: 'State-based conflict',
  2: 'Non-state conflict',
  3: 'One-sided violence',
};

/** UCDP's where_prec, in plain words. */
export const WHERE_PRECISION: Record<number, string> = {
  1: 'Exact place',
  2: 'Within about 25 km of the place named',
  3: 'Only the district (second-level area) is known: placed at a point standing for it',
  4: 'Only the province (first-level area) is known: placed at a point standing for it',
  5: 'Along a road, river or border, or in a loosely defined region: placed at a point standing for it',
  6: 'Only the country is known: placed at a point standing for it, not a location',
  7: 'International waters or airspace',
};

/** UCDP's date_prec, in plain words. */
export const DATE_PRECISION: Record<number, string> = {
  1: 'Exact day',
  2: 'Known to within 2 to 6 days',
  3: 'Only the week is known',
  4: 'Known to within 8 to 30 days, or only the month',
  5: 'Known only to within more than a month, up to a year',
};

/** UCDP's code_status, in plain words: anything but "Clear" is still being checked by UCDP. */
export function statusText(status: string): string {
  if (status === 'Clear') return 'Clear';
  const what = status.replace(/^Check\s*/i, '').trim().toLowerCase();
  const known: Record<string, string> = {
    dyad: 'which sides were involved',
    deaths: 'the number of deaths',
    'vague or biased source': 'a vague or possibly biased source',
    'type of violence': 'the type of violence',
    geography: 'the place',
    incompatibility: 'what the conflict is over',
    other: 'another detail',
  };
  return what ? `UCDP is still checking ${known[what] ?? what}` : 'UCDP has flagged it to be checked';
}

export interface UcdpEvent {
  /** UCDP's own event ID, kept when the event moves into the yearly dataset. */
  id: string;
  relid: string;
  /** The monthly release, from its file name: "26.0.10". */
  release: string;
  type: ViolenceType;
  conflictId: string;
  /** As UCDP writes it. "XXX100" stands for a group UCDP has not identified, in the country numbered 100. */
  conflict: string;
  dyadId: string;
  dyad: string;
  sideA: string;
  sideB: string;
  /** UCDP's code_status as written: "Clear", or what it is still checking. */
  status: string;
  /** 1: the source describes the single incident. 2: the source gave only a total over several incidents. */
  clarity: 1 | 2;
  wherePrec: number;
  place: string;
  placeNote: string | null;
  adm1: string | null;
  adm2: string | null;
  lat: number;
  lon: number;
  /** As UCDP names it ("Yemen (North Yemen)"). */
  country: string;
  /** Gleditsch and Ward number. */
  countryCode: number;
  region: string;
  datePrec: number;
  /** YYYY-MM-DD. */
  dateStart: string;
  dateEnd: string;
  deaths: { sideA: number; sideB: number; civilians: number; unknown: number };
  best: number;
  low: number;
  high: number;
  sources: number;
  outlets: string[];
  headlines: string | null;
}

/** Unidentified groups are coded XXX followed by a country number: said in words. */
export const sideName = (s: string): string => (/^XXX\d+$/.test(s) ? 'Unidentified armed group' : s);
export const conflictName = (s: string): string => s.replace(/\bXXX\d+\b/g, 'unidentified group').replace(/^unidentified/, 'Unidentified');

/** "1 death", "12 deaths (UCDP’s low 9, high 20)", "Up to 3 deaths: UCDP’s best estimate is 0". */
export function deathsText(e: Pick<UcdpEvent, 'best' | 'low' | 'high'>): string {
  const n = (v: number) => v.toLocaleString('en-GB');
  const word = (v: number) => (v === 1 ? 'death' : 'deaths');
  if (e.best === 0 && e.high > 0) return `Up to ${n(e.high)} ${word(e.high)}: UCDP’s best estimate is 0`;
  if (e.low === e.best && e.best === e.high) return `${n(e.best)} ${word(e.best)}`;
  // Where they do not nest it is the source's own doing, and is said to be.
  return `${n(e.best)} ${word(e.best)} (UCDP’s low ${n(e.low)}, high ${n(e.high)}${e.low > e.best || e.high < e.best ? ', as published' : ''})`;
}

export const ucdpEventId = (id: string): string => eventId('ucdp-candidate', id);

/** "GEDEvent_v26_0_10.csv" to "26.0.10"; the month is the last part. */
export function releaseOf(file: string): { version: string; year: number; month: number } | null {
  const m = /GEDEvent_v(\d{2})_0_(\d{1,2})\.csv$/i.exec(file);
  return m ? { version: `${m[1]}.0.${Number(m[2])}`, year: 2000 + Number(m[1]), month: Number(m[2]) } : null;
}

/** The newest single-month global release linked from the download page. */
export function newestRelease(page: string): string | null {
  const links = [...page.matchAll(/https:\/\/ucdp\.uu\.se\/downloads\/candidateged\/GEDEvent_v\d{2}_0_\d{1,2}\.csv/gi)].map((m) => m[0]);
  const ranked = links
    .map((u) => ({ u, r: releaseOf(u) }))
    .filter((x): x is { u: string; r: NonNullable<ReturnType<typeof releaseOf>> } => !!x.r)
    .sort((a, b) => b.r.year * 100 + b.r.month - (a.r.year * 100 + a.r.month));
  return ranked[0]?.u ?? null;
}

const COLUMNS = [
  'id', 'relid', 'year', 'active_year', 'code_status', 'type_of_violence', 'conflict_dset_id', 'conflict_new_id', 'conflict_name',
  'dyad_dset_id', 'dyad_new_id', 'dyad_name', 'side_a_dset_id', 'side_a_new_id', 'side_a', 'side_b_dset_id', 'side_b_new_id', 'side_b',
  'number_of_sources', 'source_article', 'source_office', 'source_date', 'source_headline', 'source_original', 'where_prec',
  'where_coordinates', 'where_description', 'adm_1', 'adm_2', 'latitude', 'longitude', 'geom_wkt', 'priogrid_gid', 'country',
  'country_id', 'region', 'event_clarity', 'date_prec', 'date_start', 'date_end', 'deaths_a', 'deaths_b', 'deaths_civilians',
  'deaths_unknown', 'best', 'high', 'low', 'gwnoa', 'gwnob',
] as const;

const int = (v: string | undefined, what: string): number => {
  if (!v || !/^\d+$/.test(v.trim())) throw new Error(`${what} is not a whole number: ${JSON.stringify(v)}`);
  return Number(v);
};
const day = (v: string | undefined, what: string): string => {
  const m = /^(\d{4}-\d{2}-\d{2})(?: 00:00:00(?:\.0+)?)?$/.exec((v ?? '').trim());
  if (!m || Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`))) throw new Error(`${what} is not a date: ${JSON.stringify(v)}`);
  return m[1]!;
};
const opt = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export function parseUcdpCsv(csv: string, release: string): { records: UcdpEvent[]; rejected: { index: number; reason: string }[] } {
  const rows = csvRows(csv, ',');
  const head = rows.shift() ?? [];
  const at = new Map(head.map((h, i) => [h.trim(), i]));
  const missing = COLUMNS.filter((c) => !at.has(c));
  if (missing.length) throw new Error(`UCDP file lacks columns: ${missing.join(', ')}`);
  return collect(rows, (r) => {
    const g = (c: (typeof COLUMNS)[number]) => r[at.get(c)!];
    const type = int(g('type_of_violence'), 'type_of_violence');
    if (type < 1 || type > 3) throw new Error(`unknown type of violence ${type}`);
    const lat = Number(g('latitude'));
    const lon = Number(g('longitude'));
    if (!g('latitude') || !g('longitude') || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('no valid position');
    const wherePrec = int(g('where_prec'), 'where_prec');
    const datePrec = int(g('date_prec'), 'date_prec');
    if (wherePrec < 1 || wherePrec > 7) throw new Error(`where_prec ${wherePrec} outside 1 to 7`);
    if (datePrec < 1 || datePrec > 5) throw new Error(`date_prec ${datePrec} outside 1 to 5`);
    const dateStart = day(g('date_start'), 'date_start');
    const dateEnd = day(g('date_end'), 'date_end');
    if (dateEnd < dateStart) throw new Error('ends before it starts');
    const clarity = int(g('event_clarity'), 'event_clarity');
    const id = g('id')?.trim();
    if (!id || !/^\d+$/.test(id)) return null;
    return {
      id,
      relid: g('relid')!.trim(),
      release,
      type: type as ViolenceType,
      conflictId: g('conflict_new_id')!.trim(),
      conflict: g('conflict_name')!.trim(),
      dyadId: g('dyad_new_id')!.trim(),
      dyad: g('dyad_name')!.trim(),
      sideA: g('side_a')!.trim(),
      sideB: g('side_b')!.trim(),
      status: g('code_status')!.trim(),
      clarity: clarity === 2 ? 2 : 1,
      wherePrec,
      place: g('where_coordinates')!.trim(),
      placeNote: opt(g('where_description')),
      adm1: opt(g('adm_1')),
      adm2: opt(g('adm_2')),
      lat,
      lon,
      country: g('country')!.trim(),
      countryCode: int(g('country_id'), 'country_id'),
      region: g('region')!.trim(),
      datePrec,
      dateStart,
      dateEnd,
      deaths: {
        sideA: int(g('deaths_a'), 'deaths_a'),
        sideB: int(g('deaths_b'), 'deaths_b'),
        civilians: int(g('deaths_civilians'), 'deaths_civilians'),
        unknown: int(g('deaths_unknown'), 'deaths_unknown'),
      },
      best: int(g('best'), 'best'),
      low: int(g('low'), 'low'),
      high: int(g('high'), 'high'),
      sources: int(g('number_of_sources'), 'number_of_sources'),
      outlets: [...new Set((g('source_office') ?? '').split(';').map((s) => s.trim()).filter(Boolean))],
      headlines: opt(g('source_headline')),
    } satisfies UcdpEvent;
  });
}

const placeText = (e: UcdpEvent) => (e.wherePrec === 6 ? `${e.country} (whole country)` : `${e.place}, ${e.country}`);

export const ucdpCandidate = defineSource<UcdpEvent>({
  manifest: {
    id: 'ucdp-candidate',
    name: 'Researched conflict events',
    provider: 'Uppsala Conflict Data Program (UCDP), Uppsala University',
    homepage: 'https://ucdp.uu.se/downloads/#candidate',
    description:
      'Events of deadly organised violence (state-based, non-state and against civilians), coded by UCDP’s researchers from news and local sources, with place, dates and three estimates of deaths. Released monthly, one to two months behind; preliminary until UCDP’s yearly dataset.',
    domains: ['geo'],
    evidenceKind: 'published',
    milestone: 'M5',
    status: 'live',
    hosts: ['ucdp.uu.se'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 30 * 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 75 * 86_400 },
    licence: {
      name: 'CC BY 4.0, citing the dataset’s publication',
      url: 'https://creativecommons.org/licenses/by/4.0/',
      attribution:
        'UCDP Candidate Events Dataset, Uppsala Conflict Data Program. Hegre, Croicu, Eck and Högbladh (2020), “Introducing the UCDP Candidate Events Dataset”, Research & Politics.',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    dataTimeIsDay: true,
    defaults: {
      order: 'By country, then UCDP’s own ID; not by date.',
      pagination: 'One file per month. The download page links the newest; its name carries the version (GEDEvent_v26_0_10.csv is October 2026).',
    },
    traps: [
      'The file name changes every month and is not otherwise announced: the newest is found on the download page. The CSV and Excel links differ in case (GEDEvent_ and GEDevent_).',
      'Text fields hold line breaks inside quotes, so counting lines overcounts: the October 2026 file has 3,037 lines and 2,418 events.',
      'Candidate data is preliminary. 1,067 of the October 2026 events carry a status other than “Clear”: UCDP is still checking the sides, deaths, source, place or type, and may revise or drop them.',
      'Some events are totals for a whole month and country, placed at the country’s centre: one in October 2026 is 5,640 deaths across Ukraine. Its place is not a location.',
      'Groups UCDP has not identified are coded XXX followed by a country number (XXX100 is Colombia).',
      'The three death estimates do not always nest: in 9 October 2026 events the high estimate is below the best, and in one the low is above the high. They are shown as published.',
      'Country names are UCDP’s historical ones: “Yemen (North Yemen)”, “DR Congo (Zaire)”, “Myanmar (Burma)”, with Gleditsch and Ward numbers, not ISO codes.',
      'A month’s file includes events that began months earlier or end after the month, when the date is only known to a range.',
    ],
  },
  endpoints: [
    {
      name: 'candidate',
      description: 'The newest monthly release of UCDP Candidate events, worldwide.',
      url: DOWNLOADS,
      format: 'zip',
      sample: 'candidate.zip',
      minRecords: 1_000,
      newestWithinSeconds: 75 * 86_400,
      mayContainFuture: false,
      async assemble(ctx) {
        const page = text(await ctx.fetchBytes(DOWNLOADS));
        const url = newestRelease(page);
        if (!url) throw new Error('The UCDP download page links no monthly Candidate CSV');
        const name = url.split('/').at(-1)!;
        return {
          body: zip({ [name]: await ctx.fetchBytes(url) }),
          url,
          notes: `${name}, the newest monthly release the download page linked, byte-exact; the zip container is ours.`,
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const files = Object.entries(unzip(body)).filter(([n]) => /\.csv$/i.test(n));
    if (files.length !== 1) throw new Error(`expected one UCDP CSV, found ${files.length}`);
    const [name, bytes] = files[0]!;
    const rel = releaseOf(name);
    if (!rel) throw new Error(`not a monthly Candidate file name: ${name}`);
    const c = parseUcdpCsv(text(bytes), rel.version);
    // The data's own time is the newest day an event is known to have started.
    const newestDay = c.records.map((e) => e.dateStart).sort().at(-1);
    const t = newestDay ? iso(Date.parse(`${newestDay}T00:00:00Z`)) : null;
    return { ...c, dataTime: t, newest: t };
  },
  normalise(_endpoint, records) {
    return {
      entities: [],
      links: [],
      events: (records as UcdpEvent[]).map(
        (e): EventRecord => ({
          id: ucdpEventId(e.id),
          type: 'organised-violence',
          domain: 'geo',
          time: `${e.dateStart}T00:00:00.000Z`,
          endTime: `${e.dateEnd}T00:00:00.000Z`,
          title: `${VIOLENCE_TYPE_LABEL[e.type]} in ${placeText(e)}: ${deathsText(e).replace(/ \(UCDP’s.*\)$|: UCDP’s best estimate is 0$/, '')}`,
          location: { lat: e.lat, lon: e.lon },
          entities: [],
          body: { ...e },
        }),
      ),
    };
  },
  compare(_subject, before, after) {
    if (before) return [];
    const e = after as unknown as UcdpEvent;
    if (e.best < 100) return [];
    return [note('added', `UCDP recorded ${deathsText(e)} in ${placeText(e)}, ${e.dateStart === e.dateEnd ? e.dateStart : `${e.dateStart} to ${e.dateEnd}`}.`, 'routine')];
  },
});
