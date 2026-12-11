import type { ApiScaleEffect, ApiScaleNow, ApiSpaceAlert, ApiSpaceWeather } from '@tesserae/core';
import { useSpaceWeather } from '../../api';
import { Basis } from '../../components/Basis';
import { Panel } from '../../components/Panel';
import { TimeText } from '../../components/TimeText';
import { TrendChart } from '../../components/TrendChart';
import s from './Space.module.css';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayOf = (iso: string) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;

/** The scale's own severity band: 1–2 elevated, 3 high, 4–5 severe. Shown with the level and word, never colour alone. */
const band = (level: number | null) => (!level ? 'quiet' : level >= 4 ? 'severe' : level >= 3 ? 'high' : 'elevated');

function levelWord(sc: ApiScaleNow): string {
  if (sc.level === null) return 'Not stated';
  if (sc.level === 0) return 'None now';
  return `${sc.text ? sc.text[0]!.toUpperCase() + sc.text.slice(1) : 'In force'} now`;
}

function Effects({ e }: { e: ApiScaleEffect }) {
  return (
    <blockquote className={s.quote}>
      {e.effects.map((x) => (
        <p key={x.area}>
          <strong>{x.area}:</strong> {x.text}
        </p>
      ))}
    </blockquote>
  );
}

function ScaleRow({ sc }: { sc: ApiScaleNow }) {
  return (
    <li className={s.scale}>
      <span className={`${s.level} ${s[`band-${band(sc.level)}`] ?? ''}`}>
        {sc.scale}
        {sc.level ?? '?'}
      </span>
      <div className={s.scaleBody}>
        <p className={s.scaleTitle}>
          {sc.title}: <strong>{levelWord(sc)}</strong>
          <span className={s.faint}>
            {' '}
            · highest in the past 24 hours {sc.yesterday === null ? 'not stated' : sc.yesterday === 0 ? 'none' : `${sc.scale}${sc.yesterday}`}
          </span>
        </p>
        {sc.effect && (
          <>
            <p className={s.help}>
              What NOAA says {sc.scale}
              {sc.level} ({sc.effect.description}) does:
            </p>
            <Effects e={sc.effect} />
          </>
        )}
        {sc.rationale && (
          <p className={s.rationale}>
            <span className={s.faint}>Forecasters:</span> “{sc.rationale}”
          </p>
        )}
      </div>
    </li>
  );
}

const pct = (v: number | null) => (v === null ? 'not stated' : `${v}%`);

function Forecast({ w }: { w: ApiSpaceWeather }) {
  if (!w.forecast.length) return null;
  return (
    <div className={s.block}>
      <h3 className={s.subhead}>Next three days</h3>
      <table className={s.forecast}>
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">Day</span>
            </th>
            <th scope="col">Geomagnetic storm</th>
            <th scope="col">Radio blackout</th>
            <th scope="col">Radiation storm</th>
          </tr>
        </thead>
        <tbody>
          {w.forecast.map((f, i) => (
            <tr key={f.date}>
              <th scope="row">{i === 0 && w.observedAt && f.date.slice(0, 10) === w.observedAt.slice(0, 10) ? `Rest of ${dayOf(f.date)}` : dayOf(f.date)}</th>
              <td>{f.g.level === null ? 'Not stated' : f.g.level === 0 ? 'None expected (G0)' : <strong>G{f.g.level} expected</strong>}</td>
              <td>
                R1–R2 {pct(f.rMinorPct)}
                <br />
                R3 or more {pct(f.rMajorPct)}
              </td>
              <td>S1 or more {pct(f.sPct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {w.forecastIssued && (
        <p className={s.help}>
          Probabilities are NOAA’s. The forecasters’ discussion was issued <TimeText iso={w.forecastIssued} />.
        </p>
      )}
    </div>
  );
}

/** Repeated messages (a daily "continued alert") fold into one line with a count. */
function groupAlerts(alerts: ApiSpaceAlert[]): { latest: ApiSpaceAlert; count: number }[] {
  const by = new Map<string, { latest: ApiSpaceAlert; count: number }>();
  for (const a of alerts) {
    const key = a.code ?? a.headline;
    const g = by.get(key);
    if (g) g.count++;
    else by.set(key, { latest: a, count: 1 });
  }
  return [...by.values()];
}

function Alerts({ w }: { w: ApiSpaceWeather }) {
  const groups = groupAlerts(w.alerts);
  return (
    <div className={s.block}>
      <h3 className={s.subhead}>NOAA messages, past {w.alertDays} days</h3>
      {groups.length === 0 ? (
        <p className={s.empty}>No alerts, watches or warnings in the {w.alertDays} days before the data was obtained.</p>
      ) : (
        <ul className={s.alerts}>
          {groups.map(({ latest: a, count }) => (
            <li key={a.id}>
              <details>
                <summary>
                  <span className={s.alertHead}>{a.headline}</span>
                  <span className={s.faint}>
                    {count > 1 ? `${count} messages, latest ` : ''}
                    <TimeText iso={a.issued} />
                    {a.noaaScale ? ` · NOAA scale ${a.noaaScale}` : ''}
                  </span>
                </summary>
                {a.impacts.length > 0 && (
                  <>
                    <p className={s.help}>NOAA’s stated potential impacts:</p>
                    <blockquote className={s.quote}>
                      {a.impacts.map((l) => (
                        <p key={l}>{l}</p>
                      ))}
                    </blockquote>
                  </>
                )}
                <pre className={s.message}>{a.message}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Reference({ w }: { w: ApiSpaceWeather }) {
  const scales = [
    { key: 'R', title: 'Radio blackouts' },
    { key: 'S', title: 'Solar radiation storms' },
    { key: 'G', title: 'Geomagnetic storms' },
  ] as const;
  return (
    <details className={s.reference}>
      <summary>What NOAA says each level does</summary>
      <p className={s.help}>
        Quoted from the{' '}
        <a href={w.effects.source.url} target="_blank" rel="noreferrer">
          {w.effects.source.name}
        </a>
        , read on {w.effects.source.readOn}. {w.effects.source.licence}.
      </p>
      {scales.map((sc) => (
        <section key={sc.key} className={s.refScale}>
          <h4>{sc.title}</h4>
          {w.effects.levels
            .filter((e) => e.scale === sc.key)
            .sort((a, b) => a.level - b.level)
            .map((e) => (
              <div key={e.level} className={s.refLevel}>
                <p className={s.refHead}>
                  <span className={`${s.level} ${s[`band-${band(e.level)}`] ?? ''}`}>
                    {e.scale}
                    {e.level}
                  </span>
                  <strong>{e.description}</strong>
                  <span className={s.faint}>
                    {e.measure} · {e.frequency}
                  </span>
                </p>
                <Effects e={e} />
              </div>
            ))}
        </section>
      ))}
    </details>
  );
}

export function WeatherPanel() {
  const q = useSpaceWeather();
  const w = q.data;
  const quiet = w && w.scales.every((x) => !x.level);
  return (
    <Panel
      title="Space weather"
      subtitle={quiet ? 'No NOAA storm or blackout level is in force.' : 'NOAA’s scales now and ahead, with what NOAA says they do.'}
      id="weather"
      state={q.isPending ? 'loading' : q.isError ? 'failed' : w?.basis ? 'ready' : 'empty'}
      emptyText="No space weather data is held."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      footer={w?.basis && <Basis basis={w.basis} />}
    >
      {w && (
        <>
          <ul className={s.scales}>
            {w.scales.map((sc) => (
              <ScaleRow key={sc.scale} sc={sc} />
            ))}
          </ul>
          <Forecast w={w} />
          {w.conditions.length > 0 && (
            <div className={s.block}>
              <h3 className={s.subhead}>Conditions behind the scales</h3>
              <dl className={s.conditions}>
                {w.conditions.map((c) => (
                  <div key={c.key}>
                    <dt>{c.label}</dt>
                    <dd>
                      <strong>{c.value}</strong> {c.time && <TimeText iso={c.time} className={s.faint} />}
                    </dd>
                    {c.note && <dd className={s.help}>{c.note}</dd>}
                  </div>
                ))}
              </dl>
            </div>
          )}
          {w.kp && (
            <div className={s.block}>
              <TrendChart trend={w.kp} />
            </div>
          )}
          <Alerts w={w} />
          <Reference w={w} />
        </>
      )}
    </Panel>
  );
}
