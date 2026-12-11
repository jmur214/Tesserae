import type { PassPoint } from '@tesserae/orbit';
import s from './Space.module.css';

const R = 92;
const C = 110;
/* The plot is 220 wide; a key for the rise and set marks sits under it. */

function xy(azDeg: number, elDeg: number): [number, number] {
  const r = (Math.max(0, 90 - elDeg) / 90) * R;
  const a = (azDeg * Math.PI) / 180;
  return [C + r * Math.sin(a), C - r * Math.cos(a)];
}

/**
 * The pass as seen from the receiver: the edge is the horizon, the centre is
 * straight up. North at the top and east to the right, like a map seen from
 * above; each compass point is labelled so the convention is never in doubt.
 */
export function SkyPlot({ points, label }: { points: PassPoint[]; label: string }) {
  if (points.length < 2) return null;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${xy(p.azimuthDeg, p.elevationDeg).map((v) => v.toFixed(1)).join(' ')}`).join(' ');
  const first = points[0]!;
  const last = points.at(-1)!;
  const peak = points.reduce((a, b) => (b.elevationDeg > a.elevationDeg ? b : a));
  const [px, py] = xy(peak.azimuthDeg, peak.elevationDeg);
  const [sx, sy] = xy(first.azimuthDeg, first.elevationDeg);
  const [ex, ey] = xy(last.azimuthDeg, last.elevationDeg);
  return (
    <svg viewBox="0 0 220 244" className={s.sky} role="img" aria-label={label}>
      <circle cx={C} cy={C} r={R} className={s.skyHorizon} />
      <circle cx={C} cy={C} r={(R * 60) / 90} className={s.skyRing} />
      <circle cx={C} cy={C} r={(R * 30) / 90} className={s.skyRing} />
      <line x1={C - R} y1={C} x2={C + R} y2={C} className={s.skyRing} />
      <line x1={C} y1={C - R} x2={C} y2={C + R} className={s.skyRing} />
      <text x={C} y={C - R - 6} className={s.skyText} textAnchor="middle">
        N
      </text>
      <text x={C + R + 7} y={C + 4} className={s.skyText} textAnchor="middle">
        E
      </text>
      <text x={C} y={C + R + 15} className={s.skyText} textAnchor="middle">
        S
      </text>
      <text x={C - R - 7} y={C + 4} className={s.skyText} textAnchor="middle">
        W
      </text>
      <text x={C + 3} y={C - (R * 30) / 90 + 11} className={s.skyFaint}>
        60°
      </text>
      <text x={C + 3} y={C - (R * 60) / 90 + 11} className={s.skyFaint}>
        30°
      </text>
      <path d={path} className={s.skyTrack} />
      <circle cx={sx} cy={sy} r={4} className={s.skyStart} />
      <circle cx={ex} cy={ey} r={4} className={s.skyEnd} />
      <circle cx={px} cy={py} r={3.5} className={s.skyPeak} />
      <text x={px + 6} y={py - 6} className={s.skyLabel}>
        {Math.round(peak.elevationDeg)}°
      </text>
      <circle cx={64} cy={236} r={4} className={s.skyStart} />
      <text x={72} y={240} className={s.skyFaint}>
        rise
      </text>
      <circle cx={124} cy={236} r={4} className={s.skyEnd} />
      <text x={132} y={240} className={s.skyFaint}>
        set
      </text>
    </svg>
  );
}
