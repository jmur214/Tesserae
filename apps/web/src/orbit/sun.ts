/**
 * The Sun's direction in Earth-fixed axes, from the Astronomical Almanac's
 * low-precision formulae (good to about 0.01°). Used only to shade night on
 * the globe.
 */
import { gmst, julian } from '@tesserae/orbit';

const D = Math.PI / 180;

/** Unit vector toward the Sun in the scene's y-up Earth-fixed axes. */
export function sunDirection(tMs: number): [number, number, number] {
  const n = julian(tMs) - 2_451_545.0;
  const L = (280.46 + 0.9856474 * n) * D;
  const g = (357.528 + 0.9856003 * n) * D;
  const lambda = L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D;
  const eps = (23.439 - 0.0000004 * n) * D;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const lon = ra - gmst(tMs);
  const x = Math.cos(dec) * Math.cos(lon);
  const y = Math.cos(dec) * Math.sin(lon);
  const z = Math.sin(dec);
  return [x, z, -y];
}
