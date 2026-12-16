/**
 * The researched conflict layer: UCDP's newest monthly release, one mark
 * per place UCDP gives, sized by deaths. Placed only as precisely as UCDP
 * says it knows, and with UCDP's own flags for what it is still checking.
 */
import type { ApiMapLayer, ApiMapMember, ApiMapPoint } from '@tesserae/core';
import { VIOLENCE_TYPE_LABEL, conflictName, deathsText, sideName, statusText, ucdpEventId, type UcdpEvent } from '@tesserae/sources';
import { basisOf, type IntelReader } from './reader';
import { date, plural } from './text';
import type { BuiltLayer } from './map-built';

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

const n = (v: number) => v.toLocaleString('en-GB');

type Built = BuiltLayer;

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

export function violence(r: IntelReader): Built {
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
        id: `violence:${first.lat},${first.lon},${p}`,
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

  return {
    id: 'violence',
    state: 'shown',
    bases,
    summary: `${plural(events.length, 'event')} at ${plural(points.length, 'place')} in ${plural(countries, 'country', 'countries')}${month ? `, from UCDP’s ${month} release` : ''}: ${n(best)} deaths by UCDP’s best estimates (low ${n(low)}, high ${n(high)}).`,
    points,
    countries: [],
    steps: null,
    notes,
  };
}
