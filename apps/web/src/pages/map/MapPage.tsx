/**
 * The Map screen: what the brief raises, on a map, with switchable layers.
 * Each layer loads on its own and states its sources, data time, how its
 * marks are placed and what it leaves out. A list view carries the same
 * marks as text.
 */
import type { ApiMapArea, ApiMapCountry, ApiMapLayer, ApiMapLayerId, ApiMapLayerInfo, ApiMapMember, ApiMapPoint, Severity } from '@tesserae/core';
import { SEVERITY_ORDER } from '@tesserae/core';
import { ExternalLink, X } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useBasemap, useDisputed, useMapLayerData, useMapLayers } from '../../api';
import { BasisList } from '../../components/Basis';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import { Link, setParam, useLocation } from '../../router';
import p from '../Page.module.css';
import { GnssAreas } from './GnssAreas';
import { CLOUD_CLEAR_K, CLOUD_FULL_K } from '../../imagery/raster';
import { usePrefs } from '../../prefs';
import { cloudSwatch, useCloudGrid } from './CloudPicture';
import { GlyphIcon, WorldMap, cellShade, type BasemapGeo, type DrawnLayer, type Selection } from './WorldMap';
import s from './Map.module.css';

const PLACED_LABEL: Record<ApiMapPoint['placed'], string> = {
  point: 'Placed at a point',
  area: 'The point stands for a wider area',
  country: 'Placed only at the country’s centre: not a location',
};

const SHAPE_LABEL: Record<ApiMapArea['shape'], string> = {
  area: 'Area',
  track: 'Track',
  circle: 'Circle',
  points: 'Positions only',
};

interface Raised {
  layer: ApiMapLayerInfo;
  kind: 'point' | 'area' | 'country';
  id: string;
  label: string;
  severity: Severity;
}

function MemberList({ members, more }: { members: ApiMapMember[]; more: number }) {
  if (!members.length) return null;
  return (
    <>
      <ul className={s.members}>
        {members.map((m) => (
          <li key={m.id}>
            {m.open ? (
              <button type="button" className="linklike" onClick={() => setParam('open', m.open)}>
                {m.label}
              </button>
            ) : m.href ? (
              <Link to={m.href} className="linklike">
                {m.label}
              </Link>
            ) : (
              <span>{m.label}</span>
            )}
            {(m.detail || m.time) && (
              <span className={s.faint}>
                {m.detail}
                {m.detail && m.time ? ' · ' : ''}
                {m.time && <TimeText iso={m.time} />}
              </span>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && <p className={s.faint}>And {more.toLocaleString('en-GB')} more.</p>}
    </>
  );
}

/** When an area applies: exact times where the source states them, otherwise its own words. */
function AreaTimes({ a }: { a: ApiMapArea }) {
  if (a.from || a.until)
    return (
      <p className={s.muted}>
        {a.from ? (
          <>
            From <TimeText iso={a.from} />
          </>
        ) : (
          'In force on issue'
        )}
        {' · '}
        {a.until ? (
          <>
            until <TimeText iso={a.until} />
          </>
        ) : (
          'until further notice'
        )}
      </p>
    );
  if (a.when)
    return (
      <p className={s.muted}>
        <span className={s.faint}>When, as written: </span>
        {a.when}
      </p>
    );
  return null;
}

function AreaBody({ a }: { a: ApiMapArea }) {
  if (a.drawn === 'chosen')
    return (
      <>
        {a.detail && <p className={s.muted}>{a.detail}</p>}
        <AreaTimes a={a} />
        <Facts facts={a.facts} />
        <p className={s.faint}>An area chosen for sampling, not one the source names. Change the areas under the layer.</p>
      </>
    );
  return (
    <>
      {a.detail && <p className={s.muted}>{a.detail}</p>}
      <AreaTimes a={a} />
      <Facts facts={a.facts} />
      <div>
        <p className={s.faint}>
          {a.drawn === 'read-from-text'
            ? `${SHAPE_LABEL[a.shape]} read by Tesserae from the warning’s coordinates. Check it against the words:`
            : 'Shape from the source’s own map service. The text is the authority; it can say more than the shape shows:'}
        </p>
        <pre className={s.words} aria-label={a.drawn === 'read-from-text' ? 'The words the shape was read from' : 'The source’s text'}>
          {a.words}
        </pre>
      </div>
    </>
  );
}

function Facts({ facts }: { facts: { label: string; value: string }[] }) {
  if (!facts.length) return null;
  return (
    <dl className={s.facts}>
      {facts.map((f, i) => (
        <div key={i} style={{ display: 'contents' }}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SelectedCard({ layer, info, selection, onClose, inline = false }: { layer: ApiMapLayer; info: ApiMapLayerInfo; selection: Selection; onClose: () => void; inline?: boolean }) {
  // Over the map on a wide screen; under it on a phone, and above the list in the list view: brought into view there.
  const reveal = (el: HTMLElement | null) => {
    if (el && (inline || window.matchMedia('(max-width: 700px)').matches)) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const point = selection.kind === 'point' ? layer.points.find((x) => x.id === selection.id) : undefined;
  const country = selection.kind === 'country' ? layer.countries.find((x) => x.iso2 === selection.id) : undefined;
  const area = selection.kind === 'area' ? layer.areas.find((x) => x.id === selection.id) : undefined;
  const cell = selection.kind === 'cell' ? layer.cells.find((x) => x.id === selection.id) : undefined;
  if (!point && !country && !area && !cell) return null;
  const title = point?.label ?? area?.label ?? cell?.label ?? country!.name;
  const severity = point?.severity ?? area?.severity ?? country?.severity ?? null;
  const open = point?.open ?? area?.open ?? null;
  const link = area?.url ? { label: 'At the source', url: area.url } : (cell?.compare ?? null);
  return (
    <section className={`${s.card} ${inline ? s.cardInline : ''}`} aria-label={`Selected: ${title}`} ref={reveal}>
      <div className={s.cardHead}>
        <div>
          <p className={s.cardKicker}>{info.title}</p>
          <h2 className={s.cardTitle}>{title}</h2>
        </div>
        <button type="button" className={s.close} onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
      </div>
      {severity && (
        <p>
          <SeverityMark level={severity} /> <span className={s.muted}>Raised in the brief</span>
        </p>
      )}
      {point && (
        <>
          {point.detail && <p className={s.muted}>{point.detail}</p>}
          <p className={s.faint}>
            {point.time && (
              <>
                <TimeText iso={point.time} /> ·{' '}
              </>
            )}
            {PLACED_LABEL[point.placed]}
          </p>
          <MemberList members={point.members} more={0} />
          <Facts facts={point.facts} />
        </>
      )}
      {area && <AreaBody a={area} />}
      {cell && (
        <>
          {cell.detail && <p className={s.muted}>{cell.detail}</p>}
          <Facts facts={cell.facts} />
        </>
      )}
      {country && (
        <>
          <p className={s.muted}>{country.label}</p>
          {country.detail && <p className={s.faint}>{country.detail}</p>}
          <MemberList members={country.members} more={country.more} />
        </>
      )}
      <p className={s.faint}>
        <BasisList bases={area ? layer.bases.filter((b) => b.sourceId === area.sourceId) : layer.bases} />
      </p>
      {(open || link) && (
        <div className={s.actions}>
          {open && (
            <button type="button" className={s.button} onClick={() => setParam('open', open)}>
              Details
            </button>
          )}
          {link && (
            <a className={s.button} href={link.url} target="_blank" rel="noreferrer noopener">
              {link.label} <ExternalLink size={14} aria-hidden />
            </a>
          )}
        </div>
      )}
    </section>
  );
}

function Steps({ steps, cells, layer }: { steps: NonNullable<ApiMapLayer['steps']>; cells: boolean; layer: string }) {
  return (
    <div className={`${s.steps} ${cells ? s.stepsWorded : ''}`} aria-label="Shade steps">
      {steps.map((x) => (
        <span key={x.step}>
          <svg width="34" height="10" aria-hidden>
            <rect x="0.5" y="0.5" width="33" height="9" rx="2" className={`${s.stepSwatch} ${cells ? cellShade(layer, x.step) : s[`step${x.step}`]}`} />
          </svg>
          {x.label ?? (x.to === null ? `${x.from}+` : x.from === x.to ? `${x.from}` : `${x.from}–${x.to}`)}
        </span>
      ))}
    </div>
  );
}

function LayerRow({
  info,
  layer,
  error,
  loading,
  on,
  onToggle,
}: {
  info: ApiMapLayerInfo;
  layer: ApiMapLayer | undefined;
  error: Error | null;
  loading: boolean;
  on: boolean;
  onToggle: (on: boolean) => void;
}) {
  const count =
    layer?.state === 'shown'
      ? info.kind === 'countries'
        ? `${layer.countries.length} ${layer.countries.length === 1 ? 'country' : 'countries'}`
        : info.kind === 'cells'
          ? `${layer.cells.length.toLocaleString('en-GB')} ${layer.cells.length === 1 ? 'cell' : 'cells'}`
          : info.kind === 'image'
            ? layer.image
              ? `${Math.round(layer.image.coverage * 100)}% of the Earth`
              : null
            : `${(info.kind === 'areas' ? layer.areas.length : layer.points.length).toLocaleString('en-GB')}`
      : null;
  const stateText = error ? 'Could not load' : loading ? 'Loading…' : layer?.state === 'not-held' ? 'Not held' : layer?.state === 'failed' ? 'Failed' : layer?.state === 'empty' ? 'None' : null;
  const id = `layer-${info.id}`;
  return (
    <li>
      <div className={s.layerRow}>
        <label htmlFor={id}>
          <input id={id} type={info.kind === 'countries' ? 'radio' : 'checkbox'} name={info.kind === 'countries' ? 'country-layer' : undefined} checked={on} onChange={(e) => onToggle(e.target.checked)} onClick={() => info.kind === 'countries' && on && onToggle(false)} />
          <GlyphIcon glyph={info.glyph} layer={info.id} />
          <span>{info.title}</span>
        </label>
        {count && <span className={s.count}>{count}</span>}
        {stateText && <span className={`${s.stateNote} ${error || layer?.state === 'failed' ? s.failed : ''}`}>{stateText}</span>}
      </div>
      {on && (
        <div className={s.layerBody}>
          {error && (
            <p className={s.failed} role="alert">
              This layer could not load: {error.message}. The other layers are unaffected.
            </p>
          )}
          {layer && <p>{layer.summary}</p>}
          {layer && layer.bases.length > 0 && (
            <p className={s.faint}>
              <BasisList bases={layer.bases} />
            </p>
          )}
          <p className={s.faint}>
            {info.mark}
            {info.scale ? ` ${info.scale}` : ''}
          </p>
          {layer?.steps && <Steps steps={layer.steps} cells={info.kind === 'cells'} layer={info.id} />}
          {info.id === 'gnss-live' && <GnssAreas />}
          {layer?.state === 'not-held' &&
            layer.notes.map((n, i) => (
              <p key={i} className={s.muted}>
                {n}
              </p>
            ))}
          <details className={s.method}>
            <summary>{layer && layer.state !== 'not-held' && layer.notes.length ? `Notes (${layer.notes.length}) and method` : 'How this layer is built'}</summary>
            {layer && layer.state !== 'not-held' && layer.notes.length > 0 && (
              <ul>
                {layer.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
            <ul>
              {info.method.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </li>
  );
}

const LIST_FIRST = 12;

function ShowAll({ total, open, onOpen }: { total: number; open: boolean; onOpen: () => void }) {
  if (open || total <= LIST_FIRST) return null;
  return (
    <button type="button" className={s.button} onClick={onOpen}>
      Show all {total.toLocaleString('en-GB')}
    </button>
  );
}

function ListView({
  drawn,
  countryLayer,
  countries,
  onSelect,
  summaries,
}: {
  drawn: DrawnLayer[];
  countryLayer: ApiMapLayerInfo | null;
  countries: ApiMapCountry[];
  onSelect: (x: Selection) => void;
  summaries: Map<string, string>;
}) {
  const [all, setAll] = useState<Set<string>>(new Set());
  const cap = <T,>(id: string, xs: T[]) => (all.has(id) ? xs : xs.slice(0, LIST_FIRST));
  const more = (id: string) => setAll((a) => new Set([...a, id]));
  const sorted = (pts: ApiMapPoint[]) => [...pts].sort((a, b) => (b.severity ? SEVERITY_ORDER[b.severity] + 1 : 0) - (a.severity ? SEVERITY_ORDER[a.severity] + 1 : 0) || (b.time ?? '').localeCompare(a.time ?? ''));
  return (
    <div className={s.listView}>
      {drawn
        .filter((l) => l.image)
        .map((l) => (
          <section key={l.info.id} aria-label={l.info.title}>
            <h3>{l.info.title}</h3>
            <p className={s.muted}>
              {summaries.get(l.info.id)} A picture, so it is on the map only; the Imagery screen reads it point by point.
            </p>
          </section>
        ))}
      {countryLayer && countries.length > 0 && (
        <section aria-label={countryLayer.title}>
          <h3>{countryLayer.title}</h3>
          <ul>
            {cap(countryLayer.id, countries).map((c) => (
              <li key={c.iso2}>
                <button type="button" className="linklike" onClick={() => onSelect({ layer: countryLayer.id, kind: 'country', id: c.iso2 })}>
                  {c.name}
                </button>
                <span className={s.listMeta}>
                  {c.severity && <SeverityMark level={c.severity} />}
                  {c.label}
                </span>
              </li>
            ))}
          </ul>
          <ShowAll total={countries.length} open={all.has(countryLayer.id)} onOpen={() => more(countryLayer.id)} />
        </section>
      )}
      {drawn
        .filter((l) => l.cells.length)
        .map((l) => (
          <section key={l.info.id} aria-label={l.info.title}>
            <h3>{l.info.title}</h3>
            <ul>
              {cap(l.info.id, l.cells).map((c) => (
                <li key={c.id}>
                  <button type="button" className="linklike" onClick={() => onSelect({ layer: l.info.id, kind: 'cell', id: c.id })}>
                    {c.label}
                  </button>
                  <span className={s.listMeta}>
                    <GlyphIcon glyph="hex" step={c.step} layer={l.info.id} />
                    {c.detail}
                  </span>
                </li>
              ))}
            </ul>
            <ShowAll total={l.cells.length} open={all.has(l.info.id)} onOpen={() => more(l.info.id)} />
          </section>
        ))}
      {drawn
        .filter((l) => l.areas.length)
        .map((l) => (
          <section key={l.info.id} aria-label={l.info.title}>
            <h3>{l.info.title}</h3>
            <ul>
              {cap(l.info.id, [...l.areas].sort((a, b) => (a.from ?? a.time ?? '').localeCompare(b.from ?? b.time ?? '') * -1)).map((a) => (
                <li key={a.id}>
                  <button type="button" className="linklike" onClick={() => onSelect({ layer: l.info.id, kind: 'area', id: a.id })}>
                    {a.label}
                  </button>
                  <span className={s.listMeta}>
                    {a.severity && <SeverityMark level={a.severity} />}
                    {a.detail}
                    {a.drawn === 'chosen' && a.until ? (
                      <span>
                        sampled until <TimeText iso={a.until} />
                      </span>
                    ) : a.from ? (
                      <span>
                        from <TimeText iso={a.from} />
                      </span>
                    ) : a.when ? (
                      <span>{a.when.length > 80 ? `${a.when.slice(0, 78)}…` : a.when}</span>
                    ) : null}
                    {a.drawn === 'read-from-text' && <span>read from text</span>}
                  </span>
                </li>
              ))}
            </ul>
            <ShowAll total={l.areas.length} open={all.has(l.info.id)} onOpen={() => more(l.info.id)} />
          </section>
        ))}
      {drawn
        .filter((l) => l.points.length)
        .map((l) => (
        <section key={l.info.id} aria-label={l.info.title}>
          <h3>{l.info.title}</h3>
          <ul>
            {cap(l.info.id, sorted(l.points)).map((x) => (
              <li key={x.id}>
                <button type="button" className="linklike" onClick={() => onSelect({ layer: l.info.id, kind: 'point', id: x.id })}>
                  {x.label}
                </button>
                <span className={s.listMeta}>
                  {x.severity && <SeverityMark level={x.severity} />}
                  {x.detail}
                  {x.time && <TimeText iso={x.time} />}
                  {x.placed !== 'point' && <span>{x.placed === 'area' ? 'wider area' : 'country only'}</span>}
                </span>
              </li>
            ))}
          </ul>
          <ShowAll total={l.points.length} open={all.has(l.info.id)} onOpen={() => more(l.info.id)} />
        </section>
      ))}
    </div>
  );
}

export default function MapPage() {
  const { theme } = usePrefs();
  const info = useMapLayers();
  const basemap = useBasemap();
  const disputed = useDisputed();
  const infos = useMemo(() => info.data?.layers ?? [], [info.data]);
  const results = useMapLayerData(infos.map((l) => l.id));
  const byId = useMemo(() => new Map(infos.map((l, i) => [l.id, { info: l, q: results[i]! }])), [infos, results]);

  const [onPoints, setOnPoints] = useState<Set<ApiMapLayerId> | null>(null);
  // Undefined until chosen: then the default.
  const [chosenCountry, setCountryId] = useState<ApiMapLayerId | null | undefined>(undefined);
  const [view, setView] = useState<'map' | 'list'>('map');
  const [selected, setSelected] = useState<Selection | null>(null);
  const select = useCallback((x: Selection | null) => setSelected(x), []);

  // A link can ask for one layer (?on=gnss): it is switched on with the defaults.
  const onParam = useLocation().search.get('on');
  const asked = infos.find((l) => l.id === onParam) ?? null;
  const pointsOn = onPoints ?? new Set([...infos.filter((l) => l.kind !== 'countries' && l.defaultOn).map((l) => l.id), ...(asked && asked.kind !== 'countries' ? [asked.id] : [])]);
  const countryLayers = useMemo(() => infos.filter((l) => l.kind === 'countries'), [infos]);
  // The default country layer stays chosen even when it holds nothing: its row then says why.
  const countryId = chosenCountry !== undefined ? chosenCountry : asked?.kind === 'countries' ? asked.id : (countryLayers.find((l) => l.defaultOn)?.id ?? null);

  const countryInfo = countryLayers.find((l) => l.id === countryId) ?? null;
  const countryData = countryInfo ? byId.get(countryInfo.id)?.q.data : undefined;
  const countries = countryData?.state === 'shown' ? countryData.countries : [];
  const drawn: DrawnLayer[] = infos
    .filter((l) => l.kind !== 'countries' && pointsOn.has(l.id))
    .map((l) => {
      const d = byId.get(l.id)?.q.data;
      return { info: l, points: d?.points ?? [], areas: d?.areas ?? [], cells: d?.cells ?? [], coverage: d?.coverage ?? null, coverageLabel: d?.coverageLabel ?? null, image: d?.image ?? null };
    })
    .filter((l) => l.points.length || l.areas.length || l.cells.length || l.coverage || l.image);
  const pictured = drawn.find((l) => l.image) ?? null;
  const cloud = useCloudGrid(pictured?.image ?? null);

  // What the brief raises, from the layers shown: the first thing to read.
  const raised: Raised[] = [
    ...countries.filter((c) => c.severity).map((c): Raised => ({ layer: countryInfo!, kind: 'country', id: c.iso2, label: c.label, severity: c.severity! })),
    ...drawn.flatMap((l) => l.points.filter((x) => x.severity).map((x): Raised => ({ layer: l.info, kind: 'point', id: x.id, label: x.label, severity: x.severity! }))),
    ...drawn.flatMap((l) => l.areas.filter((x) => x.severity).map((x): Raised => ({ layer: l.info, kind: 'area', id: x.id, label: x.label, severity: x.severity! }))),
  ].sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);

  const toggle = (l: ApiMapLayerInfo, on: boolean) => {
    if (l.kind === 'countries') {
      setCountryId(on ? l.id : null);
      if (!on && selected?.layer === l.id) setSelected(null);
      return;
    }
    const next = new Set(pointsOn);
    if (on) next.add(l.id);
    else next.delete(l.id);
    setOnPoints(next);
    if (!on && selected?.layer === l.id) setSelected(null);
  };

  const selLayer = selected ? byId.get(selected.layer as ApiMapLayerId) : undefined;
  const markCount = drawn.reduce((n, l) => n + l.points.length, 0);
  const areaCount = drawn.reduce((n, l) => n + l.areas.length, 0);
  const cellCount = drawn.reduce((n, l) => n + l.cells.length, 0);
  const cellLayers = drawn.filter((l) => l.cells.length || l.coverage);
  const counted = [
    `${markCount.toLocaleString('en-GB')} ${markCount === 1 ? 'mark' : 'marks'}`,
    areaCount ? `${areaCount.toLocaleString('en-GB')} ${areaCount === 1 ? 'area' : 'areas'}` : null,
    cellCount ? `${cellCount.toLocaleString('en-GB')} shaded ${cellCount === 1 ? 'cell' : 'cells'}` : null,
  ].filter((x): x is string => !!x);
  const loadingAny = info.isPending || results.some((r) => r.isPending);

  return (
    <div className={s.page}>
      <header className={s.head}>
        <p className={p.kicker}>Map</p>
        <h1 className={p.lead}>
          {loadingAny && !raised.length
            ? 'Map'
            : raised.length
              ? `${raised.length} ${raised.length === 1 ? 'thing' : 'things'} on the map ${raised.length === 1 ? 'is' : 'are'} raised in the brief`
              : 'Nothing on the map is raised in the brief'}
        </h1>
        {raised.length > 0 && (
          <ul className={s.raised}>
            {raised.slice(0, 5).map((r) => (
              <li key={`${r.layer.id}:${r.id}`}>
                <SeverityMark level={r.severity} />
                <button type="button" className="linklike" onClick={() => select({ layer: r.layer.id, kind: r.kind, id: r.id })}>
                  {r.label}
                </button>
                <span className={s.faint}>{r.layer.title}</span>
              </li>
            ))}
            {raised.length > 5 && <li className={s.faint}>And {raised.length - 5} more, coloured on the map.</li>}
          </ul>
        )}
        {!loadingAny && (
          <p className={p.muted}>
            {counted.length > 1 ? `${counted.slice(0, -1).join(', ')} and ${counted.at(-1)}` : counted[0]} from {drawn.length} {drawn.length === 1 ? 'layer' : 'layers'}
            {countryInfo && countries.length ? `, with ${countryInfo.title.toLowerCase()} shading ${countries.length} countries` : ''}. Severity colours are kept for what the brief raises.
          </p>
        )}
      </header>

      <div className={s.layout}>
        <div className={s.stage}>
          <div className={s.below}>
            <div className={s.toggle} role="group" aria-label="View">
              <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>
                Map
              </button>
              <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                List
              </button>
            </div>
            <span className={s.faint}>
              {view === 'map' ? 'Zoom with the buttons, the scroll wheel or a pinch, and drag to move. Hover or tap a mark for what it is.' : 'The marks shown on the map, as text: raised first, then newest.'}
            </span>
          </div>
          {view === 'map' ? (
            <div className={s.mapWrap}>
              {basemap.error && (
                <p className={s.failed} role="alert">
                  The country outlines could not load ({basemap.error.message}); marks are still placed.
                </p>
              )}
              {cloud.error && (
                <p className={s.failed} role="alert">
                  The cloud picture could not load ({cloud.error}); everything else is drawn.
                </p>
              )}
              <WorldMap
                basemap={(basemap.data as unknown as BasemapGeo) ?? null}
                disputed={disputed.data ?? null}
                layers={drawn}
                countryLayer={countryInfo}
                countries={countries}
                steps={countryData?.steps?.length ?? 5}
                selected={selected}
                onSelect={select}
                picture={pictured?.image && cloud.grid ? { image: pictured.image, grid: cloud.grid } : null}
              />
              {selected && selLayer?.q.data && <SelectedCard key={`${selected.layer}:${selected.id}`} layer={selLayer.q.data} info={selLayer.info} selection={selected} onClose={() => select(null)} />}
            </div>
          ) : (
            <>
              {selected && selLayer?.q.data && (
                <SelectedCard key={`${selected.layer}:${selected.id}`} layer={selLayer.q.data} info={selLayer.info} selection={selected} onClose={() => select(null)} inline />
              )}
              <ListView drawn={drawn} countryLayer={countryInfo} countries={countries} onSelect={select} summaries={new Map(infos.map((l) => [l.id, byId.get(l.id)?.q.data?.summary ?? '']))} />
            </>
          )}
          <div className={s.legend}>
            <div className={s.legendRow}>
              <span className={s.legendItem}>
                <GlyphIcon glyph="circle" /> Placed at a point
              </span>
              <span className={s.legendItem}>
                <GlyphIcon glyph="circle" placed="area" /> Stands for a wider area
              </span>
              <span className={s.legendItem}>
                <GlyphIcon glyph="circle" placed="country" /> Country only
              </span>
              <span className={s.legendItem}>
                <i className={s.swatchHatch} aria-hidden /> Disputed or breakaway area
              </span>
              {areaCount > 0 && (
                <span className={s.legendItem}>
                  <GlyphIcon glyph="outline-solid" /> Area from a warning or restriction; its line follows the layer
                </span>
              )}
            </div>
            {pictured?.image && (
              <div className={s.legendRow}>
                <span>{pictured.info.title}:</span>
                <span className={s.legendItem}>
                  <i className={s.swatchCloud} style={{ backgroundImage: cloudSwatch(theme === 'dark') }} aria-hidden /> Colder is stronger: none at {CLOUD_CLEAR_K} K ({CLOUD_CLEAR_K - 273} °C), full at {CLOUD_FULL_K} K (−{273 - CLOUD_FULL_K} °C)
                </span>
                <span className={s.legendItem}>
                  <i className={s.swatchStipple} aria-hidden /> None of the satellites held sees here
                </span>
              </div>
            )}
            {cellLayers.map((l) => {
              const steps = byId.get(l.info.id)?.q.data?.steps ?? [];
              return (
                <div key={l.info.id} className={s.legendRow}>
                  <span>{l.info.title}:</span>
                  {steps.map((x) => (
                    <span key={x.step} className={s.legendItem}>
                      <GlyphIcon glyph="hex" step={x.step} layer={l.info.id} /> {x.label}
                    </span>
                  ))}
                  {l.coverage && l.coverageLabel && (
                    <span className={s.legendItem}>
                      <i className={s.swatchCoverage} aria-hidden /> {l.coverageLabel}
                    </span>
                  )}
                </div>
              );
            })}
            <div className={s.legendRow}>
              <span>Colour means the brief raises it:</span>
              <SeverityMark level="elevated" />
              <SeverityMark level="high" />
              <SeverityMark level="severe" />
            </div>
            {info.data && <p className={s.faint}>{info.data.basemap.notes.join(' ')}</p>}
          </div>
        </div>

        <aside className={s.side} aria-label="Layers">
          <h2 className={p.sectionTitle}>Layers</h2>
          {info.error && (
            <p className={s.failed} role="alert">
              The list of layers could not load: {info.error.message}.
            </p>
          )}
          <ul className={s.layers}>
            {infos.map((l) => {
              const r = byId.get(l.id)?.q;
              return (
                <LayerRow
                  key={l.id}
                  info={l}
                  layer={r?.data}
                  error={r?.error ?? null}
                  loading={!!r?.isPending}
                  on={l.kind === 'countries' ? countryId === l.id : pointsOn.has(l.id)}
                  onToggle={(on) => toggle(l, on)}
                />
              );
            })}
          </ul>
          <p className={s.faint}>
            Only one country layer shades the map at a time. <Link to="/methods">Methods</Link> explains every rule the brief uses.
          </p>
        </aside>
      </div>
    </div>
  );
}
