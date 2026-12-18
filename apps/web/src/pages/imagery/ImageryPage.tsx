/**
 * The Imagery screen: the Earth in infrared as each weather satellite held
 * sees it, one at a time and large, with coastlines over it. What the
 * pointer is over is read from the stored codes; the scans held play as a
 * loop; and the page says what the picture can and cannot tell.
 */
import type { ApiImagery, ApiImageryFrame, ApiImagerySatellite } from '@tesserae/core';
import { MOSAIC_MAX_ZENITH, kelvinOfCode, parallaxKm, pixelToLatLon, viewZenith } from '@tesserae/core';
import { Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useBasemap, useImagery, useLooks, useReceiver, useStoredClouds } from '../../api';
import { Basis } from '../../components/Basis';
import { ModeBadge } from '../../components/ModeBadge';
import { TimeText } from '../../components/TimeText';
import { loadCodes } from '../../imagery/decode';
import { outlinesPath, zenithRingPath } from '../../imagery/disc';
import type { GeoJson } from '../../orbit/globe';
import { usePrefs } from '../../prefs';
import { Link, setParam, useLocation } from '../../router';
import { formatDate, formatTime } from '../../time';
import p from '../Page.module.css';
import { Disc, type Reading } from './Disc';
import { place } from './place';
import { ReceiverPasses } from './ReceiverPasses';
import { StoredLooks } from './StoredLooks';
import { COLD_K, WARM_K } from './stretch';
import s from './Imagery.module.css';

const NUMBER_WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/** "Scans are fetched every 30 minutes while collecting, and the newest 12 are kept: six hours." Meteosat's are hourly. */
function loopNote(sat: ApiImagerySatellite): string {
  const minutes = Math.round(sat.fetchEverySeconds / 60);
  const hours = Math.round((minutes * sat.keeps) / 60);
  const every = minutes === 60 ? 'every hour' : `every ${minutes} minutes`;
  return `Scans are fetched ${every} while collecting, and the newest ${sat.keeps} are kept: ${NUMBER_WORD[hours] ?? hours} ${hours === 1 ? 'hour' : 'hours'}.`;
}

const celsius = (k: number) => {
  const c = Math.round(k - 273.15);
  return `${c < 0 ? '−' : ''}${Math.abs(c)} °C`;
};
const kelvin = (k: number) => `${Math.round(k)} K`;

function ReadingBox({ reading, sat }: { reading: Reading | null; sat: ApiImagerySatellite }) {
  if (!reading)
    return (
      <div className={s.reading} aria-live="polite">
        <p className={s.readHint}>Point at the image, or tap it, to read the temperature and place there.</p>
      </div>
    );
  const at = pixelToLatLon(sat.nav, reading.col, reading.row);
  if (!at)
    return (
      <div className={s.reading} aria-live="polite">
        <p className={s.readValue}>Off the Earth’s edge</p>
        <p className={s.readHint}>Space, which reads colder than any cloud: cleared, not drawn.</p>
      </div>
    );
  const k = kelvinOfCode(reading.code);
  const z = viewZenith(sat.nav, at.lat, at.lon);
  return (
    <div className={s.reading} aria-live="polite" aria-label="At the pointer">
      {k === null ? <p className={s.readValue}>No data here</p> : <p className={s.readValue}>{`${kelvin(k)} · ${celsius(k)}`}</p>}
      <p className={s.readPlace}>{place(at.lat, at.lon)}</p>
      {z !== null && (
        <p className={s.readHint}>
          Seen {Math.round(z)}° from straight down
          {z > MOSAIC_MAX_ZENITH
            ? `: past ${MOSAIC_MAX_ZENITH}°, so the map takes this place from another satellite or leaves it blank.`
            : `. A cloud top 10 km up appears about ${Math.max(1, Math.round(parallaxKm(z, 10)))} km further from the satellite than it is.`}
        </p>
      )}
    </div>
  );
}

function Scale() {
  const ticks = [190, 230, 270, 310];
  return (
    <figure className={s.scale} aria-label={`Grey scale: ${COLD_K} K and colder white, ${WARM_K} K and warmer black`}>
      <div className={s.ramp} aria-hidden />
      <div className={s.ticks} aria-hidden>
        {ticks.map((t) => (
          <span key={t} style={{ left: `${((t - COLD_K) / (WARM_K - COLD_K)) * 100}%` }}>
            {kelvin(t)}
            <br />
            {celsius(t)}
          </span>
        ))}
      </div>
      <figcaption className={s.scaleWords}>
        <span>Colder: usually higher cloud</span>
        <span>Warmer: low cloud, sea, ground</span>
      </figcaption>
    </figure>
  );
}

function Loop({ sat, index, onIndex }: { sat: ApiImagerySatellite; index: number; onIndex: (i: number) => void }) {
  const [playing, setPlaying] = useState(false);
  const n = sat.frames.length;
  useEffect(() => {
    if (!playing) return;
    // Every scan is fetched before the loop starts, so it plays at an even pace.
    let live = true;
    let timer = 0;
    Promise.all(sat.frames.map((f) => loadCodes(f.url)))
      .catch(() => {})
      .then(() => {
        if (!live) return;
        timer = window.setInterval(() => onIndex(-1), 700);
      });
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [playing, sat.frames, onIndex]);
  if (n < 2)
    return (
      <p className={s.faint}>
        One scan held, so there is no loop yet. {loopNote(sat)}
      </p>
    );
  const frame = sat.frames[index]!;
  return (
    <div className={s.loop}>
      <button type="button" className={s.play} onClick={() => setPlaying((x) => !x)} aria-pressed={playing}>
        {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        {playing ? 'Pause' : 'Play the loop'}
      </button>
      <input type="range" min={0} max={n - 1} value={index} onChange={(e) => onIndex(Number(e.target.value))} aria-label="Scan" aria-valuetext={`Scan ${index + 1} of ${n}`} />
      <p className={s.faint}>
        Scan {index + 1} of {n}, ended <TimeText iso={frame.scanEnd} />
        {frame.mode === 'sample' ? ' (sample)' : ''}
      </p>
    </div>
  );
}

function ScanFacts({ sat, frame }: { sat: ApiImagerySatellite; frame: ApiImageryFrame }) {
  const facts: [string, ReactNode][] = [
    ['Satellite', `${sat.satellite}, over ${Math.abs(sat.subsatelliteLon).toFixed(1)}° ${sat.subsatelliteLon < 0 ? 'W' : 'E'}${sat.subsatelliteLat !== null && Math.abs(sat.subsatelliteLat) >= 1 ? `, ${Math.abs(sat.subsatelliteLat).toFixed(1)}° ${sat.subsatelliteLat < 0 ? 'S' : 'N'} (an inclined orbit)` : ''}`],
    ['Channel', `${sat.channelLabel}, ${sat.wavelengthUm.toFixed(1)} µm infrared: day and night alike`],
    [
      'Scanned',
      <>
        <TimeText iso={frame.scanStart} /> to <TimeText iso={frame.scanEnd} />, {sat.scanDirection}
      </>,
    ],
    ['Pixel', `${sat.km} km below the satellite, larger towards the edge`],
    ['On the Earth', `${kelvin(sat.earth.minK)} coldest, ${kelvin(sat.earth.maxK)} warmest (newest scan, at the satellite’s own resolution)`],
  ];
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

function Lead({ data }: { data: ApiImagery }) {
  const { zone } = usePrefs();
  const n = data.satellites.length;
  if (!n)
    return (
      <>
        <h1 className={p.lead}>No satellite image is held</h1>
        <ul className={s.missing}>
          {data.missing.map((m) => (
            <li key={m.sourceId}>
              {m.name}: {m.reason}
            </li>
          ))}
        </ul>
      </>
    );
  const ends = data.satellites.map((x) => x.latest.scanEnd).sort();
  const modes = new Set(data.satellites.map((x) => x.latest.mode));
  const sample = modes.has('sample');
  const same = formatTime(ends[0]!, zone) === formatTime(ends.at(-1)!, zone);
  return (
    <>
      <h1 className={p.lead}>The Earth in infrared</h1>
      <p className={s.when}>
        <span>
          From {NUMBER_WORD[n] ?? n} weather {n === 1 ? 'satellite' : 'satellites'}.{' '}
          {same ? (
            <>
              Newest {n === 1 ? 'scan' : 'scans'} ended <TimeText iso={ends.at(-1)!} />
            </>
          ) : (
            <>
              Newest scans ended between <TimeText iso={ends[0]!} /> and <TimeText iso={ends.at(-1)!} />
            </>
          )}
          {sample ? ': a stored sample of real scans, at half the resolution collecting gives.' : '.'}
        </span>
        {[...modes].map((m) => (
          <ModeBadge key={m} mode={m} />
        ))}
      </p>
    </>
  );
}

export default function ImageryPage() {
  const q = useImagery();
  const basemap = useBasemap();
  const looks = useLooks();
  const clouds = useStoredClouds();
  const receiver = useReceiver();
  const asked = useLocation().search.get('sat');
  const sats = q.data?.satellites ?? [];
  const sat = sats.find((x) => x.sourceId === asked) ?? sats[0] ?? null;
  const [frameIndex, setFrameIndex] = useState<Record<string, number>>({});
  // A reading belongs to the satellite it was read from.
  const [read, setRead] = useState<{ sourceId: string; reading: Reading | null } | null>(null);
  const [lines, setLines] = useState({ outlines: true, ring: true });

  const index = sat ? Math.min(frameIndex[sat.sourceId] ?? sat.frames.length - 1, sat.frames.length - 1) : 0;
  const frame = sat ? (sat.frames[index] ?? sat.latest) : null;
  const onIndex = useMemo(
    () => (i: number) =>
      sat &&
      setFrameIndex((prev) => {
        const cur = prev[sat.sourceId] ?? sat.frames.length - 1;
        // -1 steps the loop on by one.
        return { ...prev, [sat.sourceId]: i < 0 ? (cur + 1) % sat.frames.length : i };
      }),
    [sat],
  );
  const outlines = useMemo(() => (sat && basemap.data ? outlinesPath(sat.nav, basemap.data as unknown as GeoJson) : ''), [sat, basemap.data]);
  const ring = useMemo(() => (sat ? zenithRingPath(sat.nav, MOSAIC_MAX_ZENITH) : ''), [sat]);

  const reading = sat && read?.sourceId === sat.sourceId ? read.reading : null;
  const setReading = useMemo(() => (r: Reading | null) => sat && setRead({ sourceId: sat.sourceId, reading: r }), [sat]);

  return (
    <div className={s.page}>
      <header className={s.head}>
        <p className={p.kicker}>Imagery</p>
        {q.isPending && <h1 className={p.lead}>Imagery</h1>}
        {q.error && (
          <p role="alert" className={s.failed}>
            The imagery could not load: {q.error.message}.
          </p>
        )}
        {q.data && <Lead data={q.data} />}
      </header>

      {sat && frame && q.data && (
        <>
          <div className={s.tabs} role="tablist" aria-label="Satellite">
            {sats.map((x) => (
              <button
                key={x.sourceId}
                type="button"
                role="tab"
                id={`tab-${x.sourceId}`}
                aria-selected={x.sourceId === sat.sourceId}
                aria-controls="sat-panel"
                className={s.tab}
                onClick={() => setParam('sat', x.sourceId, { replace: true })}
              >
                <span className={s.tabName}>{x.position}</span>
                <span className={s.tabMeta}>
                  {x.satellite} · <TimeText iso={x.latest.scanEnd} />
                </span>
              </button>
            ))}
          </div>

          <div className={s.layout} role="tabpanel" id="sat-panel" aria-labelledby={`tab-${sat.sourceId}`}>
            <div className={s.stage}>
              <Disc key={sat.sourceId} sat={sat} frame={frame} outlines={lines.outlines ? outlines : ''} ring={lines.ring ? ring : ''} reading={reading} onRead={setReading} />
              <div className={s.below}>
                <label>
                  <input type="checkbox" checked={lines.outlines} onChange={(e) => setLines((l) => ({ ...l, outlines: e.target.checked }))} /> Coastlines and borders
                </label>
                <label>
                  <input type="checkbox" checked={lines.ring} onChange={(e) => setLines((l) => ({ ...l, ring: e.target.checked }))} /> {MOSAIC_MAX_ZENITH}° from straight down (dashed)
                </label>
                <span className={s.faint}>Zoom with the buttons, the scroll wheel or a pinch, and drag to move.</span>
              </div>
            </div>

            <aside className={s.side} aria-label="About this image">
              <ReadingBox reading={reading} sat={sat} />
              <Scale />
              <section className={s.block} aria-label="This scan">
                <h2 className={s.blockTitle}>
                  {sat.position}, {sat.provider}
                </h2>
                <ScanFacts sat={sat} frame={frame} />
                <p className={s.faint}>
                  <Basis basis={sat.basis} />
                </p>
                <Loop key={sat.sourceId} sat={sat} index={index} onIndex={onIndex} />
              </section>
              <details className={s.method}>
                <summary>How to read it ({q.data.notes.length + sat.notes.length} notes)</summary>
                <ul>
                  {[...q.data.notes, ...sat.notes].map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              </details>
              <p className={s.credit}>{sat.credit}</p>
            </aside>
          </div>

          <section className={s.gap} aria-label="Where none of these satellites see">
            <h2 className={p.sectionTitle}>Where none of these satellites see</h2>
            <p className={p.muted}>{q.data.gap}</p>
            <p>
              <Link to="/map?on=clouds">All {NUMBER_WORD[sats.length] ?? sats.length} on one map: the layer Clouds now (infrared)</Link>
            </p>
          </section>
        </>
      )}

      <section className={s.close} aria-labelledby="up-close">
        <h2 id="up-close" className={p.sectionTitle}>
          Up close, from Sentinel-2
        </h2>
        <p className={p.muted}>
          A place before and after a time, 5 to 20 km across at 10 to 40 m a pixel, in true colour: ESA’s pictures, read from the open archive only for the few kilometres asked.{' '}
          {looks.data?.live === 'available'
            ? 'Look at any place, or open a look stored with a replay.'
            : looks.data?.live === 'local-only'
              ? 'Local only is on, so only the looks stored with the replays can be opened.'
              : 'The app is offline, so only the looks stored with the replays can be opened.'}
        </p>
        <StoredLooks looks={looks.data} />
        <p>
          <Link to="/imagery/place">Look at a place</Link>
        </p>
      </section>

      {!!clouds.data?.length && (
        <section className={s.close} aria-labelledby="cloud-at-place">
          <h2 id="cloud-at-place" className={p.sectionTitle}>
            Cloud at a finding’s place
          </h2>
          <p className={p.muted}>Could a thermal satellite see the place in the day before a fire’s first hotspots? Each pass over it, whether it saw hotspots there, and what Meteosat’s infrared showed stood over the place then. Stored with the replays.</p>
          <ul className={s.cloudLinks}>
            {clouds.data.map((c) => (
              <li key={c.replayId}>
                <Link to={`/imagery/cloud?replay=${c.replayId}`}>{c.placeName}</Link>
                <span className={s.faint}>
                  {' '}
                  · {c.title} · {formatDate(c.findingTime, 'utc')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={s.close} aria-labelledby="from-receiver">
        <h2 id="from-receiver" className={p.sectionTitle}>
          From a receiver
        </h2>
        <p className={p.muted}>
          Pictures a weather satellite broadcasts as it passes, received on 137 MHz with an antenna and an RTL-SDR and decoded with SatDump: Meteor-M’s pictures at about 1 km, placed on the map from the times and orbit stored with each pass. Tesserae reads the folder SatDump saves to; it never drives the radio.
        </p>
        {receiver.error && <p className={s.failed}>The receiver folder could not be read: {receiver.error.message}.</p>}
        <ReceiverPasses data={receiver.data} />
      </section>
    </div>
  );
}
