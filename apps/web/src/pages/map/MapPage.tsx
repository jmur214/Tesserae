/**
 * The Map screen: what the brief raises, on a map, with switchable layers.
 * Each layer loads on its own and states its sources, data time, how its
 * marks are placed and what it leaves out. A list view carries the same
 * marks as text.
 */
import type { ApiMapArea, ApiMapBusy, ApiMapLayer, ApiMapLayerId, ApiMapLayerInfo, ApiMapMember, ApiMapNear, ApiMapNearItem, ApiMapOverview, ApiMapPoint, ApiMapRaised, ApiMapSymbol } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL, SEVERITY_ORDER, type ApiMapEvidence } from '@tesserae/core';
import { Layers, ExternalLink, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useBasemap, useDisputed, useMapLayerData, useMapLayers, useMapNames, useMapNear, useMapOverview, useMapTowns, useProfile } from '../../api';
import { DOMAIN_LABEL, DOMAIN_ORDER } from '../../domains';
import { BasisList } from '../../components/Basis';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import { Link, setParam, setParams, useLocation } from '../../router';
import p from '../Page.module.css';
import { GnssAreas } from './GnssAreas';
import { CLOUD_CLEAR_K, CLOUD_FULL_K } from '../../imagery/raster';
import { usePrefs } from '../../prefs';
import { cloudSwatch, scanSpan, useCloudGrid } from './CloudPicture';
import { LayerIcon, SymbolIcon } from './SymbolMark';
import { FAMILY, SYMBOL_WORDS } from './symbols';
import { GlyphIcon, K_MAX, PinBadge, WorldMap, cellShade, tintsOf, spansTheWorld, type BasemapGeo, type BusyLabel, type DrawnLayer, type GoTo, type Here, type MarkedCountries, type Pin, type Selection } from './WorldMap';
import { GoToPlace, boundsOfCountry } from './GoToPlace';
import { TOWN_ZOOM, homeOf, type PlaceHit } from './names';
import { DEFAULT_WINDOW, WINDOWS, beforeWindow, busiestShown, headlineOf, labelOf, lowerFirst, moreOf, windowLine, windowOf } from './raised';
import { formatUtcDay } from '../../time';
import { evidenceBounds, formatAt, formatSel, geometryBounds, parseAt, parseLayers, parseSel, type At } from './address';
import { LAYER_SETS, matchingSet, setLayers, type LayerSet } from './sets';
import { yourPlaceHits, yourPlaces, yoursBySubject } from './yours';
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
  latest: 'The layer is one day or month that comes some time after it happened: when the newest held is older than the time window, it is drawn all the same, with its date, up to a limit. In 24 hours it is left out.',
  upcoming: 'What is due: the time window does not limit it.',
};

const SHAPE_LABEL: Record<ApiMapArea['shape'], string> = {
  area: 'Area',
  track: 'Track',
  circle: 'Circle',
  points: 'Positions only',
};

/** The pictures a layer is drawn as on the map now, for the one-line key: its kinds, where they are few and not its own picture. */
const drawnAs = (l: DrawnLayer): (ApiMapSymbol | null)[] => {
  if (l.info.id !== 'hazards') return [null];
  const kinds = [...new Set(l.points.flatMap((p) => (p.symbol && !p.severity ? [p.symbol] : [])))];
  return kinds.length ? kinds.slice(0, 3) : [null];
};

/** What a blank part of a layer means, for the key: no data there is never "nothing there". While another layer shades the land, where this one has data is not drawn, so blank says less. */
const blankWords = (label: string | null, shaded: boolean) => {
  if (shaded) return label && ' (not measured everywhere)';
  const m = /Blank: (.+)$/.exec(label ?? '');
  return m && ` (blank: ${m[1]})`;
};

/** How many of the busiest a phone lists before "Show more". */
const BUSY_COMPACT = 4;

const selectionOf = (r: ApiMapRaised): Selection => ({ layer: r.layer, kind: r.mark.kind, id: r.mark.id });

/** A phone-sized screen: the map gets its own height, opens on what is going on, and the layers wait behind a button. */
const NARROW = '(max-width: 700px)';
/** Wide enough for the layers beside the map: the chosen item's card sits there, above them. */
const WIDE = '(min-width: 1101px)';
const useMedia = (query: string) =>
  useSyncExternalStore(
    useCallback(
      (fn: () => void) => {
        const m = matchMedia(query);
        m.addEventListener('change', fn);
        return () => m.removeEventListener('change', fn);
      },
      [query],
    ),
    () => matchMedia(query).matches,
    () => false,
  );
/** Glide when scrolling, unless the reduced-motion setting asks for a jump. */
const glide = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** A box round a point, some degrees each way, wider in longitude away from the equator. */
const around = (lat: number, lon: number, deg: number): [number, number, number, number] => {
  const dLon = Math.min(60, deg / Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return [Math.max(-180, lon - dLon), Math.max(-85, lat - deg), Math.min(180, lon + dLon), Math.min(85, lat + deg)];
};

/** A number for each time the map is asked to move: the same place asked for twice moves it twice. */
let asks = 0;
const ask = () => ++asks;

const busySelection = (b: ApiMapBusy): Selection => ({ layer: b.layer, kind: b.mark.kind, id: b.mark.id });

/** What the brief raises, with the pin each has on the map, and what it raises that the map cannot show. */
function RaisedList({
  overview,
  notHeld,
  outOfWindow,
  failed,
  busiest,
  onRaised,
  onBusy,
  compact = false,
  yoursOf,
}: {
  /** For each of the brief's subjects, what you follow that it concerns. */
  yoursOf: Map<string, string>;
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
                <PinBadge kind={r.kind} severity={r.severity} isNew={r.isNew} />
                <span>
                  <button type="button" className="linklike" onClick={() => onRaised(r)}>
                    {r.isNew && <span className={s.newWord}>New: </span>}
                    {r.what}
                  </button>
                  <span className={s.faint}>
                    {yoursOf.get(r.subjectId) && <strong className={s.yoursWords}>{yoursOf.get(r.subjectId)} · </strong>}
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
        <section aria-label="Also going on" className={s.raisedCol}>
          <h2 className={s.colTitle}>Also going on, not raised by the brief</h2>
          <ul className={s.busiest}>
            {busyShown.map((b) => (
              <li key={b.id} className={s[`fam_${FAMILY[b.symbol]}`]}>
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

/** A finding's pieces, each where its source places it, as drawn on the map: how far from where it started, and whether counted. */
function EvidenceList({ pieces }: { pieces: ApiMapEvidence[] }) {
  const far = Math.max(0, ...pieces.map((x) => x.distanceKm ?? 0));
  return (
    <div className={s.evidenceList}>
      <p className={s.muted}>
        Its pieces with a place are drawn on the map, joined to it{far > 0 ? `, up to ${far.toLocaleString('en-GB')} km from where it started` : ''}. The rest of the map is faded.
      </p>
      <ul>
        {pieces.map((x, i) => (
          <li key={`${x.kind}-${i}`}>
            <span className={s.evidenceKind}>{x.role === 'anchor' ? 'Started from' : EVIDENCE_KIND_LABEL[x.kind]}</span> {x.label}
            {(x.distanceKm !== null || !x.counted) && (
              <span className={s.faint}> · {[x.distanceKm !== null ? `${x.distanceKm.toLocaleString('en-GB')} km away` : null, x.counted ? null : 'shown, not counted'].filter(Boolean).join(', ')}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A position in words: "56.14° N, 6.39° E". */
const positionWords = (lat: number, lon: number) => `${Math.abs(lat).toFixed(2)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(2)}° ${lon < 0 ? 'W' : 'E'}`;

/** Bring a card into view, once, as it opens: over the map on a wide screen, from its top; under the map on a smaller one, with the map; elsewhere, into view. */
function useReveal(where: 'side' | 'under' | 'list') {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const map = el.closest<HTMLElement>('[data-map]');
    if (where === 'side') map?.scrollIntoView({ block: 'nearest', behavior: glide() });
    else if (where === 'under') map?.scrollIntoView({ block: 'start', behavior: glide() });
    else el.scrollIntoView({ block: 'nearest', behavior: glide() });
  }, [where]);
  return ref;
}

/** Chosen, but not drawn in this window: said, rather than nothing shown. */
function NotDrawnCard({ title, within, onClose, where }: { title: string; within: string | undefined; onClose: () => void; where: 'side' | 'under' | 'list' }) {
  const reveal = useReveal(where);
  return (
    <section className={s.card} aria-label="Not in this window" ref={reveal}>
      <div className={s.cardHead}>
        <p>
          What was chosen, from {title.toLowerCase()}, is not drawn in the last {within}.{' '}
          <button type="button" className={s.linkButton} onClick={() => setParam('window', 'all', { replace: true })}>
            Show all held
          </button>
        </p>
        <button type="button" className={s.close} onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
      </div>
    </section>
  );
}

/**
 * What is held near a spot clicked on the map (map audit, item 19): every
 * layer, on or off, and all held time, nearest first. Choosing one shows it.
 */
function NearCard({ at, data, error, onClose, onPick, where }: { at: { lat: number; lon: number }; data: ApiMapNear | undefined; error: Error | null; onClose: () => void; onPick: (i: ApiMapNearItem) => void; where: 'side' | 'under' | 'list' }) {
  const reveal = useReveal(where);
  const sources = (names: string[]) => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', '));
  return (
    <section className={s.card} aria-label="Held near here" ref={reveal} data-near-card="">
      <div className={s.cardHead}>
        <div>
          <p className={s.cardKicker}>Held within {data?.km ?? 100} km · {positionWords(at.lat, at.lon)}</p>
          <h2 className={s.cardTitle}>{data?.near?.words ? `Near here: ${data.near.words}` : 'Near here'}</h2>
        </div>
        <button type="button" className={s.close} onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
      </div>
      {error ? (
        <p className={s.failed} role="alert">
          Could not look: {error.message}
        </p>
      ) : !data ? (
        <p className={s.muted}>Looking through every layer held. The first look after new data comes can take a few seconds.</p>
      ) : data.layers.length ? (
        <>
          <p className={s.muted}>From every layer, on or off, and all the time held, nearest first. Choose one to show it on the map.</p>
          {data.layers.map((l) => {
            const listed = data.items.filter((i) => i.layer === l.layer);
            return (
              <div key={l.layer} className={s.nearGroup}>
                <h3 className={s.nearLayer}>
                  {l.title} <span className={s.muted}>· {l.n.toLocaleString('en-GB')}</span>
                </h3>
                <ul>
                  {listed.map((i) => (
                    <li key={`${i.kind}:${i.id}`}>
                      <span>
                        {i.severity && <SeverityMark level={i.severity} />}
                        <button type="button" className={s.linkButton} onClick={() => onPick(i)}>
                          {i.label}
                        </button>
                      </span>
                      <span className={s.muted}>
                        {i.km === 0 ? (i.kind === 'point' ? 'Here' : 'Here, inside it') : `${i.km} km away`}
                        {i.time && (
                          <>
                            {' · '}
                            <TimeText iso={i.time} />
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className={s.faint}>
                  {l.n > listed.length ? `And ${(l.n - listed.length).toLocaleString('en-GB')} more further off. ` : ''}From {sources(l.sources)}{l.sample ? ', a stored sample' : ''}.
                </p>
              </div>
            );
          })}
        </>
      ) : (
        <p>Nothing held within {data.km} km, in any layer or time. That is what this computer holds, not proof that nothing happened there: each source sees only part of the world.</p>
      )}
      {data && data.countryPlaced > 0 && <p className={s.faint}>{data.countryPlaced === 1 ? 'One more mark near here is' : `${data.countryPlaced} more marks near here are`} placed only at a country’s middle, so {data.countryPlaced === 1 ? 'it is' : 'they are'} left out: {data.countryPlaced === 1 ? 'its' : 'their'} position is not where {data.countryPlaced === 1 ? 'it' : 'they'} happened.</p>}
      {data && data.notRead.length > 0 && <p className={s.faint}>Not looked in, as nothing is held: {data.notRead.map((x) => x.title.toLowerCase()).join(', ')}.</p>}
    </section>
  );
}

/** How many others at the same place are listed at the top of a chosen mark's card. */
const ALSO_SHOWN = 3;

function SelectedCard({ layer, info, selection, onClose, where, alsoHere = [], onPick }: { layer: ApiMapLayer; info: ApiMapLayerInfo; selection: Selection; onClose: () => void; where: 'side' | 'under' | 'list'; alsoHere?: Here[]; onPick?: (s: Selection) => void }) {
  // Beside the map on a wide screen, at the top of its column; under the map on a narrower one; above the list in the list view.
  // On a phone the map comes to the top, with the card under it; elsewhere the card is brought into view.
  const reveal = useReveal(where);
  const point = selection.kind === 'point' ? layer.points.find((x) => x.id === selection.id) : undefined;
  const country = selection.kind === 'country' ? layer.countries.find((x) => x.iso2 === selection.id) : undefined;
  const area = selection.kind === 'area' ? layer.areas.find((x) => x.id === selection.id) : undefined;
  const cell = selection.kind === 'cell' ? layer.cells.find((x) => x.id === selection.id) : undefined;
  if (!point && !country && !area && !cell) return null;
  const title = point?.label ?? area?.label ?? cell?.label ?? country!.name;
  const severity = point?.severity ?? area?.severity ?? country?.severity ?? null;
  const open = point?.open ?? area?.open ?? null;
  const link = area?.url ? { label: 'At the source', url: area.url } : (cell?.compare ?? null);
  // Only the sources this mark came from, where its layer reads several: a finding's pieces, a ship's own lists.
  const own = point?.sources ?? (area ? [area.sourceId] : null);
  const alsoList = (
    <ul>
      {alsoHere.map((h) => (
        <li key={formatSel(h.sel)}>
          <button type="button" className={s.linkButton} onClick={() => onPick?.(h.sel)}>
            {h.title}
          </button>
          {h.meta && <span className={s.muted}> · {h.meta}</span>}
        </li>
      ))}
    </ul>
  );
  // A few others here come first, as one of them may be what was meant; many wait in a fold under the card's own words.
  const also =
    !alsoHere.length || !onPick ? null : alsoHere.length <= ALSO_SHOWN ? (
      <div className={s.alsoHere}>
        <p className={s.muted}>{alsoHere.length === 1 ? 'One more mark is at this place:' : `${alsoHere.length} more marks are at this place:`}</p>
        {alsoList}
      </div>
    ) : (
      <details className={s.alsoHere}>
        <summary>{alsoHere.length} more marks are at this place</summary>
        {alsoList}
      </details>
    );
  return (
    <section className={s.card} aria-label={`Selected: ${title}`} ref={reveal}>
      <div className={s.cardHead}>
        <div>
          <p className={s.cardKicker}>{info.title}</p>
          <h2 className={s.cardTitle}>{title}</h2>
        </div>
        <button type="button" className={s.close} onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
      </div>
      {alsoHere.length <= ALSO_SHOWN && also}
      {severity && (
        <p className={s.cardLevel}>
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
          {point.evidence?.some((e) => e.role === 'support') && <EvidenceList pieces={point.evidence} />}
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
        <BasisList bases={own ? layer.bases.filter((b) => own.includes(b.sourceId)) : layer.bases} />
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
      {alsoHere.length > ALSO_SHOWN && also}
    </section>
  );
}

/** The shades of a layer that marks whole countries, for the key. */
function TintSwatches({ steps }: { steps: NonNullable<ApiMapLayer['steps']> }) {
  return steps.map((x) => (
    <span key={x.step} className={s.tintStep}>
      <svg width="14" height="14" aria-hidden>
        <rect x="0.5" y="0.5" width="13" height="13" rx="3" className={`${s.stepSwatch} ${s[`fought${x.step}`]}`} />
      </svg>
      {x.label}
    </span>
  ));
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

/** A layer with more sources than this lists them behind "Sources (n)". */
const SOURCES_SHOWN = 3;

/** What the layers that are on add up to, above the full list. */
function SetWords({ current }: { current: LayerSet | null }) {
  return <p className={s.faint}>{current ? current.what : 'Your own choice of layers. A set replaces it; the list below changes any one.'}</p>;
}

/** The ready-made sets: one press turns on a set's layers. */
function LayerSets({ sets, current, onChoose, words = true }: { sets: LayerSet[]; current: LayerSet | null; onChoose: (x: LayerSet) => void; words?: boolean }) {
  return (
    <div className={words ? s.sets : undefined}>
      <div className={s.setButtons} role="group" aria-label="Layer sets">
        {sets.map((x) => (
          <button key={x.id} type="button" title={words ? undefined : x.what} aria-pressed={current?.id === x.id} onClick={() => onChoose(x)}>
            {x.title}
          </button>
        ))}
      </div>
      {words && <SetWords current={current} />}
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
          <input id={id} type="checkbox" checked={on} onChange={(e) => onToggle(e.target.checked)} />
          <LayerIcon info={info} />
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
          {layer && layer.bases.length > 0 && layer.bases.length <= SOURCES_SHOWN && (
            <p className={s.faint}>
              <BasisList bases={layer.bases} />
            </p>
          )}
          {/* A layer read from many sources (the findings read 20) keeps them one step away, so they are not 20 stops for the keyboard. */}
          {layer && layer.bases.length > SOURCES_SHOWN && (
            <details className={s.method}>
              <summary>Sources ({layer.bases.length})</summary>
              <p className={s.faint}>
                <BasisList bases={layer.bases} />
              </p>
            </details>
          )}
          <p className={s.faint}>
            {info.mark}
            {info.scale ? ` ${info.scale}` : ''}
          </p>
          {layer?.steps && (layer.countries.some((c) => c.mark) ? <TintSwatches steps={layer.steps} /> : <Steps steps={layer.steps} cells={info.kind === 'cells'} layer={info.id} />)}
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
  byCountry,
  onSelect,
  summaries,
}: {
  drawn: DrawnLayer[];
  /** The country layers that are on. */
  byCountry: MarkedCountries[];
  onSelect: (x: Selection) => void;
  summaries: Map<string, string>;
}) {
  const [all, setAll] = useState<Set<string>>(new Set());
  const cap = <T,>(id: string, xs: T[]) => (all.has(id) ? xs : xs.slice(0, LIST_FIRST));
  const more = (id: string) => setAll((a) => new Set([...a, id]));
  const sorted = (pts: ApiMapPoint[]) => [...pts].sort((a, b) => (b.severity ? SEVERITY_ORDER[b.severity] + 1 : 0) - (a.severity ? SEVERITY_ORDER[a.severity] + 1 : 0) || (b.time ?? '').localeCompare(a.time ?? ''));
  const areas = (ls: DrawnLayer[]) =>
    ls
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
      ));
  const places = (ls: DrawnLayer[]) =>
    ls
      .filter((l) => l.points.length)
      .map((l) => (
      <section key={l.info.id} aria-label={l.info.title}>
        <h3>{l.info.title}</h3>
        {l.countries.length > 0 && (
          <>
            <ul aria-label={`${l.info.title}, by country`}>
              {l.countries.map((c) => (
                <li key={c.iso2}>
                  <button type="button" className="linklike" onClick={() => onSelect({ layer: l.info.id, kind: 'country', id: c.iso2 })}>
                    {c.name}
                  </button>
                  <span className={s.listMeta}>{c.label}</span>
                </li>
              ))}
            </ul>
            <h4>Each place</h4>
          </>
        )}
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
    ));
  const countryLists = (ls: MarkedCountries[]) =>
    ls
      .filter((l) => l.countries.length)
      .map((l) => (
        <section key={l.info.id} aria-label={l.info.title}>
          <h3>{l.info.title}</h3>
          <ul>
            {cap(l.info.id, l.countries).map((c) => (
              <li key={c.iso2}>
                <button type="button" className="linklike" onClick={() => onSelect({ layer: l.info.id, kind: 'country', id: c.iso2 })}>
                  {c.name}
                </button>
                <span className={s.listMeta}>
                  {c.severity && <SeverityMark level={c.severity} />}
                  {c.label}
                </span>
              </li>
            ))}
          </ul>
          <ShowAll total={l.countries.length} open={all.has(l.info.id)} onOpen={() => more(l.info.id)} />
        </section>
      ));
  // What holds something the brief raises comes first, then the rest.
  const isRaised = (l: DrawnLayer) => l.points.some((p) => p.severity) || l.areas.some((a) => a.severity);
  const [raised, rest] = [drawn.filter(isRaised), drawn.filter((l) => !isRaised(l))];
  const countryRaised = (l: MarkedCountries) => l.countries.some((c) => c.severity);
  return (
    <div className={s.listView}>
      {countryLists(byCountry.filter(countryRaised))}
      {places(raised)}
      {areas(raised)}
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
      {countryLists(byCountry.filter((l) => !countryRaised(l)))}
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
      {areas(rest)}
      {places(rest)}
    </div>
  );
}

/** More layers drawn than this, and the map is full. */
const CROWDED_FROM = 12;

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
  const narrow = useMedia(NARROW);
  const wide = useMedia(WIDE);
  // The layers wait behind a button, so the map has the width of the page.
  const [layersOpen, setLayersOpen] = useState(false);
  const mapRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<HTMLElement>(null);
  const showMap = () => mapRef.current?.scrollIntoView({ block: 'start', behavior: glide() });
  const infos = useMemo(() => info.data?.layers ?? [], [info.data]);

  const [view, setView] = useState<'map' | 'list'>('map');
  const [pinsOn, setPinsOn] = useState(true);
  // What you follow, from Yours: drawn here, in this browser only.
  const profile = useProfile();
  const interests = useMemo(() => profile.data?.interests ?? [], [profile.data]);
  const yoursOf = useMemo(() => yoursBySubject(interests), [interests]);
  const rings = useMemo(() => yourPlaces(interests), [interests]);
  const [ringsOn, setRingsOn] = useState(true);
  const yoursHits = useMemo(() => yourPlaceHits(interests, (iso2, name) => boundsOfCountry((basemap.data as unknown as BasemapGeo) ?? null, iso2, name)), [interests, basemap.data]);
  // What is on, what is chosen and where the map looks live in the address (address.ts), so a reload or a link keeps them.
  const selParam = search.get('sel');
  const selected = useMemo(() => parseSel(selParam), [selParam]);
  const select = useCallback((x: Selection | null) => setParam('sel', x ? formatSel(x) : null, { replace: true }), []);
  // Marks at the same place as one clicked: the card offers the others while one of them is chosen.
  const [here, setHere] = useState<Here[] | null>(null);
  // A spot clicked with nothing on it: what is held near it (map audit, item 19). Not written into the address.
  const [nearAt, setNearAt] = useState<{ lat: number; lon: number } | null>(null);
  const near = useMapNear(nearAt);
  const selectOnMap = useCallback(
    (x: Selection | null, list?: Here[]) => {
      setHere(list ?? null);
      setNearAt(null);
      select(x);
    },
    [select],
  );
  // An empty spot: with a card open, the click closes it; with none, it asks what is held near.
  const onEmpty = (at: { lat: number; lon: number } | null) => {
    if (selected || nearAt || !at) {
      setNearAt(null);
      return select(null);
    }
    setNearAt(at);
  };
  const alsoHere = selected && here?.some((h) => formatSel(h.sel) === selParam) ? here.filter((h) => formatSel(h.sel) !== selParam) : [];
  // The view the address asks for, read once: from then on the map writes it.
  const [start, setStart] = useState(() => parseAt(new URLSearchParams(location.search).get('at'), K_MAX));
  // The longitude in the middle: 0°, or 150° E to keep the Pacific whole (map audit, item 22). In the address, so a link keeps it.
  const centre = search.get('centre') === 'pacific' ? 150 : 0;
  // Turning the map opens it afresh on the whole world (or, on a phone, on what is going on).
  const turn = (pacific: boolean) => {
    setStart(null);
    setParams({ centre: pacific ? 'pacific' : null, at: null }, { replace: true });
  };
  // Written quietly: nothing on the page reads it after it opens, so the page is not drawn again each time the map stops moving.
  // After going to one of your places, no view is written: a followed place is shown, never put into a link (map audit, item 9).
  const privateView = useRef(false);
  const onView = useCallback((a: At | null) => setParam('at', a && !privateView.current ? formatAt(a) : null, { replace: true, quiet: true }), []);

  // A link can ask for one layer (?on=gnss): it is switched on with the defaults. The address's list of layers, once written, takes its place.
  const onParam = search.get('on');
  const asked = infos.find((l) => l.id === onParam) ?? null;
  const askedLayers = useMemo(() => parseLayers(search.get('layers')), [search]);
  const defaults = useMemo(() => new Set(infos.filter((l) => l.defaultOn).map((l) => l.id)), [infos]);
  const layersOn = useMemo(
    () => new Set(askedLayers ? infos.filter((l) => askedLayers.includes(l.id)).map((l) => l.id) : [...defaults, ...(asked ? [asked.id] : [])]),
    [askedLayers, infos, defaults, asked],
  );
  /** Write the layers that are on into the address: nothing when they are the defaults. */
  const writeLayers = (on: Set<ApiMapLayerId>) => {
    const plain = on.size === defaults.size && [...on].every((id) => defaults.has(id));
    const ids = infos.filter((l) => on.has(l.id)).map((l) => l.id);
    setParams({ layers: plain ? null : ids.join(','), on: null }, { replace: true });
  };

  // Only the layers that are on are fetched, and the layer of what is selected, for its card.
  const results = useMapLayerData(
    infos.map((l) => l.id),
    (id) => layersOn.has(id as ApiMapLayerId) || id === selected?.layer,
    win,
  );
  const byId = useMemo(() => new Map(infos.map((l, i) => [l.id, { info: l, q: results[i]! }])), [infos, results]);

  // Two shades on one country can't both be read. A country layer shades where nothing else does; a count by country gives way to
  // the fighting's shade and to another country layer's, and has a mark on each country instead.
  const countriesOf = (l: ApiMapLayerInfo) => byId.get(l.id)?.q.data?.countries;
  const countsShade = (l: ApiMapLayerInfo) => !!countriesOf(l)?.some((c) => c.step);
  const landTaken = infos.some((l) => l.kind !== 'countries' && layersOn.has(l.id) && countsShade(l));
  const countriesOn = infos.filter((l) => l.kind === 'countries' && layersOn.has(l.id));
  const countryInfo = countriesOn.find((l) => countriesOf(l)?.length !== 0 && !(landTaken && countsShade(l))) ?? null;
  const markedInfos = countriesOn.filter((l) => l !== countryInfo);
  const countryData = countryInfo ? byId.get(countryInfo.id)?.q.data : undefined;
  const countries = countryData?.state === 'shown' ? countryData.countries : [];
  const markedKey = markedInfos.map((l) => `${l.id}:${byId.get(l.id)?.q.dataUpdatedAt ?? 0}`).join('|');
  const marked = useMemo<MarkedCountries[]>(
    () => markedInfos.flatMap((l) => (byId.get(l.id)?.q.data?.countries.length ? [{ info: l, countries: byId.get(l.id)!.q.data!.countries }] : [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [markedKey, infos],
  );
  // The layers drawn, built again only when one is turned on or off or new data comes: the map then keeps its marks as they are
  // when the page changes for anything else (the view written into the address, a card opened).
  const drawnKey = infos
    .filter((l) => l.kind !== 'countries' && layersOn.has(l.id))
    .map((l) => `${l.id}:${byId.get(l.id)?.q.dataUpdatedAt ?? 0}`)
    .join('|');
  const drawn = useMemo<DrawnLayer[]>(
    () =>
      infos
        .filter((l) => l.kind !== 'countries' && layersOn.has(l.id))
        .map((l) => {
          const d = byId.get(l.id)?.q.data;
          return { info: l, points: d?.points ?? [], areas: d?.areas ?? [], cells: d?.cells ?? [], countries: d?.countries ?? [], coverage: d?.coverage ?? null, coverageLabel: d?.coverageLabel ?? null, image: d?.image ?? null };
        })
        .filter((l) => l.points.length || l.areas.length || l.cells.length || l.coverage || l.image),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drawnKey, infos],
  );
  const pictured = drawn.find((l) => l.image) ?? null;
  // The layer whose counts shade whole countries, if one does.
  const tinted = [...tintsOf(drawn, countries).values()][0]?.layer;
  /** Where this layer has data is not drawn while the land is shaded, unless it is only a stretch of sea or a circle. */
  const untinted = (l: DrawnLayer) => !!tinted && spansTheWorld(l.coverage);
  const tintSteps = (tinted && byId.get(tinted.id)?.q.data?.steps) || [];
  // Clouds are drawn fainter where they would hide a country's shade.
  const landShaded = !!tinted || countries.length > 0;
  // With most layers on there is no room for the scans' names and times on the map: they are in the key.
  const crowded = drawn.length > CROWDED_FROM;
  const cloud = useCloudGrid(pictured?.image ?? null);

  // What the brief raises, numbered in its order: drawn over everything, whichever layers are on.
  const raised = useMemo(() => overview.data?.raised ?? [], [overview.data]);
  const pins = useMemo<Pin[]>(
    () => (pinsOn ? raised.map((r) => ({ n: r.n, severity: r.severity, kind: r.kind, label: labelOf(r), lat: r.lat, lon: r.lon, iso2: r.iso2, what: r.what, more: [yoursOf.get(r.subjectId), moreOf(r)].filter(Boolean).join(' · '), selection: selectionOf(r), isNew: r.isNew })) : []),
    [raised, pinsOn, yoursOf],
  );
  // The busiest activity of the layers that are on: labelled on the map where there is room, and listed under it.
  const busiest = useMemo(() => busiestShown(overview.data?.busiest ?? [], (id) => layersOn.has(id)), [overview.data, layersOn]);
  // On the map the other countries shaded for their count follow, where there is room.
  const busyLabels = useMemo<BusyLabel[]>(() => {
    const first = busiest.map((b) => ({ id: b.id, name: b.name, says: b.says, symbol: b.symbol, amount: b.amount, lat: b.lat, lon: b.lon, bounds: b.bounds, selection: busySelection(b) }));
    const named = new Set(first.map((b) => formatSel(b.selection)));
    const rest = drawn.flatMap((l) =>
      l.countries.flatMap((c) => {
        const selection: Selection = { layer: l.info.id, kind: 'country', id: c.iso2 };
        return c.mark && c.step && !named.has(formatSel(selection)) ? [{ id: formatSel(selection), name: c.name, says: c.mark.says, symbol: c.mark.symbol, amount: c.label, lat: c.mark.lat, lon: c.mark.lon, bounds: c.mark.bounds, selection }] : [];
      }),
    );
    return [...first, ...rest];
  }, [busiest, drawn]);
  const goToPlace = (h: PlaceHit) => {
    privateView.current = !!h.yours;
    if (h.yours) setParam('at', null, { replace: true, quiet: true });
    setGoTo({ name: h.kind.startsWith('Town in ') ? `${h.name}, ${h.kind.slice(8)}` : h.name, bounds: h.bounds, point: h.point, nonce: ask(), kMax: 16 });
  };
  const pickBusy = (b: ApiMapBusy) => {
    privateView.current = false;
    setView('map');
    setGoTo({ name: `${b.place}, ${b.amount}`, bounds: b.bounds, point: null, nonce: ask() });
    select(busySelection(b));
    if (narrow) showMap();
  };
  // Picked from the list: the map moves to it, with its surroundings, and on a phone comes back into view with the card under it.
  // It is framed once its layer has come (below): a finding with all its pieces.
  // Chosen from what is held near a spot: its layer is turned on, the window widened if it is older, and it is shown.
  const pickNear = (i: ApiMapNearItem) => {
    const l = infos.find((x) => x.id === i.layer);
    if (l && !layersOn.has(l.id)) writeLayers(new Set([...layersOn, l.id]));
    const from = overview.data?.window.from;
    if (i.time && from && i.time < from) setParam('window', 'all', { replace: true });
    setNearAt(null);
    setHere(null);
    select({ layer: i.layer, kind: i.kind, id: i.id });
  };
  const pickRaised = (r: ApiMapRaised) => {
    privateView.current = false;
    const sel = selectionOf(r);
    // Where the brief places it, should its layer not hold it in this time window.
    const near = r.lat !== null && r.lon !== null ? around(r.lat, r.lon, 4) : r.iso2 ? boundsOfCountry((basemap.data as unknown as BasemapGeo) ?? null, r.iso2, '') : null;
    setToFrame({ key: formatSel(sel), near });
    setFramedSel(null);
    select(sel);
    if (narrow) showMap();
  };

  // What is chosen, as its layer gives it: a finding brings its pieces, each where its source places it.
  const selLayer = selected ? byId.get(selected.layer as ApiMapLayerId) : undefined;
  const selData = selLayer?.q.data;
  const selPoint = selected?.kind === 'point' ? selData?.points.find((x) => x.id === selected.id) : undefined;
  // Drawn only when a piece besides the one it started from has a place: a list names no place.
  const evidence = selPoint?.evidence?.some((e) => e.role === 'support') ? { lat: selPoint.lat, lon: selPoint.lon, pieces: selPoint.evidence } : null;
  // The map moves to what is chosen: a finding to fit all its pieces, however far apart, wherever it was chosen;
  // anything else when it was picked from a list or a link asked for it. A view from the address is kept: what was chosen with it is not framed again.
  const selKey = selected ? formatSel(selected) : null;
  const [framedSel, setFramedSel] = useState<string | null>(start ? selParam : null);
  const [toFrame, setToFrame] = useState<{ key: string; near: [number, number, number, number] | null } | null>(start || !selParam ? null : { key: selParam, near: null });
  if (selKey && selKey !== framedSel && selData) {
    const linked = toFrame?.key === selKey ? toFrame : null;
    const area = selected!.kind === 'area' ? selData.areas.find((x) => x.id === selected!.id) : undefined;
    const own = selPoint
      ? evidence
        ? evidenceBounds(evidence, evidence.pieces)
        : linked
          ? around(selPoint.lat, selPoint.lon, 4)
          : null
      : !linked
        ? null
        : selected!.kind === 'country'
          ? boundsOfCountry((basemap.data as unknown as BasemapGeo) ?? null, selected!.id, '')
          : area
            ? geometryBounds(area.geometry)
            : null;
    const b = own ?? linked?.near ?? null;
    if (b || selected!.kind !== 'country' || basemap.data) {
      setFramedSel(selKey);
      if (linked) setToFrame(null);
      if (b) setGoTo({ name: '', bounds: b, point: null, nonce: ask(), kMax: evidence ? K_MAX : 6 });
    }
  }

  // Links from other screens: an item the brief raises (?item=), or a country (?country=). Each is followed once, then left out of the address.
  const itemParam = search.get('item');
  const countryParam = search.get('country');
  const [itemAway, setItemAway] = useState<string | null>(null);
  const [itemSeen, setItemSeen] = useState<string | null>(null);
  const itemFound = itemParam && overview.data ? (overview.data.raised.find((x) => x.subjectId === itemParam) ?? null) : null;
  if (itemParam !== itemSeen && (!itemParam || (overview.data && info.data))) {
    setItemSeen(itemParam);
    if (itemFound) {
      setToFrame({ key: formatSel(selectionOf(itemFound)), near: itemFound.lat !== null && itemFound.lon !== null ? around(itemFound.lat, itemFound.lon, 4) : null });
      setFramedSel(null);
      setItemAway(null);
    } else if (itemParam) setItemAway(overview.data?.offMap.find((x) => x.subjectId === itemParam)?.headline ?? 'The item you followed');
  }
  // Then the address names what is chosen, as if it had been picked, and no longer the item.
  useEffect(() => {
    if (!itemParam || itemSeen !== itemParam) return;
    setParams(itemFound ? { item: null, sel: formatSel(selectionOf(itemFound)) } : { item: null }, { replace: true });
    if (itemFound && matchMedia(NARROW).matches) mapRef.current?.scrollIntoView({ block: 'start', behavior: glide() });
  }, [itemParam, itemSeen, itemFound]);
  const [countrySeen, setCountrySeen] = useState<string | null>(null);
  if (countryParam !== countrySeen && (!countryParam || basemap.data)) {
    setCountrySeen(countryParam);
    const b = countryParam ? boundsOfCountry(basemap.data as unknown as BasemapGeo, countryParam.toUpperCase(), '') : null;
    if (b) setGoTo({ name: '', bounds: b, point: null, nonce: ask(), kMax: 8 });
  }
  useEffect(() => {
    if (countryParam && countrySeen === countryParam) setParams({ country: null }, { replace: true });
  }, [countryParam, countrySeen]);
  // What a phone's map opens on: the pins and the busiest groups.
  // Only once both the brief's items and the list of layers have come: until then the busiest are not known, and the map would open on the pins alone.
  const settled = !!overview.data && !!info.data;
  const home = useMemo(() => (narrow && settled ? homeOf(pins, busiest) : null), [narrow, settled, pins, busiest]);
  // The sets, and the one the layers on make up, if any.
  const known = useMemo(() => new Set(infos.map((l) => l.id)), [infos]);
  const currentSet = infos.length ? matchingSet(layersOn, known, defaults) : null;
  const chooseSet = (x: LayerSet) => {
    const next = setLayers(x, known, defaults);
    writeLayers(next);
    if (selected && !next.has(selected.layer as ApiMapLayerId)) select(null);
  };
  const openLayers = () => {
    if (layersOpen && !narrow) return setLayersOpen(false);
    setLayersOpen(true);
    if (!wide) requestAnimationFrame(() => layersRef.current?.scrollIntoView({ block: 'start', behavior: glide() }));
  };
  // A pin stands for its mark: the mark is not drawn again under it.
  const hidden = useMemo(() => new Set(pins.filter((p) => p.selection.kind !== 'country').map((p) => `${p.selection.layer}:${p.selection.id}`)), [pins]);
  // Layers that are on but hold nothing on this computer: said under the map, not only in their rows.
  const notHeld = infos.filter((l) => layersOn.has(l.id) && byId.get(l.id)?.q.data?.state === 'not-held');
  const failed = infos.filter((l) => layersOn.has(l.id) && (byId.get(l.id)?.q.data?.state === 'failed' || byId.get(l.id)?.q.error));
  // Layers on that hold data, but none in the window: said under the map, so a quiet map is not read as a calm world.
  const outOfWindow = infos.flatMap((l) => {
    const d = byId.get(l.id)?.q.data;
    return layersOn.has(l.id) && d?.state === 'empty' && d.window?.older ? [{ info: l, newest: d.window.newest }] : [];
  });

  const toggle = (l: ApiMapLayerInfo, on: boolean) => {
    const next = new Set(layersOn);
    if (on) next.add(l.id);
    else next.delete(l.id);
    writeLayers(next);
    if (!on && selected?.layer === l.id) select(null);
  };

  // What is drawn under the pins: a pinned mark is counted as its pin.
  const markCount = drawn.reduce((n, l) => n + l.points.filter((x) => !hidden.has(`${l.info.id}:${x.id}`)).length, 0);
  const areaCount = drawn.reduce((n, l) => n + l.areas.filter((x) => !hidden.has(`${l.info.id}:${x.id}`)).length, 0);
  const cellCount = drawn.reduce((n, l) => n + l.cells.length, 0);
  // Every picture among the marks drawn, for the full key.
  const symbols = [...new Set(drawn.flatMap((l) => [...l.points.flatMap((x) => (x.symbol === null ? [] : [x.symbol ?? l.info.symbol])), ...l.areas.map((a) => a.symbol ?? l.info.symbol), ...(l.cells.length ? [l.info.symbol] : [])]))];
  const cellLayers = drawn.filter((l) => l.cells.length || l.coverage);
  const counted = [
    `${markCount.toLocaleString('en-GB')} ${markCount === 1 ? 'mark' : 'marks'}`,
    areaCount ? `${areaCount.toLocaleString('en-GB')} ${areaCount === 1 ? 'area' : 'areas'}` : null,
    cellCount ? `${cellCount.toLocaleString('en-GB')} shaded ${cellCount === 1 ? 'cell' : 'cells'}` : null,
  ].filter((x): x is string => !!x);
  const headline = overview.error ? 'Map' : headlineOf(overview.data);
  // Layers drawn from a day older than the window: their date is said on the map itself.
  const dated = drawn.flatMap((l) => {
    const w = byId.get(l.info.id)?.q.data?.window;
    return w?.dated && w.newest ? [{ title: l.info.plain, day: `${l.info.id === 'violence' ? 'to ' : ''}${formatUtcDay(w.newest).replace(/ UTC$/, '')}` }] : [];
  });
  if (pictured?.image && crowded) {
    const { oldDay } = scanSpan(pictured.image, zone);
    if (oldDay) dated.push({ title: 'Clouds', day: oldDay });
  }
  const datedDays = [...new Set(dated.map((x) => x.day))].map((day) => `${dated.filter((x) => x.day === day).map((x, n) => (n ? lowerFirst(x.title) : x.title)).join(', ')}: ${day}`);
  const datedNote = dated.length ? `Newest held · ${datedDays.join(' · ')}` : null;
  // Said aloud when something is chosen, by click, tap, keyboard or link: where its card is.
  const chosenTitle = !selected || !selData ? null : selected.kind === 'point' ? selData.points.find((x) => x.id === selected.id)?.label : selected.kind === 'area' ? selData.areas.find((x) => x.id === selected.id)?.label : selected.kind === 'cell' ? selData.cells.find((x) => x.id === selected.id)?.label : selData.countries.find((x) => x.iso2 === selected.id)?.name;
  const card = (where: 'side' | 'under' | 'list') =>
    selected && selLayer && selData ? (
      chosenTitle || win === 'all' ? (
        <SelectedCard key={`${selected.layer}:${selected.id}`} layer={selData} info={selLayer.info} selection={selected} onClose={() => select(null)} where={where} alsoHere={alsoHere} onPick={select} />
      ) : (
        <NotDrawnCard key={selKey} title={selLayer.info.title} within={WINDOWS.find((w) => w.id === win)?.label} onClose={() => select(null)} where={where} />
      )
    ) : nearAt && !selected ? (
      <NearCard key={`${nearAt.lat},${nearAt.lon}`} at={nearAt} data={near.data} error={near.error} onClose={() => setNearAt(null)} onPick={pickNear} where={where} />
    ) : null;
  const viewToggle = (
    <div className={`${s.toggle} ${s.viewToggle}`} role="group" aria-label="View">
      <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')}>
        Map
      </button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
        List
      </button>
    </div>
  );
  const windowToggle = (
    <div className={`${s.toggle} ${s.windowToggle}`} role="group" aria-label="Time window">
      {WINDOWS.map((w) => (
        <button key={w.id} type="button" aria-pressed={win === w.id} onClick={() => setParam('window', w.id === '7d' ? null : w.id, { replace: true })}>
          {w.label}
        </button>
      ))}
    </div>
  );
  const loadingCount = results.filter((r) => r.isPending && r.fetchStatus !== 'idle').length;
  const loadingAny = info.isPending || loadingCount > 0;
  // While layers are still coming the map says so: a place still blank is not yet a quiet one.
  const mapNote = loadingCount ? `Loading ${loadingCount} more ${loadingCount === 1 ? 'layer' : 'layers'}…` : datedNote;

  return (
    <div className={s.page} data-wide-page="">
      <header className={s.head}>
        <div className={s.headTop}>
          <p className={p.kicker}>{windowLine(overview.data?.window, zone)}</p>
          {!narrow && (
            <div className={s.headTools}>
              {viewToggle}
              {windowToggle}
            </div>
          )}
        </div>
        <h1 className={`${p.lead} ${s.lead}`}>{headline}</h1>
        {overview.error && (
          <p className={s.failed} role="alert">
            What the brief raises could not load: {overview.error.message}. The layers are still drawn.
          </p>
        )}
      </header>

      <div className={`${s.layout} ${layersOpen && !narrow ? s.layoutOpen : ''}`}>
        <div className={s.stage}>
          <div className={s.below}>
            {narrow ? (
              <>
                {viewToggle}
                {windowToggle}
              </>
            ) : (
              infos.length > 0 && <LayerSets sets={LAYER_SETS} current={currentSet} onChoose={chooseSet} words={false} />
            )}
            <div className={s.tools}>
              {view === 'map' && (
                <GoToPlace
                  names={names.data ?? null}
                  towns={towns.data ?? null}
                  basemap={(basemap.data as unknown as BasemapGeo) ?? null}
                  onGo={goToPlace}
                  onWantTowns={() => setTownsWanted(true)}
                  current={goTo?.name || null}
                  onClear={() => {
                    privateView.current = false;
                    setGoTo({ name: '', bounds: [-180, -90, 180, 90], point: null, nonce: ask() });
                  }}
                  yours={yoursHits}
                />
              )}
              {!narrow && (
                <button type="button" className={s.layersToggle} aria-expanded={layersOpen} aria-controls="map-layers" onClick={openLayers}>
                  <Layers size={16} aria-hidden /> Layers · {layersOn.size} on
                </button>
              )}
            </div>
          </div>
          {view === 'list' && <p className={s.faint}>The marks shown on the map, as text: raised first, then newest.</p>}
          {itemAway && (
            <p className={s.itemAway} role="status">
              {itemAway}: not on the map, as its source gives no place to put it. <Link to="/">On the Brief</Link>
            </p>
          )}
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
                key={centre}
                centre={centre}
                basemap={(basemap.data as unknown as BasemapGeo) ?? null}
                disputed={disputed.data ?? null}
                layers={drawn}
                countryLayer={countryInfo}
                countries={countries}
                steps={countryData?.steps?.length ?? 5}
                marked={marked}
                selected={selected}
                onSelect={selectOnMap}
                picture={pictured?.image && cloud.grid ? { image: pictured.image, grid: cloud.grid, faint: landShaded, labelled: !crowded } : null}
                pins={pins}
                hidden={hidden}
                names={names.data ?? null}
                towns={towns.data ?? null}
                busiest={busyLabels}
                goTo={goTo}
                onZoom={onZoom}
                tall={narrow}
                home={home}
                evidence={evidence}
                yourPlaces={ringsOn ? rings : []}
                onEmpty={onEmpty}
                near={nearAt && !selected ? { ...nearAt, km: near.data?.km ?? 100 } : null}
                start={start}
                onView={onView}
                aside={wide ? card('side') : null}
                asideKey={selKey ?? (nearAt ? `${nearAt.lat},${nearAt.lon}` : null)}
                note={mapNote}
                corner={
                  narrow ? (
                    <button type="button" aria-expanded={layersOpen} aria-controls="map-layers" onClick={openLayers}>
                      Layers · {layersOn.size} on
                    </button>
                  ) : null
                }
              />
              {!wide && card('under')}
            </div>
          ) : (
            <>
              {card('list')}
              <ListView drawn={drawn} byCountry={[...(countryInfo ? [{ info: countryInfo, countries }] : []), ...marked]} onSelect={select} summaries={new Map(infos.map((l) => [l.id, byId.get(l.id)?.q.data?.summary ?? '']))} />
            </>
          )}
          <p className="visually-hidden" role="status">
            {chosenTitle ? `Chosen: ${chosenTitle}. Its card is ${view === 'list' ? 'above the list' : wide ? 'over the map’s side' : 'under the map'}.` : nearAt && !selected ? `What is held near ${positionWords(nearAt.lat, nearAt.lon)}: its card is ${wide ? 'over the map’s side' : 'under the map'}.` : ''}
          </p>
          {view === 'map' && narrow && mapNote && <p className={s.faint}>{loadingCount ? mapNote : `${mapNote}.`}</p>}
          {view === 'map' && (
            <div className={s.key} role="group" aria-label="Key">
              <span className={s.legendItem}>Raised by the brief:</span>
              <SeverityMark level="elevated" />
              <SeverityMark level="high" />
              <SeverityMark level="severe" />
              {(drawn.length > 0 || pictured?.image) && <span className={s.keyRest}>Not raised:</span>}
              {pictured?.image && (
                <span className={s.legendItem}>
                  <i className={s.swatchCloud} style={{ backgroundImage: cloudSwatch(theme === 'dark', landShaded) }} aria-hidden /> {pictured.info.title}, {crowded ? `scanned ${scanSpan(pictured.image, zone).words}, ` : ''}colder is stronger (stippled: no satellite held sees)
                </span>
              )}
              {cellLayers
                .filter((l) => l.cells.length)
                .map((l) => (
                  <span key={l.info.id} className={s.legendItem}>
                    <LayerIcon info={l.info} /> {l.info.plain}
                    {blankWords(l.coverageLabel, untinted(l))}
                  </span>
                ))}
              {drawn
                .filter((l) => (l.points.length || l.areas.length) && l.info.id !== 'findings')
                .map((l) => (
                  <span key={l.info.id} className={s.legendItem}>
                    {drawnAs(l).map((x) => (x ? <SymbolIcon key={x} symbol={x} /> : <LayerIcon key="layer" info={l.info} />))} {l.info.plain}
                    {l.points.length > 0 && l.points.every((p) => p.minor) && ' (dots until you zoom in)'}
                    {!l.cells.length && blankWords(l.coverageLabel, untinted(l))}
                    {tinted?.id === l.info.id && <TintSwatches steps={tintSteps} />}
                  </span>
                ))}
              {countryInfo && countries.some((c) => !c.severity) && (
                <span className={s.legendItem}>
                  <LayerIcon info={countryInfo} /> {countryInfo.plain}, by country
                </span>
              )}
              {marked.map((l) => (
                <span key={l.info.id} className={s.legendItem}>
                  <SymbolIcon symbol={l.info.symbol} placed="country" /> {l.info.plain}, one mark for a country (more as you zoom in)
                </span>
              ))}
              <button type="button" className={`${s.linkButton} ${s.keyEnd}`} onClick={() => turn(!centre)}>
                {centre ? 'Centre on Europe and Africa' : 'Centre on the Pacific'}
              </button>
            </div>
          )}
          {view === 'map' && <RaisedList yoursOf={yoursOf} overview={overview.data} notHeld={notHeld} outOfWindow={outOfWindow} failed={failed} busiest={busiest} onRaised={pickRaised} onBusy={pickBusy} compact={narrow} />}
          <details className={s.fullKey}>
            <summary>What the marks mean, and how to use the map</summary>
            <div className={s.legend}>
            <p>
              Zoom with the buttons, a pinch, or the scroll wheel with Ctrl held (or after a click on the map), and drag to move. Hover or tap a mark for what it is, or an empty spot for what is held near it; with the keyboard, arrows move the map and Tab steps through what is raised.
            </p>
            <p>{centre ? 'Centred on the Pacific, at 150° E: the map’s edge runs down the Atlantic, at 30° W.' : 'Centred on 0°: the map’s edge runs down the Pacific, at 180°.'}</p>
            <div className={s.legendRow}>
              <span className={s.legendItem}>
                <PinBadge kind="quake" severity="elevated" /> Raised by the brief, over everything else. The icon says what it is; its colour is the brief’s level:
              </span>
              <SeverityMark level="elevated" />
              <SeverityMark level="high" />
              <SeverityMark level="severe" />
              <label className={s.legendItem}>
                <input type="checkbox" checked={pinsOn} onChange={(e) => setPinsOn(e.target.checked)} /> Show them
              </label>
            </div>
            {raised.some((r) => r.isNew) && (
              <div className={s.legendRow}>
                <span className={s.legendItem}>
                  <PinBadge kind="quake" severity="elevated" isNew /> Ringed: new since yesterday, first seen in the last 24 hours. A stored sample is never new.
                </span>
              </div>
            )}
            {rings.length > 0 && (
              <div className={s.legendRow}>
                <span className={s.legendItem}>
                  <i className={s.swatchYours} aria-hidden /> Your places ({rings.length}), from Yours: a dashed ring each, drawn in this browser only.
                </span>
                <label className={s.legendItem}>
                  <input type="checkbox" checked={ringsOn} onChange={(e) => setRingsOn(e.target.checked)} /> Show them
                </label>
              </div>
            )}
            {!loadingAny && drawn.length > 0 && (
              <div className={s.legendRow}>
                <span>
                  {pins.length ? 'Under them, not raised: ' : 'Drawn: '}{counted.length > 1 ? `${counted.slice(0, -1).join(', ')} and ${counted.at(-1)}` : counted[0]} from {drawn.length} {drawn.length === 1 ? 'layer' : 'layers'}
                  {countryInfo && countries.length ? `, with ${countryInfo.title.toLowerCase()} shading ${countries.length} countries` : ''}{marked.map((l) => `, and ${lowerFirst(l.info.title)} marked in ${l.countries.length}`).join('')}.
                </span>
                {drawn
                  .filter((l) => l.points.length || l.areas.length)
                  .map((l) => (
                    <span key={l.info.id} className={s.legendItem}>
                      <LayerIcon info={l.info} /> {l.info.title} ({(l.points.length || l.areas.length).toLocaleString('en-GB')})
                    </span>
                  ))}
              </div>
            )}
            {symbols.length > 0 && (
              <div className={s.legendRow}>
                <span>Each picture is what the source says it is:</span>
                {symbols.map((x) => (
                  <span key={x} className={s.legendItem}>
                    <SymbolIcon symbol={x} /> {SYMBOL_WORDS[x]}
                  </span>
                ))}
                <span>A dot is one too, too small a matter for this view or with no room for its picture: zoom in. Ships and aircraft on the move point the way they are going; an earthquake’s rings are wider the stronger it is. “GPS” stands for every satellite navigation system (GNSS).</span>
              </div>
            )}
            {pictured?.image && (
              <div className={s.legendRow}>
                <span>{pictured.info.title}:</span>
                <span className={s.legendItem}>
                  <i className={s.swatchCloud} style={{ backgroundImage: cloudSwatch(theme === 'dark', landShaded) }} aria-hidden /> Colder is stronger: none at {CLOUD_CLEAR_K} K ({CLOUD_CLEAR_K - 273} °C), full at {CLOUD_FULL_K} K (−{273 - CLOUD_FULL_K} °C)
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
                  {tinted && untinted(l) && <span>Not measured everywhere, so a blank place may only have no data. Turn {tinted.plain.toLowerCase()} off to see where there is data.</span>}
                  {!untinted(l) && l.coverage && l.coverageLabel && (
                    <span className={s.legendItem}>
                      <i className={s.swatchCoverage} aria-hidden /> {l.coverageLabel}
                    </span>
                  )}
                </div>
              );
            })}
            <div className={s.legendRow}>
              <span className={s.legendItem}>
                <SymbolIcon symbol="fighting" /> Filled: placed at a point
              </span>
              {tinted && <span className={s.legendItem}>With a country’s name and a count: one mark for all its organised violence, attacks on civilians too, at one of its deadliest places</span>}
              <span className={s.legendItem}>
                <SymbolIcon symbol="fighting" placed="area" /> Hollow: stands for a wider area
              </span>
              <span className={s.legendItem}>
                <SymbolIcon symbol="fighting" placed="country" /> Dashed: country only, at its middle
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
          </details>
        </div>

        {(narrow || layersOpen) && (
        <div className={s.side}>
        <aside className={s.layersBox} aria-label="Layers" id="map-layers" ref={layersRef}>
          <div className={s.sideHead}>
            <h2 className={p.sectionTitle}>Layers</h2>
            {layersOpen && (
              <button
                type="button"
                className="linklike"
                onClick={() => {
                  setLayersOpen(false);
                  if (!wide) showMap();
                }}
              >
                {wide ? 'Close' : 'Back to the map'}
              </button>
            )}
          </div>
          {info.error && (
            <p className={s.failed} role="alert">
              The list of layers could not load: {info.error.message}.
            </p>
          )}
          {infos.length > 0 && (narrow ? <LayerSets sets={LAYER_SETS} current={currentSet} onChoose={chooseSet} /> : <SetWords current={currentSet} />)}
          {narrow && !layersOpen ? (
            <p className={s.layersShut}>
              <span>
                {layersOn.size === infos.length ? `All ${infos.length} layers are on.` : `${layersOn.size} of ${infos.length} on: ${infos.filter((l) => layersOn.has(l.id)).map((l) => l.title).join(', ')}.`}
              </span>
              <button type="button" className={s.layersButton} aria-expanded={false} aria-controls="map-layers" onClick={() => setLayersOpen(true)}>
                Choose layers
              </button>
            </p>
          ) : (
          <>
          <h3 className={s.allLayers}>All layers</h3>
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
                  on={layersOn.has(l.id)}
                  onToggle={(on) => toggle(l, on)}
                />
              );
            })}
          </ul>
          </>
          )}
          <p className={s.faint}>
            Command-and-control servers shade the countries only when nothing else does; otherwise each country with some has a mark. <Link to="/methods">Methods</Link> explains every rule the brief uses.
          </p>
        </aside>
        </div>
        )}
      </div>
    </div>
  );
}
