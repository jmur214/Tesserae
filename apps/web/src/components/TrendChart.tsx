import type { ApiTrend } from '@tesserae/core';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Basis } from './Basis';
import s from './TrendChart.module.css';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

type Step = 'month' | 'week' | 'day' | 'hours';

function stepOf(series: ApiTrend['series']): Step {
  if (series.length < 2) return 'day';
  const gap = Date.parse(series[1]!.start) - Date.parse(series[0]!.start);
  if (gap >= 27 * 86_400_000) return 'month';
  if (gap >= 6 * 86_400_000) return 'week';
  if (gap >= 86_400_000) return 'day';
  return 'hours';
}

/** Buckets are defined in UTC, so they are labelled in UTC. */
function periodLabel(iso: string, step: Step, next?: string): string {
  const d = new Date(iso);
  const dm = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  if (step === 'month') return `${LONG_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (step === 'week') return `Week from ${dm}`;
  if (step === 'day') return `${dm} (UTC day)`;
  const h = (x: Date) => `${String(x.getUTCHours()).padStart(2, '0')}:00`;
  return `${dm} ${h(d)}–${next ? h(new Date(next)) : ''} UTC`;
}

function axisLabel(iso: string, step: Step): string {
  const d = new Date(iso);
  return step === 'month' ? MONTHS[d.getUTCMonth()]! : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

const fmt = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: 2 });

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e!.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Kp thresholds for the storm scale: the one place a chart uses severity colour, because there it means severity. */
const KP_STORM = 5;
const kpClass = (v: number) => (v >= 8 ? s.severe : v >= 7 ? s.high : v >= KP_STORM ? s.elevated : '');

const PLOT_H = 112;
const AXIS_H = 22;
const LEFT = 34;
const RIGHT = 8;
const TOP = 14;

/**
 * One measure over time as columns. Hover or arrow keys read out a column;
 * the table under it holds every value, so nothing depends on hovering.
 */
/** `showBasis` is off where the panel around the chart already names the same source. */
export function TrendChart({ trend, showBasis = true }: { trend: ApiTrend; showBasis?: boolean }) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();
  const series = trend.series;
  const step = stepOf(series);
  const kp = trend.key === 'kp-3h';
  const values = series.map((p) => p.value);
  const top = niceMax(Math.max(...values, trend.baseline?.value ?? 0, kp ? KP_STORM + 0.5 : 0));
  const plotW = Math.max(0, width - LEFT - RIGHT);
  const slot = series.length ? plotW / series.length : 0;
  const barW = Math.max(1, Math.min(24, slot - 2));
  const y = (v: number) => TOP + PLOT_H - (v / top) * PLOT_H;
  const x = (i: number) => LEFT + i * slot + (slot - barW) / 2;
  const ticks = [0, top / 2, top];
  const radius = Math.min(4, barW / 2);

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - LEFT) / slot);
    setActive(i >= 0 && i < series.length ? i : null);
  };
  const keys = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const d = e.key === 'ArrowRight' ? 1 : -1;
      setActive((a) => Math.min(series.length - 1, Math.max(0, (a ?? (d > 0 ? -1 : series.length)) + d)));
    } else if (e.key === 'Escape') setActive(null);
  };

  const a = active !== null ? series[active] : null;
  const tipLeft = active !== null ? Math.min(Math.max(x(active) + barW / 2, 70), width - 70) : 0;
  const ends = series.length ? [0, series.length - 1] : [];
  if (series.length > 6) ends.splice(1, 0, Math.floor((series.length - 1) / 2));

  const summary = `${trend.title}, ${trend.window}. ${trend.latest ? `${trend.latest.label}: ${fmt(trend.latest.value)}.` : ''} ${trend.baseline ? `${trend.baseline.label}: ${fmt(trend.baseline.value)}.` : ''} Use the left and right arrow keys to read each value.`;

  return (
    <figure className={s.figure}>
      <figcaption className={s.head}>
        <h3 className={s.title}>{trend.title}</h3>
        <p className={s.window}>{trend.window}</p>
      </figcaption>
      <div className={s.stats}>
        {trend.latest && (
          <p className={s.stat}>
            <span className={s.value}>{fmt(trend.latest.value)}</span>
            <span className={s.statLabel}>{trend.latest.label}</span>
          </p>
        )}
        {trend.baseline && (
          <p className={s.stat}>
            <span className={s.baselineValue}>{fmt(trend.baseline.value)}</span>
            <span className={s.statLabel}>{trend.baseline.label}</span>
          </p>
        )}
      </div>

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
            {ticks.map((t) => (
              <g key={t}>
                <line x1={LEFT} x2={width - RIGHT} y1={y(t)} y2={y(t)} className={s.grid} />
                <text x={LEFT - 6} y={y(t)} className={s.tick} textAnchor="end" dominantBaseline="middle">
                  {fmt(t)}
                </text>
              </g>
            ))}
            {series.map((p, i) => {
              const h = Math.max(0, y(0) - y(p.value));
              const r = Math.min(radius, h);
              const x0 = x(i);
              const y0 = y(p.value);
              const d =
                h <= 0
                  ? ''
                  : `M${x0},${y(0)} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + barW - r} Q${x0 + barW},${y0} ${x0 + barW},${y0 + r} V${y(0)} Z`;
              return (
                <path
                  key={p.start}
                  d={d}
                  className={`${s.bar} ${p.partial ? s.partial : ''} ${kp ? kpClass(p.value) : ''} ${active === i ? s.activeBar : ''}`}
                />
              );
            })}
            {kp && (
              <g>
                <line x1={LEFT} x2={width - RIGHT} y1={y(KP_STORM)} y2={y(KP_STORM)} className={s.ref} />
                <text x={width - RIGHT} y={y(KP_STORM) - 4} className={s.refLabel} textAnchor="end">
                  Storm threshold, Kp 5
                </text>
              </g>
            )}
            {trend.baseline && (
              <g>
                <line x1={LEFT} x2={width - RIGHT} y1={y(trend.baseline.value)} y2={y(trend.baseline.value)} className={s.ref} />
                <text x={width - RIGHT} y={y(trend.baseline.value) - 4} className={s.refLabel} textAnchor="end">
                  Median {fmt(trend.baseline.value)}
                </text>
              </g>
            )}
            <line x1={LEFT} x2={width - RIGHT} y1={y(0)} y2={y(0)} className={s.axis} />
            {ends.map((i, n) => (
              <text
                key={i}
                x={n === 0 ? LEFT : n === ends.length - 1 ? width - RIGHT : x(i) + barW / 2}
                y={TOP + PLOT_H + 16}
                className={s.tick}
                textAnchor={n === 0 ? 'start' : n === ends.length - 1 ? 'end' : 'middle'}
              >
                {axisLabel(series[i]!.start, step)}
              </text>
            ))}
            {active !== null && <line x1={x(active) + barW / 2} x2={x(active) + barW / 2} y1={TOP} y2={y(0)} className={s.cross} />}
          </svg>
        )}
        {a && active !== null && (
          <div className={s.tip} style={{ left: tipLeft }} role="status">
            <strong>{fmt(a.value)}</strong>
            <span>{periodLabel(a.start, step, series[active + 1]?.start)}</span>
            {a.partial && <span className={s.tipNote}>Period not complete</span>}
          </div>
        )}
      </div>

      {series.some((p) => p.partial) && <p className={s.legend}>A lighter column is a period that has not finished.</p>}
      {trend.note && <p className={s.note}>{trend.note}</p>}
      {showBasis && <Basis basis={trend.basis} />}

      <details className={s.details}>
        <summary>Table and method</summary>
        <p className={s.method}>{trend.method}</p>
        <table className={s.table} id={tableId}>
          <caption className="visually-hidden">{trend.title}</caption>
          <thead>
            <tr>
              <th scope="col">Period</th>
              <th scope="col">{trend.unit.replace(/^./, (c) => c.toUpperCase())}</th>
            </tr>
          </thead>
          <tbody>
            {series.map((p, i) => (
              <tr key={p.start}>
                <td>
                  {periodLabel(p.start, step, series[i + 1]?.start)}
                  {p.partial ? ' (not complete)' : ''}
                </td>
                <td>{fmt(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
