/**
 * Cloud at a finding's place: each pass of the thermal satellites in the
 * day before a fire finding's first hotspots, whether it saw hotspots
 * there, and a small infrared picture from Meteosat of what stood over the
 * place then, with the place marked and the reading in words.
 *
 * Opened with ?replay=<id>: the readings stored with a replay, as
 * captured. Nothing is fetched but the app's own files.
 */
import type { ApiCloudAtPlace, ApiCloudPass, ApiCloudReading } from '@tesserae/core';
import { CloudOff, Flame, Satellite } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, useStoredCloud } from '../../api';
import { ModeBadge } from '../../components/ModeBadge';
import { TimeText } from '../../components/TimeText';
import { blobUrlOf, loadCodes } from '../../imagery/decode';
import { shade } from '../../imagery/raster';
import { usePrefs } from '../../prefs';
import { Link, useLocation } from '../../router';
import { clockOf, formatDate, formatSeconds } from '../../time';
import p from '../Page.module.css';
import { COLD_K, GREY, WARM_K } from './stretch';
import s from './Cloud.module.css';

const celsius = (k: number) => {
  const c = Math.round(k - 273.15);
  return `${c < 0 ? '−' : ''}${Math.abs(c)} °C`;
};

/** The cut picture, cold white and warm dark as on the Imagery screen, with the place ringed. */
function CutPicture({ r, label }: { r: ApiCloudReading; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    loadCodes(r.image)
      .then((c) => blobUrlOf(shade(c.codes, GREY), c.width, c.height))
      .then(
        (u) => {
          made = u;
          if (live) setUrl(u);
          else URL.revokeObjectURL(u);
        },
        (e: Error) => live && setError(`The picture could not load: ${e.message}.`),
      );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [r.image]);
  // The ring: 5 km around the place, at the pixel size below the satellite (wider where it looks from the side).
  const ringPx = Math.max(1.5, 5 / (r.km / Math.cos((r.zenith * Math.PI) / 180)));
  const across = Math.round((r.width * r.km) / 10) * 10;
  return (
    <figure className={s.picture}>
      <div className={s.frame}>
        {url && <img src={url} alt={label} width={r.width} height={r.height} />}
        <svg className={s.over} viewBox={`0 0 ${r.width} ${r.height}`} aria-hidden>
          <circle className={s.halo} cx={r.pixel.col + 0.5} cy={r.pixel.row + 0.5} r={ringPx} />
          <circle className={s.ring} cx={r.pixel.col + 0.5} cy={r.pixel.row + 0.5} r={ringPx} />
        </svg>
        {error && <p className={s.noPicture}>{error}</p>}
      </div>
      <figcaption className={s.caption}>
        About {across} km across below the satellite. White is cold ({COLD_K} K and colder), black warm ({WARM_K} K and warmer).
      </figcaption>
    </figure>
  );
}

function Pass({ x }: { x: ApiCloudPass }) {
  const { zone } = usePrefs();
  const r = x.reading;
  const Icon = x.finding || x.saw === 'hotspots' ? Flame : r && (r.kind === 'very-cold' || r.kind === 'cold') ? CloudOff : Satellite;
  const chip = x.finding ? 'First hotspots' : x.saw === 'hotspots' ? `${x.hotspots} hotspots` : x.saw === 'between' ? 'Not kept' : 'No hotspot here';
  const label = r ? `Infrared from ${r.satellite}, the place ringed: ${celsius(r.overK ?? r.placeK ?? NaN)} over it` : '';
  return (
    <li className={`${s.pass} ${x.finding ? s.finding : ''}`}>
      <div className={s.passHead}>
        <Icon size={18} aria-hidden className={s.icon} />
        <h3 className={s.when}>
          {formatDate(x.from, zone)}, {clockOf(x.from, zone).hm} to {clockOf(x.to, zone).hm} {clockOf(x.to, zone).zone}
        </h3>
        <span className={`${s.chip} ${x.finding || x.saw === 'hotspots' ? s.chipFire : s.chipNone}`}>{chip}</span>
      </div>
      <div className={s.passBody}>
        {r ? <CutPicture r={r} label={label} /> : <div className={s.noScan}>No geostationary scan of this time is held.</div>}
        <div className={s.words}>
          <p className={s.says}>{x.says}</p>
          {r && (
            <>
              <p className={s.kind}>{r.says}</p>
              <dl className={s.facts}>
                <div>
                  <dt>Scan</dt>
                  <dd>
                    {r.satellite} saw the place at {r.sensedAt ? formatSeconds(r.sensedAt, zone) : 'a time its file does not state'}
                    {x.scanMinutes !== null && <>, {x.scanMinutes === 0 ? 'as the satellite passed' : `${Math.abs(x.scanMinutes)} min ${x.scanMinutes > 0 ? 'after' : 'before'} the pass`}</>}.
                  </dd>
                </div>
                <div>
                  <dt>Reading</dt>
                  <dd>
                    {r.placeK !== null ? `${celsius(r.placeK)} at the place` : 'No data at the place'}
                    {r.overK !== null && r.overK !== r.placeK ? `, ${celsius(r.overK)} at the coldest over it` : ''}
                    {r.around ? `; from ${celsius(r.around.minK)} to ${celsius(r.around.maxK)} within ${r.around.km} km` : ''}.
                  </dd>
                </div>
                <div>
                  <dt>View</dt>
                  <dd>
                    Seen {Math.round(r.zenith)}° from straight down: a cloud top 10 km high is drawn {Math.round(r.shift10Km)} km from where it stands, away from the satellite.
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function CloudView({ c }: { c: ApiCloudAtPlace }) {
  return (
    <>
      <section className={s.summary} aria-label="In short">
        <p>{c.summary}</p>
      </section>
      <section aria-labelledby="passes-head" className={s.list}>
        <h2 id="passes-head" className={s.h2}>
          Each pass, and what stood over the place
        </h2>
        <ol className={s.passes}>
          {c.passes.map((x) => (
            <Pass key={x.granule} x={x} />
          ))}
        </ol>
      </section>
      <section className={s.about} aria-labelledby="how-head">
        <h2 id="how-head" className={s.h2}>
          How this is read
        </h2>
        <ul className={s.notes}>
          {c.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
        {c.credits.map((x) => (
          <p key={x} className={s.credit}>
            {x}
          </p>
        ))}
      </section>
    </>
  );
}

export default function CloudPage() {
  const { search } = useLocation();
  const replayId = search.get('replay');
  const q = useStoredCloud(replayId);
  const c = q.data;
  if (!replayId || q.error)
    return (
      <div className={s.page}>
        <header className={s.head}>
          <p className={p.kicker}>Imagery · Cloud at a finding’s place</p>
          <h1 className={p.lead}>{!replayId || (q.error instanceof ApiError && q.error.status === 404) ? 'No cloud readings are stored for that' : 'The cloud readings could not load'}</h1>
          <p className={p.muted}>
            <Link to="/fusion">Back to Fusion</Link>
          </p>
        </header>
      </div>
    );
  return (
    <div className={s.page}>
      <header className={s.head}>
        <p className={p.kicker}>Imagery · Cloud at a finding’s place</p>
        <h1 className={p.lead}>{c?.placeName ?? 'Cloud at a finding’s place'}</h1>
        {c && (
          <p className={s.sub}>
            <span>
              {c.title}: the thermal satellites’ passes in the day before the first hotspots, <TimeText iso={c.findingTime} />.
            </span>
            <ModeBadge mode="sample" at={c.capturedAt} />
          </p>
        )}
      </header>
      {q.isPending && <p className={p.muted}>Loading the stored readings…</p>}
      {c && <CloudView c={c} />}
    </div>
  );
}
