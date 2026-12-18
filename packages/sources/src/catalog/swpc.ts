import { entityId, iso, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId, note, scaleSeverity } from '../framework/normalise';
import type { EntityClaim } from '../framework/types';
import { collect, json, num, str, text, toIso } from '../formats';

export interface ScaleDay {
  kind: 'scales';
  /** -1 yesterday, 0 now, 1–3 forecast days. */
  offsetDays: number;
  time: string;
  r: { scale: number | null; text: string | null; minorProb: number | null; majorProb: number | null };
  s: { scale: number | null; text: string | null; prob: number | null };
  g: { scale: number | null; text: string | null };
}
export interface KpPoint {
  kind: 'kp';
  time: string;
  kp: number;
  /** observed, estimated or predicted (forecast file only). */
  basis: 'observed' | 'estimated' | 'predicted';
  noaaScale: string | null;
}
export interface Alert {
  kind: 'alert';
  productId: string;
  issued: string;
  /** Space Weather Message Code, e.g. ALTEF3. */
  code: string | null;
  headline: string | null;
  message: string;
}
export interface SolarWindPoint {
  kind: 'wind';
  time: string;
  source: string;
  /** Only the active spacecraft's values are used. */
  active: boolean;
  speed: number | null;
  density: number | null;
  temperature: number | null;
}
export interface MagPoint {
  kind: 'mag';
  time: string;
  source: string;
  active: boolean;
  bt: number | null;
  bzGsm: number | null;
}
export interface FluxPoint {
  kind: 'flux';
  time: string;
  satellite: number | null;
  energy: string;
  flux: number;
}
export interface FlareStatus {
  kind: 'flare';
  time: string;
  currentClass: string | null;
  beginTime: string | null;
  maxTime: string | null;
  maxClass: string | null;
  endTime: string | null;
}
export interface Forecast3Day {
  kind: 'forecast';
  issued: string;
  text: string;
}

export type SwpcRecord = ScaleDay | KpPoint | Alert | SolarWindPoint | MagPoint | FluxPoint | FlareStatus | Forecast3Day;

const B = 'https://services.swpc.noaa.gov';

const SCALE_NAMES = {
  g: 'Geomagnetic storms (NOAA G scale)',
  s: 'Solar radiation storms (NOAA S scale)',
  r: 'Radio blackouts (NOAA R scale)',
} as const;
type Row = Record<string, unknown>;

/** "2026 Dec 11 1230 UTC" */
function swpcTextTime(s: string): string | null {
  const m = /(\d{4}) ([A-Z][a-z]{2}) (\d{1,2}) (\d{2})(\d{2}) UTC/.exec(s);
  if (!m) return null;
  const d = new Date(`${m[3]} ${m[2]} ${m[1]} ${m[4]}:${m[5]}:00 UTC`);
  return Number.isNaN(d.getTime()) ? null : iso(d);
}

const result = <R extends SwpcRecord>(c: { records: R[]; rejected: { index: number; reason: string }[] }, dataTime?: string | null) => {
  const newest = latest(c.records.map((r) => ('time' in r ? r.time : 'issued' in r ? r.issued : null)));
  return { ...c, dataTime: dataTime === undefined ? newest : dataTime, newest };
};

export const swpc = defineSource<SwpcRecord>({
  manifest: {
    id: 'swpc',
    name: 'Space weather',
    provider: 'NOAA Space Weather Prediction Center',
    homepage: 'https://www.swpc.noaa.gov/',
    description: 'Geomagnetic, solar radiation and radio blackout conditions, alerts, forecasts and the measurements behind them.',
    domains: ['space'],
    evidenceKind: 'signatures',
    milestone: 'M1',
    status: 'changed',
    hosts: ['services.swpc.noaa.gov'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 60, fetchEverySeconds: 300, staleAfterSeconds: 3 * 3_600 },
    licence: {
      name: 'US government work (public domain)',
      url: 'https://www.swpc.noaa.gov/disclaimers',
      attribution: 'Data: NOAA Space Weather Prediction Center.',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: { order: 'Varies by file: Kp oldest first, alerts and solar wind newest first.', pagination: 'None.' },
    traps: [
      'On 2026-03-31 several files changed from header-row arrays to lists of objects.',
      'The old /products/solar-wind/ files are gone (404). The replacements keep about 24 hours and mix spacecraft (SOLAR-1, ACE, IMAP): use only rows marked active.',
      'The observed K-index file uses "Kp"; the forecast file uses "kp".',
      'NOAA scale values arrive as strings.',
    ],
  },
  endpoints: [
    { name: 'scales', description: 'NOAA R, S and G scales: yesterday, now and three forecast days.', url: `${B}/products/noaa-scales.json`, format: 'json', sample: 'noaa-scales.json', newestWithinSeconds: 86_400, mayContainFuture: true },
    { name: 'kp', description: 'Observed planetary K index, 3-hourly, last 7 days.', url: `${B}/products/noaa-planetary-k-index.json`, format: 'json', sample: 'noaa-planetary-k-index.json', newestWithinSeconds: 6 * 3_600 },
    { name: 'kp-forecast', description: 'K index observed, estimated and predicted.', url: `${B}/products/noaa-planetary-k-index-forecast.json`, format: 'json', sample: 'noaa-planetary-k-index-forecast.json' },
    { name: 'alerts', description: 'Alerts, watches and warnings issued in the last month.', url: `${B}/products/alerts.json`, format: 'json', sample: 'alerts.json', mayBeEmpty: true, newestWithinSeconds: 7 * 86_400 },
    { name: 'wind', description: 'Real-time solar wind plasma, 1-minute.', url: `${B}/json/rtsw/rtsw_wind_1m.json`, format: 'json', sample: 'rtsw_wind_1m.json', newestWithinSeconds: 3_600 },
    { name: 'mag', description: 'Real-time interplanetary magnetic field, 1-minute.', url: `${B}/json/rtsw/rtsw_mag_1m.json`, format: 'json', sample: 'rtsw_mag_1m.json', newestWithinSeconds: 3_600 },
    { name: 'xray', description: 'GOES X-ray flux, last day.', url: `${B}/json/goes/primary/xrays-1-day.json`, format: 'json', sample: 'xrays-1-day.json', newestWithinSeconds: 3_600 },
    // The shortwave fade rule looks at flares over a week; fetched less often, as it is 4.6 MB.
    { name: 'xray-week', description: 'GOES X-ray flux, last 7 days, 1-minute.', url: `${B}/json/goes/primary/xrays-7-day.json`, format: 'json', sample: 'xrays-7-day.json', newestWithinSeconds: 3_600, fetchEverySeconds: 1_800 },
    { name: 'protons', description: 'GOES integral proton flux, last day.', url: `${B}/json/goes/primary/integral-protons-1-day.json`, format: 'json', sample: 'integral-protons-1-day.json', newestWithinSeconds: 3_600 },
    { name: 'flares', description: 'Current flare status.', url: `${B}/json/goes/primary/xray-flares-latest.json`, format: 'json', sample: 'xray-flares-latest.json', mayBeEmpty: true },
    { name: 'forecast', description: 'The forecasters’ 3-day forecast, as text.', url: `${B}/text/3-day-forecast.txt`, format: 'text', sample: '3-day-forecast.txt', newestWithinSeconds: 86_400 },
  ],
  parse(endpoint, body) {
    switch (endpoint) {
      case 'scales': {
        const raw = json<Record<string, Row>>(body);
        const c = collect(Object.entries(raw), ([k, v]) => {
          const time = toIso(`${v.DateStamp}T${v.TimeStamp}`);
          if (!time) return null;
          const R = (v.R ?? {}) as Row;
          const S = (v.S ?? {}) as Row;
          const G = (v.G ?? {}) as Row;
          return {
            kind: 'scales',
            offsetDays: Number(k),
            time,
            r: { scale: num(R.Scale), text: str(R.Text), minorProb: num(R.MinorProb), majorProb: num(R.MajorProb) },
            s: { scale: num(S.Scale), text: str(S.Text), prob: num(S.Prob) },
            g: { scale: num(G.Scale), text: str(G.Text) },
          } satisfies ScaleDay;
        });
        c.records.sort((a, b) => a.offsetDays - b.offsetDays);
        return result(c, c.records.find((r) => r.offsetDays === 0)?.time ?? null);
      }
      case 'kp':
      case 'kp-forecast': {
        const c = collect(json<Row[]>(body), (r) => {
          const time = toIso(r.time_tag);
          const kp = num(r.Kp ?? r.kp);
          if (!time || kp === null) return null;
          const basis = String(r.observed ?? 'observed') as KpPoint['basis'];
          return { kind: 'kp', time, kp, basis, noaaScale: str(r.noaa_scale) } satisfies KpPoint;
        });
        if (endpoint === 'kp-forecast') {
          const lastObserved = latest(c.records.filter((r) => r.basis === 'observed').map((r) => r.time));
          return { ...c, dataTime: lastObserved, newest: lastObserved };
        }
        return result(c);
      }
      case 'alerts':
        return result(
          collect(json<Row[]>(body), (r) => {
            const issued = toIso(r.issue_datetime);
            const message = str(r.message);
            if (!issued || !message) return null;
            const code = /Space Weather Message Code: (\S+)/.exec(message)?.[1] ?? null;
            const headline =
              message
                .split(/\r?\n/)
                .map((l) => l.trim())
                .find((l) => /^(ALERT|WARNING|WATCH|SUMMARY|CONTINUED ALERT|EXTENDED WARNING|CANCEL)/.test(l)) ?? null;
            return { kind: 'alert', productId: String(r.product_id), issued, code, headline, message } satisfies Alert;
          }),
        );
      case 'wind': {
        const c = collect(json<Row[]>(body), (r) => {
          const time = toIso(r.time_tag);
          if (!time) return null;
          return {
            kind: 'wind',
            time,
            source: String(r.source ?? 'unknown'),
            active: r.active === true,
            speed: num(r.proton_speed),
            density: num(r.proton_density),
            temperature: num(r.proton_temperature),
          } satisfies SolarWindPoint;
        });
        const t = latest(c.records.filter((r) => r.active).map((r) => r.time));
        return { ...c, dataTime: t, newest: t };
      }
      case 'mag': {
        const c = collect(json<Row[]>(body), (r) => {
          const time = toIso(r.time_tag);
          if (!time) return null;
          return {
            kind: 'mag',
            time,
            source: String(r.source ?? 'unknown'),
            active: r.active === true,
            bt: num(r.bt),
            bzGsm: num(r.bz_gsm),
          } satisfies MagPoint;
        });
        const t = latest(c.records.filter((r) => r.active).map((r) => r.time));
        return { ...c, dataTime: t, newest: t };
      }
      case 'xray':
      case 'xray-week':
      case 'protons':
        return result(
          collect(json<Row[]>(body), (r) => {
            const time = toIso(r.time_tag);
            const flux = num(r.flux);
            if (!time || flux === null) return null;
            return { kind: 'flux', time, satellite: num(r.satellite), energy: String(r.energy), flux } satisfies FluxPoint;
          }),
        );
      case 'flares':
        return result(
          collect(json<Row[]>(body), (r) => {
            const time = toIso(r.time_tag);
            if (!time) return null;
            return {
              kind: 'flare',
              time,
              currentClass: str(r.current_class),
              beginTime: toIso(r.begin_time),
              maxTime: toIso(r.max_time),
              maxClass: str(r.max_class),
              endTime: toIso(r.end_time),
            } satisfies FlareStatus;
          }),
        );
      case 'forecast': {
        const t = text(body);
        const issued = swpcTextTime(/^:Issued: (.+)$/m.exec(t)?.[1] ?? '');
        const records: Forecast3Day[] = issued ? [{ kind: 'forecast', issued, text: t }] : [];
        return { records, rejected: issued ? [] : [{ index: 0, reason: 'no :Issued: line' }], dataTime: issued, newest: issued };
      }
      default:
        throw new Error(`swpc: unknown endpoint ${endpoint}`);
    }
  },
  normalise(endpoint, records) {
    if (endpoint === 'scales') {
      const days = records as ScaleDay[];
      const now = days.find((d) => d.offsetDays === 0);
      if (!now) return { entities: [], events: [], links: [] };
      const yesterday = days.find((d) => d.offsetDays === -1);
      const ahead = days.filter((d) => d.offsetDays > 0).sort((a, b) => a.offsetDays - b.offsetDays);
      const entities: EntityClaim[] = (['g', 's', 'r'] as const).map((k) => ({
        id: entityId('spacewx', k.toUpperCase()),
        kind: 'spacewx',
        label: SCALE_NAMES[k],
        labelRank: 3,
        searchTerms: ['space weather', `${k.toUpperCase()} scale`],
        dataTime: now.time,
        body: {
          scale: k.toUpperCase(),
          level: now[k].scale,
          text: now[k].text,
          observedAt: now.time,
          yesterday: yesterday ? yesterday[k].scale : null,
          forecast: ahead.map((d) =>
            k === 'g'
              ? { date: d.time, level: d.g.scale, text: d.g.text }
              : k === 'r'
                ? { date: d.time, minorProb: d.r.minorProb, majorProb: d.r.majorProb }
                : { date: d.time, prob: d.s.prob },
          ),
        },
      }));
      return { entities, events: [], links: [] };
    }
    if (endpoint === 'alerts') {
      const alerts = records as Alert[];
      return {
        entities: [],
        events: alerts.map((a) => {
          const serial = /Serial Number:\s*(\d+)/.exec(a.message)?.[1];
          const scale = /NOAA Scale:\s*([GSR])(\d)/.exec(a.message);
          return {
            id: eventId('swpc', `${a.code ?? a.productId}-${serial ?? a.issued}`),
            type: 'alert',
            domain: 'space' as const,
            time: a.issued,
            endTime: null,
            title: a.headline ?? a.code ?? 'Space weather message',
            location: null,
            entities: scale ? [entityId('spacewx', scale[1]!)] : [],
            body: {
              code: a.code,
              productId: a.productId,
              serial: serial ?? null,
              noaaScale: scale ? `${scale[1]}${scale[2]}` : null,
              scaleLevel: scale ? Number(scale[2]) : null,
              message: a.message,
            },
          };
        }),
        links: [],
      };
    }
    return { entities: [], events: [], links: [] };
  },
  compare(subject, before, after) {
    if (subject.kind === 'entity') {
      const level = (v: unknown) => (typeof v === 'number' ? v : 0);
      const b = level(before?.level);
      const a = level(after.level);
      if (!before || a === b) return [];
      const name = `${String(after.scale)}${a}`;
      return [
        note(
          'level',
          a > b
            ? `${String(subject.id.slice(8))} scale rose to ${name}${after.text ? ` (${String(after.text)})` : ''}, from ${String(after.scale)}${b}.`
            : `${String(subject.id.slice(8))} scale eased to ${name}, from ${String(after.scale)}${b}.`,
          a > b ? scaleSeverity(a) : 'routine',
          b,
          a,
        ),
      ];
    }
    if (before) return [];
    const lvl = typeof after.scaleLevel === 'number' ? after.scaleLevel : 0;
    return [note('added', `NOAA: ${String(after.title)}`, lvl >= 2 ? scaleSeverity(lvl) : 'routine')];
  },
});
