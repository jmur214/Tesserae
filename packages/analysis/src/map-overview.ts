/**
 * What the map shows first: the things the brief raises that have a place,
 * numbered in the brief's own order, whichever layers are on. Built from
 * the same layers that draw them, so a number always sits on its mark.
 * Stored data only: nothing here makes a request out.
 */
import type { ApiAttention, ApiMapLayerId, ApiMapOverview, ApiMapRaised, ApiMapRaisedKind, ApiMapWindow, ApiPlaceWords, Severity } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL, SEVERITY_ORDER } from '@tesserae/core';
import { findings as fusionFindings } from './fusion/findings';
import { mapLayer, type MapContext } from './map';
import { BUSIEST_METHOD, busiest } from './map-busiest';
import { duration } from './text';

/** The layers whose marks the brief can raise, and what to call one in a headline. */
export const RAISING_LAYERS: { id: ApiMapLayerId; short: string }[] = [
  { id: 'findings', short: 'Finding' },
  { id: 'quakes', short: 'Earthquake' },
  { id: 'hazards', short: 'Disaster alert' },
  { id: 'outages', short: 'Internet outage' },
];

/** What each fusion rule's finding is called on the map, and its icon. A rule not listed keeps its title. */
const RULE_TAGS: Record<string, { kind: ApiMapRaisedKind; tag: string }> = {
  'gnss-warning': { kind: 'gnss', tag: 'GPS interference' },
  explosion: { kind: 'explosion', tag: 'Explosion' },
  fire: { kind: 'fire', tag: 'New fire' },
  'strong-earthquake': { kind: 'quake', tag: 'Strong earthquake' },
  radar: { kind: 'radar', tag: 'Radar interference' },
  'military-gathering': { kind: 'aircraft', tag: 'Military aircraft gathering' },
  'ship-stop': { kind: 'ship', tag: 'Ship stopped at sea' },
  radiation: { kind: 'radiation', tag: 'Raised radiation' },
  'shortwave-fade': { kind: 'radio', tag: 'Shortwave fade' },
};

/** GDACS's event types. */
const HAZARD_KINDS: Record<string, ApiMapRaisedKind> = { EQ: 'quake', TS: 'flood', FL: 'flood', TC: 'storm', VO: 'volcano', DR: 'drought', WF: 'fire' };

type Words = Pick<ApiMapRaised, 'kind' | 'tag' | 'at' | 'region' | 'lasted'>;

/** The last part of a source's own place, "34 km ESE of Erciş, Turkey": the country, state or sea it names. */
export const regionOf = (place: string) => place.split(',').at(-1)!.trim();

/** From the bundled names, in a few words: "near Al Fujayrah", else the country or sea. */
const nearWords = (near: ApiPlaceWords | null) => (near ? (near.town ? near.short : (near.area ?? near.words)) : null);

/** "Turkey", "Kenya and Uganda", "11 countries". */
const countriesWords = (names: string[]) => (!names.length ? null : names.length <= 2 ? names.join(' and ') : `${names.length} countries`);

type Mark = Omit<ApiMapRaised, 'n' | 'basis' | 'headline' | 'isNew'> & { order: number };

/** The kinds of evidence in words: "signals + financial". */
export function basisWords(kinds: ApiAttention['evidenceKinds'] | undefined): string | null {
  return kinds?.length ? kinds.map((k) => EVIDENCE_KIND_LABEL[k].toLowerCase()).join(' + ') : null;
}

/** The middle of an area's outer ring: where its number goes. Areas the brief raises are small, so the plain mean serves. */
function middle(coords: [number, number][]): { lat: number; lon: number } | null {
  if (!coords.length) return null;
  const lon = coords.reduce((s, c) => s + c[0], 0) / coords.length;
  const lat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
  return { lat, lon };
}

/** How long "new" lasts on the map: new since yesterday (map audit, item 17). */
export const NEW_FOR_MS = 24 * 3600_000;

/**
 * New since yesterday: first seen by Tesserae in the 24 hours before now.
 * A stored sample never counts as new, nor anything that came with the
 * first load (which has no first-seen time).
 */
export function newSinceYesterday(it: Pick<ApiAttention, 'firstSeen' | 'reasons'>, now: Date): boolean {
  if (!it.firstSeen || !it.reasons.length || it.reasons.some((r) => r.basis.mode === 'sample')) return false;
  const age = now.getTime() - Date.parse(it.firstSeen);
  return age >= 0 && age < NEW_FOR_MS;
}

/** The brief's raised items show whatever the window: it applies to what lies under them, and to the busiest groups. */
export function mapOverview(ctx: MapContext, items: ApiAttention[], window: ApiMapWindow, now: Date): ApiMapOverview {
  const order = new Map(items.map((it, i) => [it.subjectId, i]));
  const found = new Map(fusionFindings(ctx).findings.map((f) => [f.id, f]));
  const quakes = new Map(ctx.r.events<{ magnitude: number | null; place: string | null }>('usgs-earthquakes', { type: 'earthquake' }).map((e) => [e.id, e]));
  const alerts = new Map(ctx.r.events<{ eventType: string; hazard: string; countries: string | null }>('gdacs', { type: 'hazard' }).map((e) => [e.id, e]));
  const outages = new Map(ctx.r.events<{ ongoing: boolean; durationSeconds: number }>('ioda', { type: 'outage' }).map((e) => [e.id, e]));
  /** What to call a mark on the map and where, in its source's own terms where it gives them. */
  const wordsFor = (layer: ApiMapLayerId, id: string, short: string, near: ApiPlaceWords | null): Words => {
    const at = nearWords(near);
    const region = near?.area ?? at;
    if (layer === 'quakes') {
      const e = quakes.get(id);
      const m = e?.body.magnitude;
      const place = e?.body.place ?? null;
      return { kind: 'quake', tag: m === null || m === undefined ? 'Earthquake' : `M${m.toFixed(1)} earthquake`, at: place ?? at, region: place ? regionOf(place) : region, lasted: null };
    }
    if (layer === 'hazards') {
      const e = alerts.get(id);
      const names = (e?.body.countries ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      const where = countriesWords(names) ?? at;
      return { kind: HAZARD_KINDS[e?.body.eventType ?? ''] ?? 'hazard', tag: e ? `${e.body.hazard} alert` : short, at: where, region: where, lasted: null };
    }
    const f = found.get(id);
    const known = f && RULE_TAGS[f.rule.id];
    // An earthquake's place is its source's own words; the rest are named from the bundled names.
    // With its magnitude, as the other earthquakes on the map have.
    const m = f && known?.kind === 'quake' ? quakes.get(f.id.slice(f.id.indexOf('event:')))?.body.magnitude : null;
    if (f && known?.kind === 'quake' && f.place) return { ...known, ...(m ? { tag: `M${m.toFixed(1)} earthquake` } : {}), at: f.place, region: regionOf(f.place), lasted: null };
    return { kind: known?.kind ?? 'finding', tag: known?.tag ?? short, at, region, lasted: null };
  };
  const marks: Mark[] = [];
  for (const { id, short } of RAISING_LAYERS) {
    const layer = mapLayer(ctx, id);
    if (layer.state !== 'shown') continue;
    const add = (m: Omit<Mark, 'order' | 'layer' | 'short' | 'subjectId'>, subjectId: string) =>
      marks.push({ ...m, subjectId, layer: id, short, order: order.get(subjectId) ?? Number.MAX_SAFE_INTEGER });
    for (const p of layer.points) {
      if (!p.severity) continue;
      const subjectId = p.open ?? p.id;
      const f = id === 'findings' ? found.get(p.id) : undefined;
      const place = f?.place ?? null;
      // A finding's place is in its headline when its source named one; otherwise it is only a position.
      const where = place && !p.label.includes(place) ? place : null;
      const near = ctx.placeAt?.(p.lat, p.lon) ?? null;
      marks.push({
        subjectId,
        severity: p.severity,
        layer: id,
        mark: { kind: 'point', id: p.id },
        lat: p.lat,
        lon: p.lon,
        iso2: null,
        what: p.label,
        short: f?.rule.title ?? short,
        ...wordsFor(id, p.id, f?.rule.title ?? short, near),
        where,
        near,
        time: p.time,
        order: order.get(subjectId) ?? Number.MAX_SAFE_INTEGER,
      });
    }
    for (const a of layer.areas) {
      if (!a.severity) continue;
      const g = a.geometry;
      const ring = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0]?.[0] : g.coordinates;
      const at = middle(ring ?? []);
      if (!at) continue;
      const near = ctx.placeAt?.(at.lat, at.lon) ?? null;
      add({ severity: a.severity, mark: { kind: 'area', id: a.id }, lat: at.lat, lon: at.lon, iso2: null, what: a.label, ...wordsFor(id, a.id, short, near), where: null, near, time: a.time }, a.open ?? a.id);
    }
    for (const c of layer.countries) {
      if (!c.severity) continue;
      // The country's first member is the event the brief leads with.
      const e = outages.get(c.members[0]?.id ?? '');
      const lasted = e ? `${duration(e.body.durationSeconds)}${e.body.ongoing ? '' : ', ended'}` : null;
      add({ severity: c.severity, mark: { kind: 'country', id: c.iso2 }, lat: null, lon: null, iso2: c.iso2, what: c.label, kind: 'outage', tag: short, at: c.name, region: c.name, lasted, where: null, near: null, time: c.members[0]?.time ?? null }, c.members[0]?.id ?? c.iso2);
    }
  }
  // The brief's order first; anything the brief does not list after, most severe first.
  marks.sort((a, b) => a.order - b.order || SEVERITY_ORDER[b.severity as Severity] - SEVERITY_ORDER[a.severity as Severity]);
  const byId = new Map(items.map((it) => [it.subjectId, it]));
  const placed = new Set(marks.map((m) => m.subjectId));
  return {
    window,
    raised: marks.map(({ order: _order, ...m }, i): ApiMapRaised => {
      const it = byId.get(m.subjectId);
      return { n: i + 1, ...m, basis: basisWords(it?.evidenceKinds), headline: it?.headline ?? m.what, isNew: it ? newSinceYesterday(it, now) : false };
    }),
    offMap: items.filter((it) => !placed.has(it.subjectId)).map((it) => ({ subjectId: it.subjectId, headline: it.headline, domain: it.domain, severity: it.severity })),
    busiest: busiest(ctx, window),
    busiestMethod: BUSIEST_METHOD,
  };
}
