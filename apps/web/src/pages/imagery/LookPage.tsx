/**
 * A place up close, from Sentinel-2: the passes before and after a time
 * side by side (stacked on a phone), at 10 to 40 m a pixel. The place is
 * marked; the pointer reads latitude and longitude on every picture at
 * once; the passes read are listed with what ESA's classification says of
 * each; and the page says what the pictures cannot tell.
 *
 * Opened with ?replay=<id>, it shows a look stored with a replay, as
 * captured. Opened with a place, it asks the archive only when the person
 * presses Look, never while local-only is on, and says what is learnt.
 */
import type { ApiLook, ApiLookKm, ApiLookPick, ApiLookScene, ApiLookView, ApiLooks } from '@tesserae/core';
import { fromUtm, utmOfEpsg } from '@tesserae/core';
import { AlertTriangle, Cloud, EyeOff, Sun } from 'lucide-react';
import { useMemo, useState, type FormEvent, type PointerEvent, type ReactNode } from 'react';
import { ApiError, useLiveLook, useLocalOnly, useLookView, useLooks, useStoredLook, type LookAsk } from '../../api';
import { ModeBadge } from '../../components/ModeBadge';
import { TimeText } from '../../components/TimeText';
import { usePrefs } from '../../prefs';
import { Link, navigate, useLocation } from '../../router';
import { formatDate } from '../../time';
import p from '../Page.module.css';
import { place, placeFine } from './place';
import { StoredLooks } from './StoredLooks';
import s from './Look.module.css';

const ROLE_LABEL: Record<ApiLookPick['role'] | 'chosen', string> = {
  before: 'Before',
  after: 'First pass after',
  'clear-after': 'First clear pass after',
  newest: 'Newest clear pass',
  earlier: 'The clear pass before it',
  chosen: 'A pass you chose',
};

const pct = (x: number) => {
  const v = x * 100;
  return `${v > 0 && v < 0.1 ? '<0.1' : v > 99.9 && v < 100 ? '>99.9' : v.toFixed(v < 10 && v !== 0 ? 1 : 0)}%`;
};
const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 1 : 0)} MB`;
const sat = (satellite: string) => satellite.replace('Sentinel-', 'S');

/** What the classification says of a pass over the view, in a few words. */
function sceneWords(x: ApiLookScene): { icon: typeof Sun; text: string } {
  if (x.data === 0) return { icon: EyeOff, text: 'missed the view' };
  if (x.data < 0.98) return { icon: EyeOff, text: `saw ${pct(x.data)} of the view` };
  if (x.clear) return { icon: Sun, text: 'clear' };
  return { icon: Cloud, text: `${pct(x.obscured)} cloud or shadow` };
}

/** A position on a picture's UTM grid, shared by every picture on the same grid. */
interface Pointer {
  epsg: number;
  e: number;
  n: number;
}

const groundOf = (v: ApiLookView, px: number, py: number) => ({ e: v.originX + px * v.pixelM, n: v.originY - py * v.pixelM });
const pixelOf = (v: ApiLookView, e: number, n: number) => ({ x: (e - v.originX) / v.pixelM, y: (v.originY - n) / v.pixelM });

/** A round length near a fifth of the view, for the scale bar. */
const barMetres = (km: ApiLookKm) => (km === 5 ? 1000 : km === 10 ? 2000 : 4000);

function Picture({
  role,
  pick,
  scene,
  at,
  bright,
  pointer,
  onPointer,
}: {
  role: ApiLookPick['role'] | 'chosen';
  pick: { clear: boolean; view: ApiLookView | null };
  scene: ApiLookScene;
  at: string | null;
  bright: boolean;
  pointer: Pointer | null;
  onPointer: (x: Pointer | null) => void;
}) {
  const v = pick.view;
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!v) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * v.size;
    const py = ((e.clientY - r.top) / r.height) * v.size;
    onPointer({ epsg: v.epsg, ...groundOf(v, px, py) });
  };
  const cross = v && pointer && pointer.epsg === v.epsg ? pixelOf(v, pointer.e, pointer.n) : null;
  const inside = cross && cross.x >= 0 && cross.y >= 0 && cross.x <= v!.size && cross.y <= v!.size;
  const bar = v ? barMetres(v.km) : 0;
  const days = at ? Math.round((Date.parse(scene.time) - Date.parse(at)) / 86_400_000) : null;
  return (
    <figure className={s.figure} aria-label={`${ROLE_LABEL[role]}: ${scene.id}`}>
      <figcaption className={s.figHead}>
        <span className={s.role}>{ROLE_LABEL[role]}</span>
        <span className={s.when}>
          <TimeText iso={scene.time} />
          {days !== null && days !== 0 && (
            <span className={s.faint}>
              {' '}
              · {Math.abs(days)} {Math.abs(days) === 1 ? 'day' : 'days'} {days < 0 ? 'before' : 'after'}
            </span>
          )}
        </span>
        <span className={s.faint}>
          {scene.satellite} · tile {scene.tile}
        </span>
      </figcaption>
      {v ? (
        <div className={s.frame} onPointerMove={move} onPointerDown={move} onPointerLeave={(e) => e.pointerType === 'mouse' && onPointer(null)}>
          <img src={v.url} alt={`Sentinel-2 true colour, ${v.km} km across, ${formatDate(scene.time, 'utc')}`} className={bright ? s.bright : undefined} width={v.size} height={v.size} draggable={false} />
          <svg className={s.over} viewBox={`0 0 ${v.size} ${v.size}`} preserveAspectRatio="none" aria-hidden>
            <circle cx={v.placePx.x} cy={v.placePx.y} r={v.size / 28} className={s.placeHalo} />
            <circle cx={v.placePx.x} cy={v.placePx.y} r={v.size / 28} className={s.place} />
            {inside && (
              <g className={s.cross}>
                <line x1={cross.x} x2={cross.x} y1={0} y2={v.size} />
                <line y1={cross.y} y2={cross.y} x1={0} x2={v.size} />
              </g>
            )}
          </svg>
          <span className={s.north} style={{ transform: `rotate(${-v.convergence}deg)` }} aria-hidden>
            <svg viewBox="0 0 20 28" width="16" height="22">
              <path d="M10 1 L17 25 L10 19 L3 25 Z" />
            </svg>
            N
          </span>
          <span className={s.bar} style={{ width: `${(bar / (v.size * v.pixelM)) * 100}%` }} aria-hidden>
            <span>{bar / 1000} km</span>
          </span>
        </div>
      ) : (
        <div className={s.noPicture}>
          <p>The picture of this pass could not be made. The notes below say why.</p>
        </div>
      )}
      {!scene.clear && (
        <p className={s.caution}>
          <AlertTriangle size={15} aria-hidden />
          <span>
            {scene.data < 0.98
              ? `This pass saw ${pct(scene.data)} of the view; the rest is hatched.`
              : `ESA’s classification calls ${pct(scene.obscured)} of the view cloud or shadow. It often calls smoke, dust and haze cloud: look at the picture.`}
          </span>
        </p>
      )}
      <p className={s.figFoot}>
        {scene.clear && (
          <span className={s.status}>
            <Sun size={14} aria-hidden /> Clear by ESA’s classification
          </span>
        )}
        {v && v.noData > 0 && <span>No data over {pct(v.noData)} of it (hatched)</span>}
        {v && <span className={s.faint}>Made from {mb(v.bytesRead)} of the archive’s file</span>}
      </p>
    </figure>
  );
}

function PointerLine({ pointer, look }: { pointer: Pointer | null; look: ApiLook }) {
  const v = look.picks.find((x) => x.view)?.view ?? null;
  if (!v) return null;
  if (!pointer)
    return (
      <p className={s.pointer} aria-live="polite">
        <span className={s.faint}>Point at a picture, or tap it, to read the place there on every picture at once. The ring marks {place(look.place.lat, look.place.lon)}.</span>
      </p>
    );
  const zone = utmOfEpsg(pointer.epsg);
  if (!zone) return null;
  const ll = fromUtm({ ...zone, easting: pointer.e, northing: pointer.n });
  const pe = v.originX + v.placePx.x * v.pixelM;
  const pn = v.originY - v.placePx.y * v.pixelM;
  const d = Math.hypot(pointer.e - pe, pointer.n - pn);
  return (
    <p className={`${s.pointer} ${s.active}`} aria-live="polite">
      <strong>{placeFine(ll.lat, ll.lon)}</strong>
      <span className={s.faint}>{d < 50 ? ' · at the marked place' : ` · ${d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`} from the marked place`}</span>
    </p>
  );
}

function PassStrip({ look, shown, onShow, busy }: { look: ApiLook; shown: Set<string>; onShow: ((scene: string) => void) | null; busy: string | null }) {
  const { zone } = usePrefs();
  const passes = [...look.scenes].sort((a, b) => a.time.localeCompare(b.time));
  const roleOf = new Map(look.picks.map((x) => [x.scene, x.role]));
  const items: ({ kind: 'pass'; x: ApiLookScene } | { kind: 'event' })[] = [];
  let marked = !look.at;
  for (const x of passes) {
    if (!marked && x.time > look.at!) {
      items.push({ kind: 'event' });
      marked = true;
    }
    items.push({ kind: 'pass', x });
  }
  if (!marked) items.push({ kind: 'event' });
  return (
    <section className={s.strip} aria-label="Passes read">
      <h2 className={s.h2}>Passes read</h2>
      <p className={s.faint}>
        {look.scenes.length} {look.scenes.length === 1 ? 'pass' : 'passes'} over tile {look.tile} read, in time order
        {look.unread > 0 ? `; ${look.unread} more listed in those months but not read, as clear ones were found first` : ''}.{' '}
        {onShow ? 'Show any other pass to compare it.' : 'Pictures of other passes can be made only when the archive can be asked.'}
      </p>
      <ol className={s.passes}>
        {items.map((it) => {
          if (it.kind === 'event')
            return (
              <li key="event" className={s.event}>
                <span>{look.title ? 'The finding' : 'The time asked'}</span>
                <TimeText iso={look.at!} />
              </li>
            );
          const x = it.x;
          const w = sceneWords(x);
          const role = roleOf.get(x.id);
          const can = onShow && !shown.has(x.id) && x.data > 0;
          return (
            <li key={x.id} className={`${s.pass} ${role || shown.has(x.id) ? s.passShown : ''}`}>
              <span className={s.passDay}>{formatDate(x.time, zone)}</span>
              <span className={s.faint}>{sat(x.satellite)}</span>
              <span className={s.status}>
                <w.icon size={14} aria-hidden /> {w.text}
              </span>
              {role ? (
                <span className={s.passRole}>{ROLE_LABEL[role]}</span>
              ) : shown.has(x.id) ? (
                <span className={s.passRole}>Shown</span>
              ) : can ? (
                <button type="button" className={s.show} disabled={busy !== null} onClick={() => onShow(x.id)}>
                  {busy === x.id ? 'Reading…' : 'Show'}
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function LookFacts({ look }: { look: ApiLook }) {
  const v = look.picks.find((x) => x.view)?.view ?? null;
  const zone = v ? utmOfEpsg(v.epsg) : null;
  const facts: [string, ReactNode][] = [];
  if (look.tile) facts.push(['Tile', `${look.tile}${zone ? `, on UTM zone ${zone.zone}${zone.north ? 'N' : 'S'} (EPSG ${v!.epsg})` : ''}`]);
  if (v) facts.push(['Each picture', `${look.km} km across, ${v.size} by ${v.size} pixels of ${v.pixelM} m`]);
  if (v) facts.push(['North', `True north is ${Math.abs(v.convergence).toFixed(1)}° ${v.convergence >= 0 ? 'left' : 'right'} of up (the arrow)`]);
  facts.push(['Read', `${look.requests} requests, ${mb(look.bytesRead)}${look.mode === 'sample' ? ', when captured' : ''}`]);
  facts.push([
    look.mode === 'sample' ? 'Captured' : 'Asked',
    <TimeText key="t" iso={look.obtainedAt} />,
  ]);
  return (
    <dl className={s.facts}>
      {facts.map(([k, val]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{val}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A look, stored or live: the pictures, the passes and what to know. */
function LookView({ look, live, onWidth, widthBusy }: { look: ApiLook; live: boolean; onWidth: ((km: ApiLookKm) => void) | null; widthBusy: boolean }) {
  const [bright, setBright] = useState(false);
  const [pointer, setPointer] = useState<Pointer | null>(null);
  const [extra, setExtra] = useState<{ scene: ApiLookScene; view: ApiLookView }[]>([]);
  const more = useLookView();
  const scene = (id: string) => look.scenes.find((x) => x.id === id) ?? extra.find((x) => x.scene.id === id)?.scene;
  const shown = useMemo(() => new Set([...look.picks.map((x) => x.scene), ...extra.map((x) => x.scene.id)]), [look.picks, extra]);
  const show = (id: string) =>
    more.mutate(
      { scene: id, lat: look.place.lat, lon: look.place.lon, km: look.km },
      { onSuccess: (r) => setExtra((xs) => [...xs.filter((x) => x.scene.id !== r.scene.id), r].sort((a, b) => a.scene.time.localeCompare(b.scene.time))) },
    );
  const picks = look.picks.filter((x) => scene(x.scene));
  const count = picks.length + extra.length;

  if (look.missing && !picks.length)
    return (
      <section className={s.empty}>
        <p>{look.missing}</p>
      </section>
    );

  return (
    <>
      <div className={s.tools}>
        {look.widths.length > 1 && onWidth ? (
          <div className={s.widths} role="group" aria-label="Width of each picture">
            {look.widths.map((km) => (
              <button key={km} type="button" aria-pressed={km === look.km} disabled={widthBusy} onClick={() => km !== look.km && onWidth(km)}>
                {km} km
              </button>
            ))}
          </div>
        ) : (
          <span className={s.faint}>{look.km} km across, as stored</span>
        )}
        <label className={s.brighten}>
          <input type="checkbox" checked={bright} onChange={(e) => setBright(e.target.checked)} /> Brighten <span className={s.faint}>(display only: the pictures are not changed)</span>
        </label>
      </div>
      <div className={`${s.pictures} ${count >= 3 ? s.three : ''}`}>
        {picks.map((x) => (
          <Picture key={x.scene} role={x.role} pick={x} scene={scene(x.scene)!} at={look.at} bright={bright} pointer={pointer} onPointer={setPointer} />
        ))}
        {extra.map((x) => (
          <Picture key={x.scene.id} role="chosen" pick={{ clear: x.scene.clear, view: x.view }} scene={x.scene} at={look.at} bright={bright} pointer={pointer} onPointer={setPointer} />
        ))}
      </div>
      <PointerLine pointer={pointer} look={look} />
      {more.isError && (
        <p role="alert" className={s.error}>
          {(more.error as Error).message}
        </p>
      )}
      <div className={s.below}>
        <PassStrip look={look} shown={shown} onShow={live ? show : null} busy={more.isPending ? (more.variables?.scene ?? null) : null} />
        <aside className={s.about} aria-label="About these pictures">
          <LookFacts look={look} />
          <details className={s.method}>
            <summary>How to read them ({look.notes.length} notes)</summary>
            <ul>
              {look.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </details>
          <p className={s.credit}>{look.credit}</p>
        </aside>
      </div>
    </>
  );
}

function Stored({ replayId, looks }: { replayId: string; looks: ApiLooks | undefined }) {
  const q = useStoredLook(replayId);
  const entry = looks?.stored.find((x) => x.replayId === replayId);
  const look = q.data;
  if (q.error)
    return (
      <header className={s.head}>
        <p className={p.kicker}>Imagery · Sentinel-2</p>
        <h1 className={p.lead}>{q.error instanceof ApiError && q.error.status === 404 ? 'No look is stored with that replay' : 'The look could not load'}</h1>
        <p className={p.muted}>
          <Link to="/imagery">Back to Imagery</Link>
        </p>
      </header>
    );
  return (
    <>
      <header className={s.head}>
        <p className={p.kicker}>Imagery · Sentinel-2 up close</p>
        <h1 className={p.lead}>{entry?.placeName ?? look?.title ?? 'A stored look'}</h1>
        {look && (
          <p className={s.sub}>
            <span>
              {look.title}: before and after the finding, <TimeText iso={look.at!} />.
            </span>
            <ModeBadge mode="sample" at={look.stored?.capturedAt ?? look.obtainedAt} />
          </p>
        )}
        {look && looks?.live === 'available' && (
          <p className={s.faint}>
            <Link to={`/imagery/place?lat=${look.place.lat}&lon=${look.place.lon}&at=${encodeURIComponent(look.at!)}&km=${look.km}&title=${encodeURIComponent(look.title ?? '')}`}>
              Look again from the archive, at other widths or passes
            </Link>
          </p>
        )}
      </header>
      {q.isPending && <p className={p.muted}>Loading the stored look…</p>}
      {look && <LookView look={look} live={false} onWidth={null} widthBusy={false} />}
    </>
  );
}

const KM: ApiLookKm[] = [5, 10, 20];
const numberOr = (v: string | null) => (v !== null && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** The place asked about, from the address bar. */
function askFromSearch(search: URLSearchParams): LookAsk {
  const km = Number(search.get('km'));
  const at = search.get('at');
  return {
    lat: numberOr(search.get('lat')) ?? NaN,
    lon: numberOr(search.get('lon')) ?? NaN,
    at: at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null,
    km: (KM as number[]).includes(km) ? (km as ApiLookKm) : 5,
    title: search.get('title') || null,
  };
}

function Live({ looks }: { looks: ApiLooks | undefined }) {
  const { search } = useLocation();
  const given = askFromSearch(search);
  const [form, setForm] = useState({
    lat: Number.isNaN(given.lat) ? '' : String(given.lat),
    lon: Number.isNaN(given.lon) ? '' : String(given.lon),
    at: given.at ? given.at.slice(0, 16) : '',
    km: given.km,
  });
  const ask = useLiveLook();
  const local = useLocalOnly();
  const state = looks?.live ?? null;
  const go = (q: LookAsk) => {
    const params = new URLSearchParams({ lat: String(q.lat), lon: String(q.lon), km: String(q.km) });
    if (q.at) params.set('at', q.at);
    if (q.title) params.set('title', q.title);
    navigate(`/imagery/place?${params}`, { replace: true });
    ask.mutate(q);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const lat = numberOr(form.lat);
    const lon = numberOr(form.lon);
    if (lat === null || lon === null) return;
    go({ lat, lon, at: form.at ? new Date(`${form.at}:00Z`).toISOString() : null, km: form.km, title: given.title });
  };
  const look = ask.data;
  return (
    <>
      <header className={s.head}>
        <p className={p.kicker}>Imagery · Sentinel-2 up close</p>
        <h1 className={p.lead}>{given.title ?? (look ? place(look.place.lat, look.place.lon) : 'A place, up close')}</h1>
        {look ? (
          <p className={s.sub}>
            <span>
              {look.at ? (
                <>
                  Before and after {given.title ? 'the finding’s time, ' : ''}
                  <TimeText iso={look.at} />, from the passes of Sentinel-2.
                </>
              ) : (
                'The newest clear passes of Sentinel-2.'
              )}
            </span>
            <ModeBadge mode="live" at={look.obtainedAt} />
          </p>
        ) : (
          <p className={p.intro}>
            Sentinel-2’s pictures of a place, 5 to 20 km across at 10 to 40 m a pixel: before and after a time, or the newest clear ones. Each satellite passes every 5 to 10 days, in the late morning.
          </p>
        )}
      </header>

      <form className={s.ask} onSubmit={submit} aria-label="Look at a place">
        <label>
          Latitude
          <input inputMode="decimal" value={form.lat} onChange={(e) => setForm((f) => ({ ...f, lat: e.target.value }))} placeholder="27.12" required />
        </label>
        <label>
          Longitude
          <input inputMode="decimal" value={form.lon} onChange={(e) => setForm((f) => ({ ...f, lon: e.target.value }))} placeholder="56.07" required />
        </label>
        <label>
          <span>
            Time, UTC <span className={s.faint}>(optional)</span>
          </span>
          <input type="datetime-local" value={form.at} onChange={(e) => setForm((f) => ({ ...f, at: e.target.value }))} />
        </label>
        <label>
          Width
          <select value={form.km} onChange={(e) => setForm((f) => ({ ...f, km: Number(e.target.value) as ApiLookKm }))}>
            {KM.map((k) => (
              <option key={k} value={k}>
                {k} km
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={state !== 'available' || ask.isPending}>
          {ask.isPending ? 'Reading the archive…' : 'Look'}
        </button>
        <p className={s.learns}>
          {state === 'offline' ? (
            'The app is running offline, so the archive cannot be asked. The looks stored with the replays are below.'
          ) : state === 'local-only' ? (
            <>
              Local only is on, so the archive is not asked.{' '}
              <button type="button" className={s.linkish} disabled={local.isPending} onClick={() => local.mutate(false)}>
                Turn local only off
              </button>{' '}
              to look. {looks?.learns && <>Amazon Web Services would learn: {looks.learns.charAt(0).toLowerCase() + looks.learns.slice(1)}</>}
            </>
          ) : looks ? (
            <>
              <strong>Amazon Web Services learns</strong>, as it hosts the archive: {looks.learns.charAt(0).toLowerCase() + looks.learns.slice(1)} A look reads 2 to 20 MB and takes up to a minute.
            </>
          ) : null}
        </p>
      </form>

      {ask.isError && (
        <p role="alert" className={s.error}>
          {(ask.error as Error).message}
        </p>
      )}
      {look && <LookView key={`${look.place.lat}|${look.place.lon}|${look.at}|${look.km}`} look={look} live onWidth={(km) => go({ ...given, lat: look.place.lat, lon: look.place.lon, at: look.at, km })} widthBusy={ask.isPending} />}
      {!look && (
        <section className={s.storedList} aria-labelledby="stored-looks">
          <h2 id="stored-looks" className={s.h2}>
            Stored looks, from the replays
          </h2>
          <StoredLooks looks={looks} />
        </section>
      )}
    </>
  );
}

export default function LookPage() {
  const { search } = useLocation();
  const looks = useLooks();
  const replay = search.get('replay');
  return <div className={s.page}>{replay ? <Stored key={replay} replayId={replay} looks={looks.data} /> : <Live looks={looks.data} />}</div>;
}
