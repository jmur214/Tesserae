/** Geopolitics and hazards attention rules for M1. */
import type { ApiAttention, ApiReason, Severity } from '@tesserae/core';
import { SEVERITY_ORDER } from '@tesserae/core';
import { gdacsSeverity, pagerSeverity } from '@tesserae/sources';
import { basisOf, type StoredEvent } from '../reader';
import { DAY, HOUR, ageSeconds, day, duration, list, plural } from '../text';
import { fusionRule } from '../fusion/findings';
import { finish, type Rule } from './types';

interface QuakeBody {
  magnitude: number | null;
  place: string | null;
  depthKm: number | null;
  pagerAlert: string | null;
  tsunamiFlag: boolean;
}

/** Earthquakes with an expected human impact, by USGS's own PAGER estimate. */
export const quakeImpact: Rule = {
  id: 'quake-impact',
  domain: 'geo',
  title: 'Earthquakes with expected impact',
  sources: ['usgs-earthquakes'],
  method: [
    'Reads USGS earthquakes of magnitude 4.5 and above from the last 7 days, and significant earthquakes from the last 30.',
    'Raises an earthquake from the last 72 hours by its USGS PAGER alert, which estimates fatalities and losses: yellow is elevated, orange high, red severe. A magnitude 7.0 or larger event with no PAGER alert yet is elevated.',
    'The USGS “tsunami” field only says the event is large and oceanic. It is not a tsunami warning, and this rule never treats it as one.',
  ],
  run(ctx) {
    const src = ctx.r.source('usgs-earthquakes');
    if (!src?.obtainedAt) return [];
    return ctx.r
      .events<QuakeBody>('usgs-earthquakes', { type: 'earthquake' })
      .filter((q) => ageSeconds(q.time, src.obtainedAt!) <= 72 * HOUR)
      .flatMap((q): ApiAttention[] => {
        const m = q.body.magnitude ?? 0;
        let severity: Severity = pagerSeverity(q.body.pagerAlert);
        if (severity === 'routine' && m >= 7 && !q.body.pagerAlert) severity = 'elevated';
        if (severity === 'routine') return [];
        const reasons: ApiReason[] = [
          {
            text: q.body.pagerAlert
              ? `USGS PAGER alert ${q.body.pagerAlert}: an estimate of likely fatalities and economic losses.`
              : `Magnitude ${m.toFixed(1)}; no PAGER impact estimate issued yet.`,
            basis: basisOf(src),
          },
        ];
        if (q.body.depthKm !== null) reasons.push({ text: `Depth ${Math.round(q.body.depthKm)} km.`, basis: basisOf(src) });
        const where = q.location ? { ...q.location, what: 'USGS’s epicentre' } : undefined;
        return [finish(ctx, { key: `quake-impact:${q.id}`, subjectId: q.id, domain: 'geo', severity, headline: q.title, reasons, time: q.time, rule: 'quake-impact', where })];
      });
  },
};

interface GdacsBody {
  eventType: string;
  hazard: string;
  alertLevel: string;
  countries: string | null;
  iso3?: string | null;
  severity: string | null;
  isCurrent: boolean;
  modified: string | null;
}

/** Disaster alerts in force or recently updated. */
export const gdacsAlerts: Rule = {
  id: 'gdacs-alerts',
  domain: 'geo',
  title: 'Disaster alerts',
  sources: ['gdacs'],
  method: [
    'Reads GDACS orange and red alerts for earthquakes, tropical cyclones, floods, volcanoes and wildfires. GDACS estimates humanitarian impact from hazard and exposed population.',
    'Raises an alert that GDACS marks current, or whose event ended in the 7 days before the data was obtained: red is high, orange elevated. The headline gives the event’s own date.',
    'GDACS’s “modified” date is not used: in captured data it re-processed months-old events in batches (dozens share one modified time), so a new modified date does not mean anything new happened.',
    'Droughts are left out: they stay “current” for years and would never leave the list. They remain on the map and in search.',
  ],
  run(ctx) {
    const src = ctx.r.source('gdacs');
    if (!src?.obtainedAt) return [];
    return ctx.r
      .events<GdacsBody>('gdacs', { type: 'hazard' })
      .filter((e) => e.body.eventType !== 'DR')
      .filter((e) => e.body.isCurrent || ageSeconds(e.endTime ?? e.time, src.obtainedAt!) <= 7 * DAY)
      .flatMap((e) => {
        const severity = gdacsSeverity(e.body.alertLevel);
        if (severity === 'routine') return [];
        return [
          finish(ctx, {
            key: `gdacs-alerts:${e.id}`,
            subjectId: e.id,
            domain: 'geo',
            severity,
            headline: `${e.title}, ${e.endTime && day(e.endTime) !== day(e.time) ? `${day(e.time)} to ${day(e.endTime)}` : day(e.time)}: GDACS ${e.body.alertLevel} alert${e.body.isCurrent ? '' : ', no longer current'}`,
            reasons: [
              { text: `${e.body.hazard}${e.body.severity ? `: ${e.body.severity}` : ''}.`, basis: basisOf(src) },
              ...(e.body.countries ? [{ text: `Affects ${e.body.countries}.`, basis: basisOf(src) }] : []),
            ],
            time: e.time,
            rule: 'gdacs-alerts',
            where: e.location ? { ...e.location, what: 'GDACS’s point for the event', caveat: 'GDACS gives one point for an event that may cover a wide area.' } : undefined,
            coded: e.body.iso3 ? [{ iso3: e.body.iso3, by: 'GDACS' }] : undefined,
          }),
        ];
      });
  },
};

interface OutageBody {
  entityType: string;
  entityCode: string;
  place: string;
  datasource: string;
  signal: string;
  durationSeconds: number;
  lastSeen: string;
  ongoing: boolean;
}

/** One signal starting outages in this many countries within one 5-minute bin is treated as a measurement artefact. */
const CLUSTER_MIN = 8;
const CLUSTER_BIN_MS = 5 * 60 * 1000;

/** Country-level internet outages, corroborated where the signals agree. */
export const outages: Rule = {
  id: 'internet-outages',
  domain: 'geo',
  title: 'Internet outages',
  sources: ['ioda'],
  method: [
    'Reads IODA country-level outage events. IODA watches routing data (BGP), active probing of address blocks, a network telescope and Google traffic.',
    'Raises a country with an outage still under way that has lasted 2 hours or more, or one that ended in the last 24 hours after 6 hours or more. Elevated; high when a second, independent signal shows an outage in the same country overlapping it by an hour or more.',
    'Telescope-only detections are left out: in captured data they ran for weeks across dozens of countries at once, which points at the instrument, not the internet. Region-level events are not raised: Tesserae does not hold IODA’s region boundaries.',
    `When one signal shows outages starting in the same 5-minute interval in ${CLUSTER_MIN} or more countries, those outages are left out unless a second signal agrees for that country, and the list says so. In captured data the routing signal began outages in 62 countries on several continents at the same moment; unrelated networks do not fail in step, so this points at the measurement. A real shared cause, such as a cut submarine cable, shows in more than one signal and is still raised.`,
  ],
  run(ctx) {
    const src = ctx.r.source('ioda');
    if (!src?.obtainedAt) return [];
    const ref = src.obtainedAt;
    const events = ctx.r.events<OutageBody>('ioda', { type: 'outage' }).filter((e) => e.body.entityType === 'country' && e.body.datasource !== 'merit-nt');
    const byCountry = new Map<string, StoredEvent<OutageBody>[]>();
    for (const e of events) byCountry.set(e.body.entityCode, [...(byCountry.get(e.body.entityCode) ?? []), e]);

    // Another signal corroborates when its outage overlaps this one by an hour or more.
    const corroborating = (lead: StoredEvent<OutageBody>) =>
      (byCountry.get(lead.body.entityCode) ?? []).filter((e) => {
        if (e.body.datasource === lead.body.datasource) return false;
        const shared = Math.min(Date.parse(e.body.lastSeen), Date.parse(lead.body.lastSeen)) - Math.max(Date.parse(e.time), Date.parse(lead.time));
        return shared >= HOUR * 1000;
      });

    // Outages that one signal starts in step across many countries point at the measurement.
    const clusters = new Map<string, StoredEvent<OutageBody>[]>();
    for (const e of events) {
      const k = `${e.body.datasource}@${Math.floor(Date.parse(e.time) / CLUSTER_BIN_MS)}`;
      clusters.set(k, [...(clusters.get(k) ?? []), e]);
    }
    const suspect = new Set<string>();
    const clusterNotes: { time: string; text: string }[] = [];
    for (const members of clusters.values()) {
      const countries = new Set(members.map((e) => e.body.entityCode));
      if (countries.size < CLUSTER_MIN) continue;
      const left = members.filter((e) => !corroborating(e).length);
      for (const e of left) suspect.add(e.id);
      const first = members[0]!;
      clusterNotes.push({
        time: first.time,
        text:
          `Left out: IODA’s ${first.body.signal} signal shows outages starting in the same 5-minute interval (${day(first.time)} ${first.time.slice(11, 16)} UTC) in ${countries.size} countries` +
          `${left.length === members.length ? ', with no second signal agreeing' : `; ${plural(members.length - left.length, 'country', 'countries')} with a second signal agreeing ${members.length - left.length === 1 ? 'is' : 'are'} still listed`}. ` +
          'Unrelated networks do not fail in step, so this points at the measurement.',
      });
    }
    for (const n of clusterNotes.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 3)) ctx.note?.(n.text);

    const out: ApiAttention[] = [];
    for (const [code, all] of byCountry) {
      const list_ = all.filter((e) => !suspect.has(e.id));
      const qualifying = list_.filter((e) =>
        e.body.ongoing ? e.body.durationSeconds >= 2 * HOUR : e.body.durationSeconds >= 6 * HOUR && ageSeconds(e.body.lastSeen, ref) <= DAY,
      );
      if (!qualifying.length) continue;
      const lead = [...qualifying].sort((a, b) => Number(b.body.ongoing) - Number(a.body.ongoing) || b.body.durationSeconds - a.body.durationSeconds)[0]!;
      const overlap = corroborating(lead);
      const others = [...new Set(overlap.map((e) => e.body.signal))];
      const severity: Severity = others.length ? 'high' : 'elevated';
      out.push(
        finish(ctx, {
          key: `internet-outages:${code}`,
          subjectId: lead.id,
          domain: 'geo',
          severity,
          headline: `Internet outage in ${lead.body.place}${lead.body.ongoing ? `, under way for ${duration(lead.body.durationSeconds)}` : `, ${duration(lead.body.durationSeconds)}, now ended`}`,
          reasons: [
            {
              text: others.length
                ? `Seen in ${lead.body.signal}. ${list(others).replace(/^./, (c) => c.toUpperCase())} showed an outage overlapping it by an hour or more: independent signals agree.`
                : `Seen in ${lead.body.signal}; no second signal shows an overlapping outage.`,
              basis: basisOf(src),
            },
          ],
          time: lead.time,
          rule: 'internet-outages',
          children: overlap.map((e) => ({ subjectId: e.id, label: e.title, detail: e.body.ongoing ? 'Under way' : `Lasted ${duration(e.body.durationSeconds)}`, time: e.time })),
          coded: /^[A-Z]{2}$/.test(lead.body.entityCode) ? [{ iso2: lead.body.entityCode, by: 'IODA' }] : undefined,
        }),
      );
    }
    return out.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);
  },
};

export const GEO_RULES: Rule[] = [quakeImpact, gdacsAlerts, outages, fusionRule];
