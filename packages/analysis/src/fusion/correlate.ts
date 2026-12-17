/**
 * The correlator. Each rule starts from one item (its anchor) and looks for
 * items of other kinds within a distance and a time window measured from
 * it. A finding needs two independent kinds of evidence; one kind alone is
 * not a finding. Base rates decide whether a support counts: news is
 * always being coded somewhere, so it counts only as a surge against the
 * days before. Rules are data with a version, listed on the Methods page.
 */
import type { ApiBasis, ApiCorroboration, ApiFinding, ApiFindings, ApiFusionExamined, ApiFusionPiece, ApiFusionRule, EvidenceKind } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL } from '@tesserae/core';
import { notEarthquake, regionName } from '@tesserae/sources';
import { date, list, plural } from '../text';
import { isExplosion, MEASURED, type AlertItem, type CellItem, type Evidence, type FusionData, type NewsItem, type OutageItem, type SeismicItem, type SpoofItem, type WarningItem } from './evidence';
import { km, outside, type Place } from './geo';

const HOUR = 3_600_000;
const DAY = 86_400_000;

/* ------------------------------------------------------------------ */
/* The rules, as data                                                  */
/* ------------------------------------------------------------------ */

export const GNSS_RULE = {
  id: 'gnss-warning',
  version: 1,
  title: 'GNSS warning measured',
  /** A position given with no radius ("in the vicinity of"): how far round it counts. */
  vicinityKm: 150,
  /** Beyond an area's edge or a circle's radius: about half a measurement cell. */
  edgeKm: 25,
};

export const EXPLOSION_RULE = {
  id: 'explosion',
  version: 1,
  title: 'Explosion',
  /** Explosion-typed events within this distance on more than this share of the days before are routine blasting. */
  routine: { withinKm: 10, days: 30, minDays: 7, maxShare: 0.1 },
  news: { withinKm: 25, hours: 24, daysBefore: 7, factor: 3, min: 20 },
  hotspots: { withinKm: 5, fromHours: -1, toHours: 36 },
};

export const QUAKE_RULE = {
  id: 'strong-earthquake',
  version: 1,
  title: 'Strong earthquake',
  minMagnitude: 6,
  pager: ['yellow', 'orange', 'red'],
  outage: { withinKm: 300, hours: 12, days: 30, minDays: 7, maxShare: 0.1 },
  alert: { withinKm: 100, hours: 3 },
};

const N = EXPLOSION_RULE.news;
const RT = EXPLOSION_RULE.routine;
const O = QUAKE_RULE.outage;

export const FUSION_RULES: ApiFusionRule[] = [
  {
    id: GNSS_RULE.id,
    version: GNSS_RULE.version,
    title: GNSS_RULE.title,
    anchor: 'A navigational warning of GNSS interference (published).',
    supports: [
      {
        kind: 'signals',
        text: `Cells where over ${MEASURED.minShare * 100}% of at least ${MEASURED.minAircraft} aircraft reported position accuracy dropping from good to poor, and places where aircraft reported spoofed positions, on a day the warning was in force: inside its area or within ${GNSS_RULE.edgeKm} km of the edge, within a circle's radius and ${GNSS_RULE.edgeKm} km, or within ${GNSS_RULE.vicinityKm} km of a position it gives with no radius.`,
      },
    ],
    says: 'The aircraft measurements are consistent with the interference the warning describes.',
    method: [
      'Starts from each warning NGA broadcasts that Tesserae reads as being about GNSS interference, and looks for aircraft measurements inside the area it describes while it was in force.',
      `A warning that gives only a position and says "in the vicinity" is read as ${GNSS_RULE.vicinityKm} km round it. This is a choice, not a physical bound: an aircraft at cruise height can receive a ground transmitter several hundred kilometres away.`,
      'Interference is measured where aircraft fly and adsb.lol’s receivers hear them, not where a transmitter is; blank is no data. NGA broadcasts only some sea areas: no warning held for a sea is not no warning.',
    ],
  },
  {
    id: EXPLOSION_RULE.id,
    version: EXPLOSION_RULE.version,
    title: EXPLOSION_RULE.title,
    anchor: `A seismic event its catalogue types as an explosion, where explosion-typed events did not come on more than ${RT.maxShare * 100}% of the ${RT.days} days before within ${RT.withinKm} km (signatures).`,
    supports: [
      {
        kind: 'published',
        text: `A surge of news-coded conflict within ${N.withinKm} km in the ${N.hours} hours after: at least ${N.min} events, and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before.`,
      },
      {
        kind: 'imagery',
        text: `Thermal hotspots within ${EXPLOSION_RULE.hotspots.withinKm} km, from ${-EXPLOSION_RULE.hotspots.fromHours} hour before to ${EXPLOSION_RULE.hotspots.toHours} hours after.`,
      },
    ],
    says: 'The pieces are consistent with one explosion at this place.',
    method: [
      'Starts from each seismic event USGS types as an explosion. Most are blasting at a few mines and quarries, recorded day after day, so an explosion at a place where they came on more than one day in ten of the 30 days before is routine and starts nothing. With fewer than 7 days of the catalogue held before it, whether it recurs is unknown, and it starts nothing either.',
      `News is always being coded somewhere, so it counts only as a surge: the news-coded conflict events GDELT places within ${N.withinKm} km in the ${N.hours} hours after must be at least ${N.min} and ${N.factor} times the most in any 24 hours of the ${N.daysBefore} days before. With any of those days missing or thin in the news held, the base rate is unknown and news does not count.`,
      'GDELT codes news by machine: a surge says the place was in the news for conflict, not what happened there.',
    ],
  },
  {
    id: QUAKE_RULE.id,
    version: QUAKE_RULE.version,
    title: QUAKE_RULE.title,
    anchor: `An earthquake of magnitude ${QUAKE_RULE.minMagnitude} or more, or with a USGS PAGER alert of yellow or above (signatures).`,
    supports: [
      {
        kind: 'network',
        text: `An internet outage in a country with land within ${O.withinKm} km, starting in the ${O.hours} hours after, where outages in that country did not come on more than ${O.maxShare * 100}% of the ${O.days} days before.`,
      },
    ],
    says: 'Consistent with an earthquake that disrupted internet access nearby.',
    method: [
      'Starts from strong earthquakes and looks for internet outages in the countries round them.',
      'GDACS’s earthquake alert is computed from the same seismic reading and the population near it, so it is shown and not counted: without this guard every strong earthquake would look corroborated by its own alert.',
      'An outage is one country-wide signal from IODA or Cloudflare. A country where outages are routine corroborates nothing.',
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

type Piece = Omit<ApiFusionPiece, 'basis' | 'counted' | 'notCounted'> & {
  sourceId: string;
  /** Shown, never counted, with why. */
  derived?: string;
};

/** A reason in full, and the words it is grouped under when many anchors share it. */
interface Reason {
  text: string;
  group: string;
}
const why = (text: string, group = text): Reason => ({ text, group });

interface Outcome {
  supports: Piece[];
  /** Why a support did not count, most telling first. */
  reasons: Reason[];
  /** Set when the anchor itself starts nothing. */
  stop?: Reason;
  anchorBaseRate?: string | null;
  anchorTiming?: string | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "4 Aug 2020 15:08 UTC" */
export function when(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

const iso = (ms: number) => new Date(ms).toISOString();
const n = (v: number) => v.toLocaleString('en-GB');
const round = (v: number) => Math.round(v);
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const utcDay = (t: string) => t.slice(0, 10);

function anchorPiece(a: Evidence, extra: { baseRate?: string | null; timing?: string | null; detail?: string | null }): Piece {
  return {
    role: 'anchor',
    kind: a.kind,
    label: a.label,
    detail: extra.detail ?? null,
    subjectId: a.subjectId,
    url: a.url,
    sourceId: a.sourceId,
    time: a.time,
    distanceKm: null,
    offsetSeconds: null,
    timing: extra.timing ?? null,
    baseRate: extra.baseRate ?? null,
    location: a.place,
    examples: [],
  };
}

/* ------------------------------------------------------------------ */
/* GNSS warning measured                                               */
/* ------------------------------------------------------------------ */

function gnss(a: WarningItem, data: FusionData): Outcome {
  if (!a.shapes.some((s) => s.points.length)) return { supports: [], reasons: [], stop: why('The warning gives no position to compare with.') };
  const from = a.time;
  const to = a.inForceTo;
  const measured = data.items.filter((x): x is CellItem | SpoofItem => (x.type === 'interference' || x.type === 'spoofing') && !!x.place);
  const inTime = measured.filter((x) => (x.endTime ?? x.time) > from && x.time <= to);
  if (!data.measuredDays.length && !data.liveRuns.length) return { supports: [], reasons: [], stop: why('No aircraft measurements are held.') };
  const supports: Piece[] = [];
  let nearest = Infinity;
  for (const x of inTime) {
    let best: { km: number; inside: boolean } | null = null;
    for (const s of a.shapes) {
      const o = outside(x.place!, s, { edgeKm: GNSS_RULE.edgeKm, vicinityKm: GNSS_RULE.vicinityKm });
      if (!o) continue;
      nearest = Math.min(nearest, o.km);
      if (o.km <= o.allowKm && (!best || o.km < best.km)) best = { km: o.km, inside: o.inside };
    }
    if (!best) continue;
    const dayText = x.type === 'interference' && x.day === null ? `in a live sample ${when(x.time)}` : `on ${date(x.time)} (UTC day)`;
    supports.push({
      role: 'support',
      kind: x.kind,
      label: x.label,
      detail:
        x.type === 'interference'
          ? `${n(x.affected)} of ${n(x.aircraft)} aircraft; the share leaves one out, as GPSJam does. H3 cell ${x.cell}.`
          : 'Positions that did not move at cruise height: what spoofing to a fixed point looks like. No aircraft is named.',
      subjectId: null,
      url: null,
      sourceId: x.sourceId,
      time: x.time,
      distanceKm: best.inside ? 0 : round(best.km),
      offsetSeconds: Math.round((Date.parse(x.time) - Date.parse(a.time)) / 1000),
      timing: `${dayText}, while the warning was in force`,
      baseRate: null,
      location: x.place,
      examples: [],
    });
  }
  const days = data.measuredDays.length;
  const held = `${plural(days, 'archive day')} of aircraft measurements held${days ? ` (${list(data.measuredDays.map((d) => date(`${d}T00:00:00Z`)))})` : ''}${data.liveRuns.length ? ` and ${plural(data.liveRuns.length, 'live sampling run')}` : ''}`;
  const reasons: Reason[] = [];
  if (!supports.length) {
    if (!inTime.length) reasons.push(why(`No aircraft measurement held falls while the warning was in force (${held}).`, 'No aircraft measurement held falls while the warning was in force.'));
    else {
      const none = `No interference over ${MEASURED.minShare * 100}% was measured within the warning’s reach while it was in force`;
      reasons.push(why(`${none}${Number.isFinite(nearest) ? `; the nearest such cell was ${n(round(nearest))} km from it` : ''}.`, `${none}.`));
    }
  }
  supports.sort((x, y) => (x.distanceKm ?? 0) - (y.distanceKm ?? 0));
  return {
    supports,
    reasons,
    anchorTiming: `In force from ${date(a.time)}${a.endTime ? ` to ${date(a.endTime)}` : `, still listed on ${date(a.inForceTo)}`}`,
    anchorBaseRate: supports.length ? `Whether the interference is there every day cannot be told from what is held: ${held}.` : null,
  };
}

/* ------------------------------------------------------------------ */
/* News surge                                                          */
/* ------------------------------------------------------------------ */

function newsSurge(data: FusionData, p: Place, t: string): { piece: Piece | null; reason: Reason | null } {
  const span = data.newsSpan;
  if (!span) return { piece: null, reason: why('No news-coded events are held.') };
  const T = Date.parse(t);
  const firstWindow = T - N.daysBefore * DAY;
  // Files come every 15 minutes: the first held may start a few minutes after a window opens.
  if (Date.parse(span.from) > firstWindow + 20 * 60_000) {
    const cannot = `A news surge cannot be judged: it is judged against the ${N.daysBefore} days before, and news-coded events are held only from ${when(span.from)}.`;
    return { piece: null, reason: why(cannot, `A news surge cannot be judged: fewer than ${N.daysBefore} days of news-coded events are held before it.`) };
  }
  const end = Math.min(T + N.hours * HOUR, Date.parse(span.to) + 1);
  if (end <= T) return { piece: null, reason: why('No news-coded events are held from after it.') };
  const windows = Array.from({ length: N.daysBefore }, (_, k) => ({ from: iso(T - (k + 1) * DAY), to: iso(T - k * DAY) }));
  const totals = windows.map((w) => data.newsHeld(w.from, w.to));
  const typicalTotal = median(totals);
  const gap = windows.find((_, k) => !totals[k] || totals[k]! < typicalTotal / 2);
  if (gap) return { piece: null, reason: why(`A news surge cannot be judged: the news held is missing or thin for the 24 hours from ${when(gap.from)}.`, 'A news surge cannot be judged: the news held has a gap in the days before.') };
  const before = windows.map((w) => data.news(p, N.withinKm, w.from, w.to).length);
  const after = data.news(p, N.withinKm, t, iso(end)).sort((x, y) => x.time.localeCompare(y.time) || x.id.localeCompare(y.id));
  const most = Math.max(...before);
  const typical = median(before);
  const hours = Math.floor((end - T) / HOUR);
  const span24 = hours >= N.hours ? `${N.hours} hours` : `${plural(hours, 'hour')} held`;
  const baseRate = `At most ${n(most)} in any 24 hours of the ${N.daysBefore} days before; ${n(typical)} in a typical 24 hours.`;
  if (after.length < N.min || after.length < N.factor * most) {
    return {
      piece: null,
      reason: why(
        `No news surge: ${n(after.length)} news-coded conflict events within ${N.withinKm} km in the ${span24} after, against at most ${n(most)} in any 24 hours of the ${N.daysBefore} days before.`,
        'No news surge: news-coded conflict near it stayed at its usual level.',
      ),
    };
  }
  return { piece: surgePiece(after, p, t, span24, baseRate), reason: null };
}

function surgePiece(after: NewsItem[], p: Place, t: string, span24: string, baseRate: string): Piece {
  const places = new Map<string, { count: number; place: Place; name: string | null }>();
  for (const e of after) {
    const k = `${e.place.lat.toFixed(3)},${e.place.lon.toFixed(3)}`;
    const v = places.get(k) ?? { count: 0, place: e.place, name: e.placeName };
    v.count++;
    places.set(k, v);
  }
  const top = [...places.values()].sort((a, b) => b.count - a.count);
  const lead = top[0]!;
  const seen = new Set<string>();
  const examples: Piece['examples'] = [];
  for (const e of after) {
    const key = e.url ?? e.id;
    if (seen.has(key)) continue;
    seen.add(key);
    examples.push({ label: e.title, url: e.url, time: e.time });
    if (examples.length >= 3) break;
  }
  return {
    role: 'support',
    kind: 'published',
    label: `${n(after.length)} news-coded conflict events within ${N.withinKm} km in the ${span24} after`,
    detail: `Reported, not verified: GDELT codes events from news by machine, and one story told many times counts many times. Placed most at ${top
      .slice(0, 3)
      .map((x) => `${x.name ?? `${x.place.lat.toFixed(2)}, ${x.place.lon.toFixed(2)}`} (${n(x.count)})`)
      .join(', ')}.`,
    subjectId: null,
    url: null,
    sourceId: 'gdelt-events',
    time: after[0]!.time,
    distanceKm: round(km(p, lead.place)),
    offsetSeconds: Math.round((Date.parse(after[0]!.time) - Date.parse(t)) / 1000),
    timing: `In the ${span24} after; the first ${when(after[0]!.time)}`,
    baseRate,
    location: lead.place,
    examples,
  };
}

/* ------------------------------------------------------------------ */
/* Explosion                                                           */
/* ------------------------------------------------------------------ */

function explosion(a: SeismicItem, data: FusionData): Outcome {
  const span = data.explosionSpan;
  const T = Date.parse(a.time);
  if (!span || Date.parse(span.from) > T - RT.minDays * DAY) {
    return { supports: [], reasons: [], stop: why(`Whether explosions recur here is unknown: fewer than ${RT.minDays} days of the explosion catalogue before it are held.`) };
  }
  const start = Math.max(T - RT.days * DAY, Date.parse(span.from));
  const covered = Math.floor((T - start) / DAY);
  const days = new Set(
    data.items
      .filter((x): x is SeismicItem => x.type === 'seismic' && x.id !== a.id && notEarthquake(x.eventType) && !!x.place)
      .filter((x) => Date.parse(x.time) >= start && Date.parse(x.time) < T && km(a.place!, x.place!) <= RT.withinKm)
      .map((x) => utcDay(x.time)),
  );
  const baseRate = `Explosion-typed events within ${RT.withinKm} km on ${plural(days.size, 'day')} of the ${covered} days before.`;
  if (days.size / covered > RT.maxShare) {
    return {
      supports: [],
      reasons: [],
      stop: why(
        `Routine: explosion-typed events within ${RT.withinKm} km on ${days.size} of the ${covered} days before, as blasting at a mine or quarry recurs.`,
        `Routine: explosion-typed events recur within ${RT.withinKm} km, as blasting at a mine or quarry does.`,
      ),
      anchorBaseRate: baseRate,
    };
  }
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  const surge = newsSurge(data, a.place!, a.time);
  if (surge.piece) supports.push(surge.piece);
  if (surge.reason) reasons.push(surge.reason);
  return { supports, reasons, anchorBaseRate: baseRate };
}

/* ------------------------------------------------------------------ */
/* Strong earthquake                                                   */
/* ------------------------------------------------------------------ */

function quake(a: SeismicItem, data: FusionData): Outcome {
  const T = Date.parse(a.time);
  const supports: Piece[] = [];
  const reasons: Reason[] = [];
  for (const x of data.items) {
    if (x.type !== 'disaster-alert' || x.hazard !== 'EQ' || !x.place) continue;
    if (Math.abs(Date.parse(x.time) - T) > QUAKE_RULE.alert.hours * HOUR) continue;
    const d = km(a.place!, x.place);
    if (d > QUAKE_RULE.alert.withinKm) continue;
    supports.push(alertPiece(x, a, d));
  }
  if (supports.length) reasons.push(why('Its GDACS alert is computed from the same seismic reading, so it is shown and not counted.'));
  if (!data.outageSpan) {
    reasons.push(why('No internet outage data is held.'));
    return { supports, reasons };
  }
  const near = data.countriesNear(a.place!, O.withinKm);
  if (!near.length) {
    reasons.push(why(`No country has land within ${O.withinKm} km, so there is no outage to look for.`));
    return { supports, reasons };
  }
  const span = data.outageSpan;
  const outages = data.items.filter((x): x is OutageItem => x.type === 'outage');
  const after = outages.filter((x) => near.includes(x.country) && Date.parse(x.time) >= T && Date.parse(x.time) < T + O.hours * HOUR);
  if (!after.length) reasons.push(why(`No internet outage began in ${list(near.map((c) => data.countryName(c) ?? c))} in the ${O.hours} hours after.`, `No internet outage began nearby in the ${O.hours} hours after.`));
  const judged = new Map<string, { counted: boolean; baseRate: string; reason: Reason | null }>();
  for (const x of after) {
    if (!judged.has(x.country)) {
      const start = Math.max(T - O.days * DAY, Date.parse(span.from));
      const covered = Math.floor((T - start) / DAY);
      const name = data.countryName(x.country) ?? x.country;
      if (covered < O.minDays) {
        judged.set(x.country, { counted: false, baseRate: '', reason: why(`Whether outages are routine in ${name} is unknown: fewer than ${O.minDays} days of outage data before it are held.`, 'Whether outages are routine there is unknown: too little outage data before it is held.') });
      } else {
        const days = new Set(outages.filter((o) => o.country === x.country && Date.parse(o.time) >= start && Date.parse(o.time) < T).map((o) => utcDay(o.time)));
        const baseRate = `Outages in ${name} began on ${plural(days.size, 'day')} of the ${covered} days before.`;
        const routine = days.size / covered > O.maxShare;
        judged.set(x.country, { counted: !routine, baseRate, reason: routine ? why(`Outages are routine in ${name}: they began on ${days.size} of the ${covered} days before.`, 'Outages are routine in the countries near it.') : null });
      }
    }
    const j = judged.get(x.country)!;
    if (!j.counted) continue;
    supports.push({
      role: 'support',
      kind: x.kind,
      label: x.label,
      detail: null,
      subjectId: x.subjectId,
      url: x.url,
      sourceId: x.sourceId,
      time: x.time,
      distanceKm: null,
      offsetSeconds: Math.round((Date.parse(x.time) - T) / 1000),
      timing: `Began ${when(x.time)}, in ${data.countryName(x.country) ?? x.country}: a country-wide signal, not a place`,
      baseRate: j.baseRate,
      location: null,
      examples: [],
    });
  }
  for (const j of judged.values()) if (j.reason) reasons.push(j.reason);
  return { supports, reasons };
}

function alertPiece(x: AlertItem, a: SeismicItem, d: number): Piece {
  return {
    role: 'support',
    kind: x.kind,
    label: x.label,
    detail: x.alertLevel ? `GDACS ${x.alertLevel} alert.` : null,
    subjectId: x.subjectId,
    url: x.url,
    sourceId: x.sourceId,
    time: x.time,
    distanceKm: round(d),
    offsetSeconds: Math.round((Date.parse(x.time) - Date.parse(a.time)) / 1000),
    timing: null,
    baseRate: null,
    location: x.place,
    examples: [],
    derived: 'GDACS computes its earthquake alert from the seismic reading and the population near it, so it adds no independent kind.',
  };
}

/* ------------------------------------------------------------------ */
/* Running the rules                                                   */
/* ------------------------------------------------------------------ */

interface RuleRun {
  rule: (typeof FUSION_RULES)[number];
  anchors(data: FusionData): Evidence[];
  evaluate(a: Evidence, data: FusionData): Outcome;
  headline(a: Evidence, data: FusionData): string;
  /** When the finding is dated: the anchor's time, or the newest support's. */
  dateBy: 'anchor' | 'support';
}

const isStrong = (a: SeismicItem) => a.eventType === 'earthquake' && ((a.magnitude ?? 0) >= QUAKE_RULE.minMagnitude || (!!a.pagerAlert && QUAKE_RULE.pager.includes(a.pagerAlert)));

const RUNS: RuleRun[] = [
  {
    rule: FUSION_RULES[0]!,
    anchors: (d) => d.items.filter((x) => x.type === 'gnss-warning'),
    evaluate: (a, d) => gnss(a as WarningItem, d),
    headline: (a) => {
      const w = a as WarningItem;
      return `GNSS interference${w.regions.length ? `, ${list(w.regions.slice(0, 2).map(regionName))}` : ''}: warned of and measured`;
    },
    dateBy: 'support',
  },
  {
    rule: FUSION_RULES[1]!,
    anchors: (d) => d.items.filter((x) => x.type === 'seismic' && isExplosion(x.eventType) && !!x.place),
    evaluate: (a, d) => explosion(a as SeismicItem, d),
    headline: (a) => `Explosion${(a as SeismicItem).placeName ? `, ${(a as SeismicItem).placeName}` : ''}`,
    dateBy: 'anchor',
  },
  {
    rule: FUSION_RULES[2]!,
    anchors: (d) => d.items.filter((x) => x.type === 'seismic' && isStrong(x) && !!x.place),
    evaluate: (a, d) => quake(a as SeismicItem, d),
    headline: (a) => `Earthquake${(a as SeismicItem).placeName ? `, ${(a as SeismicItem).placeName}` : ''}, and internet outages`,
    dateBy: 'anchor',
  },
];

export const corroborationLabel = (count: number): { corroboration: ApiCorroboration; label: string } =>
  count >= 3 ? { corroboration: 'well-corroborated', label: `Well corroborated (${count} kinds)` } : { corroboration: 'corroborated', label: 'Corroborated (2 kinds)' };

const noBasis = (sourceId: string): ApiBasis => ({ sourceId, sourceName: sourceId, mode: 'none', dataTime: null, obtainedAt: null, stale: false });

function finish(p: Piece, anchorKind: EvidenceKind, data: FusionData): ApiFusionPiece {
  const { sourceId, derived, ...rest } = p;
  let notCounted: string | null = null;
  if (derived) notCounted = derived;
  else if (p.role === 'support' && p.kind === anchorKind) notCounted = `The same kind as the anchor (${EVIDENCE_KIND_LABEL[anchorKind].toLowerCase()}): it adds nothing to the count.`;
  return { ...rest, basis: data.bases.get(sourceId) ?? noBasis(sourceId), counted: !notCounted, notCounted };
}

/** Run every rule over the data. */
export function correlate(data: FusionData, opts: { rules?: string[] } = {}): ApiFindings {
  const findings: ApiFinding[] = [];
  const examined: ApiFusionExamined[] = [];
  for (const run of RUNS) {
    if (opts.rules && !opts.rules.includes(run.rule.id)) continue;
    const reasons = new Map<string, number>();
    const without: ApiFusionExamined['without'] = [];
    const anchors = run.anchors(data);
    let made = 0;
    for (const a of anchors) {
      const out = run.evaluate(a, data);
      const none = (rs: Reason[]) => {
        const all = rs.length ? rs : [why('Nothing of another kind supports it.')];
        reasons.set(all[0]!.group, (reasons.get(all[0]!.group) ?? 0) + 1);
        without.push({ label: a.label, subjectId: a.subjectId, time: a.time, reasons: all.map((r) => r.text) });
      };
      if (out.stop) {
        none([out.stop]);
        continue;
      }
      const pieces = [anchorPiece(a, { baseRate: out.anchorBaseRate, timing: out.anchorTiming }), ...out.supports].map((p) => finish(p, a.kind, data));
      const kinds = [a.kind, ...new Set(pieces.filter((p) => p.role === 'support' && p.counted).map((p) => p.kind))].filter((k, i, all) => all.indexOf(k) === i);
      if (kinds.length < 2) {
        none(out.reasons);
        continue;
      }
      made++;
      const supportTimes = pieces.filter((p) => p.role === 'support' && p.counted).map((p) => p.time).sort();
      findings.push({
        id: `finding:${run.rule.id}:${a.id}`,
        ...corroborationLabel(kinds.length),
        kinds,
        headline: run.headline(a, data),
        says: run.rule.says,
        time: run.dateBy === 'support' ? supportTimes.at(-1)! : a.time,
        location: a.place!,
        place: placeOf(a),
        rule: { id: run.rule.id, version: run.rule.version, title: run.rule.title },
        pieces,
        notes: out.reasons.map((r) => r.text),
      });
    }
    examined.push({
      rule: run.rule.id,
      title: run.rule.title,
      anchors: anchors.length,
      findings: made,
      reasons: [...reasons].map(([text, count]) => ({ text, count })).sort((x, y) => y.count - x.count || x.text.localeCompare(y.text)),
      without: without.sort((x, y) => y.time.localeCompare(x.time)).slice(0, 20),
    });
  }
  findings.sort((x, y) => y.time.localeCompare(x.time) || x.id.localeCompare(y.id));
  return { findings, examined, notes: dataNotes(data), rules: FUSION_RULES, bases: [...data.bases.values()] };
}

function placeOf(a: Evidence): string | null {
  if (a.type === 'seismic') return a.placeName;
  if (a.type === 'gnss-warning') return a.regions.length ? list(a.regions.slice(0, 2).map(regionName)) : null;
  return null;
}

/** What the data held cannot judge, in plain words. */
function dataNotes(data: FusionData): string[] {
  const notes: string[] = [];
  const span = data.newsSpan;
  if (!span) notes.push('No news-coded events are held, so no news surge can be judged.');
  else if (Date.parse(span.to) - Date.parse(span.from) < (N.daysBefore + 1) * DAY) {
    const held = span.from === span.to ? `from one 15-minute file only (${when(span.from)})` : `only from ${when(span.from)} to ${when(span.to)}`;
    notes.push(`News surges cannot be judged yet: each is judged against the ${N.daysBefore} days before it, and news-coded events are held ${held}.`);
  }
  notes.push('No thermal hotspot data is held, so explosions are judged without it.');
  if (!data.outageSpan) notes.push('No internet outage data is held, so strong earthquakes have nothing of another kind to compare with. IODA’s data is kept on this machine only once collected.');
  if (data.measuredDays.length || data.liveRuns.length) {
    notes.push(`Aircraft measurements held: ${plural(data.measuredDays.length, 'archive day')}${data.liveRuns.length ? ` and ${plural(data.liveRuns.length, 'live sampling run')}` : ''}. Interference is compared with warnings only on those days.`);
  } else {
    notes.push('No aircraft measurements are held, so GNSS warnings have nothing to be compared with.');
  }
  return notes;
}
