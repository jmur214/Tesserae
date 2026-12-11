/**
 * Element sets in, propagators out.
 *
 * Time everywhere in this package is a plain number of milliseconds since
 * 1970-01-01T00:00:00Z, kept as a float and never rounded. At present-day
 * values a double resolves about 0.4 µs, so a closest approach held this way
 * is good to well under a millisecond. Date objects are not used for
 * propagation because they truncate to whole milliseconds.
 */
import { json2satrec, sgp4, twoline2satrec, type SatRec } from 'satellite.js';

/** Mean elements in the CCSDS OMM keyword set, named as the sources package stores them. */
export interface MeanElements {
  noradId: number;
  name: string;
  intlDes: string | null;
  /** ISO 8601, milliseconds: for display and data times. */
  epoch: string;
  /** The epoch exactly as published (microseconds, no zone suffix). Used for propagation when present. */
  epochText?: string | null;
  meanMotion: number;
  eccentricity: number;
  inclination: number;
  raan: number;
  argPericenter: number;
  meanAnomaly: number;
  bstar: number;
  meanMotionDot: number;
  meanMotionDdot: number;
  elementSetNo: number | null;
  revAtEpoch: number | null;
  classification?: string;
  ephemerisType?: number;
}

export interface Orbit {
  noradId: number;
  name: string;
  satrec: SatRec;
  /** Element-set epoch, ms since 1970, sub-millisecond. */
  epochMs: number;
  /** Mean-element perigee and apogee heights above the equatorial radius, km. */
  perigeeKm: number;
  apogeeKm: number;
  periodMin: number;
}

export type Vec3 = [number, number, number];

/** Position (km) and velocity (km/s) in SGP4's TEME frame. */
export interface State {
  r: Vec3;
  v: Vec3;
}

const MU = 398600.8; // km³/s², WGS-72, as SGP4 uses
const RE = 6378.135; // km, WGS-72

/**
 * Parse a UTC timestamp with any number of fractional digits into float
 * milliseconds. "2026-12-11T10:52:33.963168" gives …33963.168 ms.
 */
export function epochMs(text: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]00:?00)?$/.exec(text.trim());
  if (!m) throw new Error(`Unreadable epoch: ${text}`);
  const [, y, mo, d, h, mi, s, frac = ''] = m;
  const whole = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return whole + (frac ? Number(`0.${frac}`) * 1000 : 0);
}

/** ISO 8601 with microseconds, for times that must not be rounded to the second. */
export function isoMicro(ms: number): string {
  const whole = Math.floor(ms);
  const micro = Math.round((ms - whole) * 1000);
  const carry = micro === 1000 ? 1 : 0;
  const base = new Date(whole + carry).toISOString();
  return `${base.slice(0, 23)}${String(carry ? 0 : micro).padStart(3, '0')}Z`;
}

function shape(noradId: number, name: string, satrec: SatRec, epoch: number): Orbit {
  // satrec.no is the un-Kozai'd mean motion in rad/min.
  const nRadS = satrec.no / 60;
  const a = Math.cbrt(MU / (nRadS * nRadS));
  return {
    noradId,
    name,
    satrec,
    epochMs: epoch,
    perigeeKm: a * (1 - satrec.ecco) - RE,
    apogeeKm: a * (1 + satrec.ecco) - RE,
    periodMin: (2 * Math.PI) / satrec.no,
  };
}

export function fromElements(e: MeanElements): Orbit {
  const text = e.epochText ?? e.epoch;
  const satrec = json2satrec({
    OBJECT_NAME: e.name,
    OBJECT_ID: e.intlDes ?? '',
    EPOCH: text.replace(/Z$/, ''),
    MEAN_MOTION: e.meanMotion,
    ECCENTRICITY: e.eccentricity,
    INCLINATION: e.inclination,
    RA_OF_ASC_NODE: e.raan,
    ARG_OF_PERICENTER: e.argPericenter,
    MEAN_ANOMALY: e.meanAnomaly,
    NORAD_CAT_ID: e.noradId,
    ELEMENT_SET_NO: e.elementSetNo ?? 999,
    REV_AT_EPOCH: e.revAtEpoch ?? 0,
    BSTAR: e.bstar,
    MEAN_MOTION_DOT: e.meanMotionDot,
    MEAN_MOTION_DDOT: e.meanMotionDdot,
  });
  return shape(e.noradId, e.name, satrec, epochMs(text));
}

/** From a two-line element set, byte-exact. Checksums are the caller's job (sources package). */
export function fromTle(line1: string, line2: string, name = ''): Orbit {
  const satrec = twoline2satrec(line1, line2);
  // Epoch from the line itself: two-digit year and fractional day of year.
  const yy = Number(line1.slice(18, 20));
  const doy = Number(line1.slice(20, 32));
  const year = yy < 57 ? 2000 + yy : 1900 + yy;
  const epoch = Date.UTC(year, 0, 1) + (doy - 1) * 86_400_000;
  return shape(Number(satrec.satnum) || 0, name, satrec, epoch);
}

/** Minutes since the element-set epoch, the unit SGP4 takes. */
export const minutesSinceEpoch = (o: Orbit, tMs: number) => (tMs - o.epochMs) / 60_000;

/**
 * TEME state at a time. Null when SGP4 reports an error for that time
 * (decayed, or the elements no longer describe an orbit); the reason is in
 * `o.satrec.error`.
 */
export function stateAt(o: Orbit, tMs: number): State | null {
  return stateAtMinutes(o, minutesSinceEpoch(o, tMs));
}

export function stateAtMinutes(o: Orbit, tsince: number): State | null {
  const pv = sgp4(o.satrec, tsince);
  if (!pv || o.satrec.error !== 0) return null;
  const { position: p, velocity: v } = pv;
  if (typeof p !== 'object' || typeof v !== 'object') return null;
  return { r: [p.x, p.y, p.z], v: [v.x, v.y, v.z] };
}

/** Words for SGP4's error codes. */
export const SGP4_ERROR: Record<number, string> = {
  1: 'mean eccentricity out of range',
  2: 'mean motion below zero',
  3: 'perturbed eccentricity out of range',
  4: 'semi-latus rectum below zero',
  6: 'orbit decayed: position below the surface',
};
