import type { ApiEpssHistory } from '@tesserae/core';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Basis } from './Basis';
import s from './EpssChart.module.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** EPSS score days are UTC days. */
const dayLabel = (iso: string, year = false) => {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;
};

/** Never round an estimate up to certainty, and keep small ones readable. */
export function pct(p: number): string {
  const v = p * 100;
  if (v === 0) return '0%';
  if (v >= 99) return `${Math.floor(v * 10) / 10}%`;
  if (v >= 10) return `${Math.round(v)}%`;
  if (v >= 1) return `${v.toFixed(1)}%`;
  return `${v.toFixed(2)}%`;
}

function niceTop(v: number): number {
  for (const t of [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 0.75, 1]) if (v <= t) return t;
  return 1;
}

const PLOT_H = 120;
const TOP = 18;
const AXIS_H = 22;
const LEFT = 44;
const RIGHT = 10;

/**
 * EPSS over time, one line per model: the line breaks where the model
 * changed, because a jump there is the method, not the world.
 */
export function EpssChart({ history }: { history: ApiEpssHistory }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pts = history.points;
  const t0 = Date.parse(pts[0]!.at);
  const t1 = Date.parse(pts.at(-1)!.at);
  const span = Math.max(1, t1 - t0);
  const top = niceTop(Math.max(...pts.map((p) => p.epss)));
  const plotW = Math.max(0, width - LEFT - RIGHT);
  const x = (iso: string) => LEFT + ((Date.parse(iso) - t0) / span) * plotW;
  const y = (v: number) => TOP + PLOT_H - (v / top) * PLOT_H;

  // One path per run of points under the same model.
  const runs: (typeof pts)[] = [];
  for (const p of pts) {
    const last = runs.at(-1);
    if (last && last.at(-1)!.model === p.model) last.push(p);
    else runs.push([p]);
  }
  const path = (run: typeof pts) => run.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p.epss).toFixed(1)}`).join(' ');

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(x(pts[i]!.at) - px) < Math.abs(x(pts[best]!.at) - px)) best = i;
    setActive(best);
  };
  const keys = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const d = e.key === 'ArrowRight' ? 1 : -1;
      setActive((a) => Math.min(pts.length - 1, Math.max(0, (a ?? (d > 0 ? -1 : pts.length)) + d)));
    } else if (e.key === 'Escape') setActive(null);
  };

  const a = active !== null ? pts[active] : null;
  const first = pts[0]!;
  const last = pts.at(-1)!;
  const summary = `EPSS from ${dayLabel(first.at, true)} to ${dayLabel(last.at, true)}: ${pct(first.epss)} to ${pct(last.epss)}.${history.breaks.length ? ` The model changed on ${history.breaks.map((b) => dayLabel(b.at, true)).join(' and ')}.` : ''} Use the left and right arrow keys to read each point.`;

  return (
    <figure className={s.figure}>
      <figcaption className={s.head}>
        <h4 className={s.title}>EPSS over time</h4>
        <p className={s.window}>
          {pts.length} scores, {dayLabel(first.at, true)} to {dayLabel(last.at, true)}, sampled about every two weeks
        </p>
      </figcaption>
      <div className={s.plot} ref={wrap}>
        {width > 0 && (
          <svg
            width={width}
            height={TOP + PLOT_H + AXIS_H}
            role="img"
            aria-label={summary}
            aria-describedby={tableId}
            tabIndex={0}
            className={s.svg}
            onPointerMove={pick}
            onPointerLeave={() => setActive(null)}
            onKeyDown={keys}
            onBlur={() => setActive(null)}
          >
            {[0, top / 2, top].map((t) => (
              <g key={t}>
                <line x1={LEFT} x2={width - RIGHT} y1={y(t)} y2={y(t)} className={t === 0 ? s.axis : s.grid} />
                <text x={LEFT - 6} y={y(t)} className={s.tick} textAnchor="end" dominantBaseline="middle">
                  {pct(t)}
                </text>
              </g>
            ))}
            {history.breaks.map((b) => (
              <g key={b.at}>
                <line x1={x(b.at)} x2={x(b.at)} y1={TOP - 6} y2={y(0)} className={s.break} />
                <text x={x(b.at) + (x(b.at) > width * 0.6 ? -6 : 6)} y={TOP - 8} className={s.breakLabel} textAnchor={x(b.at) > width * 0.6 ? 'end' : 'start'}>
                  Model changed
                </text>
              </g>
            ))}
            {runs.map((run) => (
              <path key={run[0]!.at} d={path(run)} className={s.line} />
            ))}
            {runs.map((run) => run.length === 1 && <circle key={`d${run[0]!.at}`} cx={x(run[0]!.at)} cy={y(run[0]!.epss)} r={3} className={s.dot} />)}
            <circle cx={x(last.at)} cy={y(last.epss)} r={4} className={s.end} />
            <text x={LEFT} y={TOP + PLOT_H + 16} className={s.tick}>
              {dayLabel(first.at)}
            </text>
            <text x={width - RIGHT} y={TOP + PLOT_H + 16} className={s.tick} textAnchor="end">
              {dayLabel(last.at)}
            </text>
            {a && (
              <g>
                <line x1={x(a.at)} x2={x(a.at)} y1={TOP} y2={y(0)} className={s.cross} />
                <circle cx={x(a.at)} cy={y(a.epss)} r={5} className={s.active} />
              </g>
            )}
          </svg>
        )}
        {a && (
          <div className={s.tip} style={{ left: Math.min(Math.max(x(a.at), 80), width - 80) }} role="status">
            <strong>{pct(a.epss)}</strong>
            <span>{dayLabel(a.at, true)}</span>
            <span className={s.tipNote}>Model {a.model}</span>
          </div>
        )}
      </div>
      {history.breaks.map((b) => (
        <p key={b.at} className={s.note}>
          {dayLabel(b.at, true)}: EPSS changed from model {b.from} to {b.to}. {b.note} The line is broken there and no change is computed across it.
        </p>
      ))}
      <Basis basis={history.basis} />
      <details className={s.details}>
        <summary>Table</summary>
        <table className={s.table} id={tableId}>
          <caption className="visually-hidden">EPSS scores over time</caption>
          <thead>
            <tr>
              <th scope="col">Score date (UTC)</th>
              <th scope="col">Model</th>
              <th scope="col">EPSS</th>
              <th scope="col">Percentile</th>
            </tr>
          </thead>
          <tbody>
            {pts.map((p) => (
              <tr key={p.at}>
                <td>{dayLabel(p.at, true)}</td>
                <td>{p.model}</td>
                <td>{pct(p.epss)}</td>
                <td>{Math.floor(p.percentile * 1000) / 10}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
