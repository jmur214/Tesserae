import { FastForward, Pause, Play, RotateCcw } from 'lucide-react';
import { backToNow, present, setPaused, setSpeed, setTime, useClock } from '../orbit/clock';
import { usePrefs } from '../prefs';
import { formatTime } from '../time';
import s from './ClockBar.module.css';

const SPEEDS = [1, 10, 60, 600];
const HOUR = 3_600_000;
const pad = (n: number) => String(n).padStart(2, '0');

/** "11 Dec 22:47:13 UTC": a running clock shows seconds. */
export function clockText(t: number, zone: 'utc' | 'local'): string {
  const d = new Date(t);
  const base = formatTime(d.toISOString(), zone);
  const sec = pad(zone === 'utc' ? d.getUTCSeconds() : d.getSeconds());
  return base.replace(/(\d{2}:\d{2})/, `$1:${sec}`);
}

/**
 * The one clock for the space screens: what time the globe and passes are
 * drawn for, whether that is now, and how to move it.
 */
export function ClockBar({ windowNote }: { windowNote?: string }) {
  const c = useClock();
  const { zone } = usePrefs();
  const p = present();
  const min = p - 24 * HOUR;
  const max = p + 72 * HOUR;
  return (
    <section className={s.clock} aria-label="Clock">
      <div className={s.top}>
        <div>
          <p className={s.kicker}>{c.mode === 'sample' ? 'Sample clock' : 'Clock'}</p>
          <p className={s.time} aria-live="off">
            {clockText(c.t, zone)}
          </p>
        </div>
        <span className={`${s.state} ${c.mode === 'sample' ? s.sample : c.atPresent ? s.live : s.away}`}>
          {c.atPresent ? (c.mode === 'sample' ? 'Sample time' : 'Now') : c.paused ? 'Paused' : `${c.speed}× speed`}
        </span>
      </div>
      {c.mode === 'sample' && (
        <p className={s.note}>
          Running from when the stored elements were obtained, {formatTime(new Date(c.origin).toISOString(), zone)}, so the sample is never shown as now.
        </p>
      )}
      <div className={s.controls}>
        <button type="button" className={s.btn} onClick={() => setPaused(!c.paused)} aria-label={c.paused ? 'Play' : 'Pause'}>
          {c.paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
        </button>
        <div className={s.speeds} role="group" aria-label="Speed">
          {SPEEDS.map((x) => (
            <button key={x} type="button" className={`${s.speed} ${!c.paused && c.speed === x ? s.on : ''}`} aria-pressed={!c.paused && c.speed === x} onClick={() => setSpeed(x)}>
              {x}×
            </button>
          ))}
        </div>
        <button type="button" className={s.btn} onClick={() => setTime(c.t + HOUR)} aria-label="Forward one hour">
          <FastForward size={16} aria-hidden />
          <span>1 h</span>
        </button>
        <button type="button" className={`${s.btn} ${s.now}`} onClick={backToNow} disabled={c.atPresent}>
          <RotateCcw size={16} aria-hidden />
          <span>{c.mode === 'sample' ? 'Back to sample time' : 'Back to now'}</span>
        </button>
      </div>
      <label className={s.scrub}>
        <span className="visually-hidden">Clock time</span>
        <input type="range" min={min} max={max} step={60_000} value={Math.min(max, Math.max(min, c.t))} onChange={(e) => setTime(Number(e.target.value))} />
        <span className={s.scale} aria-hidden>
          <span>−1 day</span>
          <span>{c.mode === 'sample' ? 'sample time' : 'now'}</span>
          <span>+3 days</span>
        </span>
      </label>
      {windowNote && <p className={s.note}>{windowNote}</p>}
    </section>
  );
}
