/**
 * A pass from a receiver: the picture SatDump decoded, drawn north-up where
 * it was placed, with country lines over it; the place and the time each
 * point was seen, under the pointer; how it was placed and how far off it
 * may be; and what was received and what was lost.
 */
import type { ApiReceiver, ApiReceiverPass, ApiReceiverPlacement, ApiReceiverPassSummary } from '@tesserae/core';
import { CircleAlert, CircleCheck, Radio } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { receiverPicture, useBasemap, useReceiver, useReceiverPass } from '../../api';
import { ModeBadge } from '../../components/ModeBadge';
import { cellPlace, decodeLines, lineAt, passWhen, timeOfLine } from '../../imagery/pass';
import type { GeoJson } from '../../orbit/globe';
import { usePrefs, type TimeZoneMode } from '../../prefs';
import { Link, setParam, useLocation } from '../../router';
import { formatCount, formatSeconds, formatTime } from '../../time';
import p from '../Page.module.css';
import { Footprint } from './Footprint';
import { PassPicture, type PicturePoint } from './PassPicture';
import { place } from './place';
import s from './Imagery.module.css';
import r from './Receiver.module.css';

const PLACED_TITLE: Record<ApiReceiverPlacement['method'], string> = {
  checked: 'Placed, and checked against the coastlines',
  stored: 'Placed by SatDump’s settings only',
  none: 'Not placed',
};

const km = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(1)} km ${v >= 0 ? pos : neg}`;

function Placement({ placed }: { placed: ApiReceiverPlacement }) {
  const Icon = placed.method === 'checked' ? CircleCheck : CircleAlert;
  return (
    <section className={r.placement} data-method={placed.method} aria-label="How it was placed">
      <h2>
        <Icon size={18} aria-hidden />
        {PLACED_TITLE[placed.method]}
      </h2>
      <p>{placed.words}</p>
      {placed.halvesKm.length > 0 && (
        <dl className={s.facts}>
          {placed.halvesKm.length === 2 && (
            <div>
              <dt>Each half</dt>
              <dd>
                {placed.halvesKm.map((h, i) => (
                  <span key={i}>
                    {i ? '; ' : ''}
                    {i ? 'south ' : 'north '}
                    {km(h.north, 'N', 'S')}, {km(h.east, 'E', 'W')}
                  </span>
                ))}
              </dd>
            </div>
          )}
          {placed.correlation && (
            <div>
              <dt>Match</dt>
              <dd>
                {placed.correlation.unshifted.toFixed(2)} as SatDump placed it, {placed.correlation.best.toFixed(2)} at the best offset (correlation of near-infrared brightness with land)
              </dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}

function Reading({ pass, kind, point, lines, zone }: { pass: ApiReceiverPass; kind: 'view' | 'raw'; point: PicturePoint | null; lines: Uint16Array | null; zone: TimeZoneMode }) {
  let body: ReactNode;
  if (!point)
    body = <p className={s.readHint}>{kind === 'view' ? 'Point at the picture, or tap it, to read the place and the time it was seen.' : 'Point at the picture, or tap it, to read the line and the time it was scanned.'}</p>;
  else if (kind === 'view' && pass.view) {
    const at = cellPlace(pass.view, point.x, point.y);
    const line = point.seen && lines ? lineAt(pass.view, lines, point.x, point.y) : null;
    const t = line !== null ? timeOfLine(pass, line) : null;
    body = point.seen ? (
      <>
        <p className={s.readValue}>{place(at.lat, at.lon)}</p>
        <p className={s.readPlace}>{t ? `Seen at ${formatSeconds(t, zone)}` : 'Time not known here'}</p>
        <p className={s.readHint}>
          {pass.placed.method === 'checked' ? 'Within a few km: placed, then checked against the coastlines.' : 'May be several km off: the coastline check did not settle.'}
          {line !== null ? ` Line ${formatCount(line + 1)} of the pass.` : ''}
        </p>
      </>
    ) : (
      <>
        <p className={s.readValue}>Nothing received here</p>
        <p className={s.readPlace}>{place(at.lat, at.lon)}</p>
        <p className={s.readHint}>The signal was lost here, or the satellite did not see it.</p>
      </>
    );
  } else {
    const line = Math.min(pass.raw.height * pass.raw.scale - 1, Math.floor(point.y * pass.raw.scale));
    const t = timeOfLine(pass, line);
    body = (
      <>
        <p className={s.readValue}>
          Line {formatCount(line + 1)} of {formatCount(pass.blocks.timed * pass.timing.linesPerBlock)}
        </p>
        <p className={s.readPlace}>{t ? `Scanned at ${formatSeconds(t, zone)}` : 'Its time was dropped by SatDump’s filter'}</p>
        <p className={s.readHint}>As received, row by row, without the blocks that carry no time: places are read on the placed picture.</p>
      </>
    );
  }
  return (
    <div className={`${s.reading} ${r.slotReading}`} aria-live="polite" aria-label="At the pointer">
      {body}
    </div>
  );
}

function Facts({ pass, zone }: { pass: ApiReceiverPass; zone: TimeZoneMode }) {
  const share = Math.round((pass.blocks.timed / Math.max(1, pass.blocks.total)) * 100);
  const facts: [string, ReactNode][] = [
    ['Satellite', `${pass.satellite}${pass.elements ? ` (NORAD ${pass.elements.norad})` : ''}`],
    ['Instrument', `${pass.instrument || 'unknown'}, channels ${pass.channels.join(', ')}`],
    ['Scanned', passWhen(pass, zone)],
    [
      'Received',
      `${formatCount(pass.blocks.timed)} of ${formatCount(pass.blocks.total)} blocks of ${pass.timing.linesPerBlock} lines (${share}%) on every channel, with a time; ${pass.blocks.gaps ? `${pass.blocks.gaps} ${pass.blocks.gaps === 1 ? 'break' : 'breaks'} where the signal was lost` : 'no breaks'}`,
    ],
  ];
  if (pass.elements) facts.push(['Orbit', `Elements of ${formatTime(pass.elements.epoch, zone)}, ${pass.elements.ageDays} days before the pass, stored with it by SatDump`]);
  if (pass.view) facts.push(['Drawn', `North up, on ${pass.view.cellKm} km cells`]);
  facts.push(['Folder', pass.folder]);
  return (
    <dl className={s.facts}>
      {facts.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function OriginBadge({ origin }: { origin: ApiReceiverPassSummary['origin'] }) {
  return origin === 'sample' ? (
    <ModeBadge mode="sample" />
  ) : (
    <span className={r.own}>
      <Radio size={13} aria-hidden /> Your receiver
    </span>
  );
}

function Picker({ list, id, zone }: { list: ApiReceiver; id: string; zone: TimeZoneMode }) {
  if (list.passes.length < 2) return null;
  return (
    <label className={r.picker}>
      Pass
      <select value={id} onChange={(e) => setParam('pass', e.target.value)}>
        {list.passes.map((x) => (
          <option key={x.id} value={x.id} disabled={!!x.problem}>
            {x.satellite} · {x.start ? formatTime(x.start, zone) : x.folder}
            {x.problem ? ' (cannot be read)' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function ReceiverPage() {
  const list = useReceiver();
  const asked = useLocation().search.get('pass');
  const id = asked ?? list.data?.passes.find((x) => !x.problem)?.id ?? null;
  const q = useReceiverPass(id);
  const basemap = useBasemap();
  const { zone } = usePrefs();
  const pass = q.data ?? null;
  const [chosen, setChosen] = useState<string | null>(null);
  const [asReceived, setAsReceived] = useState(false);
  const [outlines, setOutlines] = useState(true);
  const [reading, setReading] = useState<{ at: string; point: PicturePoint | null } | null>(null);
  const lines = useMemo(() => (pass?.view ? decodeLines(pass.view) : null), [pass]);
  const show = pass ? (pass.shows.find((x) => x.key === chosen) ?? pass.shows[0] ?? null) : null;
  const kind: 'view' | 'raw' = pass && pass.view && !asReceived ? 'view' : 'raw';
  // A reading belongs to the picture it was read from.
  const at = `${id}:${kind}`;
  const point = reading?.at === at ? reading.point : null;
  const onRead = useCallback((p: PicturePoint | null) => setReading({ at, point: p }), [at]);

  const mark = point && pass ? { x: point.x, y: point.y } : null;
  const picture =
    pass && show
      ? kind === 'view'
        ? { src: receiverPicture(pass.id, 'view', show.key), w: pass.view!.width, h: pass.view!.height, lines: outlines ? pass.view!.outlines : '' }
        : { src: receiverPicture(pass.id, 'raw', show.key), w: pass.raw.width, h: pass.raw.height, lines: '' }
      : null;

  return (
    <div className={s.page}>
      <header className={s.head}>
        <p className={p.kicker}>
          <Link to="/imagery">Imagery</Link> · From a receiver
        </p>
        {!pass && <h1 className={p.lead}>{q.isPending || list.isPending ? 'A pass from a receiver' : 'No pass to show'}</h1>}
        {pass && (
          <>
            <h1 className={p.lead}>{pass.satellite}</h1>
            <p className={s.when}>
              <span>
                {passWhen(pass, zone)}. {pass.origin === 'sample' ? 'Someone else’s real pass, received in Bengaluru, India: a sample, not from your receiver.' : 'Received by your own station.'}
              </span>
              <OriginBadge origin={pass.origin} />
            </p>
          </>
        )}
        {list.data && id && <Picker list={list.data} id={id} zone={zone} />}
        {list.error && (
          <p role="alert" className={s.failed}>
            The receiver folder could not be read: {list.error.message}.
          </p>
        )}
        {q.error && (
          <p role="alert" className={s.failed}>
            This pass could not be read: {q.error.message}
          </p>
        )}
        {list.data && !pass && list.data.folder.state !== 'ok' && <p className={r.folder}>{list.data.folder.message}</p>}
        {list.data && !list.data.passes.length && <p className={r.folder}>No pass to show: neither your folder nor the sample holds one that can be read.</p>}
      </header>

      {pass && picture && show && (
        <div className={s.layout}>
          <div className={`${s.stage} ${r.stage}`}>
            <PassPicture
              key={`${pass.id}:${kind}`}
              src={picture.src}
              width={picture.w}
              height={picture.h}
              outlines={picture.lines}
              mark={mark}
              onRead={onRead}
              label={`${pass.satellite}, ${passWhen(pass, zone)}, ${show.label}, ${kind === 'view' ? 'placed, north up' : 'as received'}. Point or tap to read the place and time; the panel beside it says what it reads.`}
            />
            <div className={`${r.controls} ${r.slotControls}`}>
              <div className={r.choices}>
                <div className={r.segments} role="group" aria-label="Picture">
                  {pass.shows.map((x) => (
                    <button key={x.key} type="button" aria-pressed={x.key === show.key} onClick={() => setChosen(x.key)}>
                      {x.label}
                    </button>
                  ))}
                </div>
                <div className={r.segments} role="group" aria-label="Drawn">
                  <button type="button" aria-pressed={kind === 'view'} disabled={!pass.view} onClick={() => setAsReceived(false)}>
                    Placed
                  </button>
                  <button type="button" aria-pressed={kind === 'raw'} onClick={() => setAsReceived(true)}>
                    As received
                  </button>
                </div>
                {kind === 'view' && (
                  <label className={r.check}>
                    <input type="checkbox" checked={outlines} onChange={(e) => setOutlines(e.target.checked)} /> Coastlines and borders
                  </label>
                )}
              </div>
              <p className={r.hint}>
                {show.hint} Hatched: nothing received. Zoom with the buttons, the scroll wheel or a pinch, and drag to move.
              </p>
            </div>
          </div>

          <aside className={`${s.side} ${r.side}`} aria-label="About this pass">
            <Reading pass={pass} kind={kind} point={point} lines={lines} zone={zone} />
            <Placement placed={pass.placed} />
            <section className={s.block} aria-label="This pass">
              <h2 className={s.blockTitle}>This pass</h2>
              <Facts pass={pass} zone={zone} />
            </section>
            <Footprint rings={pass.footprint} basemap={basemap.data as unknown as GeoJson | undefined} label={`Ground seen by this pass${pass.footprint.length > 1 ? `, in ${pass.footprint.length} stretches between the breaks` : ''}`} />
            <details className={s.method}>
              <summary>How to read it ({pass.notes.length} notes)</summary>
              <ul>
                {pass.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </details>
            {list.data && list.data.folder.state !== 'ok' && (
              <section className={s.block} aria-label="Your receiver">
                <h2 className={s.blockTitle}>Your receiver</h2>
                <p className={r.folder}>{list.data.folder.message}</p>
              </section>
            )}
            <p className={s.credit}>{pass.credit}</p>
          </aside>
        </div>
      )}
    </div>
  );
}
