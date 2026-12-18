/** Space attention rules: space weather now and ahead, close approaches to crewed stations, and launch outcomes. */
import type { ApiAttention } from '@tesserae/core';
import { scaleSeverity, type LaunchRecord } from '@tesserae/sources';
import { basisOf } from '../reader';
import { DAY, HOUR, ageSeconds, day } from '../text';
import { finish, type Rule } from './types';
import { crewedApproaches } from '../orbit';

export interface ScaleBody {
  scale: 'G' | 'S' | 'R';
  level: number | null;
  text: string | null;
  observedAt: string;
  yesterday: number | null;
  forecast: { date: string; level?: number | null; text?: string | null; minorProb?: number | null; majorProb?: number | null; prob?: number | null }[];
}

const SCALE_WORD = { G: 'Geomagnetic storm', S: 'Solar radiation storm', R: 'Radio blackout' } as const;

/** NOAA scale levels in force now. */
export const spaceWeatherNow: Rule = {
  id: 'space-weather-now',
  domain: 'space',
  title: 'Space weather in progress',
  sources: ['swpc'],
  method: [
    'Reads NOAA’s current R (radio blackout), S (solar radiation) and G (geomagnetic storm) scale levels.',
    'Raises any level above zero: levels 1 and 2 are elevated, 3 high, 4 and 5 severe, so a G4 storm outranks a batch of routine items.',
  ],
  run(ctx) {
    const src = ctx.r.source('swpc');
    if (!src) return [];
    return (['G', 'S', 'R'] as const).flatMap((k): ApiAttention[] => {
      const c = ctx.r.claim<ScaleBody>(`spacewx:${k}`, 'swpc');
      const level = c?.body.level ?? 0;
      if (!c || level < 1) return [];
      return [
        finish(ctx, {
          key: `space-weather-now:${k}`,
          subjectId: c.entityId,
          domain: 'space',
          severity: scaleSeverity(level),
          headline: `${SCALE_WORD[k]} in progress: ${k}${level}${c.body.text ? ` (${c.body.text})` : ''}`,
          reasons: [{ text: `NOAA’s current ${k} scale level is ${k}${level}; yesterday’s maximum was ${k}${c.body.yesterday ?? '?'}.`, basis: basisOf(src, { dataTime: c.dataTime }) }],
          time: c.body.observedAt,
          rule: 'space-weather-now',
        }),
      ];
    });
  },
};

/** Strong geomagnetic storms in NOAA's three-day forecast. */
export const stormForecast: Rule = {
  id: 'storm-forecast',
  domain: 'space',
  title: 'Strong storm forecast',
  sources: ['swpc'],
  method: [
    'Reads NOAA’s three-day forecast of the G scale. Raises a forecast of G3 or more as elevated: a forecast is not an observation, so it never ranks as high.',
    'Forecast R and S levels are given by NOAA only as probabilities. They appear in “Next 48 hours”, not here.',
  ],
  run(ctx) {
    const src = ctx.r.source('swpc');
    const g = ctx.r.claim<ScaleBody>('spacewx:G', 'swpc');
    if (!src || !g) return [];
    const strong = g.body.forecast.filter((f) => (f.level ?? 0) >= 3);
    if (!strong.length) return [];
    const peak = strong.reduce((a, b) => ((b.level ?? 0) > (a.level ?? 0) ? b : a));
    return [
      finish(ctx, {
        key: 'storm-forecast:G',
        subjectId: g.entityId,
        domain: 'space',
        severity: 'elevated',
        headline: `G${peak.level} geomagnetic storm forecast for ${day(peak.date)}`,
        reasons: [{ text: `NOAA forecasts G${peak.level}${peak.text ? ` (${peak.text})` : ''} for ${day(peak.date)}. A forecast, not an observation.`, basis: basisOf(src, { dataTime: g.dataTime }) }],
        time: peak.date,
        rule: 'storm-forecast',
      }),
    ];
  },
};

interface AlertBody {
  code: string | null;
  noaaScale: string | null;
  scaleLevel: number | null;
  message: string;
}

/** NOAA alerts and warnings that carry a scale level of 2 or more. */
export const spaceWeatherAlerts: Rule = {
  id: 'space-weather-alerts',
  domain: 'space',
  title: 'Space weather alerts',
  sources: ['swpc'],
  method: [
    'Reads NOAA’s alerts, watches and warnings. Raises one issued in the 24 hours before the data was obtained that states a NOAA scale of 2 or more, at that scale’s severity.',
    'Other messages, such as electron flux alerts, are shown with the space weather panel but not ranked: they carry no scale.',
  ],
  run(ctx) {
    const src = ctx.r.source('swpc');
    if (!src?.obtainedAt) return [];
    return ctx.r
      .events<AlertBody>('swpc', { type: 'alert' })
      .filter((a) => (a.body.scaleLevel ?? 0) >= 2 && ageSeconds(a.time, src.obtainedAt!) <= 24 * HOUR)
      .map((a) =>
        finish(ctx, {
          key: `space-weather-alerts:${a.id}`,
          subjectId: a.id,
          domain: 'space',
          severity: scaleSeverity(a.body.scaleLevel),
          headline: a.title,
          reasons: [{ text: `NOAA message ${a.body.code ?? ''} states scale ${a.body.noaaScale}.`.replace('  ', ' '), basis: basisOf(src) }],
          time: a.time,
          rule: 'space-weather-alerts',
        }),
      );
  },
};

/** Launch failures in the last week. */
export const launchFailures: Rule = {
  id: 'launch-failures',
  domain: 'space',
  title: 'Launch failures',
  sources: ['launch-library'],
  method: ['Reads recent launches from Launch Library 2. Raises a failure or partial failure in the 7 days before the data was obtained, as elevated.'],
  run(ctx) {
    const src = ctx.r.source('launch-library');
    if (!src?.obtainedAt) return [];
    return ctx.r
      .claims<LaunchRecord>('launch-library')
      .filter((l) => /fail/i.test(l.body.status.abbrev) && ageSeconds(l.body.net, src.obtainedAt!) <= 7 * DAY && ageSeconds(l.body.net, src.obtainedAt!) >= 0)
      .map((l) =>
        finish(ctx, {
          key: `launch-failures:${l.body.id}`,
          subjectId: l.entityId,
          domain: 'space',
          severity: 'elevated',
          headline: `${l.body.status.name}: ${l.body.name}`,
          reasons: [{ text: `${l.body.provider ?? 'The provider'} launch from ${l.body.pad.location ?? 'an unstated site'}; status “${l.body.status.name}”.`, basis: basisOf(src, { dataTime: l.dataTime }) }],
          time: l.body.net,
          rule: 'launch-failures',
          where: l.body.pad.lat !== null && l.body.pad.lon !== null ? { lat: l.body.pad.lat, lon: l.body.pad.lon, what: 'The launch pad' } : undefined,
          coded: l.body.pad.countryCode && /^[A-Z]{2}$/.test(l.body.pad.countryCode) ? [{ iso2: l.body.pad.countryCode, by: 'Launch Library' }] : undefined,
        }),
      );
  },
};

export const SPACE_RULES: Rule[] = [spaceWeatherNow, stormForecast, spaceWeatherAlerts, crewedApproaches, launchFailures];
