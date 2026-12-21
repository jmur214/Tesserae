/**
 * The Map screen: what the brief raises, on a map, with switchable layers.
 * Each layer loads on its own and states its sources, data time, how its
 * marks are placed and what it leaves out. A list view carries the same
 * marks as text.
 */
import type { ApiMapArea, ApiMapBusy, ApiMapCountry, ApiMapLayer, ApiMapLayerId, ApiMapLayerInfo, ApiMapMember, ApiMapOverview, ApiMapPoint, ApiMapRaised } from '@tesserae/core';
import { SEVERITY_ORDER } from '@tesserae/core';
import { ExternalLink, X } from 'lucide-react';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useBasemap, useDisputed, useMapLayerData, useMapLayers, useMapNames, useMapOverview, useMapTowns } from '../../api';
import { DOMAIN_LABEL, DOMAIN_ORDER } from '../../domains';
import { BasisList } from '../../components/Basis';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import { Link, setParam, useLocation } from '../../router';
import p from '../Page.module.css';
import { GnssAreas } from './GnssAreas';
import { CLOUD_CLEAR_K, CLOUD_FULL_K } from '../../imagery/raster';
import { usePrefs } from '../../prefs';
import { cloudSwatch, useCloudGrid } from './CloudPicture';
import { GlyphIcon, PinBadge, WorldMap, cellShade, type BasemapGeo, type BusyLabel, type DrawnLayer, type GoTo, type Pin, type Selection } from './WorldMap';
import { GoToPlace, boundsOfCountry } from './GoToPlace';
import { TOWN_ZOOM, homeOf, type PlaceHit } from './names';
import { DEFAULT_WINDOW, WINDOWS, beforeWindow, busiestShown, headlineOf, lowerFirst, moreOf, windowLine, windowOf } from './raised';
import { formatUtcDay } from '../../time';
import s from './Map.module.css';

const PLACED_LABEL: Record<ApiMapPoint['placed'], string> = {
  point: 'Placed at a point',
  area: 'The point stands for a wider area',
  country: 'Placed only at the country’s centre: not a location',
};

/** How the time window applies to a layer, in its method. */
const TIMING_WORDS: Record<ApiMapLayerInfo['timing'], string> = {
  item: 'The time window keeps each mark by its own time.',
  period: 'The time window keeps each mark by the time it lasted: one still going on is kept, however long ago it began.',
  whole: 'The layer is one day, hour, scan or list: the time window keeps it or leaves it out whole, by its data time.',
  upcoming: 'What is due: the time window does not limit it.',
};

const SHAPE_LABEL: Record<ApiMapArea['shape'], string> = {
  area: 'Area',
  track: 'Track',
  circle: 'Circle',
  points: 'Positions only',
};

/** How many of the busiest a phone lists before "Show more". */
const BUSY_COMPACT = 4;

const selectionOf = (r: ApiMapRaised): Selection => ({ layer: r.layer, kind: r.mark.kind, id: r.mark.id });

/** A phone-sized screen: the map gets its own height, opens on what is going on, and the layers wait behind a button. */
const NARROW = '(max-width: 700px)';
const onNarrowChange = (fn: () => void) => {
  const m = matchMedia(NARROW);
  m.addEventListener('change', fn);
  return () => m.removeEventListener('change', fn);
};
const useNarrow = () => useSyncExternalStore(onNarrowChange, () => matchMedia(NARROW).matches, () => false);

/** A box round a point, some degrees each way, wider in longitude away from the equator. */
const around = (lat: number, lon: number, deg: number): [number, number, number, number] => {
  const dLon = Math.min(60, deg / Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return [Math.max(-180, lon - dLon), Math.max(-85, lat - deg), Math.min(180, lon + dLon), Math.min(85, lat + deg)];
};

const busySelection = (b: ApiMapBusy): Selection => ({ layer: b.layer, kind: b.mark.kind, id: b.mark.id });

/** What the brief raises, numbered as on the map, and what it raises that the map cannot show. */
function RaisedList({
  overview,
  notHeld,
  outOfWindow,
  failed,
  busiest,
  onRaised,
  onBusy,
  compact = false,
}: {
  overview: ApiMapOverview | undefined;
  notHeld: ApiMapLayerInfo[];
  /** Layers on that the window leaves empty, with the newest time each holds. */
  outOfWindow: { info: ApiMapLayerInfo; newest: string | null }[];
  failed: ApiMapLayerInfo[];
  /** The busiest groups of the layers that are on, as labelled on the map. */
  busiest: ApiMapBusy[];
  onRaised: (r: ApiMapRaised) => void;
  onBusy: (b: ApiMapBusy) => void;
  /** On a phone: the four busiest first, the rest a tap away. */
  compact?: boolean;
}) {
  const [allBusy, setAllBusy] = useState(false);
  if (!overview) return null;
  const busyShown = compact && !allBusy ? busiest.slice(0, BUSY_COMPACT) : busiest;
  // The next longer window, offered when this one leaves layers empty.
  const wider = WINDOWS[WINDOWS.findIndex((w) => w.id === overview.window.id) + 1];
  const off = DOMAIN_ORDER.map((d) => ({ d, n: overview.offMap.filter((x) => x.domain === d).length })).filter((x) => x.n);
  return (
    <div className={s.raisedWrap}>
      <section aria-label="Raised by the brief" className={s.raisedCol}>
        <h2 className={s.colTitle}>Raised by the brief</h2>
        {overview.raised.length ? (
          <ol className={s.raised}>
            {overview.raised.map((r) => (
              <li key={r.n}>
                <PinBadge n={r.n} severity={r.severity} />
                <span>
                  <button type="button" className="linklike" onClick={() => onRaised(r)}>
                    {r.what}
                  </button>
                  <span className={s.faint}>
                    {moreOf(r)}
                    {beforeWindow(r, overview.window) ? ' · before this window, still raised' : ''}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className={s.muted}>Nothing the brief raises has a place on the map.</p>
        )}
      </section>
      {busiest.length > 0 && (
        <section aria-label="Busiest, not raised" className={s.raisedCol}>
          <h2 className={s.colTitle}>Busiest, not raised</h2>
          <ul className={s.busiest}>
            {busyShown.map((b) => (
              <li key={b.id}>
                <button type="button" className="linklike" onClick={() => onBusy(b)}>
                  {b.place}: {b.amount}
                </button>
                <span className={s.faint}>
                  {b.what}
                  {b.also ? ` · ${b.layer === 'gnss' && b.name.startsWith('around') ? 'by country and sea' : 'also'}: ${b.also}` : ''}
                  {b.time ? ` · ${formatUtcDay(b.time)}` : ''}
                </span>
              </li>
            ))}
          </ul>
          {busyShown.length < busiest.length && (
            <button type="button" className={s.layersButton} onClick={() => setAllBusy(true)}>
              Show {busiest.length - busyShown.length} more
            </button>
          )}
          <details className={s.method}>
            <summary>How these are found</summary>
            {overview.busiestMethod.map((m) => (
              <p key={m}>{m}</p>
            ))}
          </details>
        </section>
      )}
      {(off.length > 0 || notHeld.length > 0 || outOfWindow.length > 0 || failed.length > 0) && (
        <section aria-label="Not on this map" className={s.raisedCol}>
          <h2 className={s.colTitle}>Not on this map</h2>
          <ul className={s.offList}>
            {off.length > 0 && (
              <li>
                {overview.offMap.length} more raised in the brief {overview.offMap.length === 1 ? 'is' : 'are'} not drawn here: {off.map((x) => `${x.n} ${DOMAIN_LABEL[x.d].toLowerCase()}`).join(', ')}. <Link to="/">On the Brief</Link>
              </li>
            )}
            {failed.map((l) => (
              <li key={l.id} className={s.failed}>
                {l.title}: the layer could not be built, so nothing is drawn. Its row says why.
              </li>
            ))}
            {notHeld.map((l) => (
              <li key={l.id}>{l.title}: no data held on this computer, so nothing is drawn.</li>
            ))}
            {outOfWindow.length > 0 && overview.window.from && (
              <li>
                Nothing from the last {overview.window.label}, so not drawn:{' '}
                {outOfWindow.map(({ info, newest }, i) => (
                  <span key={info.id}>
                    {i ? ', ' : ''}
                    {i ? lowerFirst(info.title) : info.title}
                    {newest ? ` (newest ${formatUtcDay(newest)})` : ''}
                  </span>
                ))}
                .{' '}
                {wider && (
                  <button type="button" className="linklike" onClick={() => setParam('window', wider.id === DEFAULT_WINDOW ? null : wider.id, { replace: true })}>
                    Show {wider.id === 'all' ? 'all held' : `the last ${wider.label}`}
                  </button>
                )}
              </li>
            )}
          </ul>
        </section>
      )}
    </div>
  );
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
  // Over the map on a wide screen, and above the list in the list view: brought into view there. On a phone it sits under the map: the map comes to the top, with the card under it.
  const reveal = (el: HTMLElement | null) => {
    if (!el) return;
    if (inline) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    else if (window.matchMedia(NARROW).matches) el.closest<HTMLElement>('[data-map]')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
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
          {layer?.window?.note && <p className={s.windowNote}>{layer.window.note}</p>}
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
              <li>{TIMING_WORDS[info.timing]}</li>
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
  const { theme, zone } = usePrefs();
  const search = useLocation().search;
  // The time window: 7 days unless the address asks for another.
  const win = windowOf(search.get('window'));
  const info = useMapLayers();
  const basemap = useBasemap();
  const disputed = useDisputed();
  const overview = useMapOverview(win);
  const names = useMapNames();
  // Towns are fetched once the map is zoomed in far enough to show them, or a place is being looked for.
  const [townsWanted, setTownsWanted] = useState(false);
  const towns = useMapTowns(townsWanted);
  const onZoom = useCallback((z: number) => {
    if (z >= TOWN_ZOOM) setTownsWanted(true);
  }, []);
  const [goTo, setGoTo] = useState<GoTo | null>(null);
  const narrow = useNarrow();
  // On a phone the layers wait behind a button.
  const [layersOpen, setLayersOpen] = useState(false);
  const mapRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<HTMLElement>(null);
  const showMap = () => mapRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const infos = useMemo(() => info.data?.layers ?? [], [info.data]);

  const [onPoints, setOnPoints] = useState<Set<ApiMapLayerId> | null>(null);
  // Undefined until chosen: then the default.
  const [chosenCountry, setCountryId] = useState<ApiMapLayerId | null | undefined>(undefined);
  const [view, setView] = useState<'map' | 'list'>('map');
  const [selected, setSelected] = useState<Selection | null>(null);
  const [pinsOn, setPinsOn] = useState(true);
  const select = useCallback((x: Selection | null) => setSelected(x), []);

  // A link can ask for one layer (?on=gnss): it is switched on with the defaults.
  const onParam = search.get('on');
  const asked = infos.find((l) => l.id === onParam) ?? null;
  const pointsOn = useMemo(
    () => onPoints ?? new Set([...infos.filter((l) => l.kind !== 'countries' && l.defaultOn).map((l) => l.id), ...(asked && asked.kind !== 'countries' ? [asked.id] : [])]),
    [onPoints, infos, asked],
  );
  const countryLayers = useMemo(() => infos.filter((l) => l.kind === 'countries'), [infos]);
  // The default country layer stays chosen even when it holds nothing: its row then says why.
  const countryId = chosenCountry !== undefined ? chosenCountry : asked?.kind === 'countries' ? asked.id : (countryLayers.find((l) => l.defaultOn)?.id ?? null);

  // Only the layers that are on are fetched, and the layer of what is selected, for its card.
  const results = useMapLayerData(
    infos.map((l) => l.id),
    (id) => pointsOn.has(id as ApiMapLayerId) || id === countryId || id === selected?.layer,
    win,
  );
  const byId = useMemo(() => new Map(infos.map((l, i) => [l.id, { info: l, q: results[i]! }])), [infos, results]);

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

  // What the brief raises, numbered in its order: drawn over everything, whichever layers are on.
  const raised = useMemo(() => overview.data?.raised ?? [], [overview.data]);
  const pins = useMemo<Pin[]>(
    () => (pinsOn ? raised.map((r) => ({ n: r.n, severity: r.severity, lat: r.lat, lon: r.lon, iso2: r.iso2, what: r.what, more: moreOf(r), selection: selectionOf(r) })) : []),
    [raised, pinsOn],
  );
  // The busiest activity of the layers that are on: labelled on the map where there is room, and listed under it.
  const busiest = useMemo(() => busiestShown(overview.data?.busiest ?? [], (id) => pointsOn.has(id)), [overview.data, pointsOn]);
  const busyLabels = useMemo<BusyLabel[]>(
    () => busiest.map((b) => ({ id: b.id, name: b.name, amount: b.amount, lat: b.lat, lon: b.lon, bounds: b.bounds, selection: busySelection(b) })),
    [busiest],
  );
  const goToPlace = (h: PlaceHit) => setGoTo({ name: h.kind.startsWith('Town in ') ? `${h.name}, ${h.kind.slice(8)}` : h.name, bounds: h.bounds, point: h.point, nonce: Date.now() });
  const pickBusy = (b: ApiMapBusy) => {
    setView('map');
    setGoTo({ name: `${b.place}, ${b.amount}`, bounds: b.bounds, point: null, nonce: Date.now() });
    select(busySelection(b));
    if (narrow) showMap();
  };
  // Picked from the list: the map moves to it, with its surroundings, and on a phone comes back into view with the card under it.
  const pickRaised = (r: ApiMapRaised) => {
    const b = r.lat !== null && r.lon !== null ? around(r.lat, r.lon, 4) : r.iso2 ? boundsOfCountry((basemap.data as unknown as BasemapGeo) ?? null, r.iso2, '') : null;
    if (b) setGoTo({ name: '', bounds: b, point: null, nonce: Date.now(), kMax: 6 });
    select(selectionOf(r));
    if (narrow) showMap();
  };
  // What a phone's map opens on: the pins and the busiest groups.
  // Only once both the brief's items and the list of layers have come: until then the busiest are not known, and the map would open on the pins alone.
  const settled = !!overview.data && !!info.data;
  const home = useMemo(() => (narrow && settled ? homeOf(pins, busiest) : null), [narrow, settled, pins, busiest]);
  const layersOnCount = infos.filter((l) => (l.kind === 'countries' ? l.id === countryId : pointsOn.has(l.id))).length;
  const openLayers = () => {
    setLayersOpen(true);
    requestAnimationFrame(() => layersRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
  // A pin stands for its mark: the mark is not drawn again under it.
  const hidden = useMemo(() => new Set(pins.filter((p) => p.selection.kind !== 'country').map((p) => `${p.selection.layer}:${p.selection.id}`)), [pins]);
  // Layers that are on but hold nothing on this computer: said under the map, not only in their rows.
  const isOn = (l: ApiMapLayerInfo) => (l.kind === 'countries' ? l.id === countryId : pointsOn.has(l.id));
  const notHeld = infos.filter((l) => isOn(l) && byId.get(l.id)?.q.data?.state === 'not-held');
  const failed = infos.filter((l) => isOn(l) && (byId.get(l.id)?.q.data?.state === 'failed' || byId.get(l.id)?.q.error));
  // Layers on that hold data, but none in the window: said under the map, so a quiet map is not read as a calm world.
  const outOfWindow = infos.flatMap((l) => {
    const d = byId.get(l.id)?.q.data;
    return isOn(l) && d?.state === 'empty' && d.window?.older ? [{ info: l, newest: d.window.newest }] : [];
  });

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
  // What is drawn under the pins: a pinned mark is counted as its pin.
  const markCount = drawn.reduce((n, l) => n + l.points.filter((x) => !hidden.has(`${l.info.id}:${x.id}`)).length, 0);
  const areaCount = drawn.reduce((n, l) => n + l.areas.filter((x) => !hidden.has(`${l.info.id}:${x.id}`)).length, 0);
  const cellCount = drawn.reduce((n, l) => n + l.cells.length, 0);
  const cellLayers = drawn.filter((l) => l.cells.length || l.coverage);
  const counted = [
    `${markCount.toLocaleString('en-GB')} ${markCount === 1 ? 'mark' : 'marks'}`,
    areaCount ? `${areaCount.toLocaleString('en-GB')} ${areaCount === 1 ? 'area' : 'areas'}` : null,
    cellCount ? `${cellCount.toLocaleString('en-GB')} shaded ${cellCount === 1 ? 'cell' : 'cells'}` : null,
  ].filter((x): x is string => !!x);
  // The headline: on a phone only its count, since the labels and the list under the map name each.
  const headline = overview.error ? 'Map' : headlineOf(overview.data);
  const cut = headline.indexOf(': ');
  const headParts = cut > 0 ? { count: headline.slice(0, cut), more: headline.slice(cut) } : { count: headline, more: '' };
  const loadingAny = info.isPending || results.some((r) => r.isPending && r.fetchStatus !== 'idle');

  return (
    <div className={s.page}>
      <header className={s.head}>
        <p className={p.kicker}>{windowLine(overview.data?.window, zone)}</p>
        <h1 className={p.lead}>{headParts.more ? (<>{headParts.count}<span className={s.leadMore}>{headParts.more}</span></>) : headParts.count}</h1>
        {overview.error && (
          <p className={s.failed} role="alert">
            What the brief raises could not load: {overview.error.message}. The layers are still drawn.
          </p>
        )}
      </header>

      <div className={s.layout}>
        <div className={s.stage}>
          <div className={s.below}>
            <div className={`${s.toggle} ${s.viewToggle}`} role="group" aria-label="View">
              <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>
                Map
              </button>
              <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                List
              </button>
            </div>
            <div className={`${s.toggle} ${s.windowToggle}`} role="group" aria-label="Time window">
              {WINDOWS.map((w) => (
                <button key={w.id} type="button" aria-pressed={win === w.id} onClick={() => setParam('window', w.id === '7d' ? null : w.id, { replace: true })}>
                  {w.label}
                </button>
              ))}
            </div>
            {view === 'map' && (
              <GoToPlace
                names={names.data ?? null}
                towns={towns.data ?? null}
                basemap={(basemap.data as unknown as BasemapGeo) ?? null}
                onGo={goToPlace}
                onWantTowns={() => setTownsWanted(true)}
                current={goTo?.name || null}
                onClear={() => setGoTo({ name: '', bounds: [-180, -90, 180, 90], point: null, nonce: Date.now() })}
              />
            )}
            <span className={`${s.faint} ${s.hint}`}>
              {view === 'map' ? 'Zoom with the buttons, the scroll wheel or a pinch, and drag to move. Hover or tap a mark for what it is.' : 'The marks shown on the map, as text: raised first, then newest.'}
            </span>
          </div>
          {view === 'map' ? (
            <div className={s.mapWrap} ref={mapRef} data-map>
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
                pins={pins}
                hidden={hidden}
                names={names.data ?? null}
                towns={towns.data ?? null}
                busiest={busyLabels}
                goTo={goTo}
                onZoom={onZoom}
                tall={narrow}
                home={home}
                corner={
                  narrow ? (
                    <button type="button" aria-expanded={layersOpen} aria-controls="map-layers" onClick={openLayers}>
                      Layers · {layersOnCount} on
                    </button>
                  ) : null
                }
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
          {view === 'map' && <RaisedList overview={overview.data} notHeld={notHeld} outOfWindow={outOfWindow} failed={failed} busiest={busiest} onRaised={pickRaised} onBusy={pickBusy} compact={narrow} />}
          <div className={s.legend}>
            <div className={s.legendRow}>
              <span className={s.legendItem}>
                <PinBadge n={1} severity="elevated" /> Raised by the brief, numbered in its order, over everything else. Its colour is the brief’s level:
              </span>
              <SeverityMark level="elevated" />
              <SeverityMark level="high" />
              <SeverityMark level="severe" />
              <label className={s.legendItem}>
                <input type="checkbox" checked={pinsOn} onChange={(e) => setPinsOn(e.target.checked)} /> Show them
              </label>
            </div>
            {!loadingAny && drawn.length > 0 && (
              <div className={s.legendRow}>
                <span>
                  {pins.length ? 'Under them, not raised: ' : 'Drawn: '}{counted.length > 1 ? `${counted.slice(0, -1).join(', ')} and ${counted.at(-1)}` : counted[0]} from {drawn.length} {drawn.length === 1 ? 'layer' : 'layers'}
                  {countryInfo && countries.length ? `, with ${countryInfo.title.toLowerCase()} shading ${countries.length} countries` : ''}.
                </span>
                {drawn
                  .filter((l) => l.points.length || l.areas.length)
                  .map((l) => (
                    <span key={l.info.id} className={s.legendItem}>
                      <GlyphIcon glyph={l.info.glyph} layer={l.info.id} /> {l.info.title} ({(l.points.length || l.areas.length).toLocaleString('en-GB')})
                    </span>
                  ))}
              </div>
            )}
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
            {info.data && <p className={s.faint}>{info.data.basemap.notes.join(' ')}</p>}
          </div>
        </div>

        <aside className={s.side} aria-label="Layers" id="map-layers" ref={layersRef}>
          <div className={s.sideHead}>
            <h2 className={p.sectionTitle}>Layers</h2>
            {narrow && layersOpen && (
              <button
                type="button"
                className="linklike"
                onClick={() => {
                  setLayersOpen(false);
                  showMap();
                }}
              >
                Back to the map
              </button>
            )}
          </div>
          {info.error && (
            <p className={s.failed} role="alert">
              The list of layers could not load: {info.error.message}.
            </p>
          )}
          {narrow && !layersOpen ? (
            <p className={s.layersShut}>
              <span>
                {layersOnCount} of {infos.length} on: {infos.filter((l) => (l.kind === 'countries' ? l.id === countryId : pointsOn.has(l.id))).map((l) => l.title).join(', ')}.
              </span>
              <button type="button" className={s.layersButton} aria-expanded={false} aria-controls="map-layers" onClick={() => setLayersOpen(true)}>
                Choose layers
              </button>
            </p>
          ) : (
          <ul className={s.layers}>
            {infos.map((l) => {
              const r = byId.get(l.id)?.q;
              return (
                <LayerRow
                  key={l.id}
                  info={l}
                  layer={r?.data}
                  error={r?.error ?? null}
                  loading={!!r?.isLoading}
                  on={l.kind === 'countries' ? countryId === l.id : pointsOn.has(l.id)}
                  onToggle={(on) => toggle(l, on)}
                />
              );
            })}
          </ul>
          )}
          <p className={s.faint}>
            Only one country layer shades the map at a time. <Link to="/methods">Methods</Link> explains every rule the brief uses.
          </p>
        </aside>
      </div>
    </div>
  );
}
