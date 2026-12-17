/**
 * Where an imager on a satellite looks: a ray from the satellite, turned
 * from straight down by roll, pitch and yaw, to where it meets the WGS-84
 * ellipsoid.
 *
 * This is the model SatDump uses to place images it decodes from weather
 * satellites (its "raytrace_to_earth", read from the source of version
 * 1.2.2), so a picture from your own receiver lands where SatDump puts it:
 *
 * - "Down" is towards the point on the ellipsoid below the satellite
 *   (geodetic nadir), not towards the Earth's centre.
 * - The along-track direction is the satellite's velocity in SGP4's frame
 *   (inertial, not Earth-fixed), turned about "down" by the yaw.
 * - Roll turns "down" about that direction (across track); pitch then turns
 *   the result about the direction 90° from it.
 *
 * Terrain is ignored: the ray stops at the ellipsoid. On a hill 1 km high,
 * seen 50° off nadir, that places the ground about 1.2 km too far out.
 */
import { stateAt, type Orbit, type State, type Vec3 } from './elements';
import { WGS84_A_KM, WGS84_B_KM, cross, dot, ecfToGeodetic, ecfToTeme, geodeticToEcf, gmst, norm, scale, sub, temeToEcf, type Geodetic } from './frames';

const DEG = Math.PI / 180;

export interface Pointing {
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
}

/** Turn a about the axis b by theta radians (right hand). The part of a along b is kept. */
export function rotateAbout(a: Vec3, b: Vec3, theta: number): Vec3 {
  const par = scale(b, dot(a, b) / dot(b, b));
  const ortho = sub(a, par);
  const w = cross(b, ortho);
  const no = norm(ortho);
  const nw = norm(w);
  if (no === 0 || nw === 0) return a;
  const k1 = Math.cos(theta);
  const k2 = (Math.sin(theta) * no) / nw;
  return [k1 * ortho[0] + k2 * w[0] + par[0], k1 * ortho[1] + k2 * w[1] + par[1], k1 * ortho[2] + k2 * w[2] + par[2]];
}

/** Where a ray from p (km) along d first meets the WGS-84 ellipsoid, or null if it misses. */
export function hitEllipsoid(p: Vec3, d: Vec3): Vec3 | null {
  const a2 = WGS84_A_KM * WGS84_A_KM;
  const b2 = WGS84_B_KM * WGS84_B_KM;
  // (x² + y²)/a² + z²/b² = 1 along p + t d.
  const qa = (d[0] * d[0] + d[1] * d[1]) / a2 + (d[2] * d[2]) / b2;
  const qb = 2 * ((p[0] * d[0] + p[1] * d[1]) / a2 + (p[2] * d[2]) / b2);
  const qc = (p[0] * p[0] + p[1] * p[1]) / a2 + (p[2] * p[2]) / b2 - 1;
  const disc = qb * qb - 4 * qa * qc;
  if (disc < 0) return null;
  const t = (-qb - Math.sqrt(disc)) / (2 * qa);
  if (t < 0) return null;
  return [p[0] + t * d[0], p[1] + t * d[1], p[2] + t * d[2]];
}

/**
 * The ground point a ray reaches, for a satellite state (TEME) at a time.
 * Null when the ray passes beside the Earth.
 */
export function lookToGround(s: State, tMs: number, p: Pointing): Geodetic | null {
  const theta = gmst(tMs);
  const below = ecfToGeodetic(temeToEcf(s.r, theta));
  const ground = ecfToTeme(geodeticToEcf({ latDeg: below.latDeg, lonDeg: below.lonDeg, heightKm: 0 }), theta);
  const down = sub(ground, s.r);
  const along = rotateAbout(s.v, down, p.yawDeg * DEG);
  const across = rotateAbout(along, down, 90 * DEG);
  let ray = rotateAbout(down, along, p.rollDeg * DEG);
  ray = rotateAbout(ray, across, p.pitchDeg * DEG);
  const hit = hitEllipsoid(s.r, ray);
  if (!hit) return null;
  const g = ecfToGeodetic(temeToEcf(hit, theta));
  return { latDeg: g.latDeg, lonDeg: g.lonDeg > 180 ? g.lonDeg - 360 : g.lonDeg, heightKm: g.heightKm };
}

/** The same, from an orbit and a time. Null when SGP4 fails at that time or the ray misses. */
export function groundAt(o: Orbit, tMs: number, p: Pointing): Geodetic | null {
  const s = stateAt(o, tMs);
  return s ? lookToGround(s, tMs, p) : null;
}
