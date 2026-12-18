/**
 * Lines drawn over a satellite's own picture of the Earth, in its pixel
 * coordinates: coastlines and borders, and the circle where the satellite
 * stands at a given angle from straight overhead.
 */
import { latLonToPixel, satellitePosition, subsatellitePoint, type GeoNavigation } from '@tesserae/core';
import type { GeoJson } from '../orbit/globe';

const DEG = Math.PI / 180;

/** Points in pixel coordinates as SVG path data, broken wherever the satellite cannot see or the line jumps. */
function pathOf(nav: GeoNavigation, points: Iterable<[number, number]>, maxJump: number): string {
  const out: string[] = [];
  let prev: { col: number; row: number } | null = null;
  for (const [lon, lat] of points) {
    const p = latLonToPixel(nav, lat, lon);
    if (!p) {
      prev = null;
      continue;
    }
    const near = prev && Math.abs(p.col - prev.col) + Math.abs(p.row - prev.row) < maxJump;
    out.push(`${near ? 'L' : 'M'}${p.col.toFixed(1)},${p.row.toFixed(1)}`);
    prev = p;
  }
  return out.join('');
}

/** Every country outline the satellite can see, as one path. */
export function outlinesPath(nav: GeoNavigation, basemap: GeoJson): string {
  const maxJump = nav.width / 8;
  const parts: string[] = [];
  for (const f of basemap.features) {
    const g = f.geometry;
    if (!g) continue;
    const polygons = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as number[][][][];
    for (const poly of polygons) for (const ring of poly) parts.push(pathOf(nav, ring as [number, number][], maxJump));
  }
  return parts.join('');
}

/**
 * The places that see the satellite at `zenithDeg` from overhead, on a
 * sphere of the equatorial radius: close enough to draw, off by well
 * under a pixel at this scale.
 */
export function zenithRingPath(nav: GeoNavigation, zenithDeg: number): string {
  const z = zenithDeg * DEG;
  // Centred below where the satellite stood, which for an inclined orbit is off the equator.
  const p = satellitePosition(nav);
  const below = subsatellitePoint(nav);
  const phi0 = below.lat * DEG;
  // The angle at the satellite, by the law of sines, then the angle at the Earth's centre.
  const atSatellite = Math.asin((nav.req * Math.sin(z)) / Math.hypot(p.x, p.y, p.z));
  const gamma = z - atSatellite;
  const points: [number, number][] = [];
  for (let a = 0; a <= 360; a += 2) {
    const az = a * DEG;
    const sinLat = Math.sin(phi0) * Math.cos(gamma) + Math.cos(phi0) * Math.sin(gamma) * Math.cos(az);
    const lat = Math.asin(sinLat) / DEG;
    const lon = below.lon + Math.atan2(Math.sin(az) * Math.sin(gamma) * Math.cos(phi0), Math.cos(gamma) - Math.sin(phi0) * sinLat) / DEG;
    points.push([lon, lat]);
  }
  return pathOf(nav, points, nav.width / 4);
}
