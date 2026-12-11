/**
 * The Space screen's space weather and launches, read straight from what the
 * sources published. Effects are NOAA's own words; nothing is restated.
 */
import type { ApiCondition, ApiLaunch, ApiLaunches, ApiScaleForecastDay, ApiScaleKey, ApiScaleNow, ApiSpaceAlert, ApiSpaceWeather } from '@tesserae/core';
import { entityId } from '@tesserae/core';
import { SCALE_EFFECTS, SCALE_EFFECTS_SOURCE, SCALE_TITLES, scaleEffect } from '@tesserae/sources';
import type { FlareStatus, FluxPoint, Forecast3Day, LaunchRecord, MagPoint, ScaleDay, SolarWindPoint } from '@tesserae/sources';
import { basisOf, type IntelReader } from './reader';
import { DAY, ageSeconds } from './text';
import { kp3h } from './trends';

export const ALERT_DAYS = 7;

/** Lines after "Potential Impacts:" in a NOAA message, as written. */
export function potentialImpacts(message: string): string[] {
  const text = message.replace(/\r\n/g, '\n');
  const at = text.indexOf('Potential Impacts:');
  if (at < 0) return [];
  return text
    .slice(at + 'Potential Impacts:'.length)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * The forecasters' "Rationale:" paragraph for each scale in the 3-day
 * forecast: section A is geomagnetic (G), B solar radiation (S), C radio
 * blackouts (R).
 */
export function rationales(forecast: string): Partial<Record<ApiScaleKey, string>> {
  const out: Partial<Record<ApiScaleKey, string>> = {};
  const text = forecast.replace(/\r\n/g, '\n');
  const sections = text.split(/\n(?=[ABC]\. NOAA )/);
  for (const sec of sections) {
    const key = sec.startsWith('A. ') ? 'G' : sec.startsWith('B. ') ? 'S' : sec.startsWith('C. ') ? 'R' : null;
    if (!key) continue;
    const m = /Rationale:\s*([\s\S]*?)(?:\n\s*\n|$)/.exec(sec);
    if (m) out[key] = m[1]!.replace(/\s*\n\s*/g, ' ').trim();
  }
  return out;
}

const pct = (v: number | null | undefined) => (typeof v === 'number' ? v : null);

/** Two significant figures, without pretending to more. */
function sig2(v: number): string {
  if (v === 0) return '0';
  const d = Math.max(0, 1 - Math.floor(Math.log10(Math.abs(v))));
  return v.toFixed(Math.min(d, 4));
}

/** The latest record with a usable value, by time. */
function latestBy<T extends { time: string }>(records: readonly T[], ok: (r: T) => boolean): T | null {
  let best: T | null = null;
  for (const r of records) if (ok(r) && (!best || r.time > best.time)) best = r;
  return best;
}

const L1_KM = 1_500_000;

function conditions(r: IntelReader): ApiCondition[] {
  const out: ApiCondition[] = [];
  const wind = r.endpoint<SolarWindPoint>('swpc', 'wind');
  const w = wind ? latestBy(wind.records, (x) => x.active && x.speed !== null) : null;
  if (w && w.speed !== null) {
    const minutes = Math.round(L1_KM / w.speed / 60 / 5) * 5;
    out.push({
      key: 'wind',
      label: 'Solar wind speed',
      value: `${Math.round(w.speed)} km/s`,
      time: w.time,
      note: `Measured upstream of Earth at L1 by ${w.source}. At this speed it arrives in roughly ${minutes} minutes: an estimate from the 1.5 million km distance.`,
    });
  }
  const mag = r.endpoint<MagPoint>('swpc', 'mag');
  const m = mag ? latestBy(mag.records, (x) => x.active && x.bzGsm !== null) : null;
  if (m && m.bzGsm !== null) {
    out.push({
      key: 'bz',
      label: 'Magnetic field Bz',
      value: `${m.bzGsm > 0 ? '+' : m.bzGsm < 0 ? '−' : ''}${Math.abs(m.bzGsm).toFixed(1)} nT`,
      time: m.time,
      note: 'North–south part of the solar wind’s magnetic field (GSM). Southward, negative values let more energy into Earth’s field.',
    });
  }
  const flares = r.endpoint<FlareStatus>('swpc', 'flares');
  const f = flares ? latestBy(flares.records, (x) => !!x.currentClass) : null;
  if (f?.currentClass) {
    out.push({
      key: 'xray',
      label: 'Solar X-ray level',
      value: f.currentClass,
      time: f.time,
      note: `GOES X-ray class now. NOAA’s R1 begins at M1.${f.maxClass && f.maxTime ? ` Latest flare peaked at ${f.maxClass} at ${f.maxTime.slice(11, 16)} UTC.` : ''}`,
    });
  }
  const protons = r.endpoint<FluxPoint>('swpc', 'protons');
  const p = protons ? latestBy(protons.records, (x) => x.energy === '>=10 MeV') : null;
  if (p) {
    out.push({
      key: 'protons',
      label: 'Protons ≥10 MeV',
      value: `${sig2(p.flux)} pfu`,
      time: p.time,
      note: 'GOES integral proton flux. NOAA’s S1 begins at 10 pfu.',
    });
  }
  return out;
}

export function spaceWeather(r: IntelReader): ApiSpaceWeather {
  const src = r.source('swpc');
  const effects = { source: { ...SCALE_EFFECTS_SOURCE }, levels: SCALE_EFFECTS.map((e) => ({ ...e, effects: e.effects.map((x) => ({ ...x })) })) };
  const empty: ApiSpaceWeather = { observedAt: null, scales: [], forecast: [], forecastIssued: null, kp: null, conditions: [], alerts: [], alertDays: ALERT_DAYS, effects, basis: null };
  if (!src) return empty;

  const scales = r.endpoint<ScaleDay>('swpc', 'scales');
  const days = scales?.records ?? [];
  const now = days.find((d) => d.offsetDays === 0);
  const yesterday = days.find((d) => d.offsetDays === -1);
  const fc = r.endpoint<Forecast3Day>('swpc', 'forecast')?.records[0] ?? null;
  const why = fc ? rationales(fc.text) : {};

  const scaleNow = (k: ApiScaleKey): ApiScaleNow => {
    const key = k.toLowerCase() as 'g' | 's' | 'r';
    const level = now ? now[key].scale : null;
    return {
      scale: k,
      title: SCALE_TITLES[k],
      level,
      text: now ? now[key].text : null,
      yesterday: yesterday ? yesterday[key].scale : null,
      effect: level && level > 0 ? scaleEffect(k, level) : null,
      rationale: why[k] ?? null,
    };
  };

  const forecast: ApiScaleForecastDay[] = days
    .filter((d) => d.offsetDays > 0)
    .sort((a, b) => a.offsetDays - b.offsetDays)
    .map((d) => ({ date: d.time, g: { level: d.g.scale, text: d.g.text }, rMinorPct: pct(d.r.minorProb), rMajorPct: pct(d.r.majorProb), sPct: pct(d.s.prob) }));

  const alertsAt = r.endpoint('swpc', 'alerts')?.obtainedAt ?? src.obtainedAt;
  const alerts: ApiSpaceAlert[] = r
    .events<{ code: string | null; serial: string | null; noaaScale: string | null; message: string }>('swpc', { type: 'alert' })
    .filter((a) => !alertsAt || (ageSeconds(a.time, alertsAt) <= ALERT_DAYS * DAY && ageSeconds(a.time, alertsAt) >= -DAY))
    .sort((a, b) => b.time.localeCompare(a.time))
    .map((a) => ({
      id: a.id,
      issued: a.time,
      code: a.body.code,
      serial: a.body.serial,
      headline: a.title,
      noaaScale: a.body.noaaScale,
      impacts: potentialImpacts(a.body.message),
      message: a.body.message.replace(/\r\n/g, '\n'),
    }));

  return {
    observedAt: now?.time ?? null,
    scales: (['R', 'S', 'G'] as const).map(scaleNow),
    forecast,
    forecastIssued: fc?.issued ?? null,
    kp: kp3h(r),
    conditions: conditions(r),
    alerts,
    alertDays: ALERT_DAYS,
    effects,
    basis: basisOf(src, { dataTime: scales?.dataTime ?? src.dataTime }),
  };
}

const toLaunch = (l: LaunchRecord): ApiLaunch => ({
  id: l.id,
  subjectId: entityId('launch', l.id),
  name: l.name,
  net: l.net,
  netPrecision: l.netPrecision,
  windowStart: l.windowStart,
  windowEnd: l.windowEnd,
  status: { ...l.status },
  provider: l.provider,
  rocket: l.rocket,
  mission: { ...l.mission },
  pad: { name: l.pad.name, location: l.pad.location, countryCode: l.pad.countryCode },
  lastUpdated: l.lastUpdated,
});

export function launches(r: IntelReader, limit = 12): ApiLaunches {
  const src = r.source('launch-library');
  const up = r.endpoint<LaunchRecord>('launch-library', 'upcoming');
  const prev = r.endpoint<LaunchRecord>('launch-library', 'previous');
  // The upcoming list keeps a launch for a while after it flies; once it has an outcome it belongs with the recent ones.
  const flown = new Set(['Success', 'Failure', 'Partial Failure']);
  const upcoming = [...(up?.records ?? [])].filter((l) => !flown.has(l.status.abbrev)).sort((a, b) => a.net.localeCompare(b.net)).slice(0, limit);
  const recent = [...(prev?.records ?? [])].sort((a, b) => b.net.localeCompare(a.net)).slice(0, limit);
  return {
    upcoming: upcoming.map(toLaunch),
    recent: recent.map(toLaunch),
    upcomingBasis: src && up ? basisOf(src, { dataTime: up.dataTime, obtainedAt: up.obtainedAt }) : null,
    recentBasis: src && prev ? basisOf(src, { dataTime: prev.dataTime, obtainedAt: prev.obtainedAt }) : null,
    notes: [
      'NET means “no earlier than”: launch times often move, sometimes by days. Each time is shown to the precision the source gives.',
      'Launch Library 2 is a community-maintained database run by The Space Devs, not the launch providers’ own statements.',
    ],
  };
}
