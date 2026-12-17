import { iso, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId } from '../framework/normalise';
import { collect, csvRows, num, str, text, unzip } from '../formats';

export interface GdeltFile {
  kind: 'file';
  url: string;
  bytes: number;
  md5: string;
  time: string;
}

export interface GdeltEvent {
  kind: 'event';
  id: string;
  /** The day the event is said to have happened (often days or years before it was reported). */
  eventDate: string | null;
  /** When GDELT processed the article: the data's own timestamp. */
  added: string;
  actor1: { code: string | null; name: string | null; country: string | null };
  actor2: { code: string | null; name: string | null; country: string | null };
  /** CAMEO event code, e.g. 190 "use conventional military force". */
  eventCode: string;
  rootCode: string;
  /** 1 verbal cooperation, 2 material cooperation, 3 verbal conflict, 4 material conflict. */
  quadClass: number | null;
  goldstein: number | null;
  mentions: number | null;
  sources: number | null;
  articles: number | null;
  avgTone: number | null;
  geo: { type: number | null; name: string | null; country: string | null; lat: number | null; lon: number | null };
  sourceUrl: string | null;
}

export type GdeltRecord = GdeltFile | GdeltEvent;

/** CAMEO root codes for the conflict classes, in plain words. */
export const CAMEO_ROOT: Record<string, string> = {
  '14': 'Protest',
  '15': 'Show of force',
  '16': 'Reduced relations',
  '17': 'Coercion',
  '18': 'Assault',
  '19': 'Fighting',
  '20': 'Mass violence',
};

/** How precisely GDELT placed the event: a country centroid is not a location. */
const GEO_TYPE: Record<number, string> = {
  1: 'country',
  2: 'US state',
  3: 'US city',
  4: 'city',
  5: 'region',
};

/** GDELT stamps files as YYYYMMDDHHMMSS (UTC). */
export function gdeltTime(stamp: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(stamp.trim());
  return m ? iso(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!)) : null;
}

/** The index points at a retired host; the same files live on Google storage. */
export function rewriteGdeltUrl(u: string): string {
  return u.replace(/^https?:\/\/data\.gdeltproject\.org\//, 'https://storage.googleapis.com/data.gdeltproject.org/');
}

/** One export file's rows, tab-separated, 61 columns: also used to read rows kept from archived files. */
export function parseGdeltRows(tsv: Uint8Array | string) {
  return collect(csvRows(tsv, '\t'), (r) => {
    if (r.length !== 61) throw new Error(`expected 61 columns, found ${r.length}`);
    const added = gdeltTime(r[59]!);
    if (!r[0] || !added) return null;
    const d = r[1]!;
    return {
      kind: 'event',
      id: r[0],
      eventDate: /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null,
      added,
      actor1: { code: str(r[5]), name: str(r[6]), country: str(r[7]) },
      actor2: { code: str(r[15]), name: str(r[16]), country: str(r[17]) },
      eventCode: r[26]!,
      rootCode: r[28]!,
      quadClass: num(r[29]),
      goldstein: num(r[30]),
      mentions: num(r[31]),
      sources: num(r[32]),
      articles: num(r[33]),
      avgTone: num(r[34]),
      geo: { type: num(r[51]), name: str(r[52]), country: str(r[53]), lat: num(r[56]), lon: num(r[57]) },
      sourceUrl: str(r[60]),
    } satisfies GdeltEvent;
  });
}

const LASTUPDATE = 'https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/lastupdate.txt';

export const gdeltEvents = defineSource<GdeltFile | GdeltEvent>({
  manifest: {
    id: 'gdelt-events',
    name: 'News-coded events',
    provider: 'The GDELT Project',
    homepage: 'https://www.gdeltproject.org/data.html',
    description:
      'Events machine-coded from world news every 15 minutes. Fast and broad, but noisy: it records what was reported, not what was verified.',
    domains: ['geo'],
    evidenceKind: 'published',
    milestone: 'M1',
    status: 'live',
    hosts: ['storage.googleapis.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 900, fetchEverySeconds: 900, staleAfterSeconds: 3_600 },
    licence: {
      name: 'Unlimited use and redistribution with citation',
      url: 'https://www.gdeltproject.org/about.html#termsofuse',
      attribution: 'Event data: The GDELT Project (gdeltproject.org).',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: { order: 'One file per 15 minutes; rows in no particular order.', pagination: 'lastupdate.txt names the newest file.' },
    traps: [
      'Tab-separated, 61 columns, no header row.',
      'lastupdate.txt links to a retired host: rewrite to storage.googleapis.com.',
      'The newest file can be missing for a few minutes after it is announced.',
      'Country codes are FIPS 10-4, not ISO (UK means the United Kingdom, not Ukraine).',
      'The event date is when the event is said to have happened, often long before the report.',
    ],
  },
  endpoints: [
    { name: 'lastupdate', description: 'Index of the newest 15-minute files.', url: LASTUPDATE, format: 'text', sample: 'lastupdate.txt', newestWithinSeconds: 3_600 },
    {
      name: 'export',
      description: 'The newest 15-minute event file.',
      url: async (ctx) => {
        const index = await ctx.fetchText(LASTUPDATE);
        const line = index.split('\n').find((l) => l.includes('.export.CSV.zip'));
        if (!line) throw new Error('lastupdate.txt names no export file');
        return rewriteGdeltUrl(line.trim().split(/\s+/)[2]!);
      },
      format: 'zip',
      sample: 'export.CSV.zip',
      newestWithinSeconds: 3_600,
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'lastupdate') {
      const c = collect(text(body).split('\n').filter(Boolean), (line) => {
        const [size, md5, url] = line.trim().split(/\s+/);
        const stamp = /\/(\d{14})\./.exec(url ?? '')?.[1];
        const time = stamp ? gdeltTime(stamp) : null;
        if (!url || !md5 || !time) return null;
        return { kind: 'file', url: rewriteGdeltUrl(url), bytes: Number(size), md5, time } satisfies GdeltFile;
      });
      const t = latest(c.records.map((r) => r.time));
      return { ...c, dataTime: t, newest: t };
    }
    const [, tsv] = Object.entries(unzip(body))[0] ?? [];
    if (!tsv) throw new Error('empty GDELT archive');
    const c = parseGdeltRows(tsv);
    const t = latest(c.records.map((r) => r.added));
    return { ...c, dataTime: t, newest: t };
  },
  normalise(endpoint, records) {
    if (endpoint !== 'export') return { entities: [], events: [], links: [] };
    // Only material conflict is kept: the rest is too voluminous and too noisy to store.
    const events = (records as GdeltRecord[]).filter(
      (r): r is GdeltEvent => r.kind === 'event' && r.quadClass === 4 && r.geo.lat !== null && r.geo.lon !== null && !(r.geo.lat === 0 && r.geo.lon === 0),
    );
    return {
      entities: [],
      events: events.map((r) => ({
        id: eventId('gdelt-events', r.id),
        type: 'conflict',
        domain: 'geo' as const,
        time: r.added,
        endTime: null,
        title: `${CAMEO_ROOT[r.rootCode] ?? `CAMEO ${r.rootCode}`} reported${r.geo.name ? ` in ${r.geo.name}` : ''}`,
        location: { lat: r.geo.lat!, lon: r.geo.lon! },
        entities: [],
        body: {
          eventCode: r.eventCode,
          rootCode: r.rootCode,
          action: CAMEO_ROOT[r.rootCode] ?? null,
          eventDate: r.eventDate,
          actor1: r.actor1.name,
          actor2: r.actor2.name,
          goldstein: r.goldstein,
          mentions: r.mentions,
          sources: r.sources,
          articles: r.articles,
          avgTone: r.avgTone,
          place: r.geo.name,
          /** GDELT's own country code for the place: FIPS 10-4, not ISO. */
          countryFips: r.geo.country,
          geoPrecision: GEO_TYPE[r.geo.type ?? 0] ?? null,
          url: r.sourceUrl,
        },
      })),
      links: [],
    };
  },
});
