/**
 * Radio passes over your receiver, computed in this browser from the element
 * sets the server holds. The location never leaves the machine.
 */
import type { ApiDownlink, ApiRadioTarget } from '@tesserae/core';
import { dopplerHz, findPasses, fromElements, lookAt, observer, track, type Orbit, type Pass, type PassPoint } from '@tesserae/orbit';
import type { Place } from './place';

export interface PlannedPass {
  key: string;
  target: ApiRadioTarget;
  downlink: ApiDownlink | null;
  pass: Pass;
  /** Evenly spaced points for the sky plot. */
  points: PassPoint[];
  /** Doppler shift on the chosen downlink, Hz: at rise, at set, and the largest either way. */
  doppler: { rise: number | null; set: number | null; max: number } | null;
}

export interface FixedPointing {
  target: ApiRadioTarget;
  downlink: ApiDownlink | null;
  azimuthDeg: number;
  elevationDeg: number;
}

export interface Plan {
  passes: PlannedPass[];
  fixed: FixedPointing[];
  /** Targets that could not be planned, with the reason in words. */
  skipped: { name: string; why: string }[];
  /** The oldest element epoch used, ms: shown beside the plan. */
  oldestEpoch: number | null;
}

const RANK = { operator: 0, heard: 1, listed: 2 } as const;

/**
 * The downlink to tune to: inside the RTL-SDR's range, not stated to be out of
 * use, strongest evidence first, and "in use" ahead of "not stated".
 */
export function bestDownlink(t: ApiRadioTarget): ApiDownlink | null {
  const usable = t.downlinks.filter((d) => d.inRtlSdrRange && d.inUse !== false);
  return (
    [...usable].sort((a, b) => RANK[a.rank] - RANK[b.rank] || Number(b.inUse === true) - Number(a.inUse === true))[0] ?? null
  );
}

export function plan(targets: readonly ApiRadioTarget[], place: Place, from: number, hours: number, minPeakDeg: number): Plan {
  const obs = observer({ latDeg: place.latDeg, lonDeg: place.lonDeg, heightKm: place.heightM / 1000 });
  const to = from + hours * 3_600_000;
  const out: Plan = { passes: [], fixed: [], skipped: [], oldestEpoch: null };
  for (const t of targets) {
    if (!t.mean) {
      out.skipped.push({ name: t.name, why: 'no element set held' });
      continue;
    }
    let o: Orbit;
    try {
      o = fromElements(t.mean);
    } catch {
      out.skipped.push({ name: t.name, why: 'its element set could not be read' });
      continue;
    }
    out.oldestEpoch = out.oldestEpoch === null ? o.epochMs : Math.min(out.oldestEpoch, o.epochMs);
    const dl = bestDownlink(t);
    if (t.geostationary) {
      const l = lookAt(o, obs, from);
      if (l) out.fixed.push({ target: t, downlink: dl, azimuthDeg: l.azimuthDeg, elevationDeg: l.elevationDeg });
      else out.skipped.push({ name: t.name, why: 'SGP4 refused its element set' });
      continue;
    }
    for (const p of findPasses(o, obs, from, to, { minPeakDeg })) {
      const a = p.rise?.t ?? from;
      const b = p.set?.t ?? to;
      const points = track(o, obs, a, b, 48);
      const hz = dl?.hz ?? null;
      const doppler =
        hz === null
          ? null
          : {
              rise: p.rise ? dopplerHz(hz, p.rise.rangeRateKmS) : null,
              set: p.set ? dopplerHz(hz, p.set.rangeRateKmS) : null,
              max: Math.max(0, ...points.map((x) => Math.abs(dopplerHz(hz, x.rangeRateKmS)))),
            };
      out.passes.push({ key: `${t.noradId}:${Math.round(p.peak.t)}`, target: t, downlink: dl, pass: p, points, doppler });
    }
  }
  out.passes.sort((x, y) => (x.pass.rise?.t ?? from) - (y.pass.rise?.t ?? from));
  return out;
}

/** "437.800 MHz", or a passband "435.640–435.610 MHz". */
export function mhz(d: Pick<ApiDownlink, 'hz' | 'highHz'>): string {
  const f = (hz: number) => (hz / 1e6).toFixed(3);
  return d.highHz && d.highHz !== d.hz ? `${f(d.hz)}–${f(d.highHz)} MHz` : `${f(d.hz)} MHz`;
}

/** "+3.4 kHz" */
export function khz(hz: number): string {
  const k = hz / 1000;
  const sign = k > 0.05 ? '+' : k < -0.05 ? '−' : '±';
  return `${sign}${Math.abs(k).toFixed(1)} kHz`;
}
