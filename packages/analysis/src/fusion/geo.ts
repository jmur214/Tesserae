/** Distances on the sphere, and how far a point lies from a warning's shapes. */
import type { TextShape } from '@tesserae/sources';

export interface Place {
  lat: number;
  lon: number;
}

const R = 6371.0088;
const RAD = Math.PI / 180;

/** Great-circle distance in kilometres. */
export function km(a: Place, b: Place): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

/** The point a distance and bearing (degrees from north) away. */
export function destination(p: Place, distanceKm: number, bearing: number): Place {
  const d = distanceKm / R;
  const t = bearing * RAD;
  const la = p.lat * RAD;
  const lat = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(t));
  const lon = p.lon * RAD + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat));
  return { lat: lat / RAD, lon: ((((lon / RAD + 540) % 360) + 360) % 360) - 180 };
}

/** Plane coordinates in kilometres around a reference point: good to a few per cent over a few hundred kilometres. */
function project(ref: Place, p: Place): [number, number] {
  let dLon = p.lon - ref.lon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  return [dLon * RAD * R * Math.cos(ref.lat * RAD), (p.lat - ref.lat) * RAD * R];
}

function toSegment(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function inside(p: [number, number], ring: [number, number][]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

const NM = 1.852;

/**
 * How far a point lies outside a shape, in kilometres, and how far it may
 * lie and still count. An area counts what is inside it or within `edgeKm`
 * of its edge; a circle or corridor counts its radius and `edgeKm`; a
 * position given with no radius ("in the vicinity of") counts `vicinityKm`.
 */
export function outside(p: Place, shape: TextShape, opts: { edgeKm: number; vicinityKm: number }): { km: number; allowKm: number; inside: boolean } | null {
  if (!shape.points.length) return null;
  const pts = shape.points.map(([lat, lon]) => ({ lat, lon }));
  const ref = p;
  const xy: [number, number] = [0, 0];
  const proj = pts.map((q) => project(ref, q));
  if (shape.kind === 'area' && pts.length >= 3) {
    if (inside(xy, proj)) return { km: 0, allowKm: opts.edgeKm, inside: true };
    let d = Infinity;
    for (let i = 0; i < proj.length; i++) d = Math.min(d, toSegment(xy, proj[i]!, proj[(i + 1) % proj.length]!));
    return { km: d, allowKm: opts.edgeKm, inside: false };
  }
  if (shape.kind === 'track' && pts.length >= 2) {
    let d = Infinity;
    for (let i = 0; i + 1 < proj.length; i++) d = Math.min(d, toSegment(xy, proj[i]!, proj[i + 1]!));
    return { km: d, allowKm: (shape.radiusNm ?? 0) * NM + opts.edgeKm, inside: false };
  }
  const d = Math.min(...pts.map((q) => km(p, q)));
  return { km: d, allowKm: shape.radiusNm !== null ? shape.radiusNm * NM + opts.edgeKm : opts.vicinityKm, inside: false };
}
