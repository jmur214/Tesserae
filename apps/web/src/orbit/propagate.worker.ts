/**
 * Positions for the whole catalogue, off the main thread. The page asks for
 * a time; the worker answers with every object's Earth-fixed position in
 * Earth radii, and the globe interpolates between two such answers. Where
 * SGP4 refuses, the position is the Earth's centre, which the globe hides.
 */
import { fromElements, gmst, stateAt, temeToEcf, type MeanElements, type Orbit } from '@tesserae/orbit';

const RE_KM = 6371;
let orbits: (Orbit | null)[] = [];

interface Load {
  type: 'load';
  elements: MeanElements[];
}
interface Ask {
  type: 'positions';
  t: number;
  req: number;
}

self.onmessage = (e: MessageEvent<Load | Ask>) => {
  const msg = e.data;
  if (msg.type === 'load') {
    orbits = msg.elements.map((el) => {
      try {
        return fromElements(el);
      } catch {
        return null;
      }
    });
    self.postMessage({ type: 'loaded', count: orbits.length, refused: orbits.filter((o) => !o).length });
    return;
  }
  const out = new Float32Array(orbits.length * 3);
  const theta = gmst(msg.t);
  let failed = 0;
  for (let i = 0; i < orbits.length; i++) {
    const o = orbits[i];
    const s = o ? stateAt(o, msg.t) : null;
    if (!s) {
      out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = 0;
      failed++;
      continue;
    }
    const r = temeToEcf(s.r, theta);
    // Earth-fixed (x to 0°E, y to 90°E, z north) into the scene's y-up axes.
    out[i * 3] = r[0] / RE_KM;
    out[i * 3 + 1] = r[2] / RE_KM;
    out[i * 3 + 2] = -r[1] / RE_KM;
  }
  (self as unknown as Worker).postMessage({ type: 'positions', t: msg.t, req: msg.req, failed, buf: out }, [out.buffer]);
};
