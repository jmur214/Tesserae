/**
 * Passes over an observer: rise, peak and set, found by stepping the
 * elevation and refining each crossing by bisection to a millisecond.
 *
 * Runs wherever it is called. The web app calls it in the browser, so the
 * observer's location never leaves the machine.
 */
import { stateAt, type Orbit } from './elements';
import { gmst, look, temeToEcf, temeToEcfVelocity, type Look, type Observer } from './frames';

export interface PassPoint extends Look {
  t: number;
}

export interface Pass {
  noradId: number;
  /** Null when the satellite was already above the horizon at the window start. */
  rise: PassPoint | null;
  peak: PassPoint;
  /** Null when it is still up at the window end. */
  set: PassPoint | null;
  durationS: number | null;
  /** The peak is in sunlight and the observer is in darkness (optically visible), when known. */
  visible?: boolean;
}

export interface PassOptions {
  /** Elevation that counts as risen, degrees. Default 0. */
  horizonDeg?: number;
  /** Passes whose peak is lower than this are dropped. Default 0. */
  minPeakDeg?: number;
  /** Coarse step, seconds. Default: a fiftieth of the orbit, at most 60 s. */
  stepS?: number;
}

export function lookAt(o: Orbit, obs: Observer, t: number): Look | null {
  const s = stateAt(o, t);
  if (!s) return null;
  const th = gmst(t);
  return look(obs, temeToEcf(s.r, th), temeToEcfVelocity(s.r, s.v, th));
}

const point = (o: Orbit, obs: Observer, t: number): PassPoint | null => {
  const l = lookAt(o, obs, t);
  return l ? { ...l, t } : null;
};

/** Bisect a horizon crossing to 1 ms. */
function crossing(o: Orbit, obs: Observer, a: number, b: number, horizon: number, rising: boolean): number {
  let lo = a;
  let hi = b;
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2;
    const el = lookAt(o, obs, mid)?.elevationDeg ?? -90;
    if (el >= horizon === rising) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/** Golden-section search for the highest elevation, to 1 ms. */
function highest(o: Orbit, obs: Observer, a: number, b: number): number {
  const g = (Math.sqrt(5) - 1) / 2;
  const el = (t: number) => lookAt(o, obs, t)?.elevationDeg ?? -90;
  let x1 = b - g * (b - a);
  let x2 = a + g * (b - a);
  let f1 = el(x1);
  let f2 = el(x2);
  while (b - a > 1) {
    if (f1 < f2) {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = a + g * (b - a);
      f2 = el(x2);
    } else {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = b - g * (b - a);
      f1 = el(x1);
    }
  }
  return (a + b) / 2;
}

export function findPasses(o: Orbit, obs: Observer, start: number, end: number, opts: PassOptions = {}): Pass[] {
  const horizon = opts.horizonDeg ?? 0;
  const minPeak = opts.minPeakDeg ?? 0;
  const step = (opts.stepS ?? Math.min(60, (o.periodMin * 60) / 50)) * 1000;
  const passes: Pass[] = [];
  let prevT = start;
  const startEl = lookAt(o, obs, start)?.elevationDeg ?? -90;
  let riseT: number | null = startEl >= horizon ? null : NaN;
  let up = startEl >= horizon;
  for (let t = start + step; t <= end + step; t += step) {
    const tt = Math.min(t, end);
    const el = lookAt(o, obs, tt)?.elevationDeg ?? -90;
    if (!up && el >= horizon) {
      riseT = crossing(o, obs, prevT, tt, horizon, true);
      up = true;
    } else if (up && el < horizon) {
      const setT = crossing(o, obs, prevT, tt, horizon, false);
      push(riseT, setT);
      up = false;
      riseT = NaN;
    }
    prevT = tt;
    if (tt === end) break;
  }
  if (up) push(riseT, null);
  return passes;

  function push(rise: number | null, set: number | null) {
    const a = rise === null || Number.isNaN(rise) ? start : rise;
    const b = set ?? end;
    const peakT = highest(o, obs, a, b);
    const peak = point(o, obs, peakT);
    if (!peak || peak.elevationDeg < minPeak) return;
    const r = rise === null || Number.isNaN(rise) ? null : point(o, obs, rise);
    const s = set === null ? null : point(o, obs, set);
    passes.push({ noradId: o.noradId, rise: r, peak, set: s, durationS: r && s ? (s.t - r.t) / 1000 : null });
  }
}

/** Points along a pass for a sky plot, evenly spaced in time. */
export function track(o: Orbit, obs: Observer, from: number, to: number, n = 40): PassPoint[] {
  const out: PassPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const p = point(o, obs, from + ((to - from) * i) / n);
    if (p) out.push(p);
  }
  return out;
}
