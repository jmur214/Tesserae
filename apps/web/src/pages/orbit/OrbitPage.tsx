import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Search, X } from 'lucide-react';
import type { ApiApproaches, ApiOwnFigure } from '@tesserae/core';
import { ecfToGeodetic, epochMs, fromElements, gmst, norm, stateAt, temeToEcf, type Orbit } from '@tesserae/orbit';
import { useApproaches, useBasemap, useOrbitCatalog } from '../../api';
import { Basis } from '../../components/Basis';
import { ClockBar, clockText } from '../../components/ClockBar';
import { Panel } from '../../components/Panel';
import { decode, type CatalogObject } from '../../orbit/catalog';
import { dayTime, TYPE_LABEL } from '../../orbit/format';
import { backToNow, configure, setSpeed, setTime, useClock } from '../../orbit/clock';
import { CATEGORY_COLOUR, type Category, type GlobeStats } from '../../orbit/globe';
import { usePrefs } from '../../prefs';
import { setParam, useLocation } from '../../router';
import { Globe } from './Globe';
import { SeparationChart } from './SeparationChart';
import s from './Orbit.module.css';

const km = (x: number) => (x < 10 ? x.toFixed(1) : Math.round(x).toLocaleString('en-GB'));

export interface ReplayTarget {
  a: number;
  b: number;
  aName: string;
  bName: string;
  /** Our closest-approach time, or CelesTrak's when we lack one, in ms. */
  tca: number;
  theirs: { tca: string; km: number } | null;
  ours: ApiOwnFigure | null;
}

/** A pair to replay, from CelesTrak's list or Tesserae's own screening. */
function replayFor(a: number, b: number, d: ApiApproaches): ReplayTarget | null {
  const x = d.socrates?.items.find((i) => (i.a.noradId === a && i.b.noradId === b) || (i.a.noradId === b && i.b.noradId === a));
  if (x) {
    return {
      a: x.a.noradId,
      b: x.b.noradId,
      aName: x.a.name,
      bName: x.b.name,
      tca: x.ours ? epochMs(x.ours.tca) : epochMs(x.tca),
      theirs: { tca: x.tca, km: x.rangeKm },
      ours: x.ours,
    };
  }
  const o = d.screening.approaches.find((i) => (i.primary.noradId === a && i.secondary.noradId === b) || (i.primary.noradId === b && i.secondary.noradId === a));
  return o ? { a: o.primary.noradId, b: o.secondary.noradId, aName: o.primary.name, bName: o.secondary.name, tca: epochMs(o.tca), theirs: null, ours: o } : null;
}

function useOrbitOf(o: CatalogObject | null): Orbit | null {
  return useMemo(() => {
    if (!o) return null;
    try {
      return fromElements(o.elements);
    } catch {
      return null;
    }
  }, [o]);
}

function SelectedCard({ obj, owner, onClear }: { obj: CatalogObject; owner: string | null; onClear: () => void }) {
  const c = useClock();
  const orbit = useOrbitOf(obj);
  const st = orbit ? stateAt(orbit, c.t) : null;
  const geo = st ? ecfToGeodetic(temeToEcf(st.r, gmst(c.t))) : null;
  const ageDays = (c.t - Date.parse(obj.elements.epoch)) / 86_400_000;
  return (
    <section className={s.card} aria-label="Selected object">
      <div className={s.cardHead}>
        <div>
          <p className={s.kicker}>
            {TYPE_LABEL[obj.type ?? ''] ?? 'Object'} · {obj.id}
          </p>
          <h2 className={s.cardTitle}>{obj.name}</h2>
        </div>
        <button type="button" className={s.iconBtn} onClick={onClear} aria-label="Clear selection">
          <X size={16} aria-hidden />
        </button>
      </div>
      {geo && st ? (
        <dl className={s.facts}>
          <div>
            <dt>Height</dt>
            <dd>{Math.round(geo.heightKm).toLocaleString('en-GB')} km</dd>
          </div>
          <div>
            <dt>Over</dt>
            <dd>
              {Math.abs(geo.latDeg).toFixed(1)}°{geo.latDeg >= 0 ? 'N' : 'S'} {Math.abs(geo.lonDeg).toFixed(1)}°{geo.lonDeg >= 0 ? 'E' : 'W'}
            </dd>
          </div>
          <div>
            <dt>Speed</dt>
            <dd>{norm(st.v).toFixed(2)} km/s</dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>{owner ?? obj.owner ?? 'not in the catalogue'}</dd>
          </div>
        </dl>
      ) : (
        <p className={s.muted}>SGP4 cannot place this object at the clock time: {orbit ? 'its elements no longer describe an orbit then' : 'its elements could not be read'}.</p>
      )}
      <p className={s.small}>
        Modelled position (SGP4) from elements of {(obj.elements.epochText ?? obj.elements.epoch).slice(0, 16).replace('T', ' ')} UTC,{' '}
        {Math.abs(ageDays) < 1 ? `${Math.round(Math.abs(ageDays) * 24)} h` : `${Math.abs(ageDays).toFixed(1)} days`} {ageDays >= 0 ? 'before' : 'after'} the clock time. Error grows by
        roughly a kilometre or more a day from that epoch.
      </p>
      <button type="button" className={`${s.textBtn} linklike`} onClick={() => setParam('open', `sat:${obj.id}`)}>
        Elements, owner and close approaches
      </button>
    </section>
  );
}

function ReplayCard({ r, objects, onStop }: { r: ReplayTarget; objects: Map<number, CatalogObject>; onStop: () => void }) {
  const c = useClock();
  const cardRef = useRef<HTMLElement>(null);
  // Once per replay, not on every clock tick.
  useEffect(() => cardRef.current?.scrollIntoView({ block: 'nearest' }), [r]);
  const { zone } = usePrefs();
  const oa = useOrbitOf(objects.get(r.a) ?? null);
  const ob = useOrbitOf(objects.get(r.b) ?? null);
  const sa = oa ? stateAt(oa, c.t) : null;
  const sb = ob ? stateAt(ob, c.t) : null;
  const sep = sa && sb ? Math.hypot(sa.r[0] - sb.r[0], sa.r[1] - sb.r[1], sa.r[2] - sb.r[2]) : null;
  const dt = (c.t - r.tca) / 1000;
  return (
    <section className={`${s.card} ${s.replay}`} aria-label="Close-approach replay" ref={cardRef}>
      <div className={s.cardHead}>
        <div>
          <p className={s.kicker}>Replay</p>
          <h2 className={s.cardTitle}>
            {r.aName} and {r.bName}
          </h2>
        </div>
        <button type="button" className={s.iconBtn} onClick={onStop} aria-label="Stop replay">
          <X size={16} aria-hidden />
        </button>
      </div>
      <p className={s.big}>
        {sep !== null ? `${km(sep)} km apart` : 'Positions unavailable'}
        <span className={s.when}>{Math.abs(dt) < 0.5 ? 'at closest approach' : `${Math.abs(dt).toFixed(0)} s ${dt < 0 ? 'before' : 'after'} closest approach`}</span>
      </p>
      {oa && ob && <SeparationChart a={oa} b={ob} tca={r.tca} />}
      <dl className={s.compare}>
        {r.ours && (
          <div>
            <dt>Tesserae</dt>
            <dd>
              {km(r.ours.missKm)} km at {r.ours.tca.slice(11, 26)} UTC
              <span className={s.small}>
                radial {r.ours.radialKm.toFixed(2)}, along-track {r.ours.alongKm.toFixed(2)}, cross-track {r.ours.crossKm.toFixed(2)} km
              </span>
            </dd>
          </div>
        )}
        {r.theirs && (
          <div>
            <dt>CelesTrak</dt>
            <dd>
              {km(r.theirs.km)} km at {r.theirs.tca.slice(11, 23)} UTC
            </dd>
          </div>
        )}
      </dl>
      <p className={s.small}>
        The replay runs on Tesserae’s elements. The two figures start from different element sets, which is why they differ; public elements are not good enough to tell which is
        right at this distance. Clock: {clockText(c.t, zone)}.
      </p>
    </section>
  );
}

export default function OrbitPage() {
  const cat = useOrbitCatalog();
  const land = useBasemap();
  const appr = useApproaches();
  const clock = useClock();
  const objects = useMemo(() => (cat.data ? decode(cat.data) : []), [cat.data]);
  const byId = useMemo(() => new Map(objects.map((o) => [o.id, o])), [objects]);
  const [selected, setSelected] = useState<number[]>([]);
  const [focus, setFocus] = useState<{ id: number; nonce: number } | null>(null);
  const [replay, setReplay] = useState<ReplayTarget | null>(null);
  const [stats, setStats] = useState<GlobeStats | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const b = cat.data?.basis;
    if (!b) return;
    const origin = Date.parse(cat.data?.elementsObtained ?? b.obtainedAt ?? '');
    configure(b.mode === 'sample' ? 'sample' : 'live', Number.isNaN(origin) ? Date.now() : origin);
  }, [cat.data]);

  const categories = useMemo(() => {
    const m = new Map<number, Category>();
    for (const id of cat.data?.radio ?? []) m.set(id, 'radio');
    for (const id of cat.data?.watched ?? []) m.set(id, 'watched');
    for (const id of cat.data?.crewed ?? []) m.set(id, 'crewed');
    return m;
  }, [cat.data]);

  const pick = (id: number) => {
    setReplay(null);
    setSelected([id]);
  };
  const find = (o: CatalogObject) => {
    pick(o.id);
    setFocus((f) => ({ id: o.id, nonce: (f?.nonce ?? 0) + 1 }));
    setQuery('');
  };

  const matches = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (q.length < 2) return [];
    if (/^\d+$/.test(q)) return objects.filter((o) => String(o.id).startsWith(q)).slice(0, 8);
    return objects.filter((o) => o.name.toUpperCase().includes(q)).slice(0, 8);
  }, [query, objects]);

  const startReplay = (r: ReplayTarget) => {
    setReplay(r);
    setSelected([r.a, r.b]);
    setTime(r.tca - 90_000);
    setSpeed(1);
    setFocus((f) => ({ id: r.a, nonce: (f?.nonce ?? 0) + 1 }));
  };
  // A link from elsewhere starts a replay (?replay=25544-12465) or finds an object (?sat=25544) once the data is here.
  const { search } = useLocation();
  const wanted = search.get('replay');
  const wantedSat = search.get('sat');
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (wantedSat && handled.current !== `sat:${wantedSat}` && objects.length) {
      handled.current = `sat:${wantedSat}`;
      const o = byId.get(Number(wantedSat));
      setParam('sat', null, { replace: true });
      if (o) queueMicrotask(() => find(o));
      return;
    }
    if (!wanted || handled.current === wanted || !objects.length || !appr.data) return;
    handled.current = wanted;
    const [a, b] = wanted.split('-').map(Number);
    const target = a && b && byId.has(a) && byId.has(b) ? replayFor(a, b, appr.data) : null;
    setParam('replay', null, { replace: true });
    if (target) queueMicrotask(() => startReplay(target));
  });
  const stopReplay = () => {
    setReplay(null);
    setSelected([]);
    backToNow();
  };

  const crewedApproaches = (appr.data?.socrates?.items ?? []).filter((x) => x.why === 'crewed').slice(0, 6);
  const screening = appr.data?.screening;
  const sel = !replay && selected.length === 1 ? byId.get(selected[0]!) : undefined;

  const state = cat.isPending ? 'loading' : cat.isError ? 'failed' : objects.length ? 'ready' : 'empty';
  return (
    <div className={s.page}>
      <header className={s.head}>
        <p className={s.kicker}>Orbit</p>
        <h1 className={s.title}>{cat.data ? `${cat.data.count.toLocaleString('en-GB')} objects, placed for the clock time` : 'Tracked objects, placed for the clock time'}</h1>
        {cat.data?.basis && (
          <p className={s.sub}>
            <Basis basis={cat.data.basis} /> · {cat.data.notHeld}
          </p>
        )}
      </header>

      <div className={s.layout}>
        <div className={s.stage}>
          {state === 'ready' ? (
            <Globe
              objects={objects}
              land={land.data ?? null}
              categories={categories}
              selected={selected}
              speed={clock.paused ? 0 : clock.speed}
              focus={focus}
              onPick={pick}
              onStats={setStats}
            />
          ) : (
            <Panel title="Globe" state={state} error={cat.error?.message} onRetry={() => void cat.refetch()} emptyText="No orbital elements are held yet." />
          )}
          <div className={s.legend}>
            {(['crewed', 'radio', 'watched', 'other'] as Category[]).map((k) => {
              const n = k === 'other' ? objects.length - categories.size : [...categories.values()].filter((v) => v === k).length;
              if (k === 'watched' && !n) return null;
              return (
                <span key={k} className={s.key}>
                  <span className={s.swatch} style={{ background: CATEGORY_COLOUR[k] }} aria-hidden />
                  {{ crewed: 'Crewed stations', radio: 'Radio satellites in the pass planner', watched: 'Watched', other: 'Everything else held' }[k]} ({n.toLocaleString('en-GB')})
                </span>
              );
            })}
            {stats && (
              <span className={s.stats} data-testid="globe-stats">
                {stats.drawn.toLocaleString('en-GB')} drawn{stats.refused ? `, ${stats.refused} refused by SGP4 at this time` : ''} · {Math.round(stats.fps)} frames a second
              </span>
            )}
          </div>
          <p className={s.small}>Drag to turn, scroll or pinch to zoom, select a point to identify it. Land and borders: Natural Earth. Night is shaded from the Sun’s position at the clock time.</p>
        </div>

        <aside className={s.side}>
          <ClockBar />
          <div className={s.find}>
            <label className={s.findBox}>
              <Search size={16} aria-hidden />
              <span className="visually-hidden">Find an object by catalogue number or name</span>
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find by catalogue number or name" />
            </label>
            {matches.length > 0 && (
              <ul className={s.matches}>
                {matches.map((o) => (
                  <li key={o.id}>
                    <button type="button" onClick={() => find(o)}>
                      <span className="mono">{o.id}</span> {o.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {replay && <ReplayCard r={replay} objects={byId} onStop={stopReplay} />}
          {sel && <SelectedCard obj={sel} owner={sel.owner ? (cat.data?.owners[sel.owner] ?? null) : null} onClear={() => setSelected([])} />}
          <Panel
            title="Close approaches to crewed stations"
            subtitle="CelesTrak’s prediction beside Tesserae’s own, from different element sets."
            state={appr.isPending ? 'loading' : appr.isError ? 'failed' : crewedApproaches.length ? 'ready' : 'empty'}
            error={appr.error?.message}
            onRetry={() => void appr.refetch()}
            emptyText="CelesTrak’s list has no approach under 5 km to a crewed station."
            footer={appr.data?.socrates && <Basis basis={appr.data.socrates.basis} />}
          >
            <ul className={s.approaches}>
              {crewedApproaches.map((x) => {
                const canReplay = byId.has(x.a.noradId) && byId.has(x.b.noradId);
                return (
                  <li key={x.key} className={s.approach}>
                    <p className={s.pair}>
                      {x.a.name} and {x.b.name} <span className={s.faint}>({x.b.noradId}{x.b.type ? `, ${TYPE_LABEL[x.b.type]?.toLowerCase() ?? x.b.type}` : ''})</span>
                    </p>
                    <p className={s.figures}>
                      <span>
                        CelesTrak <strong>{km(x.rangeKm)} km</strong> at {dayTime(x.tca)} UTC
                      </span>
                      <span>
                        {x.ours ? (
                          <>
                            Tesserae <strong>{km(x.ours.missKm)} km</strong> at {x.ours.tca.slice(11, 19)}
                          </>
                        ) : x.oursMissing.length ? (
                          `Tesserae holds no elements for ${x.oursMissing.join(', ')}`
                        ) : (
                          'Tesserae finds no approach within 100 km then'
                        )}
                      </span>
                    </p>
                    <div className={s.rowActions}>
                      <button
                        type="button"
                        className={s.replayBtn}
                        disabled={!canReplay}
                        title={canReplay ? undefined : 'Tesserae does not hold elements for both objects'}
                        onClick={() =>
                          startReplay({
                            a: x.a.noradId,
                            b: x.b.noradId,
                            aName: x.a.name,
                            bName: x.b.name,
                            tca: x.ours ? epochMs(x.ours.tca) : epochMs(x.tca),
                            theirs: { tca: x.tca, km: x.rangeKm },
                            ours: x.ours,
                          })
                        }
                      >
                        Replay
                      </button>
                      <button type="button" className="linklike" onClick={() => setParam('open', `sat:${x.b.noradId}`)}>
                        {x.b.name} <ExternalLink size={12} aria-hidden />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Panel>
          {screening && (
            <Panel
              title="Tesserae’s own screening"
              subtitle={
                screening.window
                  ? `${screening.primaries.map((p) => p.name).join(' and ')} against ${screening.held.toLocaleString('en-GB')} element sets, under ${screening.thresholdKm} km.`
                  : undefined
              }
              state={screening.status === 'running' ? 'loading' : screening.status === 'failed' ? 'failed' : 'ready'}
              error={screening.error ?? undefined}
            >
              <ScreeningSummary s={screening} onReplay={startReplay} canReplay={(a, b) => byId.has(a) && byId.has(b)} />
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
}

function ScreeningSummary({
  s: sc,
  onReplay,
  canReplay,
}: {
  s: NonNullable<ReturnType<typeof useApproaches>['data']>['screening'];
  onReplay: (r: ReplayTarget) => void;
  canReplay: (a: number, b: number) => boolean;
}) {
  const { zone } = usePrefs();
  if (sc.status === 'no-elements') return <p className={s.muted}>{sc.windowNote}</p>;
  return (
    <div className={s.screen}>
      {sc.window && (
        <p className={s.small}>
          {clockText(Date.parse(sc.window.from), zone)} to {clockText(Date.parse(sc.window.to), zone)}. {sc.windowNote}
        </p>
      )}
      {sc.approaches.length === 0 ? (
        <p className={s.muted}>No approach under {sc.thresholdKm} km in this window.</p>
      ) : (
        <ul className={s.approaches}>
          {sc.approaches.slice(0, 5).map((x) => (
            <li key={x.key} className={s.approach}>
              <p className={s.pair}>
                {x.primary.name} and {x.secondary.name} <span className={s.faint}>({x.secondary.noradId})</span>
              </p>
              <p className={s.figures}>
                <span>
                  <strong>{km(x.missKm)} km</strong> at {dayTime(x.tca, 3)} UTC
                </span>
              </p>
              <div className={s.rowActions}>
                <button
                  type="button"
                  className={s.replayBtn}
                  disabled={!canReplay(x.primary.noradId, x.secondary.noradId)}
                  onClick={() =>
                    onReplay({
                      a: x.primary.noradId,
                      b: x.secondary.noradId,
                      aName: x.primary.name,
                      bName: x.secondary.name,
                      tca: epochMs(x.tca),
                      theirs: null,
                      ours: x,
                    })
                  }
                >
                  Replay
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {sc.coLocated.length > 0 && (
        <details className={s.details}>
          <summary>
            {sc.coLocated.length} objects stay with a station: docked or berthed ({sc.coLocated.filter((c) => c.catalogueDocked).length} also recorded as docked by the catalogue)
          </summary>
          <ul className={s.coList}>
            {sc.coLocated.map((c) => (
              <li key={`${c.primary.noradId}:${c.secondary.noradId}`}>
                <button type="button" className="linklike" onClick={() => setParam('open', `sat:${c.secondary.noradId}`)}>
                  {c.secondary.name}
                </button>{' '}
                with {c.primary.name}, within {c.maxKm.toFixed(1)} km over the first orbit
                {c.catalogueDocked ? '' : '. The catalogue does not record it as docked'}.
              </li>
            ))}
          </ul>
          <p className={s.small}>Docked vehicles’ elements are published separately and drift apart over days (up to {Math.max(...sc.coLocated.map((c) => c.driftKm)).toFixed(0)} km here); that drift is the elements’ error, not motion.</p>
        </details>
      )}
      <ul className={s.gaps}>
        {sc.gaps.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </ul>
      {sc.durationMs !== null && (
        <p className={s.small}>
          Computed in {(sc.durationMs / 1000).toFixed(1)} s; {sc.stepped.toLocaleString('en-GB')} objects passed the height filter and were stepped through the window.
        </p>
      )}
    </div>
  );
}

