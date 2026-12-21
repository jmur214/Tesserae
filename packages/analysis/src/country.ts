/**
 * Countries: what each held source says about one country, and the Geo
 * screen's view across countries.
 *
 * Every record is counted under the country its source codes it to, never by
 * matching names: GDELT's FIPS 10-4 codes, UCDP's Gleditsch and Ward
 * numbers, GDACS's ISO 3166 codes, Launch Library's ISO codes, MISP's ISO
 * codes, CelesTrak's owner codes and each sanctions list's own country words,
 * each through a table read by eye and tested. Where a source gives no
 * country (USGS earthquakes, aircraft reports), the basemap's land borders
 * place the point, and the page says so. Where a source's code and the
 * position it gives disagree, the page says that too: UCDP codes events in
 * Gaza to Israel, for example.
 *
 * Each source is read once per change of stored data and indexed by country.
 * One that is not held or fails to read says so on every page and the rest
 * stand.
 */
import { entityId, type ApiAttention, type ApiBasis, type ApiCountry, type ApiCountryFact, type ApiCountryFactId, type ApiGeoKind, type ApiGeoOverview, type ApiSanctionsPanel, type Domain } from '@tesserae/core';
import {
  OWNER_COUNTRIES,
  OWNER_NAMES,
  OWNER_UNDEFINED,
  VIOLENCE_TYPE_LABEL,
  conflictName,
  listingId,
  sharedOwner,
  type InterferenceDay,
  type LaunchRecord,
  type SanctionRecord,
  type SatcatRecord,
  type SpoofPlace,
  type UcdpEvent,
} from '@tesserae/sources';
import { cellToLatLng } from 'h3-js';
import { DISPUTED_PARTIES, FIPS_ADDED, GW_TO_ISO2 } from './gazetteer/gleditsch-ward';
import type { InfraIndex } from './infra';
import { countryOf, netText, type CountryIndex } from './map';
import { gnssPercent, gnssShare, gnssStep } from './map-gnss';
import { basisOf, type IntelReader, type StoredEvent } from './reader';
import { outages as outageRule } from './rules/geo';
import { SANCTION_SOURCES, type SanctionsIndex } from './sanctions';
import { DAY, ageSeconds, date, list, plural } from './text';
import type { ThreatIndex } from './threat';

export interface BasemapCountry {
  iso2: string;
  iso3: string;
  fips: string | null;
  name: string;
}

export interface CountryContext {
  r: IntelReader;
  /** The basemap's countries: the one list of country IDs and names. */
  countries: BasemapCountry[];
  /** The ISO code of the country whose land holds a point, or null over water. */
  isoAt(lat: number, lon: number): string | null;
  /** Natural Earth's breakaway and disputed areas, with its notes. */
  disputed: { id: string; name: string; note: string | null }[];
  basemapAsOf: string;
  infra(): InfraIndex;
  ipCountries(): CountryIndex;
  threat(): ThreatIndex;
  sanctions(): SanctionsIndex;
}

type FactBody = Omit<ApiCountryFact, 'id' | 'domain' | 'title' | 'method' | 'bases' | 'state'> & { state?: ApiCountryFact['state'] };

/** One source, read once and indexed by the country it codes each record to. */
interface Slice<T> {
  state: 'held' | 'not-held' | 'failed';
  bases: ApiBasis[];
  byIso: Map<string, T[]>;
  /** The period every count covers, in words. */
  period: string;
  /** Why it is not held, or how it failed. */
  reason: string | null;
  /** Records coded here but placed in another country by their position, and the reverse. */
  codedHereElsewhere: Map<string, Map<string, number>>;
  placedHereCoded: Map<string, Map<string, number>>;
  /** Records whose code the tables do not place, with the codes. */
  unplaced: Map<string, number>;
  /** Subjects the brief may raise, to the country they are counted under. */
  subjects: Map<string, string>;
}

interface FactDef<T> {
  id: ApiCountryFactId;
  domain: Domain;
  title: string;
  method: string;
  /** How the Geo screen shows it across countries; null to leave it off that screen. */
  signal: Signal<T> | null;
  prepare(ctx: CountryContext, tables: Tables): Slice<T>;
  /** A clause for the page's lead when there is something to say, or null. Only geopolitical signals have one. */
  lead?: (rows: T[], s: Slice<T>, iso2: string, names: Names) => string | null;
  render(rows: T[], iso2: string, slice: Slice<T>, names: Names): FactBody;
}

type Names = (iso2: string) => string;

interface Signal<T> {
  label: string;
  /** What `value` counts. */
  unit: string;
  orderedBy: string;
  /** Zero means nothing to show for the country. */
  value: (rows: T[]) => number;
  /** Larger first; ties by value, then name. Defaults to the value. */
  rank?: (rows: T[]) => number;
  /** The one number the order mostly follows, for drawing. Defaults to the rank. */
  measure?: (rows: T[]) => number;
  text: (rows: T[]) => string;
}

interface Tables {
  fips: (code: string | null) => string | null;
  iso3: (code: string | null) => string | null;
  known: Set<string>;
}

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (lat: number, lon: number) => `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;
const ITEMS = 5;
/** Recent listings shown per list: UK regime names are long, so fewer than other item lists. */
const RECENT_SHOWN = 3;
/** "on 3 Oct 2026", or "from 1 Oct 2026 to 31 Oct 2026". Dates are UTC days. */
const span = (first: string, last: string) => (first === last ? `on ${date(`${first}T00:00:00Z`)}` : `from ${date(`${first}T00:00:00Z`)} to ${date(`${last}T00:00:00Z`)}`);

function newSlice<T>(state: Slice<T>['state'], bases: ApiBasis[], period: string, reason: string | null = null): Slice<T> {
  return { state, bases, byIso: new Map(), period, reason, codedHereElsewhere: new Map(), placedHereCoded: new Map(), unplaced: new Map(), subjects: new Map() };
}

function push<T>(m: Map<string, T[]>, k: string, v: T): void {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
}

function bump(m: Map<string, Map<string, number>>, a: string, b: string): void {
  const inner = m.get(a) ?? new Map<string, number>();
  inner.set(b, (inner.get(b) ?? 0) + 1);
  m.set(a, inner);
}

/** Count a record under its coded country, and note where its own position puts it if that differs. */
function place<T>(s: Slice<T>, row: T, coded: string | null, code: string, at: string | null): string | null {
  if (!coded) {
    s.unplaced.set(code, (s.unplaced.get(code) ?? 0) + 1);
    return null;
  }
  push(s.byIso, coded, row);
  if (at && at !== coded) {
    bump(s.codedHereElsewhere, coded, at);
    bump(s.placedHereCoded, at, coded);
  }
  return coded;
}

/** Sentences on where a source's coding and its positions disagree, for one country. `what` is singular: "event". */
function disagreement(s: Slice<unknown>, iso2: string, total: number, what: string, source: string, names: Names): string[] {
  const out: string[] = [];
  const where = (m: [string, number][]) => list(m.map(([c, k]) => (m.length > 1 ? `${names(c)} (${n(k)})` : names(c))));
  const away = [...(s.codedHereElsewhere.get(iso2) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const awayN = away.reduce((a, [, k]) => a + k, 0);
  if (awayN) {
    const subject = awayN === total ? (total === 1 ? `The one ${what} is` : `All ${n(total)} ${what}s are`) : `${n(awayN)} of these ${n(total)} ${what}s ${awayN === 1 ? 'is' : 'are'}`;
    out.push(
      `${subject} placed, by the position ${source} gives, in ${where(away)} on the basemap’s borders. ${awayN === 1 ? 'It is' : 'They are'} counted here because ${source} codes ${awayN === 1 ? 'it' : 'them'} to ${names(iso2)}.`,
    );
  }
  const here = [...(s.placedHereCoded.get(iso2) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const hereN = here.reduce((a, [, k]) => a + k, 0);
  if (hereN) {
    out.push(
      `${source} places ${hereN === 1 ? `one more ${what}` : `${n(hereN)} more ${what}s`} in ${names(iso2)} but codes ${hereN === 1 ? 'it' : 'them'} to ${where(here)}, so ${hereN === 1 ? 'it is' : 'they are'} counted there.`,
    );
  }
  return out;
}

const none = (summary: string, extra: Partial<FactBody> = {}): FactBody => ({ state: 'none', summary, figures: [], items: [], more: 0, notes: [], link: null, ...extra });

/* ------------------------------------------------------------------ */
/* Geopolitics                                                         */
/* ------------------------------------------------------------------ */

const ucdp: FactDef<UcdpEvent> = {
  id: 'ucdp',
  domain: 'geo',
  title: 'Researched conflict events',
  method:
    'UCDP’s candidate events, counted under the country UCDP codes each to (its Gleditsch and Ward number). Deaths are UCDP’s best estimate, with its low and high. Candidate events are UCDP’s monthly release: it may revise or drop them in its yearly dataset.',
  signal: {
    label: 'Researched conflict',
    unit: 'events',
    orderedBy: 'UCDP’s best estimate of deaths',
    value: (rows) => rows.length,
    rank: (rows) => rows.reduce((a, e) => a + e.best, 0),
    text: (rows) => {
      const best = rows.reduce((a, e) => a + e.best, 0);
      return `${n(best)} ${best === 1 ? 'death' : 'deaths'} in ${plural(rows.length, 'event')}`;
    },
  },
  prepare(ctx) {
    const src = ctx.r.source('ucdp-candidate');
    const st = ctx.r.endpoint<UcdpEvent>('ucdp-candidate', 'candidate');
    if (!src || !st) return newSlice('not-held', [], '', 'No UCDP data is held.');
    const starts = st.records.map((e) => e.dateStart).sort();
    const ends = st.records.map((e) => e.dateEnd).sort();
    const releases = [...new Set(st.records.map((e) => e.release))].sort();
    const s = newSlice<UcdpEvent>(
      'held',
      [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })],
      starts.length ? `UCDP ${releases.length === 1 ? `release ${releases[0]}` : `releases ${list(releases)}`}: events from ${date(`${starts[0]}T00:00:00Z`)} to ${date(`${ends.at(-1)}T00:00:00Z`)}` : 'UCDP holds no events',
    );
    for (const e of st.records) place(s, e, GW_TO_ISO2[e.countryCode] ?? null, `${e.countryCode} ${e.country}`, e.wherePrec === 6 ? null : ctx.isoAt(e.lat, e.lon));
    return s;
  },
  lead: (rows, s, iso2, names) => {
    if (!rows.length) {
      const here = [...(s.placedHereCoded.get(iso2) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1]);
      const k = here.reduce((a, [, x]) => a + x, 0);
      return k ? `UCDP places ${plural(k, 'event')} here but codes ${k === 1 ? 'it' : 'them'} to ${list(here.map(([c]) => names(c)))}` : null;
    }
    const best = rows.reduce((a, e) => a + e.best, 0);
    const first = rows.map((e) => e.dateStart).sort()[0]!;
    const last = rows.map((e) => e.dateEnd).sort().at(-1)!;
    return `UCDP counts ${n(best)} ${best === 1 ? 'death' : 'deaths'} in ${plural(rows.length, 'event')} ${span(first, last)}`;
  },
  render(rows, iso2, s, names) {
    if (!rows.length) {
      // Events UCDP places here but codes elsewhere are on the map, so the card links there when there are any.
      const notes = disagreement(s as Slice<unknown>, iso2, 0, 'event', 'UCDP', names);
      return none(`UCDP codes no event to ${names(iso2)} in ${s.period.replace(/^UCDP /, 'its ')}.`, { notes, link: notes.length ? { label: 'On the map', to: `/map?on=violence&window=all&country=${iso2}` } : null });
    }
    const sum = (f: (e: UcdpEvent) => number) => rows.reduce((a, e) => a + f(e), 0);
    const best = sum((e) => e.best);
    const byType = new Map<number, number>();
    for (const e of rows) byType.set(e.type, (byType.get(e.type) ?? 0) + 1);
    const byConflict = new Map<string, UcdpEvent[]>();
    for (const e of rows) push(byConflict, e.conflictId, e);
    const conflicts = [...byConflict.values()]
      .map((es) => ({ es, best: es.reduce((a, e) => a + e.best, 0) }))
      .sort((a, b) => b.best - a.best || b.es.length - a.es.length);
    const first = rows.map((e) => e.dateStart).sort()[0]!;
    const last = rows.map((e) => e.dateEnd).sort().at(-1)!;
    const checking = rows.filter((e) => e.status !== 'Clear').length;
    const countryOnly = rows.filter((e) => e.wherePrec === 6).length;
    const unnested = rows.filter((e) => e.best > e.high || e.low > e.best).length;
    return {
      summary: `${plural(rows.length, 'event')} ${span(first, last)}, with ${n(best)} ${best === 1 ? 'death' : 'deaths'} by UCDP’s best estimate.`,
      figures: [
        { label: 'Events', value: n(rows.length) },
        { label: 'Deaths, best estimate', value: n(best) },
        { label: 'Low and high estimates', value: `${n(sum((e) => e.low))} and ${n(sum((e) => e.high))}${rows.length > 1 ? ', summed as UCDP gives them' : ''}` },
        {
          label: 'Kinds',
          value: [...byType]
            .sort((a, b) => b[1] - a[1])
            .map(([t, k]) => `${VIOLENCE_TYPE_LABEL[t as 1 | 2 | 3].toLowerCase()} ${n(k)}`)
            .join(', '),
        },
      ],
      items: conflicts.slice(0, ITEMS).map((c) => ({
        id: `ucdp-conflict:${c.es[0]!.conflictId}`,
        label: conflictName(c.es[0]!.conflict),
        detail: `${plural(c.es.length, 'event')}, ${n(c.best)} ${c.best === 1 ? 'death' : 'deaths'} (best estimate)`,
        time: null,
        open: null,
        href: null,
      })),
      more: Math.max(0, conflicts.length - ITEMS),
      notes: [
        ...disagreement(s as Slice<unknown>, iso2, rows.length, 'event', 'UCDP', names),
        countryOnly ? `${plural(countryOnly, 'event')} UCDP places only at the country, not at a location.` : null,
        checking ? `UCDP is still checking ${plural(checking, 'event')}.` : null,
        unnested ? `In ${plural(unnested, 'event')} UCDP’s low, best and high estimates do not nest (the high is below the best, or the low above it), so the summed best can fall outside the summed low and high. They are shown as UCDP published them.` : null,
      ].filter((x): x is string => !!x),
      link: { label: 'On the map', to: `/map?on=violence&window=all&country=${iso2}` },
    };
  },
};

type GdeltBody = { action: string | null; place: string | null; geoPrecision: string | null; countryFips?: string | null; sources: number | null };

const gdelt: FactDef<StoredEvent<GdeltBody>> = {
  id: 'gdelt',
  domain: 'geo',
  title: 'News-coded conflict',
  method:
    'GDELT’s material-conflict events from the newest day of news held, counted under the country GDELT codes each place to (FIPS 10-4, mapped to ISO through Natural Earth’s table). Coded by machine from news reports and not verified: one incident reported many times can appear as several events.',
  signal: { label: 'News-coded conflict', unit: 'coded events', orderedBy: 'coded events', value: (rows) => rows.length, text: (rows) => plural(rows.length, 'coded event') },
  prepare(ctx, t) {
    const src = ctx.r.source('gdelt-events');
    if (!src?.obtainedAt) return newSlice('not-held', [], '', 'No GDELT data is held.');
    const all = ctx.r.events<GdeltBody>('gdelt-events', { type: 'conflict' }).filter((e) => e.location);
    const newest = all.map((e) => e.time).sort().at(-1);
    const recent = newest ? all.filter((e) => ageSeconds(e.time, newest) < DAY) : [];
    const files = new Set(recent.map((e) => e.time));
    const from = recent.map((e) => e.time).sort()[0];
    const s = newSlice<StoredEvent<GdeltBody>>(
      'held',
      [basisOf(src)],
      !newest
        ? 'GDELT coded no material conflict in the files held'
        : files.size === 1
          ? `the newest 15 minutes of news held, processed at ${newest.slice(11, 16)} UTC on ${date(newest)}`
          : `news processed ${date(from!)} ${from!.slice(11, 16)} to ${date(newest)} ${newest.slice(11, 16)} UTC`,
    );
    for (const e of recent) {
      const code = e.body.countryFips ?? null;
      place(s, e, t.fips(code), code ?? 'none', e.body.geoPrecision === 'country' ? null : ctx.isoAt(e.location!.lat, e.location!.lon));
    }
    return s;
  },
  lead: (rows) => (rows.length ? `GDELT coded ${plural(rows.length, 'conflict event')} from the newest news held` : null),
  render(rows, iso2, s, names) {
    if (!rows.length) return none(`GDELT coded no material conflict to ${names(iso2)} in ${s.period}.`, { notes: disagreement(s as Slice<unknown>, iso2, 0, 'event', 'GDELT', names) });
    const byAction = new Map<string, number>();
    for (const e of rows) byAction.set(e.body.action ?? 'Other', (byAction.get(e.body.action ?? 'Other') ?? 0) + 1);
    const byPlace = new Map<string, StoredEvent<GdeltBody>[]>();
    for (const e of rows) push(byPlace, `${e.body.place ?? 'Unnamed place'}${e.body.geoPrecision === 'country' ? ' (country only)' : ''}`, e);
    const places = [...byPlace].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    return {
      summary: `${plural(rows.length, 'coded event')} at ${plural(byPlace.size, 'place')}, from ${s.period}. Reported, not verified.`,
      figures: [
        {
          label: 'Actions',
          value: [...byAction]
            .sort((a, b) => b[1] - a[1])
            .map(([a, k]) => `${a.toLowerCase()} ${n(k)}`)
            .join(', '),
        },
      ],
      items: places.slice(0, ITEMS).map(([label, es]) => ({
        id: `gdelt-place:${label}`,
        label,
        detail: plural(es.length, 'coded event'),
        time: es.map((e) => e.time).sort().at(-1)!,
        open: es.length === 1 ? es[0]!.id : null,
        href: null,
      })),
      more: Math.max(0, places.length - ITEMS),
      notes: disagreement(s as Slice<unknown>, iso2, rows.length, 'event', 'GDELT', names),
      link: { label: 'On the map', to: `/map?on=conflict&window=all&country=${iso2}` },
    };
  },
};

type HazardBody = { alertLevel: string; hazard: string; eventType: string; isCurrent: boolean; countries: string | null; iso3?: string | null };

const hazards: FactDef<StoredEvent<HazardBody>> = {
  id: 'hazards',
  domain: 'geo',
  title: 'Disaster alerts',
  method:
    'GDACS orange and red alerts that are current or ended in the 30 days before the data was obtained, counted under the one country code GDACS gives each alert. An alert that names several countries is counted under that code only, and its full list of countries is shown with it.',
  signal: {
    label: 'Disaster alerts',
    unit: 'alerts',
    orderedBy: 'red alerts, then orange',
    value: (rows) => rows.length,
    rank: (rows) => rows.filter((e) => e.body.alertLevel.toLowerCase() === 'red').length * 1000 + rows.length,
    measure: (rows) => rows.length,
    text: (rows) => {
      const red = rows.filter((e) => e.body.alertLevel.toLowerCase() === 'red').length;
      return [red ? `${n(red)} red` : null, rows.length - red ? `${n(rows.length - red)} orange` : null].filter(Boolean).join(', ') + (rows.length === 1 ? ' alert' : ' alerts');
    },
  },
  prepare(ctx, t) {
    const src = ctx.r.source('gdacs');
    if (!src?.obtainedAt) return newSlice('not-held', [], '', 'No GDACS data is held.');
    const ref = src.obtainedAt;
    const s = newSlice<StoredEvent<HazardBody>>('held', [basisOf(src)], `alerts current or ended since ${date(new Date(Date.parse(ref) - 30 * DAY * 1000).toISOString())}`);
    for (const e of ctx.r.events<HazardBody>('gdacs', { type: 'hazard' })) {
      if (!(e.body.isCurrent || ageSeconds(e.endTime ?? e.time, ref) <= 30 * DAY)) continue;
      const iso = place(s, e, t.iso3(e.body.iso3 ?? null), e.body.iso3 ?? 'none', null);
      if (iso) s.subjects.set(e.id, iso);
    }
    return s;
  },
  lead: (rows) => (rows.length ? `GDACS has ${hazards.signal!.text(rows)}` : null),
  render(rows, iso2, s, names) {
    if (!rows.length) return none(`GDACS codes no orange or red alert to ${names(iso2)} among ${s.period}.`);
    const sorted = [...rows].sort((a, b) => Number(b.body.isCurrent) - Number(a.body.isCurrent) || (b.endTime ?? b.time).localeCompare(a.endTime ?? a.time));
    const current = rows.filter((e) => e.body.isCurrent).length;
    return {
      summary: `${plural(rows.length, 'orange or red alert')}: ${n(current)} current, ${n(rows.length - current)} ended in the 30 days before the data.`,
      figures: [],
      items: sorted.slice(0, ITEMS).map((e) => ({
        id: e.id,
        label: e.title,
        detail: [`${e.body.alertLevel} alert`, e.body.isCurrent ? 'current' : e.endTime ? `ended ${date(e.endTime)}` : null, e.body.countries && e.body.countries.includes(',') ? `names ${e.body.countries.replace(/,\s*,/g, ',').replace(/,\s*$/, '')}` : null]
          .filter(Boolean)
          .join(' · '),
        time: e.time,
        open: e.id,
        href: null,
      })),
      more: Math.max(0, rows.length - ITEMS),
      notes: [],
      link: { label: 'On the map', to: `/map?on=hazards&window=all&country=${iso2}` },
    };
  },
};

type QuakeBody = { magnitude: number | null; magnitudeType: string | null; depthKm: number | null; pagerAlert: string | null };

/** A quake, and the country its USGS title names when that is another country than the one its epicentre is in. */
type QuakeRow = StoredEvent<QuakeBody> & { titleNames: string | null };

const quakes: FactDef<QuakeRow> = {
  id: 'quakes',
  domain: 'geo',
  title: 'Earthquakes',
  method:
    'USGS gives no country for an earthquake, so each is placed by its epicentre on the basemap’s land borders, at 1:50m. Offshore earthquakes are on the map but counted under no country.',
  signal: null,
  prepare(ctx) {
    const src = ctx.r.source('usgs-earthquakes');
    if (!src?.obtainedAt) return newSlice('not-held', [], '', 'No earthquake data is held.');
    const all = ctx.r.events<QuakeBody>('usgs-earthquakes', { type: 'earthquake' }).filter((q) => q.location);
    const times = all.map((q) => q.time).sort();
    const s = newSlice<QuakeRow>('held', [basisOf(src)], times.length ? `USGS’s feeds held, ${date(times[0]!)} to ${date(times.at(-1)!)}` : 'USGS’s feeds held');
    // USGS titles a quake by a nearby place ("79 km SE of Phek, India"): matched by exact basemap name only to explain a title, never to place.
    const byName = new Map(ctx.countries.map((c) => [c.name, c.iso2]));
    for (const q of all) {
      const at = ctx.isoAt(q.location!.lat, q.location!.lon);
      if (at) {
        const named = byName.get(q.title.split(', ').at(-1) ?? '');
        push(s.byIso, at, { ...q, titleNames: named && named !== at ? named : null });
        s.subjects.set(q.id, at);
      } else s.unplaced.set('water', (s.unplaced.get('water') ?? 0) + 1);
    }
    return s;
  },
  render(rows, iso2, s, names) {
    if (!rows.length) return none(`No earthquake epicentre on ${names(iso2)}’s land in ${s.period}.`);
    const sorted = [...rows].sort((a, b) => (b.body.magnitude ?? 0) - (a.body.magnitude ?? 0) || b.time.localeCompare(a.time));
    const top = sorted[0]!;
    return {
      summary: `${plural(rows.length, 'earthquake')} with an epicentre on its land in ${s.period}; the largest M ${top.body.magnitude?.toFixed(1) ?? '?'}.`,
      figures: [],
      items: sorted.slice(0, ITEMS).map((q) => ({
        id: q.id,
        label: q.title,
        detail: [q.body.magnitude !== null ? `M ${q.body.magnitude.toFixed(1)}` : null, q.body.depthKm !== null ? `depth ${Math.round(q.body.depthKm)} km` : null, q.body.pagerAlert ? `PAGER ${q.body.pagerAlert}` : null]
          .filter(Boolean)
          .join(' · '),
        time: q.time,
        open: q.id,
        href: null,
      })),
      more: Math.max(0, rows.length - ITEMS),
      notes: (() => {
        const across = sorted.filter((q) => q.titleNames).length;
        return across
          ? [`USGS titles ${across === 1 ? 'one of these by a place' : `${n(across)} of these by places`} in ${list([...new Set(sorted.flatMap((q) => (q.titleNames ? [names(q.titleNames)] : [])))].sort())}, near the epicentre: ${across === 1 ? 'it is' : 'they are'} counted where the epicentre is.`]
          : [];
      })(),
      link: { label: 'On the map', to: `/map?on=quakes&window=all&country=${iso2}` },
    };
  },
};

type OutageBody = { entityType: string; entityCode: string; datasource: string; signal: string; durationSeconds: number; ongoing: boolean };
type OutageRow = { e: StoredEvent<OutageBody>; raised: ApiAttention | null };

const outages: FactDef<OutageRow> = {
  id: 'outages',
  domain: 'geo',
  title: 'Internet outages',
  method:
    'IODA’s country-level outage events, under the country IODA names (ISO codes). Shown as the brief raises them: an outage under way for 2 hours or more, or one that ended in the last 24 hours after 6 hours or more; telescope-only detections, and outages one signal starts in step across many countries, are left out as the brief explains.',
  signal: {
    label: 'Internet outages',
    unit: 'outages the brief raises',
    orderedBy: 'outages a second signal confirms, then the rest',
    value: (rows) => new Set(rows.flatMap((r) => (r.raised ? [r.raised.key] : []))).size,
    rank: (rows) => (rows.some((r) => r.raised?.severity === 'high') ? 2 : 1),
    text: (rows) => (rows.some((r) => r.raised?.severity === 'high') ? 'an outage two signals show' : 'an outage one signal shows'),
  },
  prepare(ctx) {
    const src = ctx.r.source('ioda');
    if (!src?.obtainedAt)
      return newSlice('not-held', [], '', 'No IODA data is held. Its terms do not allow its data to be shared, so no sample is bundled: collect it on this computer to see outages.');
    const raisedBy = new Map<string, ApiAttention>();
    for (const item of outageRule.run({ r: ctx.r, watched: new Set(), since: null })) for (const id of [item.subjectId, ...item.children.map((c) => c.subjectId)]) raisedBy.set(id, item);
    const all = ctx.r.events<OutageBody>('ioda', { type: 'outage' }).filter((e) => e.body.entityType === 'country');
    const times = all.map((e) => e.time).sort();
    const s = newSlice<OutageRow>('held', [basisOf(src)], times.length ? `outages starting ${date(times[0]!)} to ${date(times.at(-1)!)}` : 'IODA’s window');
    for (const e of all) {
      const iso = place(s, { e, raised: raisedBy.get(e.id) ?? null }, /^[A-Z]{2}$/.test(e.body.entityCode) ? e.body.entityCode : null, e.body.entityCode, null);
      if (iso) s.subjects.set(e.id, iso);
    }
    return s;
  },
  lead: (rows) => (rows.some((r) => r.raised) ? `IODA shows ${outages.signal!.text(rows)}, raised in the brief` : null),
  render(rows, iso2, s, names) {
    if (!rows.length) return none(`IODA lists no country-level outage for ${names(iso2)} among ${s.period}.`);
    const raised = [...new Map(rows.flatMap((r) => (r.raised ? [[r.raised.key, r.raised] as const] : []))).values()];
    const telescope = rows.filter((r) => r.e.body.datasource === 'merit-nt').length;
    if (!raised.length)
      return none(
        `IODA holds ${plural(rows.length, 'country-level outage event')} for ${names(iso2)}, ${s.period}, and none meets the brief’s test${telescope ? `; ${n(telescope)} ${telescope === 1 ? 'is' : 'are'} telescope-only` : ''}.`,
      );
    return {
      summary: raised.map((r) => r.headline).join(' '),
      figures: [],
      items: raised.flatMap((r) => [
        { id: r.subjectId, label: rows.find((x) => x.e.id === r.subjectId)?.e.title ?? r.headline, detail: r.reasons[0]?.text ?? null, time: r.time, open: r.subjectId, href: null },
        ...r.children.map((c) => ({ id: c.subjectId, label: c.label, detail: c.detail, time: c.time, open: c.subjectId, href: null })),
      ]),
      more: 0,
      notes: [`IODA holds ${plural(rows.length, 'country-level outage event')} for ${names(iso2)} in all, ${s.period}.`],
      link: { label: 'On the map', to: `/map?on=outages&window=all&country=${iso2}` },
    };
  },
};

type GnssRow = { h: string; aircraft: number; affected: number; share: number; step: number; lat: number; lon: number };

const gnss: FactDef<GnssRow> = {
  id: 'gnss',
  domain: 'geo',
  title: 'GNSS interference, from aircraft',
  method:
    'Tesserae’s reduction of one day of adsb.lol’s open aircraft archive: in each H3 cell, the share of aircraft whose reported position accuracy dropped from good to poor. A cell is counted under the country whose land holds its centre, so a cell on a border counts for one country only. A sign of jamming or spoofing, not proof.',
  signal: {
    label: 'GNSS interference',
    unit: 'cells at 2% or more',
    orderedBy: 'cells over 10%, then cells at 2 to 10%',
    value: (rows) => rows.filter((c) => c.step > 0).length,
    rank: (rows) => rows.filter((c) => c.step === 2).length * 100000 + rows.filter((c) => c.step === 1).length,
    measure: (rows) => rows.filter((c) => c.step === 2).length,
    text: (rows) => {
      const strong = rows.filter((c) => c.step === 2).length;
      const light = rows.filter((c) => c.step === 1).length;
      return [strong ? `${plural(strong, 'cell')} over 10%` : null, light ? `${strong ? n(light) : plural(light, 'cell')} at 2 to 10%` : null].filter(Boolean).join(', ');
    },
  },
  prepare(ctx) {
    const src = ctx.r.source('adsb-history');
    const st = ctx.r.endpoint<InterferenceDay>('adsb-history', 'day');
    const d = st?.records[0];
    if (!src || !st || !d) return newSlice('not-held', [], '', 'No aircraft accuracy data is held.');
    const s = newSlice<GnssRow>('held', [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })], `${date(`${d.day}T00:00:00Z`)} (UTC)`);
    for (const [h, aircraft, affected] of d.cells) {
      const [lat, lon] = cellToLatLng(h);
      const at = ctx.isoAt(lat, lon);
      const share = gnssShare(aircraft, affected);
      if (at) push(s.byIso, at, { h, aircraft, affected, share, step: gnssStep(share), lat, lon });
      else s.unplaced.set('water', (s.unplaced.get('water') ?? 0) + 1);
    }
    return s;
  },
  lead: (rows, s) => {
    const strong = rows.filter((c) => c.step === 2).length;
    const light = rows.filter((c) => c.step === 1).length;
    if (!strong && !light) return null;
    return `on ${s.period} aircraft reported GNSS interference ${strong ? `over 10% in ${plural(strong, 'cell')}` : `at 2 to 10% in ${plural(light, 'cell')}`}`;
  },
  render(rows, iso2, s, names) {
    if (!rows.length) return none(`adsb.lol’s receivers heard no aircraft reporting accuracy over ${names(iso2)} on ${s.period}.`);
    const strong = rows.filter((c) => c.step === 2);
    const light = rows.filter((c) => c.step === 1);
    const shaded = [...strong, ...light].sort((a, b) => b.share - a.share || b.aircraft - a.aircraft);
    return {
      summary: shaded.length
        ? `On ${s.period}: ${[strong.length ? `${plural(strong.length, 'cell')} where over 10% of aircraft reported accuracy dropping from good to poor` : null, light.length ? `${plural(light.length, 'cell')} ${strong.length ? 'with' : 'where'} 2 to 10%${strong.length ? '' : ' of aircraft reported accuracy dropping from good to poor'}` : null].filter(Boolean).join(', and ')}, of ${plural(rows.length, 'cell')} where aircraft were heard.`
        : `On ${s.period}: aircraft were heard in ${plural(rows.length, 'cell')}, and none had 2% or more reporting accuracy dropping from good to poor.`,
      figures: [
        { label: 'Over 10%', value: n(strong.length) },
        { label: '2 to 10%', value: n(light.length) },
        { label: 'Aircraft heard in', value: plural(rows.length, 'cell') },
      ],
      items: shaded.slice(0, ITEMS).map((c) => ({
        id: c.h,
        label: `${gnssPercent(c.share)} of aircraft, centre ${deg(c.lat, c.lon)}`,
        detail: `${n(c.affected)} of ${plural(c.aircraft, 'aircraft', 'aircraft')} reported accuracy dropping from good to poor${c.aircraft < 10 ? ' · few aircraft' : ''}`,
        time: null,
        open: null,
        href: null,
      })),
      more: Math.max(0, shaded.length - ITEMS),
      // The share leaves one aircraft out, as GPSJam does, so it is lower than the plain fraction beside it.
      notes: shaded[0] ? [`Each share leaves one aircraft out, as GPSJam does, so ${n(shaded[0].affected)} of ${n(shaded[0].aircraft)} counts as ${gnssPercent(shaded[0].share)}.`] : [],
      link: { label: 'On the map', to: `/map?on=gnss&window=all&country=${iso2}` },
    };
  },
};

const spoofing: FactDef<SpoofPlace> = {
  id: 'spoofing',
  domain: 'geo',
  title: 'GNSS spoofing, from aircraft',
  method:
    'Places where two or more aircraft at cruise height, by barometric altitude, reported barely moving at one point for five minutes or more, from the same day of aircraft reports. Counted under the country whose land holds the place; places over water are on the map only.',
  signal: {
    label: 'GNSS spoofing',
    unit: 'places',
    orderedBy: 'aircraft affected',
    value: (rows) => rows.length,
    rank: (rows) => rows.reduce((a, p) => a + p.aircraft, 0),
    text: (rows) => `${plural(rows.length, 'place')}, ${plural(rows.reduce((a, p) => a + p.aircraft, 0), 'aircraft', 'aircraft')}`,
  },
  prepare(ctx) {
    const src = ctx.r.source('adsb-history');
    const st = ctx.r.endpoint<InterferenceDay>('adsb-history', 'day');
    const d = st?.records[0];
    if (!src || !st || !d) return newSlice('not-held', [], '', 'No aircraft position data is held.');
    const s = newSlice<SpoofPlace>('held', [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })], `${date(`${d.day}T00:00:00Z`)} (UTC)`);
    for (const p of d.spoofing.places) {
      const at = ctx.isoAt(p.lat, p.lon);
      if (at) push(s.byIso, at, p);
      else s.unplaced.set('water', (s.unplaced.get('water') ?? 0) + 1);
    }
    return s;
  },
  lead: (rows, s) => (rows.length ? `on ${s.period} ${plural(rows.reduce((a, p) => a + p.aircraft, 0), 'aircraft', 'aircraft')} showed signs of GNSS spoofing at ${plural(rows.length, 'place')}` : null),
  render(rows, iso2, s, names) {
    if (!rows.length) return none(`No spoofing place found on ${names(iso2)}’s land on ${s.period}.`);
    const sorted = [...rows].sort((a, b) => b.aircraft - a.aircraft);
    const hm = (t: string) => t.slice(11, 16);
    return {
      summary: `On ${s.period}, ${plural(rows.reduce((a, p) => a + p.aircraft, 0), 'aircraft', 'aircraft')} at cruise height reported barely moving at ${plural(rows.length, 'place')}, in groups of two or more.`,
      figures: [],
      items: sorted.slice(0, ITEMS).map((p) => ({
        id: `spoof-${p.lat}-${p.lon}`,
        label: `${p.aircraft} aircraft at ${deg(p.lat, p.lon)}`,
        detail: `${hm(p.from)} to ${hm(p.to)} UTC${p.jumpedIn ? ` · ${p.jumpedIn} jumped there faster than any aircraft can fly` : ''}`,
        time: p.from,
        open: null,
        href: null,
      })),
      more: Math.max(0, rows.length - ITEMS),
      notes: [],
      link: { label: 'On the map', to: `/map?on=spoofing&window=all&country=${iso2}` },
    };
  },
};

type SanctionRow = { rec: SanctionRecord; sourceId: string; named: boolean; flagged: boolean };

/** The EU writes its own programme codes; the others write names. */
const programmesOf = (rec: SanctionRecord) => (rec.list === 'eu' ? rec.programmes.map((p) => `EU programme ${p}`) : rec.programmes);

/** A stored sample that ships with Tesserae is a subset of its list; a local-only list's sample is the whole list, kept on this machine. */
const isSubset = (b: ApiBasis) => b.mode === 'sample' && (SANCTION_SOURCES.find((x) => x.sourceId === b.sourceId)?.subset ?? true);

/** What each stored sample holds, from its capture: counts of a bundled sample describe the subset, not the list. */
const SAMPLE_SUBSET: Record<string, string> = {
  'ofac-sdn': 'A stored subset with no individuals: every ship, every entity naming a digital-currency address or website, every cyber listing, and the 400 newest others.',
  'uk-sanctions': 'A stored subset with no individuals: every ship, every entity with a UN reference, and every entity designated or updated in the 90 days before the file’s date, so recent listings are in it by design.',
  'eu-sanctions': 'A stored subset with no persons: every entry with an IMO number or a UN reference, and every enterprise designated in the 90 days before the file’s date, so recent listings are in it by design.',
  'un-sanctions': 'A copy of the whole list, kept on this machine only: the UN’s terms do not allow it to be redistributed, so none is bundled.',
  'eu-ships': 'The whole list as the law stood when captured: Annex XLII of the consolidated text, with the acts since applied. The annex gives no flag or country, so it places no ship.',
};

const sanctions: FactDef<SanctionRow> = {
  id: 'sanctions',
  domain: 'geo',
  title: 'Sanctions listings',
  method:
    'Listings on OFAC’s SDN list, the UK Sanctions List, the EU consolidated list and, where a copy is held on this machine, the UN Security Council list, that name the country: an entity’s address, a person’s nationality, or a ship’s flag. Counted by each list’s own country words, through a table per list; the EU gives its own codes. Individuals’ addresses are not kept, so they never place a person. The EU’s list of banned ships gives no flag or country, so it names no country here.',
  signal: null,
  prepare(ctx) {
    const idx = ctx.sanctions();
    if (!idx.lists.length) return newSlice('not-held', [], '', 'No sanctions list is held.');
    const s = newSlice<SanctionRow>('held', idx.lists.map((l) => l.basis), 'the lists held');
    const sourceOf = new Map(idx.lists.map((l) => [l.list, l.sourceId]));
    for (const rec of idx.byId.values()) {
      const by = new Map<string, { named: boolean; flagged: boolean }>();
      for (const p of rec.places) {
        if (!p.code) {
          s.unplaced.set(p.name, (s.unplaced.get(p.name) ?? 0) + 1);
          continue;
        }
        const v = by.get(p.code) ?? { named: false, flagged: false };
        if (p.role === 'flag') v.flagged = true;
        else v.named = true;
        by.set(p.code, v);
      }
      for (const [code, v] of by) push(s.byIso, code, { rec, sourceId: sourceOf.get(rec.list) ?? rec.list, ...v });
    }
    return s;
  },
  render(rows, iso2, s, names) {
    if (!rows.length) return none(`None of the lists held names ${names(iso2)}.`);
    const lists = [...new Set(rows.map((r) => r.sourceId))];
    const per = s.bases
      .map((b) => {
        const rs = rows.filter((r) => r.sourceId === b.sourceId);
        return { b, named: rs.filter((r) => r.named).length, flagged: rs.filter((r) => r.flagged).length };
      })
      .filter((x) => x.named || x.flagged);
    const programmes = new Map<string, number>();
    for (const r of rows) for (const p of programmesOf(r.rec)) programmes.set(p, (programmes.get(p) ?? 0) + 1);
    const dated = [...rows].sort((a, b) => (b.rec.designated ?? '').localeCompare(a.rec.designated ?? '') || Number(b.rec.listId) - Number(a.rec.listId));
    const named = rows.filter((r) => r.named).length;
    const flagged = rows.filter((r) => r.flagged).length;
    return {
      summary: `${plural(rows.length, 'listing')} on ${plural(lists.length, 'list')} ${rows.length === 1 ? 'names' : 'name'} ${names(iso2)}: ${n(named)} by address or nationality${flagged ? `, ${plural(flagged, 'ship')} by flag` : ''}.`,
      figures: per.map((x) => ({
        label: x.b.sourceName,
        value: [x.named ? `${n(x.named)} by address or nationality` : null, x.flagged ? `${plural(x.flagged, 'ship')} by flag` : null].filter(Boolean).join(', '),
      })),
      items: dated.slice(0, ITEMS).map((r) => {
        const id = listingId(r.rec.list, r.rec.listId);
        return {
          id,
          label: r.rec.name,
          detail: [r.rec.subject === 'vessel' ? 'ship' : r.rec.subject, r.flagged && !r.named ? 'by flag' : null, programmesOf(r.rec).slice(0, 2).join(', '), s.bases.find((b) => b.sourceId === r.sourceId)?.sourceName ?? null]
            .filter(Boolean)
            .join(' · '),
          time: r.rec.designated,
          open: null,
          href: `/investigate?q=${encodeURIComponent(id)}`,
        };
      }),
      more: Math.max(0, rows.length - ITEMS),
      notes: [
        programmes.size
          ? `Programmes most named: ${[...programmes]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 4)
              .map(([p, k]) => `${p} (${n(k)})`)
              .join(', ')}.`
          : null,
        s.bases.some(isSubset) ? 'The bundled samples are subsets of their lists, chosen when they were captured and with no individuals: their counts describe the subsets, not the lists.' : null,
      ].filter((x): x is string => !!x),
      link: null,
    };
  },
};

/* ------------------------------------------------------------------ */
/* Cyber                                                               */
/* ------------------------------------------------------------------ */

type C2Row = { ip: string; labels: Set<string> };

const c2: FactDef<C2Row> = {
  id: 'c2',
  domain: 'cyber',
  title: 'Command-and-control servers',
  method:
    'Addresses the command-and-control lists name, placed by sapics’ server-country table. It estimates where a server is, often a rented one, not who runs it, and says nothing about the state.',
  signal: null,
  prepare(ctx) {
    const idx = ctx.infra();
    const cs = ctx.ipCountries();
    const bases = [idx.c2Basis, cs.basis].filter((b): b is ApiBasis => !!b);
    if (!idx.c2Basis) return newSlice('not-held', bases, '', 'No command-and-control list is held.');
    if (!cs.basis) return newSlice('not-held', bases, '', 'No IP-to-country data is held, so addresses cannot be placed.');
    const addresses = new Map<string, Set<string>>();
    for (const listings of idx.c2.values())
      for (const l of listings) {
        const ip = l.host.kind === 'ip' ? l.host.host : l.host.ip;
        if (!ip) continue;
        const labels = addresses.get(ip) ?? new Set<string>();
        labels.add(l.host.familyName ?? l.host.label);
        addresses.set(ip, labels);
      }
    const s = newSlice<C2Row>('held', bases, 'the past 30 days of listings');
    for (const [ip, labels] of addresses) place(s, { ip, labels }, countryOf(cs, ip), 'unplaced', null);
    return s;
  },
  render(rows, iso2, _s, names) {
    if (!rows.length) return none(`The lists held place no command-and-control address in ${names(iso2)}.`);
    const fam = new Map<string, number>();
    for (const r of rows) for (const l of r.labels) fam.set(l, (fam.get(l) ?? 0) + 1);
    const top = [...fam].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return {
      summary: `${plural(rows.length, 'listed address', 'listed addresses')} placed in ${names(iso2)}, an estimate of where the servers are.`,
      figures: [],
      items: top.slice(0, ITEMS).map(([label, k]) => ({ id: `c2:${label}`, label, detail: plural(k, 'address', 'addresses'), time: null, open: null, href: null })),
      more: Math.max(0, top.length - ITEMS),
      notes: [],
      link: { label: 'On the map', to: `/map?on=c2&window=all&country=${iso2}` },
    };
  },
};

type ActorRow = { uuid: string; name: string; sponsor: string | null };

const actors: FactDef<ActorRow> = {
  id: 'actors',
  domain: 'cyber',
  title: 'Threat actors said to operate from it',
  method: 'MISP’s threat-actor galaxy, which gives an ISO code for where an actor is said to operate from. Community statements of varying age and evidence: not a finding about the state.',
  signal: null,
  prepare(ctx) {
    const t = ctx.threat();
    const basis = t.mispBasis;
    if (!basis) return newSlice('not-held', [], '', 'No MISP galaxy is held.');
    const s = newSlice<ActorRow>('held', [basis], 'MISP’s galaxy');
    for (const a of t.mispActors.values()) if (a.country) push(s.byIso, a.country, { uuid: a.uuid, name: a.name, sponsor: a.sponsor });
    return s;
  },
  render(rows, iso2, _s, names) {
    if (!rows.length) return none(`MISP’s galaxy places no threat actor in ${names(iso2)}.`);
    const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name));
    return {
      summary: `MISP’s galaxy says ${plural(rows.length, 'threat actor')} ${rows.length === 1 ? 'operates' : 'operate'} from ${names(iso2)}.`,
      figures: [],
      items: sorted.slice(0, ITEMS).map((a) => {
        const id = entityId('actor', `misp:${a.uuid}`);
        return { id, label: a.name, detail: a.sponsor ? `Suspected sponsor: ${a.sponsor}` : null, time: null, open: null, href: `/investigate?q=${encodeURIComponent(id)}` };
      }),
      more: Math.max(0, rows.length - ITEMS),
      notes: [],
      link: { label: 'In Investigate', to: `/investigate?q=${encodeURIComponent(entityId('country', iso2))}` },
    };
  },
};

/* ------------------------------------------------------------------ */
/* Space                                                               */
/* ------------------------------------------------------------------ */

type LaunchRow = { l: LaunchRecord; upcoming: boolean };

const launches: FactDef<LaunchRow> = {
  id: 'launches',
  domain: 'space',
  title: 'Launches from its pads',
  method: 'Launch Library 2’s launches, recent and due, counted under the country Launch Library gives for each pad (ISO codes). Times are given only as precisely as Launch Library states them.',
  signal: null,
  prepare(ctx) {
    const src = ctx.r.source('launch-library');
    const up = ctx.r.endpoint<LaunchRecord>('launch-library', 'upcoming');
    const prev = ctx.r.endpoint<LaunchRecord>('launch-library', 'previous');
    if (!src || (!up && !prev)) return newSlice('not-held', [], '', 'No launch data is held.');
    const st = up ?? prev!;
    const s = newSlice<LaunchRow>('held', [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })], 'Launch Library’s recent and upcoming launches');
    // A launch can be in both lists when one was captured before it flew: the list with its outcome wins.
    const flown = new Set((prev?.records ?? []).map((l) => l.id));
    for (const [rows, upcoming] of [
      [(up?.records ?? []).filter((l) => !flown.has(l.id)), true],
      [prev?.records ?? [], false],
    ] as const)
      for (const l of rows) place(s, { l, upcoming }, l.pad.countryCode && /^[A-Z]{2}$/.test(l.pad.countryCode) ? l.pad.countryCode : null, l.pad.countryCode ?? 'none', null);
    return s;
  },
  render(rows, iso2, _s, names) {
    if (!rows.length) return none(`Launch Library lists no recent or upcoming launch from a pad in ${names(iso2)}.`);
    const up = rows.filter((r) => r.upcoming).sort((a, b) => a.l.net.localeCompare(b.l.net));
    const past = rows.filter((r) => !r.upcoming).sort((a, b) => b.l.net.localeCompare(a.l.net));
    const shown = [...up, ...past];
    return {
      summary: `${plural(up.length, 'launch', 'launches')} listed as upcoming and ${plural(past.length, 'recent launch', 'recent launches')} from pads in ${names(iso2)}.`,
      figures: [],
      items: shown.slice(0, ITEMS).map(({ l, upcoming }) => ({
        id: entityId('launch', l.id),
        label: l.name,
        detail: [upcoming ? 'listed as upcoming' : l.status.name, netText(l.net, l.netPrecision), l.pad.name].filter(Boolean).join(' · '),
        // The detail gives the time as precisely as Launch Library states it; a bare time would claim the minute.
        time: null,
        open: null,
        href: null,
      })),
      more: Math.max(0, shown.length - ITEMS),
      notes: [],
      link: { label: 'Space screen', to: '/space' },
    };
  },
};

type ObjectRow = { owner: string; objectType: string; shared: boolean };

const objects: FactDef<ObjectRow> = {
  id: 'objects',
  domain: 'space',
  title: 'Objects in orbit registered to it',
  method:
    'CelesTrak’s satellite catalogue: objects not yet decayed, counted under the countries behind each owner code. Shared owners (“China/Brazil”) are counted apart. International organisations and companies are no country’s.',
  signal: null,
  prepare(ctx) {
    const src = ctx.r.source('celestrak-satcat');
    const st = ctx.r.endpoint<SatcatRecord>('celestrak-satcat', 'satcat');
    if (!src || !st) return newSlice('not-held', [], '', 'No satellite catalogue is held.');
    const s = newSlice<ObjectRow>('held', [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })], 'the catalogue held');
    for (const o of st.records) {
      if (o.decayDate || !o.owner) continue;
      const shared = sharedOwner(o.owner);
      const cs = OWNER_COUNTRIES[o.owner] ?? [];
      if (!cs.length) s.unplaced.set(o.owner, (s.unplaced.get(o.owner) ?? 0) + 1);
      for (const c of cs) push(s.byIso, c, { owner: o.owner, objectType: o.objectType, shared });
    }
    return s;
  },
  render(rows, iso2, _s, names) {
    if (!rows.length) return none(`CelesTrak’s catalogue holds no object in orbit registered to ${names(iso2)}.`);
    const sole = rows.filter((r) => !r.shared);
    const shared = rows.filter((r) => r.shared);
    const kind = (t: string) => sole.filter((r) => r.objectType === t).length;
    const owners = [...new Set(rows.map((r) => r.owner))];
    return {
      summary: `${plural(sole.length, 'object')} in orbit registered to ${names(iso2)}${shared.length ? `, and ${n(shared.length)} it shares with another owner` : ''}.`,
      figures: [
        { label: 'Payloads', value: n(kind('PAY')) },
        { label: 'Rocket bodies', value: n(kind('R/B')) },
        { label: 'Debris', value: n(kind('DEB')) },
        { label: 'Owner codes', value: owners.map((o) => `${o} (${OWNER_NAMES[o] ?? 'not on CelesTrak’s list'})`).join('; ') },
      ],
      items: [],
      more: 0,
      notes: [
        owners.includes('CIS') ? 'CelesTrak’s code CIS stands for the former Soviet Union and Russia together: Soviet-era objects are counted here.' : null,
        owners.includes('CZCH') ? 'CelesTrak’s code CZCH stands for the Czech Republic and the former Czechoslovakia together.' : null,
        ...owners.filter((o) => OWNER_UNDEFINED.has(o)).map((o) => `The catalogue uses the code ${o}, which CelesTrak’s list of owners does not define; it is read as the ISO 3166 code for ${names(iso2)}, whose satellites carry it.`),
      ].filter((x): x is string => !!x),
      link: { label: 'Orbit globe', to: '/orbit' },
    };
  },
};

/* ------------------------------------------------------------------ */
/* The rollup                                                          */
/* ------------------------------------------------------------------ */

const FACTS: FactDef<unknown>[] = [ucdp, gdelt, hazards, quakes, outages, gnss, spoofing, sanctions, c2, actors, launches, objects] as FactDef<unknown>[];

export const COUNTRY_FACT_IDS: ApiCountryFactId[] = FACTS.map((f) => f.id);

export interface CountryRollup {
  names: Map<string, BasemapCountry>;
  /** Names, from a source's own words, for codes the basemap does not hold (Gibraltar is too small for it). */
  otherNames: Map<string, string>;
  slices: Map<ApiCountryFactId, Slice<unknown>>;
  disputed: CountryContext['disputed'];
  basemapAsOf: string;
  /** Every entry each sanctions list holds, by source, whether or not it names a country. */
  sanctionRecords: Map<string, SanctionRecord[]>;
}

/** Read every source once and index it by country. A source that throws is marked failed; the rest stand. */
export function buildCountryRollup(ctx: CountryContext): CountryRollup {
  const names = new Map(ctx.countries.map((c) => [c.iso2, c]));
  const byFips = new Map(ctx.countries.filter((c) => c.fips).map((c) => [c.fips!, c.iso2]));
  for (const [f, iso] of Object.entries(FIPS_ADDED)) if (!byFips.has(f)) byFips.set(f, iso);
  const byIso3 = new Map(ctx.countries.map((c) => [c.iso3, c.iso2]));
  const tables: Tables = {
    fips: (code) => (code ? (byFips.get(code) ?? null) : null),
    iso3: (code) => (code ? (byIso3.get(code) ?? null) : null),
    known: new Set(names.keys()),
  };
  const slices = new Map<ApiCountryFactId, Slice<unknown>>();
  for (const f of FACTS) {
    try {
      slices.set(f.id, f.prepare(ctx, tables));
    } catch (e) {
      slices.set(f.id, newSlice('failed', [], '', `It could not be read: ${(e as Error).message}`));
    }
  }
  const otherNames = new Map<string, string>();
  const held = slices.get('sanctions')?.state === 'held';
  for (const rec of held ? ctx.sanctions().byId.values() : [])
    for (const p of rec.places) if (p.code && !names.has(p.code) && !otherNames.has(p.code)) otherNames.set(p.code, p.name);
  const sanctionRecords = new Map<string, SanctionRecord[]>();
  if (held) {
    const sourceOf = new Map(ctx.sanctions().lists.map((l) => [l.list, l.sourceId]));
    for (const rec of ctx.sanctions().byId.values()) push(sanctionRecords, sourceOf.get(rec.list) ?? rec.list, rec);
  }
  return { names, otherNames, slices, disputed: ctx.disputed, basemapAsOf: ctx.basemapAsOf, sanctionRecords };
}

function nameOf(roll: CountryRollup): Names {
  return (iso2) => roll.names.get(iso2)?.name ?? roll.otherNames.get(iso2) ?? iso2;
}

function factFor(roll: CountryRollup, f: FactDef<unknown>, iso2: string): ApiCountryFact {
  const s = roll.slices.get(f.id)!;
  const head = { id: f.id, domain: f.domain, title: f.title, method: f.method, bases: s.bases };
  if (s.state !== 'held') {
    return { ...head, state: s.state, summary: s.reason ?? 'Not held.', figures: [], items: [], more: 0, notes: [], link: null };
  }
  try {
    const b = f.render(s.byIso.get(iso2) ?? [], iso2, s, nameOf(roll));
    return { ...head, ...b, state: b.state ?? 'shown' };
  } catch (e) {
    return { ...head, state: 'failed', summary: `This could not be worked out: ${(e as Error).message}`, figures: [], items: [], more: 0, notes: [], link: null };
  }
}

/** The country page. `raised` is the brief's geo items; those the same attribution places here are kept. */
export function countryPage(roll: CountryRollup, iso2: string, raised: ApiAttention[]): ApiCountry | null {
  const c = roll.names.get(iso2.toUpperCase());
  if (!c) return null;
  const facts = FACTS.map((f) => factFor(roll, f, c.iso2));
  const subjects = new Map<string, string>();
  for (const s of roll.slices.values()) for (const [id, iso] of s.subjects) subjects.set(id, iso);
  const mine = raised.filter((a) => [a.subjectId, ...a.children.map((x) => x.subjectId)].some((id) => subjects.get(id) === c.iso2));
  const parts = FACTS.flatMap((f) => {
    const s = roll.slices.get(f.id)!;
    if (s.state !== 'held' || !f.lead) return [];
    try {
      return [f.lead(s.byIso.get(c.iso2) ?? [], s, c.iso2, nameOf(roll))].filter((x): x is string => !!x);
    } catch {
      return [];
    }
  });
  for (let i = parts.length - 1; i > 0; i--) {
    const on = /^on [^,;]+?\(UTC\) /.exec(parts[i]!)?.[0];
    if (on && parts[i - 1]!.startsWith(on)) parts[i] = parts[i]!.slice(on.length);
  }
  const head = mine.length ? `The brief raises ${plural(mine.length, 'item')} here. ` : '';
  const lead = parts.length
    ? `${head}${parts[0]![0]!.toUpperCase()}${parts[0]!.slice(1)}${parts.length > 1 ? `; ${parts.slice(1, 3).join('; ')}` : ''}.`
    : `${head}No held source reports conflict, a disaster alert, an outage or GNSS interference for ${c.name}.`;
  return {
    iso2: c.iso2,
    iso3: c.iso3,
    name: c.name,
    lead,
    raised: mine,
    disputed: roll.disputed.filter((d) => (DISPUTED_PARTIES[d.id] ?? []).includes(c.iso2)).map((d) => ({ name: d.name, note: d.note ?? 'Natural Earth gives no note.' })),
    facts,
    basemap: { asOf: roll.basemapAsOf, note: 'Borders are Natural Earth’s de facto lines, not an endorsement of any claim.' },
  };
}

/* ------------------------------------------------------------------ */
/* The Geo screen                                                      */
/* ------------------------------------------------------------------ */

const SIGNALS = FACTS.filter((f) => f.signal) as (FactDef<unknown> & { signal: Signal<unknown> })[];
const LEADERS = 5;

export function geoOverview(roll: CountryRollup): ApiGeoOverview {
  const names = nameOf(roll);
  const all = [...roll.names.values()];
  const kinds = SIGNALS.map((f): ApiGeoKind => {
    const s = roll.slices.get(f.id)!;
    const head = { id: f.id, label: f.signal.label, unit: f.signal.unit, orderedBy: f.signal.orderedBy };
    if (s.state !== 'held') return { ...head, period: s.reason ?? '', state: s.state, countries: 0, leaders: [], bases: s.bases };
    const rank = f.signal.rank ?? f.signal.value;
    const measure = f.signal.measure ?? rank;
    const scored = all
      .map((c) => ({ c, rows: s.byIso.get(c.iso2) ?? [] }))
      .map((x) => ({ ...x, value: f.signal.value(x.rows) }))
      .filter((x) => x.value > 0)
      .map((x) => ({ ...x, rank: rank(x.rows) }))
      .sort((a, b) => b.rank - a.rank || b.value - a.value || a.c.name.localeCompare(b.c.name));
    return {
      ...head,
      period: s.period,
      state: 'shown',
      countries: scored.length,
      leaders: scored.slice(0, LEADERS).map((x) => ({ iso2: x.c.iso2, name: x.c.name, value: x.value, measure: measure(x.rows), text: f.signal.text(x.rows) })),
      bases: s.bases,
    };
  });
  const countries = all
    .map((c) => ({
      iso2: c.iso2,
      name: c.name,
      signals: SIGNALS.flatMap((f) => {
        const s = roll.slices.get(f.id)!;
        if (s.state !== 'held') return [];
        const rows = s.byIso.get(c.iso2) ?? [];
        const value = f.signal.value(rows);
        return value > 0 ? [{ id: f.id, label: f.signal.label, value, text: f.signal.text(rows) }] : [];
      }),
    }))
    .filter((c) => c.signals.length)
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    lead: geoLead(kinds, countries.length),
    kinds,
    countries,
    index: all.map((c) => ({ iso2: c.iso2, name: c.name })).sort((a, b) => a.name.localeCompare(b.name)),
    sanctions: sanctionsPanel(roll, names),
    notes: [
      'Each source counts a record under the country it codes it to; aircraft reports, which carry no country, are placed by where they are. Each kind covers its own period, given with it.',
      'The kinds are never added up or ranked against each other: they differ in what they measure, how they are gathered and how much they miss.',
    ],
  };
}

function geoLead(kinds: ApiGeoKind[], withSignal: number): string {
  const k = (id: ApiCountryFactId) => kinds.find((x) => x.id === id && x.state === 'shown' && x.leaders.length);
  const names = (x: ApiGeoKind) => list(x.leaders.slice(0, 3).map((l) => l.name));
  const parts: string[] = [];
  const u = k('ucdp');
  if (u) parts.push(`UCDP’s researched conflict counts the most deaths in ${names(u)}`);
  const g = k('gnss');
  if (g) parts.push(`aircraft reported the most GNSS interference over ${names(g)}`);
  const h = k('hazards');
  if (parts.length < 2 && h) parts.push(`GDACS has disaster alerts in ${plural(h.countries, 'country', 'countries')}`);
  if (!parts.length) return withSignal ? `${plural(withSignal, 'country', 'countries')} show at least one signal.` : 'No held source reports conflict, a disaster alert, an outage or GNSS interference for any country.';
  return `${parts[0]![0]!.toUpperCase()}${parts[0]!.slice(1)}${parts[1] ? `; ${parts[1]}` : ''}.`;
}

function sanctionsPanel(roll: CountryRollup, names: Names): ApiSanctionsPanel {
  const s = roll.slices.get('sanctions') as Slice<SanctionRow> | undefined;
  if (!s || s.state !== 'held') return { lists: [], countries: [], notes: [s?.reason ?? 'No sanctions list is held.'] };
  const all = new Map<string, { rec: SanctionRecord; sourceId: string }>();
  for (const rows of s.byIso.values()) for (const r of rows) all.set(listingId(r.rec.list, r.rec.listId), r);
  const lists = s.bases.map((b) => {
    const placed = [...all.values()].filter((r) => r.sourceId === b.sourceId).length;
    const recs = roll.sanctionRecords.get(b.sourceId) ?? [];
    const dated = b.dataTime && recs.some((r) => r.designated);
    const since = dated ? new Date(Date.parse(b.dataTime!) - 90 * DAY * 1000).toISOString().slice(0, 10) : null;
    const recent = since ? recs.filter((r) => r.designated && r.designated >= since).sort((a, c) => c.designated!.localeCompare(a.designated!) || a.name.localeCompare(c.name)) : [];
    return {
      sourceId: b.sourceId,
      name: b.sourceName,
      entries: recs.length,
      placed,
      basis: b,
      sampleNote: b.mode === 'sample' ? (SAMPLE_SUBSET[b.sourceId] ?? 'A stored subset of the list.') : null,
      subset: isSubset(b),
      recent: recent.slice(0, RECENT_SHOWN).map((r) => ({
        id: listingId(r.list, r.listId),
        label: r.name,
        detail: [r.subject === 'vessel' ? 'ship' : r.subject, programmesOf(r)[0], r.places.filter((p) => p.code).map((p) => names(p.code!))[0]].filter(Boolean).join(' · '),
        time: `${r.designated}T00:00:00Z`,
      })),
      recentCount: since ? recent.length : null,
    };
  });
  const countries = [...s.byIso]
    .map(([iso2, rows]) => ({
      iso2,
      name: names(iso2),
      named: rows.filter((r) => r.named).length,
      flagged: rows.filter((r) => r.flagged).length,
      byList: s.bases
        .map((b) => ({ sourceId: b.sourceId, named: rows.filter((r) => r.sourceId === b.sourceId && r.named).length, flagged: rows.filter((r) => r.sourceId === b.sourceId && r.flagged).length }))
        .filter((x) => x.named || x.flagged),
    }))
    .sort((a, b) => b.named + b.flagged - (a.named + a.flagged) || a.name.localeCompare(b.name))
    .slice(0, 8);
  const unplacedN = [...s.unplaced.values()].reduce((a, k) => a + k, 0);
  return {
    lists,
    countries,
    notes: [
      'A listing can name several countries, so the counts overlap. Ships are counted by the flag the list gives; flags it calls false are not counted.',
      unplacedN ? `${plural(unplacedN, 'mention')} of a region, an unknown or a false flag ${unplacedN === 1 ? 'is' : 'are'} not placed: ${list([...s.unplaced.keys()].sort().map((k) => `“${k}”`))}.` : null,
      lists.some((l) => l.recentCount === null) ? 'OFAC’s list carries no listing dates, so it has no “recent” list here.' : null,
      s.bases.some((b) => b.sourceId === 'un-sanctions') ? null : 'The UN Security Council list is not held. Its terms allow personal, non-commercial use only, so it is fetched only into a copy on your machine, and is used once that copy exists.',
    ].filter((x): x is string => !!x),
  };
}
