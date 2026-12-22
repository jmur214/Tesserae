/**
 * Map layers drawn as shapes: hazard areas for launches and re-entries,
 * firing, operations and attacks at sea, and US airspace restrictions.
 *
 * The FAA publishes its restrictions' shapes; they are drawn as given. NGA
 * publishes only text: its shapes are read from the coordinates a warning
 * writes, and every one carries the words it was read from, so it can be
 * checked against them.
 */
import type { ApiBasis, ApiGeometry, ApiMapArea, ApiMapLayer, ApiMapSymbol } from '@tesserae/core';
import {
  LAUNCH_CATEGORIES,
  SEA_HAZARD_CATEGORIES,
  TFR_TYPE_LABEL,
  WARNING_CATEGORY_LABEL,
  inSentence,
  navWarningId,
  regionName,
  tfrEventId,
  tfrPage,
  tfrPlace,
  type NavWarning,
  type TextShape,
  type TfrNotam,
  type TfrShape,
  type WarningCategory,
} from '@tesserae/sources';
import { basisOf, type IntelReader } from './reader';
import { date, plural } from './text';
import type { BuiltLayer } from './map-built';

export const NGA_ENDPOINTS = ['navarea-iv', 'navarea-xii', 'hydrolant', 'hydropac', 'hydroarc'] as const;
const NGA_PAGE = 'https://msi.nga.mil/NavWarnings';

type Built = BuiltLayer;

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

const EARTH_NM = 3440.065;
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;
const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** A circle on the sphere as a closed ring of [lon, lat], at every 5 degrees of bearing. */
export function circleRing(lat: number, lon: number, radiusNm: number, steps = 72): [number, number][] {
  const d = radiusNm / EARTH_NM;
  const p1 = rad(lat);
  const l1 = rad(lon);
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const b = (2 * Math.PI * i) / steps;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    ring.push([round5(wrap(deg(l2))), round5(deg(p2))]);
  }
  ring.push(ring[0]!);
  return ring;
}

const lonLat = (p: [number, number]): [number, number] => [p[1], p[0]];

export function shapeGeometry(s: TextShape): ApiGeometry {
  switch (s.kind) {
    case 'area':
      return {
        type: 'Polygon',
        coordinates: [[...s.points.map(lonLat), lonLat(s.points[0]!)]],
      };
    case 'track':
      return { type: 'LineString', coordinates: s.points.map(lonLat) };
    case 'circle':
      return {
        type: 'Polygon',
        coordinates: [circleRing(s.points[0]![0], s.points[0]![1], s.radiusNm ?? 0.5)],
      };
    default:
      return { type: 'MultiPoint', coordinates: s.points.map(lonLat) };
  }
}

/** How far a geometry spans, in degrees, so large shapes can be drawn under small ones. */
function span(g: ApiGeometry): number {
  const pts = g.type === 'Polygon' ? g.coordinates[0]! : g.type === 'MultiPolygon' ? g.coordinates.flatMap((p) => p[0]!) : g.coordinates;
  if (pts.length < 2) return 0;
  const lats = pts.map((p) => p[1]);
  // Longitudes unwrapped round the first, so a shape across 180° is not counted as spanning the world.
  const l0 = pts[0]![0];
  const lons = pts.map((p) => (p[0] - l0 > 180 ? p[0] - 360 : p[0] - l0 < -180 ? p[0] + 360 : p[0]));
  return (Math.max(...lats) - Math.min(...lats)) * (Math.max(...lons) - Math.min(...lons));
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

const utc = (iso: string) => `${date(iso)} ${iso.slice(11, 16)} UTC`;
const nm = (n: number) => `${n < 1 ? n.toFixed(2).replace(/0$/, '') : String(Math.round(n * 10) / 10)} nautical ${n === 1 ? 'mile' : 'miles'}`;

function shapeFact(s: TextShape): string {
  switch (s.kind) {
    case 'area':
      return `Area bound by ${s.points.length} positions`;
    case 'track':
      return s.radiusNm ? `Within ${nm(s.radiusNm)} of a track through ${s.points.length} positions (the line is drawn)` : `Track through ${s.points.length} positions`;
    case 'circle':
      return `Within ${s.radiusNm ? nm(s.radiusNm) : 'a distance not read'} of one position`;
    default:
      return s.points.length === 1 ? 'One position: the words do not say it bounds an area' : `${s.points.length} positions: the words do not say they bound an area`;
  }
}

/* ------------------------------------------------------------------ */
/* Reading the stored state                                            */
/* ------------------------------------------------------------------ */

interface Nga {
  warnings: NavWarning[];
  basis: ApiBasis;
  missing: string[];
}

function nga(r: IntelReader): Nga | null {
  const src = r.source('nga-warnings');
  if (!src) return null;
  const states = NGA_ENDPOINTS.map((e) => ({
    e,
    st: r.endpoint<NavWarning>('nga-warnings', e),
  }));
  const held = states.filter((x) => x.st);
  if (!held.length) return null;
  // The five files are read together; the oldest time stands for all.
  const oldest = held.map((x) => x.st!).sort((a, b) => (a.dataTime ?? '').localeCompare(b.dataTime ?? ''))[0]!;
  return {
    warnings: held.flatMap((x) => x.st!.records),
    basis: basisOf(src, {
      dataTime: oldest.dataTime,
      obtainedAt: oldest.obtainedAt,
      stale: held.some((x) => x.st!.stale),
    }),
    missing: states.filter((x) => !x.st).map((x) => x.e),
  };
}

interface Faa {
  shapes: TfrShape[];
  notams: Map<string, TfrNotam>;
  basis: ApiBasis;
  detailsRead: string | null;
}

function faa(r: IntelReader): Faa | null {
  const src = r.source('faa-tfr');
  const shapes = r.endpoint<TfrShape>('faa-tfr', 'shapes');
  if (!src || !shapes) return null;
  const notams = r.endpoint<TfrNotam>('faa-tfr', 'notams');
  return {
    shapes: shapes.records,
    notams: new Map((notams?.records ?? []).map((t) => [t.notamId, t])),
    basis: basisOf(src, {
      dataTime: shapes.dataTime,
      obtainedAt: shapes.obtainedAt,
      stale: shapes.stale,
    }),
    detailsRead: notams?.obtainedAt ?? null,
  };
}

/** NGA's warnings as Tesserae sorts them, as pictures; the rest take the layer's. */
const WARNING_SYMBOL: Partial<Record<WarningCategory, ApiMapSymbol>> = {
  launch: 'launch',
  debris: 'launch',
  missile: 'missile',
  gunnery: 'explosion',
  gnss: 'gnss',
  security: 'attack-at-sea',
  restricted: 'closed',
};
const TFR_SYMBOL: Record<string, ApiMapSymbol> = { 'SPACE OPERATIONS': 'launch', HAZARDS: 'hazard' };

function ngaAreas(warnings: NavWarning[]): ApiMapArea[] {
  return warnings.flatMap((w) =>
    w.shapes.map((s, i): ApiMapArea => {
      const label = `${w.id} · ${WARNING_CATEGORY_LABEL[w.category]}${s.part ? `, part ${s.part}` : ''}`;
      return {
        id: `${navWarningId(w.id)}#${i}`,
        sourceId: 'nga-warnings',
        label,
        detail: w.regions.length ? w.regions.map(regionName).join(', ') : null,
        time: w.issued,
        from: null,
        until: null,
        when: s.when,
        shape: s.kind,
        ...(WARNING_SYMBOL[w.category] ? { symbol: WARNING_SYMBOL[w.category] } : {}),
        geometry: shapeGeometry(s),
        drawn: 'read-from-text',
        words: s.text,
        facts: [
          { label: 'Warning', value: w.id },
          {
            label: 'Issued',
            value: w.issued ? utc(w.issued) : 'Not stated: an older message with no date-time group',
          },
          {
            label: 'To be cancelled',
            value: w.cancelAt ? utc(w.cancelAt) : 'Not stated: in force until NGA cancels it',
          },
          { label: 'Shape', value: shapeFact(s) },
          ...(w.cancels.length ? [{ label: 'Replaces', value: w.cancels.join(', ') }] : []),
        ],
        severity: null,
        open: navWarningId(w.id),
        url: NGA_PAGE,
      };
    }),
  );
}

function faaAreas(f: Faa, keep: (type: string) => boolean): ApiMapArea[] {
  const kept = f.shapes.filter((s) => keep(f.notams.get(s.notamId)?.type ?? s.type));
  // The map service draws some restrictions as several shapes, with no name for each: they are numbered.
  const count = new Map<string, number>();
  for (const s of kept) count.set(s.notamId, (count.get(s.notamId) ?? 0) + 1);
  const seen = new Map<string, number>();
  return kept.map((s, i): ApiMapArea => {
    const t = f.notams.get(s.notamId);
    const type = t?.type ?? s.type;
    const n = (seen.get(s.notamId) ?? 0) + 1;
    seen.set(s.notamId, n);
    const of = count.get(s.notamId)!;
    const geometry: ApiGeometry = s.polygons.length === 1 ? { type: 'Polygon', coordinates: s.polygons[0]! } : { type: 'MultiPolygon', coordinates: s.polygons };
    return {
      id: `${tfrEventId(s.notamId)}#${i}`,
      sourceId: 'faa-tfr',
      label: `TFR ${s.notamId} · ${TFR_TYPE_LABEL[type] ?? type}${of > 1 ? `, shape ${n} of ${of}` : ''}`,
      detail: t ? tfrPlace(t) : s.title.split(/,\s*(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/)[0]!,
      time: t?.issued ?? s.modified,
      from: t?.effective ?? null,
      until: t?.expires ?? null,
      // Without the detail file only the title's local dates are known: shown as written.
      when: t ? (t.effective || t.expires ? null : 'In force on issue, until further notice') : s.title,
      shape: 'area',
      ...(TFR_SYMBOL[type] ? { symbol: TFR_SYMBOL[type] } : {}),
      geometry,
      drawn: 'published',
      words: t?.text ?? 'The detail file for this restriction was not read: only the map service’s title is known.',
      facts: [
        { label: 'NOTAM', value: s.notamId },
        ...(t?.cfr
          ? [
              {
                label: 'Issued under',
                value: /^\d/.test(t.cfr) ? `14 CFR ${t.cfr}` : t.cfr,
              },
            ]
          : []),
        ...(t?.areas ?? []).map((a) => ({
          label: a.name ? `Altitudes, ${a.name}` : 'Altitudes',
          value: a.floor && a.ceiling ? `${a.floor} to ${a.ceiling}` : 'Not stated',
        })),
        ...(t?.name ? [{ label: 'The FAA’s own name for it', value: t.name }] : []),
        ...(t?.localZone && t.localZone !== 'UTC' ? [{ label: 'Local zone the text also uses', value: t.localZone }] : []),
      ],
      severity: null,
      open: t ? tfrEventId(s.notamId) : null,
      url: tfrPage(s.notamId),
    };
  });
}

const bySize = (a: ApiMapArea, b: ApiMapArea) => span(b.geometry) - span(a.geometry);

const empty = (id: ApiMapLayer['id'], bases: ApiBasis[], summary: string, notes: string[] = [], state: ApiMapLayer['state'] = 'empty'): Built => ({
  id,
  state,
  bases,
  summary,
  points: [],
  areas: [],
  countries: [],
  steps: null,
  notes,
});

function unplacedNote(ws: NavWarning[]): string | null {
  const none = ws.filter((w) => !w.shapes.length);
  const loose = ws.reduce((n, w) => n + w.unplaced, 0);
  return (
    [
      none.length
        ? `${plural(none.length, 'warning')} ${none.length === 1 ? 'gives' : 'give'} no position in a form Tesserae reads, so ${none.length === 1 ? 'is' : 'are'} not drawn (${none
            .slice(0, 4)
            .map((w) => w.id)
            .join(', ')}${none.length > 4 ? ', …' : ''}).`
        : null,
      loose ? `${plural(loose, 'position')} written in a warning ${loose === 1 ? 'is' : 'are'} in no shape drawn.` : null,
    ]
      .filter(Boolean)
      .join(' ') || null
  );
}

const READ_NOTE = 'NGA shapes are read by Tesserae from the coordinates each warning writes. Check one against the words shown beside it before relying on it.';

export function launchHazards(r: IntelReader): Built {
  const n = nga(r);
  const f = faa(r);
  const bases = [f?.basis, n?.basis].filter((b): b is ApiBasis => !!b);
  if (!n && !f) return empty('launch-hazards', [], 'No FAA restrictions or NGA warnings are held.', [], 'not-held');
  const ws = (n?.warnings ?? []).filter((w) => LAUNCH_CATEGORIES.has(w.category));
  const areas = [...(f ? faaAreas(f, (t) => t === 'SPACE OPERATIONS') : []), ...ngaAreas(ws)].sort(bySize);
  const faaCount = f ? new Set(f.shapes.filter((s) => (f.notams.get(s.notamId)?.type ?? s.type) === 'SPACE OPERATIONS').map((s) => s.notamId)).size : 0;
  const ngaCount = new Set(ws.filter((w) => w.shapes.length).map((w) => w.id)).size;
  const notes = [
    !f ? 'No FAA restrictions are held: only NGA’s sea warnings are drawn.' : null,
    !n ? 'No NGA warnings are held: only the FAA’s airspace restrictions are drawn.' : null,
    n?.missing.length ? `NGA files not held: ${n.missing.join(', ')}.` : null,
    ws.length ? READ_NOTE : null,
    unplacedNote(ws),
    f && f.detailsRead ? null : f ? 'The FAA’s detail files are not held: times and altitudes are not known.' : null,
  ].filter((x): x is string => !!x);
  if (!areas.length) return empty('launch-hazards', bases, 'No launch or re-entry hazard area is in force or scheduled in the data held.', notes);
  return {
    id: 'launch-hazards',
    state: 'shown',
    bases,
    summary: `${plural(areas.length, 'hazard area')} from ${plural(faaCount, 'FAA space-operations restriction')} and ${plural(ngaCount, 'NGA warning')} for rocket launches and falling stages or debris, as listed when the data was obtained.`,
    points: [],
    areas,
    countries: [],
    steps: null,
    notes,
  };
}

export function seaHazards(r: IntelReader): Built {
  const n = nga(r);
  if (!n) return empty('sea-hazards', [], 'No NGA warnings are held.', [], 'not-held');
  const ws = n.warnings.filter((w) => SEA_HAZARD_CATEGORIES.has(w.category));
  const areas = ngaAreas(ws).sort(bySize);
  const by = new Map<WarningCategory, number>();
  for (const w of ws.filter((x) => x.shapes.length)) by.set(w.category, (by.get(w.category) ?? 0) + 1);
  const routine = n.warnings.filter((w) => !SEA_HAZARD_CATEGORIES.has(w.category) && !LAUNCH_CATEGORIES.has(w.category)).length;
  const notes = [
    READ_NOTE,
    unplacedNote(ws),
    `${plural(routine, 'routine notice')} (lights, wrecks, cables, surveys, ice, radio services and others) ${routine === 1 ? 'is' : 'are'} counted, not drawn. Launch and debris warnings are on the launch layer.`,
    n.missing.length ? `NGA files not held: ${n.missing.join(', ')}.` : null,
  ].filter((x): x is string => !!x);
  if (!areas.length) return empty('sea-hazards', [n.basis], 'No warning for firing, operations, attacks or interference at sea is in force in the data held.', notes);
  return {
    id: 'sea-hazards',
    state: 'shown',
    bases: [n.basis],
    summary: `${plural(areas.length, 'area or position', 'areas or positions')} from ${plural(by.size ? [...by.values()].reduce((a, b) => a + b, 0) : 0, 'warning')}: ${[...by.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([c, k]) => `${inSentence(WARNING_CATEGORY_LABEL[c])} ${k}`)
      .join(', ')}.`,
    points: [],
    areas,
    countries: [],
    steps: null,
    notes,
  };
}

export function airspace(r: IntelReader): Built {
  const f = faa(r);
  if (!f) return empty('airspace', [], 'No FAA restrictions are held.', [], 'not-held');
  const areas = faaAreas(f, (t) => t !== 'SPACE OPERATIONS').sort(bySize);
  const withShape = new Set(f.shapes.map((s) => s.notamId));
  const noShape = [...f.notams.values()].filter((t) => !withShape.has(t.notamId));
  const by = new Map<string, number>();
  const typeOf = new Map(f.shapes.map((s) => [s.notamId, f.notams.get(s.notamId)?.type ?? s.type]));
  for (const [, type] of typeOf) if (type !== 'SPACE OPERATIONS') by.set(type, (by.get(type) ?? 0) + 1);
  const notes = [
    'Shapes are the FAA’s own, from its TFR map service. The NOTAM text is the authority: it can describe more than the map service draws.',
    noShape.length
      ? `${plural(noShape.length, 'restriction')} in the FAA’s list ${noShape.length === 1 ? 'has' : 'have'} no area (${noShape.filter((t) => /USA|Special Notice/i.test(t.title)).length} of them nationwide notices) and ${noShape.length === 1 ? 'is' : 'are'} not drawn.`
      : null,
    f.detailsRead ? null : 'The FAA’s detail files are not held: times and altitudes are not known.',
  ].filter((x): x is string => !!x);
  if (!areas.length) return empty('airspace', [f.basis], 'No US airspace restriction other than for space operations has a shape in the data held.', notes);
  return {
    id: 'airspace',
    state: 'shown',
    bases: [f.basis],
    summary: `${plural(areas.length, 'restricted area')} from ${plural(
      [...by.values()].reduce((a, b) => a + b, 0),
      'FAA restriction',
    )} in force or scheduled when the list was obtained: ${[...by.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([t, k]) => `${inSentence(TFR_TYPE_LABEL[t] ?? t)} ${k}`)
      .join(', ')}.`,
    points: [],
    areas,
    countries: [],
    steps: null,
    notes,
  };
}
