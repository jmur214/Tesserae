/**
 * Close-approach screening: one primary against many secondaries.
 *
 * 1. Discard pairs whose altitude bands cannot meet.
 * 2. Step both orbits on a coarse grid and look for the relative range rate
 *    turning from closing to opening: each turn is a local minimum.
 * 3. Estimate each minimum from straight-line relative motion and drop it if
 *    the estimate is far outside the threshold.
 * 4. Refine the survivors to the moment the range rate is zero (Brent's
 *    method, to a microsecond) and measure the miss there.
 *
 * Times are never rounded. Objects close at up to about 15 km/s, so a time
 * rounded to the second can move the miss by more than 7 km.
 */
import { stateAt, type Orbit, type State, type Vec3 } from './elements';
import { cross, dot, norm, scale, sub } from './frames';

export interface Approach {
  primary: number;
  secondary: number;
  /** Time of closest approach, ms since 1970, unrounded. */
  tca: number;
  missKm: number;
  /** Relative speed at closest approach. */
  speedKmS: number;
  /** Miss split in the primary's frame: radial, along-track, cross-track. */
  radialKm: number;
  alongKm: number;
  crossKm: number;
  /** Primary's height above the equatorial radius at closest approach. */
  heightKm: number;
}

export interface CoLocated {
  primary: number;
  secondary: number;
  /** Largest separation over the first orbit of the window. */
  maxKm: number;
  /**
   * Largest separation over the whole window. For a docked vehicle this
   * grows only because the two published element sets diverge.
   */
  driftKm: number;
}

export interface ScreenOptions {
  thresholdKm?: number;
  /** Coarse grid, seconds. Default 60. */
  stepS?: number;
  /** Altitude margin for the band filter, km. Mean elements differ from the true orbit by about 10 km. Default 20. */
  bandMarginKm?: number;
  /**
   * A secondary that stays within this distance for the whole first orbit
   * of the window is docked or flying in formation, not making an approach.
   * Only the first orbit counts: docked vehicles' element sets are published
   * separately and drift apart by kilometres over days.
   */
  coLocatedKm?: number;
}

export interface ScreenResult {
  approaches: Approach[];
  coLocated: CoLocated[];
  /** How many secondaries passed the altitude filter and were stepped. */
  stepped: number;
  /** Secondaries SGP4 could not propagate over the window. */
  failed: number[];
}

const RE = 6378.135;

/** Radial, along-track, cross-track components of `d` in the frame of state `s`. */
export function ric(s: State, d: Vec3): { radial: number; along: number; cross: number } {
  const r = scale(s.r, 1 / norm(s.r));
  const h = cross(s.r, s.v);
  const c = scale(h, 1 / norm(h));
  const i = cross(c, r);
  return { radial: dot(d, r), along: dot(d, i), cross: dot(d, c) };
}

function relative(p: State, s: State): { d: Vec3; w: Vec3 } {
  return { d: sub(s.r, p.r), w: sub(s.v, p.v) };
}

/** Range rate times range: zero at a closest approach, negative while closing. */
function rangeRate(pr: Orbit, se: Orbit, t: number): number | null {
  const p = stateAt(pr, t);
  const s = stateAt(se, t);
  if (!p || !s) return null;
  const { d, w } = relative(p, s);
  return dot(d, w);
}

/**
 * Brent's method (as in Numerical Recipes' zbrent) for a root of f in [0, b]
 * where f(0) < 0 < f(b). Works on offsets from the bracket start so the
 * tolerance is not lost in the size of a 1970-based timestamp.
 */
function brent(f: (x: number) => number, b: number, fa: number, fb: number, tol: number): number {
  let a = 0;
  let c = b;
  let fc = fb;
  let d = b - a;
  let e = d;
  for (let iter = 0; iter < 100; iter++) {
    if ((fb > 0 && fc > 0) || (fb < 0 && fc < 0)) {
      c = a;
      fc = fa;
      d = b - a;
      e = d;
    }
    if (Math.abs(fc) < Math.abs(fb)) {
      a = b;
      b = c;
      c = a;
      fa = fb;
      fb = fc;
      fc = fa;
    }
    const tol1 = 4e-16 * Math.abs(b) + 0.5 * tol;
    const xm = (c - b) / 2;
    if (Math.abs(xm) <= tol1 || fb === 0) return b;
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa;
      let p: number;
      let q: number;
      if (a === c) {
        p = 2 * xm * s;
        q = 1 - s;
      } else {
        const qq = fa / fc;
        const r = fb / fc;
        p = s * (2 * xm * qq * (qq - r) - (b - a) * (r - 1));
        q = (qq - 1) * (r - 1) * (s - 1);
      }
      if (p > 0) q = -q;
      p = Math.abs(p);
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d;
        d = p / q;
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    fa = fb;
    b += Math.abs(d) > tol1 ? d : xm > 0 ? tol1 : -tol1;
    fb = f(b);
  }
  return b;
}

/** Refine one bracketed minimum and describe it. */
export function refine(pr: Orbit, se: Orbit, a: number, b: number, tolMs = 0.001): Approach | null {
  const f = (x: number) => rangeRate(pr, se, a + x) ?? 0;
  const fa = f(0);
  const fb = f(b - a);
  if (!(fa < 0 && fb >= 0)) return null;
  const tca = a + brent(f, b - a, fa, fb, tolMs);
  const p = stateAt(pr, tca);
  const s = stateAt(se, tca);
  if (!p || !s) return null;
  const { d, w } = relative(p, s);
  const split = ric(p, d);
  return {
    primary: pr.noradId,
    secondary: se.noradId,
    tca,
    missKm: norm(d),
    speedKmS: norm(w),
    radialKm: split.radial,
    alongKm: split.along,
    crossKm: split.cross,
    heightKm: norm(p.r) - RE,
  };
}

export function bandsMeet(a: Orbit, b: Orbit, marginKm: number): boolean {
  return a.perigeeKm - marginKm <= b.apogeeKm && b.perigeeKm - marginKm <= a.apogeeKm;
}

export function screen(primary: Orbit, secondaries: Orbit[], start: number, end: number, opts: ScreenOptions = {}): ScreenResult {
  const threshold = opts.thresholdKm ?? 5;
  const step = (opts.stepS ?? 60) * 1000;
  const margin = opts.bandMarginKm ?? 20;
  const coKm = opts.coLocatedKm ?? 2;
  const times: number[] = [];
  for (let t = start; t < end; t += step) times.push(t);
  times.push(end);
  // The primary's states, once.
  const ps = times.map((t) => stateAt(primary, t));
  const result: ScreenResult = { approaches: [], coLocated: [], stepped: 0, failed: [] };

  for (const se of secondaries) {
    if (se.noradId === primary.noradId || !bandsMeet(primary, se, margin + threshold)) continue;
    result.stepped++;
    let prev: { t: number; f: number; d: Vec3; w: Vec3 } | null = null;
    let maxKm = 0;
    let firstOrbitKm = 0;
    const firstOrbitEnd = start + primary.periodMin * 60_000;
    let failed = false;
    const found: Approach[] = [];
    for (let k = 0; k < times.length; k++) {
      const p = ps[k];
      const s = stateAt(se, times[k]!);
      if (!p || !s) {
        failed = true;
        prev = null;
        continue;
      }
      const { d, w } = relative(p, s);
      const dist = norm(d);
      if (dist > maxKm) maxKm = dist;
      if (times[k]! <= firstOrbitEnd && dist > firstOrbitKm) firstOrbitKm = dist;
      const f = dot(d, w);
      if (prev && prev.f < 0 && f >= 0) {
        // Straight-line estimate of the minimum from whichever end is nearer it.
        const est = (x: { d: Vec3; w: Vec3 }) => {
          const ww = dot(x.w, x.w);
          return ww > 0 ? Math.sqrt(Math.max(0, dot(x.d, x.d) - dot(x.d, x.w) ** 2 / ww)) : norm(x.d);
        };
        const guess = Math.min(est(prev), est({ d, w }));
        // Curvature over one step bends relative motion by up to ~20 km at 60 s.
        if (guess < threshold + 25 * (step / 60_000) ** 2) {
          const a = refine(primary, se, prev.t, times[k]!);
          if (a && a.missKm <= threshold) found.push(a);
        }
      }
      prev = { t: times[k]!, f, d, w };
    }
    if (failed) result.failed.push(se.noradId);
    if (firstOrbitKm > 0 && firstOrbitKm <= coKm) result.coLocated.push({ primary: primary.noradId, secondary: se.noradId, maxKm: firstOrbitKm, driftKm: maxKm });
    else result.approaches.push(...found);
  }
  result.approaches.sort((x, y) => x.tca - y.tca);
  return result;
}

/** Separation over time around an approach, for replay. */
export function separation(pr: Orbit, se: Orbit, from: number, to: number, n = 200): { t: number; km: number }[] {
  const out: { t: number; km: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const t = from + ((to - from) * i) / n;
    const p = stateAt(pr, t);
    const s = stateAt(se, t);
    if (p && s) out.push({ t, km: norm(sub(s.r, p.r)) });
  }
  return out;
}
