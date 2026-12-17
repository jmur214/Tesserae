/**
 * Frames: SGP4's TEME output to Earth-fixed, geodetic and an observer's sky.
 * Polar motion is ignored (tens of metres), which is far inside the
 * kilometre-level error of public elements.
 */
import { gstime } from 'satellite.js';
import type { Vec3 } from './elements';

const DEG = Math.PI / 180;
/** WGS-84, for geodetic latitude and height. */
const A = 6378.137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
/** Earth rotation, rad/s. */
const OMEGA = 7.292115e-5;
export const C_KM_S = 299_792.458;

export const julian = (tMs: number) => tMs / 86_400_000 + 2_440_587.5;

/** Greenwich mean sidereal time, radians. */
export const gmst = (tMs: number) => gstime(julian(tMs));

export function temeToEcf(r: Vec3, theta: number): Vec3 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [c * r[0] + s * r[1], -s * r[0] + c * r[1], r[2]];
}

/** Earth-fixed back to TEME: the rotation of temeToEcf undone. */
export function ecfToTeme(r: Vec3, theta: number): Vec3 {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [c * r[0] - s * r[1], s * r[0] + c * r[1], r[2]];
}

/** WGS-84 semi-axes, km. */
export const WGS84_A_KM = A;
export const WGS84_B_KM = A * (1 - F);

/** Velocity in the rotating frame: rotate, then remove the frame's own motion. */
export function temeToEcfVelocity(r: Vec3, v: Vec3, theta: number): Vec3 {
  const rv = temeToEcf(v, theta);
  const rr = temeToEcf(r, theta);
  return [rv[0] + OMEGA * rr[1], rv[1] - OMEGA * rr[0], rv[2]];
}

export interface Geodetic {
  latDeg: number;
  lonDeg: number;
  heightKm: number;
}

/** Earth-fixed to geodetic latitude, longitude and height (Bowring, iterated). */
export function ecfToGeodetic(r: Vec3): Geodetic {
  const [x, y, z] = r;
  const p = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  let lat = Math.atan2(z, p * (1 - E2));
  let h = 0;
  for (let i = 0; i < 6; i++) {
    const s = Math.sin(lat);
    const n = A / Math.sqrt(1 - E2 * s * s);
    h = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (E2 * n) / (n + h)));
  }
  return { latDeg: lat / DEG, lonDeg: lon / DEG, heightKm: h };
}

export function geodeticToEcf(g: Geodetic): Vec3 {
  const lat = g.latDeg * DEG;
  const lon = g.lonDeg * DEG;
  const s = Math.sin(lat);
  const n = A / Math.sqrt(1 - E2 * s * s);
  return [(n + g.heightKm) * Math.cos(lat) * Math.cos(lon), (n + g.heightKm) * Math.cos(lat) * Math.sin(lon), (n * (1 - E2) + g.heightKm) * s];
}

export interface Look {
  azimuthDeg: number;
  elevationDeg: number;
  rangeKm: number;
  /** Positive when moving away. */
  rangeRateKmS: number;
}

export interface Observer extends Geodetic {
  ecf: Vec3;
}

export const observer = (g: Geodetic): Observer => ({ ...g, ecf: geodeticToEcf(g) });

/** Azimuth (from north, through east), elevation, range and range rate seen by an observer. */
export function look(obs: Observer, satEcf: Vec3, satEcfVel: Vec3 | null): Look {
  const lat = obs.latDeg * DEG;
  const lon = obs.lonDeg * DEG;
  const d: Vec3 = [satEcf[0] - obs.ecf[0], satEcf[1] - obs.ecf[1], satEcf[2] - obs.ecf[2]];
  const sl = Math.sin(lat);
  const cl = Math.cos(lat);
  const so = Math.sin(lon);
  const co = Math.cos(lon);
  // South, east, up.
  const s = sl * co * d[0] + sl * so * d[1] - cl * d[2];
  const e = -so * d[0] + co * d[1];
  const u = cl * co * d[0] + cl * so * d[1] + sl * d[2];
  const range = Math.hypot(d[0], d[1], d[2]);
  let az = Math.atan2(e, -s) / DEG;
  if (az < 0) az += 360;
  const rr = satEcfVel ? (d[0] * satEcfVel[0] + d[1] * satEcfVel[1] + d[2] * satEcfVel[2]) / range : 0;
  return { azimuthDeg: az, elevationDeg: Math.asin(u / range) / DEG, rangeKm: range, rangeRateKmS: rr };
}

/** Received minus transmitted frequency, Hz, for a range rate in km/s. */
export const dopplerHz = (frequencyHz: number, rangeRateKmS: number) => -frequencyHz * (rangeRateKmS / C_KM_S);

/** Compass point for an azimuth, sixteen-wind. */
export function compass(azDeg: number): string {
  const names = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return names[Math.round((((azDeg % 360) + 360) % 360) / 22.5) % 16]!;
}

/* Small vector helpers. */
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
