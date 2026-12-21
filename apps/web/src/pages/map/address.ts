/**
 * The map's state in the address, so a reload or a link keeps it:
 *
 *   /map?layers=findings,quakes&window=30d&at=25.12,56.33,4.5&sel=findings/point/<id>
 *
 * - layers: every layer that is on, the country layer among them; absent,
 *   the defaults; empty, none.
 * - at: the middle of the view, latitude and longitude, and how far it is
 *   zoomed (1 is the whole world).
 * - sel: what is chosen, as layer/kind/id.
 *
 * Links from other screens may also ask for item=<subject> (an item the
 * brief raises, found among the map's pins) or country=<ISO2> (framed on
 * that country). Nothing from your profile is ever written here.
 */
import type { ApiGeometry, ApiMapEvidence } from '@tesserae/core';
import type { Selection } from './WorldMap';

const KINDS: Selection['kind'][] = ['point', 'area', 'country', 'cell'];

/** layer/kind/id; the id may itself hold slashes. */
export function formatSel(s: Selection): string {
  return `${s.layer}/${s.kind}/${s.id}`;
}

export function parseSel(text: string | null): Selection | null {
  if (!text) return null;
  const m = /^([a-z0-9-]+)\/([a-z]+)\/(.+)$/.exec(text);
  if (!m || !KINDS.includes(m[2] as Selection['kind'])) return null;
  return { layer: m[1]!, kind: m[2] as Selection['kind'], id: m[3]! };
}

export interface At {
  lat: number;
  lon: number;
  /** 1 is the whole world. */
  k: number;
}

/** Two decimals of a degree (about a kilometre) and one of zoom: enough to come back to the same view. */
export function formatAt(a: At): string {
  return `${a.lat.toFixed(2)},${a.lon.toFixed(2)},${(Math.round(a.k * 10) / 10).toString()}`;
}

export function parseAt(text: string | null, kMax: number): At | null {
  if (!text) return null;
  const parts = text.split(',').map((x) => Number(x));
  if (parts.length !== 3 || parts.some((x) => !Number.isFinite(x))) return null;
  const [lat, lon, k] = parts as [number, number, number];
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || k < 1 || k > kMax) return null;
  return { lat, lon, k };
}

/** The layers asked for, or null to keep the defaults. Only names a layer can have. */
export function parseLayers(text: string | null): string[] | null {
  if (text === null) return null;
  return text.split(',').filter((x) => /^[a-z0-9-]+$/.test(x));
}

/** A box round a finding and its pieces, as west, south, east, north: a third of their spread round them, and at least half a degree. */
export function evidenceBounds(at: { lat: number; lon: number }, pieces: Pick<ApiMapEvidence, 'lat' | 'lon'>[]): [number, number, number, number] {
  const lats = [at.lat, ...pieces.map((p) => p.lat)];
  const lons = [at.lon, ...pieces.map((p) => p.lon)];
  const [w, e, s, n] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const m = Math.max(0.5, (e - w) / 3, (n - s) / 3);
  return [Math.max(-180, w - m), Math.max(-85, s - m), Math.min(180, e + m), Math.min(85, n + m)];
}

/** A box round an area, with a margin, from its corners as given, whichever way its rings wind; one across the date line spans every longitude. */
export function geometryBounds(g: ApiGeometry, margin = 1): [number, number, number, number] {
  const lons: number[] = [];
  const lats: number[] = [];
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') {
      lons.push(c[0]);
      lats.push(c[1]);
    } else if (Array.isArray(c)) c.forEach(walk);
  };
  walk((g as { coordinates: unknown }).coordinates);
  if (!lons.length) return [-180, -85, 180, 85];
  const [w, e] = [Math.min(...lons), Math.max(...lons)];
  const [west, east] = e - w > 180 ? [-180, 180] : [w - margin, e + margin];
  return [Math.max(-180, west), Math.max(-85, Math.min(...lats) - margin), Math.min(180, east), Math.min(85, Math.max(...lats) + margin)];
}
