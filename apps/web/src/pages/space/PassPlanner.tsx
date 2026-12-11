import type { ApiDownlink, ApiFrequencyEvidence, ApiRadio } from '@tesserae/core';
import { compass } from '@tesserae/orbit';
import { ChevronDown, LocateFixed, MapPin } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRadio } from '../../api';
import { BasisList } from '../../components/Basis';
import { Panel } from '../../components/Panel';
import { TimeText } from '../../components/TimeText';
import { configure, useClock } from '../../orbit/clock';
import { EXAMPLE, placeText, round3, savePlace, usePlace, validLat, validLon, type Place } from '../../orbit/place';
import { khz, mhz, plan, type FixedPointing, type PlannedPass } from '../../orbit/plan';
import { usePrefs } from '../../prefs';
import { formatAge, formatTime } from '../../time';
import { SkyPlot } from './SkyPlot';
import s from './Space.module.css';

const iso = (t: number) => new Date(t).toISOString();
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateText = (d: string) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** Recompute the plan every ten minutes of clock time, not every tick. */
const STEP = 600_000;
const FIRST = 8;

/** In words, what the strongest evidence for a frequency is. */
export function evidenceText(e: ApiFrequencyEvidence): string {
  if (e.kind === 'operator') {
    const said = e.inUse === false ? 'says it is not in use' : e.inUse === true ? 'says it is in use' : 'lists it';
    return `${e.by} ${said}${e.date ? `, ${dateText(e.date)}` : ''}${e.checkedOn ? ` (page checked ${dateText(e.checkedOn)})` : ''}`;
  }
  if (e.kind === 'heard') return `Heard by SatNOGS stations, latest ${e.date ? dateText(e.date) : 'date not stated'}`;
  return `Listed in the SatNOGS database${e.date ? `, edited ${dateText(e.date)}` : ''}: a crowd-edited entry, not a reception`;
}

function rankWord(d: ApiDownlink): string {
  return d.rank === 'operator' ? 'Operator' : d.rank === 'heard' ? 'Heard recently' : 'Listed only';
}

function LocationForm({ onExample }: { onExample: () => void }) {
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [height, setHeight] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const la = Number(lat);
    const lo = Number(lon);
    if (lat.trim() === '' || !validLat(la)) return setMsg('Latitude is a number from −90 (south) to 90 (north).');
    if (lon.trim() === '' || !validLon(lo)) return setMsg('Longitude is a number from −180 (west) to 180 (east).');
    savePlace({ latDeg: round3(la), lonDeg: round3(lo), heightM: Number(height) || 0, how: 'typed', label: null });
  };
  const fromDevice = () => {
    if (!('geolocation' in navigator)) return setMsg('This browser cannot give a location. Type it instead.');
    setMsg('Asking this device…');
    navigator.geolocation.getCurrentPosition(
      (p) => savePlace({ latDeg: round3(p.coords.latitude), lonDeg: round3(p.coords.longitude), heightM: Math.round(p.coords.altitude ?? 0), how: 'device', label: null }),
      (err) => setMsg(`The device did not give a location: ${(err.message || 'refused').replace(/\.+$/, '')}. Type it instead.`),
      { maximumAge: 600_000, timeout: 15_000 },
    );
  };
  return (
    <form className={s.placeForm} onSubmit={submit}>
      <p className={s.placeIntro}>
        Set where your receiver is to see its passes. It is kept in this browser and used only for the calculation here: it is never sent to the Tesserae server or anywhere else.
      </p>
      <div className={s.placeFields}>
        <label>
          <span>Latitude</span>
          <input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="51.477" aria-describedby="lat-help" />
        </label>
        <label>
          <span>Longitude</span>
          <input inputMode="decimal" value={lon} onChange={(e) => setLon(e.target.value)} placeholder="-0.001" />
        </label>
        <label>
          <span>Height, m</span>
          <input inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} placeholder="0" />
        </label>
        <button type="submit" className={s.primaryBtn}>
          Save
        </button>
      </div>
      <p id="lat-help" className={s.help}>
        Decimal degrees; north and east are positive. Three decimals (about 100 m) is plenty.
      </p>
      <div className={s.placeActions}>
        <button type="button" className={s.ghostBtn} onClick={fromDevice}>
          <LocateFixed size={16} aria-hidden /> Use this device’s location
        </button>
        <button type="button" className={`linklike ${s.small}`} onClick={onExample}>
          Show an example for Greenwich, London
        </button>
      </div>
      {msg && (
        <p className={s.help} role="status">
          {msg}
        </p>
      )}
    </form>
  );
}

function PlaceLine({ place, onClear }: { place: Place; onClear: () => void }) {
  return (
    <p className={`${s.placeLine} ${place.how === 'example' ? s.placeExample : ''}`}>
      <MapPin size={16} aria-hidden />
      <span>
        {place.how === 'example' ? <strong>{place.label}</strong> : <strong>Your receiver</strong>} at {placeText(place)}, {Math.round(place.heightM)} m
        {place.how === 'device' && ', from this device'}
        {place.how === 'example' ? '. Not your location: set your own to plan real passes.' : '. Kept in this browser only.'}
      </span>
      <button type="button" className={`linklike ${s.small}`} onClick={onClear}>
        {place.how === 'example' ? 'Set my own' : 'Change'}
      </button>
    </p>
  );
}

function PassRow({ p, zone }: { p: PlannedPass; zone: 'utc' | 'local' }) {
  const [open, setOpen] = useState(false);
  const { pass, target, downlink: dl, doppler } = p;
  const peakEl = Math.round(pass.peak.elevationDeg);
  const mins = pass.durationS !== null ? Math.max(1, Math.round(pass.durationS / 60)) : null;
  const time = (t: number) => formatTime(iso(t), zone).replace(/^\d+ \w+ /, '');
  return (
    <li className={s.pass}>
      <div className={s.passWhen}>
        {pass.rise ? <TimeText iso={iso(pass.rise.t)} /> : <span className={s.upNow}>Up at the start</span>}
        {mins !== null && <span className={s.faint}>{mins} min</span>}
      </div>
      <div className={s.passBody}>
        <p className={s.passName}>
          {target.name}{' '}
          <span className={s.faint}>
            {dl ? `${mhz(dl)} · ${dl.mode}` : 'no usable downlink in range'}
            {doppler ? ` · Doppler up to ${khz(doppler.max).replace(/^[+−±]/, '±')}` : ''}
          </span>
        </p>
        <p className={s.passPath}>
          {pass.rise ? `Rises in the ${compass(pass.rise.azimuthDeg)}` : 'Already up'}, peaks <strong>{peakEl}°</strong> high in the {compass(pass.peak.azimuthDeg)} at{' '}
          {time(pass.peak.t)}
          {pass.set ? `, sets in the ${compass(pass.set.azimuthDeg)} at ${time(pass.set.t)}` : ', still up at the end of the window'}.
        </p>
        {dl && (
          <p className={s.passEvidence}>
            <span className={`${s.rank} ${s[`rank-${dl.rank}`] ?? ''}`}>{rankWord(dl)}</span>
            <span>{dl.evidence[0] ? evidenceText(dl.evidence[0]) : 'No evidence recorded'}</span>
          </p>
        )}
        <button type="button" className={`linklike ${s.small} ${s.expand}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown size={14} aria-hidden className={open ? s.flip : undefined} /> {open ? 'Hide' : 'Sky plot, tuning and evidence'}
        </button>
        {open && (
          <div className={s.passMore}>
            <SkyPlot points={p.points} label={`${target.name} pass: rises ${pass.rise ? compass(pass.rise.azimuthDeg) : 'already up'}, peaks ${peakEl} degrees, sets ${pass.set ? compass(pass.set.azimuthDeg) : 'after the window'}`} />
            <div className={s.passFacts}>
              {dl && doppler && (
                <>
                  <h4>Tuning on {mhz(dl)}</h4>
                  <ul className={s.tune}>
                    {doppler.rise !== null && pass.rise && (
                      <li>
                        At rise ({time(pass.rise.t)}): {khz(doppler.rise)}
                      </li>
                    )}
                    <li>At the peak: close to the listed frequency</li>
                    {doppler.set !== null && pass.set && (
                      <li>
                        At set ({time(pass.set.t)}): {khz(doppler.set)}
                      </li>
                    )}
                  </ul>
                  <p className={s.help}>Computed from the range rate along the pass. The shift falls fastest near the peak.</p>
                </>
              )}
              <h4>Antenna</h4>
              <p>
                {target.antenna} <span className={s.faint}>Tesserae’s suggestion, not the operator’s.</span>
              </p>
              {dl && (
                <>
                  <h4>Why this frequency</h4>
                  <ul className={s.evidence}>
                    {dl.evidence.map((e, i) => (
                      <li key={i}>
                        {e.url ? (
                          <a href={e.url} target="_blank" rel="noreferrer">
                            {evidenceText(e)}
                          </a>
                        ) : (
                          evidenceText(e)
                        )}
                        {e.said && <q className={s.said}>{e.said}</q>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

function Fixed({ f }: { f: FixedPointing }) {
  const el = Math.round(f.elevationDeg);
  return (
    <li className={s.fixed}>
      <p className={s.passName}>
        {f.target.name} <span className={s.faint}>{f.downlink ? `${mhz(f.downlink)} · ${f.downlink.mode}` : ''}</span>
      </p>
      {f.elevationDeg < 0 ? (
        <p>Below your horizon: it cannot be received from here.</p>
      ) : (
        <p>
          Geostationary, so the pointing does not change: <strong>{Math.round(f.azimuthDeg)}°</strong> ({compass(f.azimuthDeg)}),{' '}
          <strong>{f.elevationDeg < 1 ? 'less than 1°' : `${el}°`}</strong> above the horizon.
          {el < 10 && ' That is low: buildings and trees may block it.'}
        </p>
      )}
      <p className={s.help}>
        {f.target.antenna} Tesserae’s suggestion. {f.downlink?.evidence[0] && evidenceText(f.downlink.evidence[0])}.
      </p>
    </li>
  );
}

export function PassPlanner() {
  const radio = useRadio();
  const place = usePlace();
  const [example, setExample] = useState(false);
  const where = place ?? (example ? EXAMPLE : null);
  const clock = useClock();
  const { zone } = usePrefs();
  const [hours, setHours] = useState(24);
  const [minPeak, setMinPeak] = useState(10);
  const [shown, setShown] = useState(FIRST);

  // The sample's clock starts when its elements were obtained, as on the Orbit screen.
  useEffect(() => configureFrom(radio.data), [radio.data]);
  // Arriving from a link to #passes: bring the panel into view once it has its data.
  useEffect(() => {
    if (radio.data && location.hash === '#passes') document.getElementById('passes')?.scrollIntoView({ block: 'start' });
  }, [radio.data]);

  const anchor = Math.floor(clock.t / STEP) * STEP;
  const p = useMemo(() => (where && radio.data ? plan(radio.data.targets, where, anchor, hours, minPeak) : null), [where, radio.data, anchor, hours, minPeak]);
  const passes = p?.passes.filter((x) => (x.pass.set?.t ?? Infinity) > clock.t) ?? [];
  const age = p?.oldestEpoch ? (clock.t - p.oldestEpoch) / 1000 : null;

  return (
    <Panel
      title="Radio passes"
      subtitle="Satellites an RTL-SDR can hear, over your receiver, computed in this browser."
      id="passes"
      state={radio.isPending ? 'loading' : radio.isError ? 'failed' : 'ready'}
      error={radio.error?.message}
      onRetry={() => void radio.refetch()}
      footer={radio.data && <BasisList bases={radio.data.bases} />}
    >
      {!where ? (
        <LocationForm onExample={() => setExample(true)} />
      ) : (
        <>
          <PlaceLine
            place={where}
            onClear={() => {
              setExample(false);
              if (place) savePlace(null);
            }}
          />
          <div className={s.planControls}>
            <div className={s.segment} role="radiogroup" aria-label="Lowest peak">
              {[0, 10, 30].map((v) => (
                <button key={v} type="button" role="radio" aria-checked={minPeak === v} className={minPeak === v ? s.on : undefined} onClick={() => setMinPeak(v)}>
                  {v === 0 ? 'All passes' : `Peak above ${v}°`}
                </button>
              ))}
            </div>
            <div className={s.segment} role="radiogroup" aria-label="How far ahead">
              {[12, 24, 48].map((v) => (
                <button key={v} type="button" role="radio" aria-checked={hours === v} className={hours === v ? s.on : undefined} onClick={() => setHours(v)}>
                  {v} h
                </button>
              ))}
            </div>
          </div>
          <p className={s.planNote}>
            From the clock time, {formatTime(iso(anchor), zone)}
            {clock.mode === 'sample' ? ', on the sample’s clock: these are passes for the day the sample was captured, not today' : ''}. Times are to the minute.
            {age !== null && ` Elements up to ${formatAge(age)} old at that time${age > 3 * 86_400 ? ': old enough that times may be off by minutes' : ''}.`}
          </p>
          {passes.length === 0 ? (
            <p className={s.empty}>No pass above {minPeak}° in the next {hours} hours from here.</p>
          ) : (
            <>
              <ol className={s.passes}>
                {passes.slice(0, shown).map((x) => (
                  <PassRow key={x.key} p={x} zone={zone} />
                ))}
              </ol>
              {passes.length > shown && (
                <button type="button" className={s.more} onClick={() => setShown(shown + FIRST)}>
                  Show {Math.min(FIRST, passes.length - shown)} more of {passes.length} passes
                </button>
              )}
            </>
          )}
          {p && p.fixed.length > 0 && (
            <>
              <h3 className={`${s.subhead} ${s.spaced}`}>Fixed pointing</h3>
              <ul className={s.fixedList}>
                {p.fixed.map((f) => (
                  <Fixed key={f.target.noradId} f={f} />
                ))}
              </ul>
            </>
          )}
          {p && p.skipped.length > 0 && <p className={s.help}>Not planned: {p.skipped.map((x) => `${x.name} (${x.why})`).join(', ')}.</p>}
        </>
      )}
      {radio.data && (
        <ul className={s.notes}>
          {radio.data.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function configureFrom(r: ApiRadio | undefined): void {
  const b = r?.bases.find((x) => x.sourceId === 'celestrak-gp');
  if (!b) return;
  const origin = Date.parse(r?.elementsObtained ?? b.obtainedAt ?? '');
  configure(b.mode === 'sample' ? 'sample' : 'live', Number.isNaN(origin) ? Date.now() : origin);
}
