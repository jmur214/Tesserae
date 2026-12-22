/**
 * The researched conflict layer: UCDP's newest monthly release, one mark
 * per place UCDP gives, sized by deaths. Placed only as precisely as UCDP
 * says it knows, and with UCDP's own flags for what it is still checking.
 */
import type { ApiMapCountry, ApiMapLayer, ApiMapMember, ApiMapPoint } from '@tesserae/core';
import { VIOLENCE_TYPE_LABEL, conflictName, deathsText, sideName, statusText, ucdpEventId, type UcdpEvent } from '@tesserae/sources';
import { basisOf, type IntelReader } from './reader';
import { date, plural } from './text';
import { GW_TO_ISO2 } from './gazetteer/gleditsch-ward';
import type { BuiltLayer } from './map-built';

const pointId = (e: UcdpEvent) => `violence:${e.lat},${e.lon},${placedOf(e)}`;

const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "26.0.10" to "October 2026". */
export function releaseMonth(version: string): string | null {
  const m = /^(\d{2})\.0\.(\d{1,2})$/.exec(version);
  return m && MONTH[Number(m[2]) - 1] ? `${MONTH[Number(m[2]) - 1]} ${2000 + Number(m[1])}` : null;
}

const placedOf = (e: UcdpEvent): ApiMapPoint['placed'] => (e.wherePrec <= 2 ? 'point' : e.wherePrec === 6 ? 'country' : 'area');

/** "6 Oct 2026", or "5 to 31 Oct 2026" for a range. */
export function whenText(e: Pick<UcdpEvent, 'dateStart' | 'dateEnd'>): string {
  const end = date(`${e.dateEnd}T00:00:00Z`);
  if (e.dateStart === e.dateEnd) return end;
  const start = date(`${e.dateStart}T00:00:00Z`).split(' ');
  if (e.dateStart.slice(0, 7) === e.dateEnd.slice(0, 7)) return `${start[0]} to ${end}`;
  if (e.dateStart.slice(0, 4) === e.dateEnd.slice(0, 4)) return `${start[0]} ${start[1]} to ${end}`;
  return `${start.join(' ')} to ${end}`;
}

/** A place with fewer deaths than this in the month is a small dot until the map is zoomed in. */
export const VIOLENCE_SHOWN = 10;

const n = (v: number) => v.toLocaleString('en-GB');

type Built = BuiltLayer;

/** The deadliest countries of the newest release: UCDP's own country codes, and the deaths in the release's own month only. */
export interface ViolenceCountry {
  /** Gleditsch and Ward number. */
  code: number;
  /** As UCDP names it. */
  country: string;
  /** The sum of UCDP's best estimates, and of its low and high ones. */
  deaths: number;
  low: number;
  high: number;
  events: number;
  /** "October 2026", and its last day. */
  month: string;
  end: string;
  /** The deadliest place UCDP could place closer than the country, or the country's own mark where there is none. */
  strongest: { id: string; lat: number; lon: number; placed: 'point' | 'country' };
  /** The next deadliest places, each well apart from those before it, longitude first. */
  next: [number, number][];
  /** Every place in it UCDP placed closer than the country. */
  places: [number, number][];
  /** Its events within the month, the deadliest first. */
  list: UcdpEvent[];
}

/** A country with fewer deaths than this in the month is neither shaded nor marked as a whole: a few deaths must not darken half a continent. Its places are dots until the map is zoomed in. */
export const COUNTRY_MARKED = 100;
/** How a country is shaded by its deaths in the month. */
export const COUNTRY_STEPS: NonNullable<ApiMapLayer['steps']> = [
  { step: 1, from: COUNTRY_MARKED, to: 999, label: '100 or more killed' },
  { step: 2, from: 1000, to: null, label: '1,000 or more killed' },
];
/** Places a country's mark may stand at: this many, this far apart in degrees. */
const MARK_PLACES = 6;
const MARK_APART = 2;
/** Members listed on a country's card. */
const COUNTRY_LISTED = 12;

/** "6,195" as "6,200", "736" as "740": UCDP's own low and high lie further apart than this rounds. */
export const twoFigures = (v: number) => {
  if (v < 1) return '0';
  const unit = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1);
  return (Math.round(v / unit) * unit).toLocaleString('en-GB');
};

/** Where the high estimates add up to this many times the best ones, one number would hide how little is known: the range is given instead. */
export const RANGE_FROM = 2;
const wide = (c: Pick<ViolenceCountry, 'deaths' | 'high'>) => c.high >= c.deaths * RANGE_FROM;
/** "~6,200 killed, Oct", or "380 to 4,900 killed, Oct", from its low ones to its high ones, where UCDP's estimates lie that far apart. */
export const killedWords = (c: Pick<ViolenceCountry, 'deaths' | 'low' | 'high' | 'month'>) => `${wide(c) ? `${twoFigures(c.low)} to ` : '~'}${twoFigures(wide(c) ? c.high : c.deaths)} killed, ${c.month.slice(0, 3)}`;
export const countryDeaths = (c: Pick<ViolenceCountry, 'deaths' | 'low' | 'high' | 'events' | 'month'>) =>
  `deaths in ${plural(c.events, 'event')} of organised violence in ${c.month}, by UCDP’s best estimates${wide(c) ? `; its low ones add up to ${n(c.low)}, its high ones to ${n(c.high)}` : ''}`;

export function boundsOf(points: [number, number][]): [number, number, number, number] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
  return [w, s, e, n];
}

const PALESTINE = 'PS';
/** What a country is called on the map. UCDP codes events in Gaza and the West Bank to Israel: the name says both. */
export function violenceName(c: Pick<ViolenceCountry, 'code' | 'country'>, countryName: (iso2: string) => string | null): string {
  const iso = GW_TO_ISO2[c.code];
  return iso === 'IL' ? 'Israel and Palestine' : ((iso && countryName(iso)) ?? c.country);
}

export function violenceCountries(r: IntelReader): ViolenceCountry[] {
  const events = r.endpoint<UcdpEvent>('ucdp-candidate', 'candidate')?.records ?? [];
  const m = /^(\d{2})\.0\.(\d{1,2})$/.exec(events[0]?.release ?? '');
  const month = m && releaseMonth(events[0]!.release);
  if (!month) return [];
  const ym = `20${m[1]}-${m[2]!.padStart(2, '0')}`;
  const by = new Map<number, UcdpEvent[]>();
  for (const e of events) if (e.dateStart.startsWith(ym) && e.dateEnd.startsWith(ym)) by.set(e.countryCode, [...(by.get(e.countryCode) ?? []), e]);
  return [...by.values()]
    .map((g): ViolenceCountry => {
      const placed = g.filter((e) => e.wherePrec !== 6);
      const at = new Map<string, { e: UcdpEvent; deaths: number }>();
      for (const e of placed.length ? placed : g) at.set(pointId(e), { e, deaths: (at.get(pointId(e))?.deaths ?? 0) + e.best });
      const ranked = [...at].sort((a, b) => b[1].deaths - a[1].deaths || a[0].localeCompare(b[0]));
      const [id, top] = ranked[0]!;
      const stands: [number, number][] = [[top.e.lon, top.e.lat]];
      for (const [, x] of ranked) {
        if (stands.length >= MARK_PLACES) break;
        if (stands.every(([lon, lat]) => Math.hypot(lon - x.e.lon, lat - x.e.lat) >= MARK_APART)) stands.push([x.e.lon, x.e.lat]);
      }
      return {
        code: g[0]!.countryCode,
        country: g[0]!.country,
        deaths: g.reduce((s, e) => s + e.best, 0),
        low: g.reduce((s, e) => s + e.low, 0),
        high: g.reduce((s, e) => s + e.high, 0),
        events: g.length,
        month,
        end: g.map((e) => e.dateEnd).sort().at(-1)!,
        strongest: { id, lat: top.e.lat, lon: top.e.lon, placed: placed.length ? 'point' : 'country' },
        next: stands.slice(1),
        places: (placed.length ? placed : g).map((e): [number, number] => [e.lon, e.lat]),
        list: [...g].sort((a, b) => b.best - a.best || b.dateStart.localeCompare(a.dateStart)),
      };
    })
    .sort((a, b) => b.deaths - a.deaths || a.code - b.code);
}

const empty = (bases: ApiMapLayer['bases'], summary: string, notes: string[] = [], state: ApiMapLayer['state'] = 'empty'): Built => ({
  id: 'violence',
  state,
  bases,
  summary,
  points: [],
  countries: [],
  steps: null,
  notes,
});

export function violence(r: IntelReader, countryName: (iso2: string) => string | null = () => null): Built {
  const src = r.source('ucdp-candidate');
  const st = r.endpoint<UcdpEvent>('ucdp-candidate', 'candidate');
  if (!src || !st) return empty([], 'No UCDP data is held.', [], 'not-held');
  const bases = [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })];
  const events = st.records;
  if (!events.length) return empty(bases, 'UCDP’s newest release holds no events.');

  const groups = new Map<string, UcdpEvent[]>();
  for (const e of events) {
    const k = `${e.lat},${e.lon},${placedOf(e)}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const deathsAt = (g: UcdpEvent[]) => g.reduce((s, e) => s + e.best, 0);
  const max = Math.max(...[...groups.values()].map(deathsAt), 1);

  const member = (e: UcdpEvent): ApiMapMember => ({
    id: ucdpEventId(e.id),
    label: `${VIOLENCE_TYPE_LABEL[e.type]}: ${conflictName(e.conflict)}`,
    detail: [whenText(e), deathsText(e), e.status === 'Clear' ? null : statusText(e.status), e.clarity === 2 ? 'a total the source gave for several incidents' : null]
      .filter(Boolean)
      .join(' · '),
    // UCDP dates are days, already in the detail as a range; a time would claim a clock time it does not have.
    time: null,
    open: ucdpEventId(e.id),
    href: null,
  });

  const points = [...groups.values()]
    .map((g): ApiMapPoint => {
      const first = g[0]!;
      const p = placedOf(first);
      const deaths = deathsAt(g);
      const sorted = [...g].sort((a, b) => b.best - a.best || b.dateStart.localeCompare(a.dateStart));
      const types = new Map<string, number>();
      for (const e of g) types.set(VIOLENCE_TYPE_LABEL[e.type], (types.get(VIOLENCE_TYPE_LABEL[e.type]) ?? 0) + 1);
      const checking = g.filter((e) => e.status !== 'Clear').length;
      const label = p === 'country' ? `${first.country} (country only)` : `${first.place}, ${first.country}`;
      return {
        id: pointId(first),
        lat: first.lat,
        lon: first.lon,
        label,
        detail:
          g.length === 1
            ? [whenText(first), deathsText(first), `${VIOLENCE_TYPE_LABEL[first.type].toLowerCase()}: ${conflictName(first.conflict)}`, first.status === 'Clear' ? null : statusText(first.status)]
                .filter(Boolean)
                .join(' · ')
            : `${plural(g.length, 'event')}, ${n(deaths)} ${deaths === 1 ? 'death' : 'deaths'} by UCDP’s best estimates: ${[...types.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([t, k]) => `${t.toLowerCase()} ${k}`)
                .join(', ')}${checking ? `; ${checking} still being checked by UCDP` : ''}`,
        time: null,
        // Deaths range over four orders of magnitude: a log scale keeps one-death events visible.
        size: Math.log1p(deaths) / Math.log1p(max),
        // Attacks on civilians have a picture of their own where they took more lives than fighting did, by UCDP's own types.
        symbol: deathsAt(g.filter((e) => e.type === 3)) * 2 > deaths ? 'assault' : 'fighting',
        minor: deaths < VIOLENCE_SHOWN,
        placed: p,
        severity: null,
        open: g.length === 1 ? ucdpEventId(first.id) : null,
        members: g.length === 1 ? [] : sorted.map(member),
        facts: [],
      };
    })
    .sort((a, b) => b.size - a.size);

  const best = events.reduce((s, e) => s + e.best, 0);
  const low = events.reduce((s, e) => s + e.low, 0);
  const high = events.reduce((s, e) => s + e.high, 0);
  const countries = new Set(events.map((e) => e.country)).size;
  const release = events[0]!.release;
  const month = releaseMonth(release);
  const checking = events.filter((e) => e.status !== 'Clear');
  const byCheck = new Map<string, number>();
  for (const e of checking) {
    const t = statusText(e.status);
    const what = t.startsWith('UCDP is still checking ') ? t.slice('UCDP is still checking '.length) : 'no reason stated';
    byCheck.set(what, (byCheck.get(what) ?? 0) + 1);
  }
  const countryOnly = events.filter((e) => e.wherePrec === 6).sort((a, b) => b.best - a.best);
  const aggregates = events.filter((e) => e.clarity === 2).length;
  const ranged = events.filter((e) => e.datePrec > 1).length;
  const unnested = events.filter((e) => e.best > e.high || e.low > e.best);
  const unidentified = events.filter((e) => sideName(e.sideA) !== e.sideA || sideName(e.sideB) !== e.sideB).length;

  const notes = [
    `Candidate data: preliminary. UCDP marks ${plural(checking.length, 'event')} of ${n(events.length)} as still being checked (${[...byCheck.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([w, k]) => `${w} ${k}`)
      .join(', ')}) and may revise or drop events in its yearly dataset.`,
    countryOnly.length
      ? `${plural(countryOnly.length, 'event')} UCDP could place only at a country ${countryOnly.length === 1 ? 'is' : 'are'} drawn as a ring at the country’s centre: not a location. The largest is ${n(countryOnly[0]!.best)} deaths across ${countryOnly[0]!.country}, ${whenText(countryOnly[0]!)}.`
      : null,
    aggregates ? `${plural(aggregates, 'event')} ${aggregates === 1 ? 'is a total' : 'are totals'} the source gave for several incidents, which UCDP could not separate.` : null,
    ranged ? `${plural(ranged, 'event')} ${ranged === 1 ? 'is' : 'are'} dated only to a range of days or longer; each card gives the range.` : null,
    unnested.length
      ? `In ${plural(unnested.length, 'event')} UCDP’s low, best and high estimates do not nest (the high is below the best, or the low above it). They are shown as UCDP published them.`
      : null,
    unidentified ? `${plural(unidentified, 'event')} involve${unidentified === 1 ? 's' : ''} a group UCDP has not identified.` : null,
  ].filter((x): x is string => !!x);

  // Each country with a mark of its own, for the whole-world view: what its places add up to in the release's month.
  const lands = violenceCountries(r).flatMap((c): ApiMapCountry[] => {
    const iso2 = GW_TO_ISO2[c.code];
    if (!iso2 || c.deaths < COUNTRY_MARKED) return [];
    return [
      {
        iso2,
        name: violenceName(c, countryName),
        value: c.deaths,
        step: COUNTRY_STEPS.findLast((x) => c.deaths >= x.from)?.step ?? null,
        severity: null,
        label: `${n(c.deaths)} ${countryDeaths(c)}`,
        detail: iso2 === 'IL' ? 'UCDP codes events in Gaza and the West Bank to Israel, so they are counted together.' : null,
        members: c.list.slice(0, COUNTRY_LISTED).map((e) => ({ ...member(e), label: `${e.place}: ${conflictName(e.conflict)}` })),
        more: Math.max(0, c.list.length - COUNTRY_LISTED),
        ...(iso2 === 'IL' ? { with: [PALESTINE] } : {}),
        mark: {
          // One picture for them all: what it counts is every kind of organised violence.
          symbol: 'fighting',
          lat: c.strongest.lat,
          lon: c.strongest.lon,
          others: c.next,
          // From 100 deaths to 10,000, each tenfold the same step up.
          size: Math.min(1, Math.log10(c.deaths / COUNTRY_MARKED) / 2),
          says: killedWords(c),
          bounds: boundsOf(c.places),
          placed: c.strongest.placed,
        },
      },
    ];
  });

  return {
    id: 'violence',
    state: 'shown',
    bases,
    summary: `${plural(events.length, 'event')} at ${plural(points.length, 'place')} in ${plural(countries, 'country', 'countries')}${month ? `, from UCDP’s ${month} release` : ''}: ${n(best)} deaths by UCDP’s best estimates (low ${n(low)}, high ${n(high)}).`,
    points,
    countries: lands,
    steps: COUNTRY_STEPS,
    notes,
  };
}
