/**
 * First trends: counts from the data's own dates, each with its window and,
 * only where the same data covers enough history, a baseline. No baseline is
 * ever invented: a 7-day feed gets none.
 */
import type { ApiTrend, ApiTrends } from '@tesserae/core';
import type { ClaimRecord, KevRecord, KpPoint, LaunchRecord, SatcatRecord } from '@tesserae/sources';
import { basisOf, type IntelReader } from './reader';
import { DAY, date } from './text';

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Monday 00:00 UTC of the week holding `t`. */
function weekStart(t: number): number {
  const d = new Date(t);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return midnight - ((d.getUTCDay() + 6) % 7) * DAY * 1000;
}

function dayStart(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function monthStart(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

function bucket(times: string[], ref: string, count: number, start: (t: number) => number, step: (t: number) => number): ApiTrend['series'] {
  const end = start(Date.parse(ref));
  const starts: number[] = [end];
  while (starts.length < count) starts.unshift(start(starts[0]! - 1));
  const counts = new Map(starts.map((s) => [s, 0]));
  for (const t of times) {
    const ms = Date.parse(t);
    if (!Number.isFinite(ms) || ms > Date.parse(ref)) continue;
    const s = start(ms);
    if (counts.has(s)) counts.set(s, counts.get(s)! + 1);
  }
  return starts.map((s) => ({ start: new Date(s).toISOString(), value: counts.get(s)!, partial: step(s) > Date.parse(ref) }));
}

const nextWeek = (s: number) => s + 7 * DAY * 1000;
const nextDay = (s: number) => s + DAY * 1000;
const nextMonth = (s: number) => {
  const d = new Date(s);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

function kevWeekly(r: IntelReader): ApiTrend | null {
  const src = r.source('cisa-kev');
  const kev = r.endpoint<KevRecord>('cisa-kev', 'catalog');
  if (!src || !kev) return null;
  const series = bucket(kev.records.map((k) => k.dateAdded), kev.obtainedAt, 27, weekStart, nextWeek);
  const complete = series.filter((s) => !s.partial);
  const last = series.at(-1)!;
  return {
    key: 'kev-weekly',
    domain: 'cyber',
    title: 'Additions to CISA’s exploited list',
    unit: 'vulnerabilities added per week',
    window: 'Weekly (Monday to Sunday, UTC), last 26 full weeks and this week so far',
    series,
    latest: { label: last.partial ? 'This week so far' : 'This week', value: last.value },
    baseline: { label: 'Median week, last 26 full weeks', value: median(complete.slice(-26).map((s) => s.value)) },
    note: null,
    basis: basisOf(src, { dataTime: kev.dataTime }),
    method: 'Counts list entries by their “date added”. The list is complete back to 2021, so the baseline uses the same source.',
  };
}

function quakesDaily(r: IntelReader): ApiTrend | null {
  const src = r.source('usgs-earthquakes');
  const st = r.endpoint<{ time: string }>('usgs-earthquakes', 'm45-week');
  if (!src || !st) return null;
  const series = bucket(st.records.map((q) => q.time), st.obtainedAt, 8, dayStart, nextDay);
  // The first day is cut by the feed's 7-day edge.
  series[0]!.partial = true;
  const last = series.at(-1)!;
  return {
    key: 'quakes-daily',
    domain: 'geo',
    title: 'Earthquakes of magnitude 4.5 and above',
    unit: 'earthquakes per day',
    window: 'Daily (UTC), the 7 days the USGS feed covers',
    series,
    latest: { label: 'Today so far', value: last.value },
    baseline: null,
    note: 'The feed covers 7 days only, so there is no baseline yet. Both end days are partial.',
    basis: basisOf(src, { dataTime: st.dataTime }),
    method: 'Counts events in the USGS 7-day magnitude 4.5+ feed by origin time.',
  };
}

export function kp3h(r: IntelReader): ApiTrend | null {
  const src = r.source('swpc');
  const st = r.endpoint<KpPoint>('swpc', 'kp');
  if (!src || !st || !st.records.length) return null;
  const pts = [...st.records].sort((a, b) => a.time.localeCompare(b.time));
  const last = pts.at(-1)!;
  return {
    key: 'kp-3h',
    domain: 'space',
    title: 'Planetary K index',
    unit: 'Kp, 3-hourly',
    window: 'Every 3 hours, the last 7 days',
    series: pts.map((p) => ({ start: p.time, value: p.kp, partial: p.basis !== 'observed' })),
    latest: { label: 'Latest 3-hour value', value: last.kp },
    baseline: null,
    note: 'Kp 5 is a G1 storm, Kp 6 G2, Kp 7 G3, Kp 8 G4 and Kp 9 G5.',
    basis: basisOf(src, { dataTime: st.dataTime }),
    method: 'NOAA’s observed planetary K index as published, not recomputed.',
  };
}

function launchesWeekly(r: IntelReader): ApiTrend | null {
  const src = r.source('launch-library');
  const st = r.endpoint<LaunchRecord>('launch-library', 'previous');
  if (!src || !st || !st.records.length) return null;
  const flown = st.records.filter((l) => ['Success', 'Failure', 'Partial Failure'].includes(l.status.abbrev));
  const oldest = flown.map((l) => l.net).sort()[0]!;
  const weeks = Math.max(2, Math.ceil((Date.parse(st.obtainedAt) - weekStart(Date.parse(oldest))) / (7 * DAY * 1000)));
  const series = bucket(
    flown.map((l) => l.net),
    st.obtainedAt,
    weeks,
    weekStart,
    nextWeek,
  );
  // The oldest week is cut by where the list of recent launches ends.
  series[0]!.partial = true;
  return {
    key: 'launches-weekly',
    domain: 'space',
    title: 'Orbital launch attempts',
    unit: 'launch attempts per week',
    window: `Weekly (UTC), back to the oldest of the ${flown.length} most recent launches`,
    series,
    latest: { label: 'This week so far', value: series.at(-1)!.value },
    baseline: null,
    note: 'Launch Library returns the most recent launches only, so the oldest week is partial and there is no baseline yet.',
    basis: basisOf(src, { dataTime: st.dataTime }),
    method: 'Counts launches with a final status (success, failure or partial failure) by launch time.',
  };
}

function objectsMonthly(r: IntelReader): ApiTrend | null {
  const src = r.source('celestrak-satcat');
  const st = r.endpoint<SatcatRecord>('celestrak-satcat', 'satcat');
  if (!src || !st) return null;
  const series = bucket(
    st.records.map((s) => s.launchDate).filter((d): d is string => !!d),
    st.obtainedAt,
    13,
    monthStart,
    nextMonth,
  );
  const complete = series.filter((s) => !s.partial);
  return {
    key: 'objects-monthly',
    domain: 'space',
    title: 'Objects catalogued, by launch month',
    unit: 'catalogued objects launched per month',
    window: 'Monthly (UTC), the last 12 full months and this month so far',
    series,
    latest: { label: 'This month so far', value: series.at(-1)!.value },
    baseline: { label: 'Median month, last 12 full months', value: median(complete.slice(-12).map((s) => s.value)) },
    note: 'Recent months read low: objects are often catalogued weeks or months after launch.',
    basis: basisOf(src, { dataTime: st.dataTime }),
    method: 'Counts satellite catalogue entries (payloads, rocket bodies and debris) by launch date.',
  };
}

/** Leak-site claims by the UTC day RansomLook first saw them, over the 7 days its list covers. */
export function claimsDaily(r: IntelReader): ApiTrend | null {
  const src = r.source('ransomlook');
  const st = r.endpoint<ClaimRecord>('ransomlook', 'recent');
  if (!src || !st || !st.records.length) return null;
  const series = bucket(
    st.records.map((c) => c.discovered),
    st.obtainedAt,
    8,
    dayStart,
    nextDay,
  );
  // The first day is cut by the list's 7-day edge.
  series[0]!.partial = true;
  const last = series.at(-1)!;
  return {
    key: 'claims-daily',
    domain: 'cyber',
    title: 'Ransomware leak-site claims',
    unit: 'claims first seen per day',
    window: 'Daily (UTC), the 7 days RansomLook’s list covers',
    series,
    latest: { label: `${date(last.start)}${last.partial ? ', part of the day' : ''}`, value: last.value },
    baseline: null,
    note: 'The list covers 7 days only, so there is no baseline. Both end days are partial. RansomLook gives no sector or country for a victim, so none is shown.',
    basis: basisOf(src, { dataTime: st.dataTime }),
    method: 'Counts claims by the time RansomLook first saw each post, not the time of any attack. Groups post in bursts, often weeks after an attack.',
  };
}

const TRENDS: { key: string; run: (r: IntelReader) => ApiTrend | null }[] = [
  { key: 'kev-weekly', run: kevWeekly },
  { key: 'claims-daily', run: claimsDaily },
  { key: 'quakes-daily', run: quakesDaily },
  { key: 'kp-3h', run: kp3h },
  { key: 'launches-weekly', run: launchesWeekly },
  { key: 'objects-monthly', run: objectsMonthly },
];

export function trends(r: IntelReader): ApiTrends {
  const out: ApiTrends = { trends: [], failed: [] };
  for (const t of TRENDS) {
    try {
      const trend = t.run(r);
      if (trend) out.trends.push(trend);
    } catch (e) {
      out.failed.push({ key: t.key, error: (e as Error).message });
    }
  }
  return out;
}
