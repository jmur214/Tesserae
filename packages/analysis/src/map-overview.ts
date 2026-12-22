/**
 * What the map shows first: the things the brief raises that have a place,
 * numbered in the brief's own order, whichever layers are on. Built from
 * the same layers that draw them, so a number always sits on its mark.
 * Stored data only: nothing here makes a request out.
 */
import type { ApiAttention, ApiMapLayerId, ApiMapOverview, ApiMapRaised, ApiMapWindow, Severity } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL, SEVERITY_ORDER } from '@tesserae/core';
import { findings as fusionFindings } from './fusion/findings';
import { mapLayer, type MapContext } from './map';
import { BUSIEST_METHOD, busiest } from './map-busiest';

/** The layers whose marks the brief can raise, and what to call one in a headline. */
export const RAISING_LAYERS: { id: ApiMapLayerId; short: string }[] = [
  { id: 'findings', short: 'Finding' },
  { id: 'quakes', short: 'Earthquake' },
  { id: 'hazards', short: 'Disaster alert' },
  { id: 'outages', short: 'Internet outage' },
];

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
        where,
        near: ctx.placeAt?.(p.lat, p.lon) ?? null,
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
      add({ severity: a.severity, mark: { kind: 'area', id: a.id }, lat: at.lat, lon: at.lon, iso2: null, what: a.label, where: null, near: ctx.placeAt?.(at.lat, at.lon) ?? null, time: a.time }, a.open ?? a.id);
    }
    for (const c of layer.countries) {
      if (!c.severity) continue;
      // The country's first member is the event the brief leads with.
      add({ severity: c.severity, mark: { kind: 'country', id: c.iso2 }, lat: null, lon: null, iso2: c.iso2, what: c.label, where: null, near: null, time: c.members[0]?.time ?? null }, c.members[0]?.id ?? c.iso2);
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
