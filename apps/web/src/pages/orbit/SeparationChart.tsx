import { useMemo, useState, type MouseEvent } from 'react';
import { separation, type Orbit } from '@tesserae/orbit';
import { setPaused, setTime, useClock } from '../../orbit/clock';
import s from './Orbit.module.css';

const W = 320;
const H = 150;
const PAD = { l: 44, r: 10, t: 10, b: 26 };
const SPAN_S = 120;
const TICKS = [0.1, 1, 10, 100, 1000];

/**
 * Distance between two objects over four minutes around their closest
 * approach, on a log scale so both the approach and the run-in read. The
 * marker follows the clock; select a point to move the clock there.
 */
export function SeparationChart({ a, b, tca }: { a: Orbit; b: Orbit; tca: number }) {
  const c = useClock();
  const [hover, setHover] = useState<{ t: number; km: number } | null>(null);
  const pts = useMemo(() => separation(a, b, tca - SPAN_S * 1000, tca + SPAN_S * 1000, 480), [a, b, tca]);
  const lo = Math.log10(TICKS[0]!);
  const hi = Math.log10(TICKS.at(-1)! * 10);
  const x = (t: number) => PAD.l + ((t - (tca - SPAN_S * 1000)) / (2 * SPAN_S * 1000)) * (W - PAD.l - PAD.r);
  const y = (km: number) => PAD.t + (1 - (Math.log10(Math.max(km, TICKS[0]!)) - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.km).toFixed(1)}`).join('');
  const min = pts.reduce((m, p) => (p.km < m.km ? p : m), pts[0] ?? { t: tca, km: 0 });
  const inView = Math.abs(c.t - tca) <= SPAN_S * 1000;

  const at = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const fx = ((e.clientX - r.left) / r.width) * W;
    const t = tca - SPAN_S * 1000 + ((fx - PAD.l) / (W - PAD.l - PAD.r)) * 2 * SPAN_S * 1000;
    const near = pts.reduce((m, p) => (Math.abs(p.t - t) < Math.abs(m.t - t) ? p : m), pts[0]!);
    return near;
  };

  return (
    <figure className={s.chart}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Separation over four minutes, smallest ${min.km.toFixed(2)} km`}
        onPointerMove={(e) => setHover(at(e))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => {
          setTime(at(e).t);
          setPaused(true);
        }}
      >
        {TICKS.map((k) => (
          <g key={k}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(k)} y2={y(k)} className={s.grid} />
            <text x={PAD.l - 6} y={y(k) + 4} textAnchor="end" className={s.tick}>
              {k >= 1 ? k.toLocaleString('en-GB') : k}
            </text>
          </g>
        ))}
        {[-120, -60, 0, 60, 120].map((sec) => (
          // The last label ends at the plot's edge so it is never clipped.
          <text key={sec} x={x(tca + sec * 1000)} y={H - 8} textAnchor={sec === 120 ? 'end' : 'middle'} className={s.tick}>
            {sec === 0 ? 'closest' : `${sec > 0 ? '+' : ''}${sec} s`}
          </text>
        ))}
        <path d={d} className={s.line} />
        {inView && <line x1={x(c.t)} x2={x(c.t)} y1={PAD.t} y2={H - PAD.b} className={s.cursor} />}
        {hover && <circle cx={x(hover.t)} cy={y(hover.km)} r={4} className={s.dot} />}
      </svg>
      <figcaption className={s.small}>
        {hover
          ? `${hover.km < 10 ? hover.km.toFixed(2) : Math.round(hover.km)} km, ${((hover.t - tca) / 1000).toFixed(1)} s from closest approach. Select to move the clock here.`
          : 'Kilometres apart, log scale. Select a point to move the clock there.'}
      </figcaption>
    </figure>
  );
}
