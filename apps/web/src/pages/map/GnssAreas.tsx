/**
 * The areas the live GNSS layer samples: the built-in hot spots until you
 * choose your own. Each costs requests of a shared daily allowance, so the
 * cost is stated beside the list. Changes apply from the next run.
 */
import type { ApiGnssArea, ApiGnssAreas } from '@tesserae/core';
import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useGnssAreas, useSetGnssAreas } from '../../api';
import s from './Map.module.css';

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;

const every = (seconds: number) => (seconds === 3600 ? 'every hour' : seconds % 3600 === 0 ? `every ${seconds / 3600} hours` : `every ${Math.round(seconds / 60)} minutes`);

function cost(d: ApiGnssAreas): string {
  const what = d.areas.length === 1 ? 'One area' : `${n(d.areas.length)} areas`;
  return `${what}, ${d.snapshots} snapshots each, ${every(d.runEverySeconds)}: ${n(d.requestsPerDay)} requests a day of adsb.lol’s ${n(d.dailyAllowance)}, which every program on this network address shares.`;
}

function AddArea({ d, onAdd, busy }: { d: ApiGnssAreas; onAdd: (a: ApiGnssArea) => void; busy: boolean }) {
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [radius, setRadius] = useState(String(Math.min(150, d.maxRadiusNm)));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onAdd({ name: name.trim(), lat: Number(lat), lon: Number(lon), radiusNm: Number(radius) });
  };
  const ok = name.trim() && lat.trim() && lon.trim() && radius.trim() && [lat, lon, radius].every((v) => Number.isFinite(Number(v)));
  return (
    <form className={s.areaForm} onSubmit={submit} aria-label="Add an area">
      <label>
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Eastern Baltic" />
      </label>
      <label>
        <span>Latitude</span>
        <input value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" placeholder="57.5" aria-describedby="area-coords" />
      </label>
      <label>
        <span>Longitude</span>
        <input value={lon} onChange={(e) => setLon(e.target.value)} inputMode="decimal" placeholder="24.0" aria-describedby="area-coords" />
      </label>
      <label>
        <span>Radius, nautical miles</span>
        <input value={radius} onChange={(e) => setRadius(e.target.value)} inputMode="numeric" />
      </label>
      <p id="area-coords" className={s.faint}>
        Degrees, north and east positive. Radius {d.minRadiusNm} to {d.maxRadiusNm}.
      </p>
      <button type="submit" className={s.button} disabled={!ok || busy}>
        Add area
      </button>
    </form>
  );
}

export function GnssAreas() {
  const q = useGnssAreas();
  const set = useSetGnssAreas();
  const [adding, setAdding] = useState(false);
  const d = q.data;
  if (q.isError) return <p className={s.failed}>The sampled areas could not be read.</p>;
  if (!d) return null;
  const save = (areas: ApiGnssArea[]) => set.mutate(areas, { onSuccess: () => setAdding(false) });
  return (
    <section className={s.areas} aria-label="Areas sampled">
      <div className={s.areasHead}>
        <h3>Areas sampled</h3>
        <span className={s.faint}>{d.chosen ? 'Your choice' : 'Built-in hot spots'}</span>
      </div>
      {d.areas.length ? (
        <ul className={s.areaList}>
          {d.areas.map((a, i) => (
            <li key={a.name}>
              <div>
                <span>{a.name}</span>
                <span className={s.faint}>
                  {n(a.radiusNm)} nautical miles around {deg(a.lat, 'N', 'S')}, {deg(a.lon, 'E', 'W')}
                </span>
              </div>
              <button type="button" className={s.close} aria-label={`Stop sampling ${a.name}`} disabled={set.isPending} onClick={() => save(d.areas.filter((_, j) => j !== i))}>
                <X size={16} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.muted}>No areas: nothing is sampled.</p>
      )}
      <p className={s.faint}>{d.areas.length ? cost(d) : `Each area costs ${n(d.snapshots * Math.round(86_400 / d.runEverySeconds))} requests a day of adsb.lol’s ${n(d.dailyAllowance)}.`}</p>
      <p className={s.faint}>
        {d.offline ? 'This server runs offline, so nothing is sampled: the stored run is shown. Areas you set here are used once it collects live.' : 'Changes apply from the next run; nothing is fetched now.'}
      </p>
      {set.error && (
        <p className={s.failed} role="alert">
          Not changed: {set.error.message}.
        </p>
      )}
      {((d.areas.length < d.maxAreas && !adding) || d.chosen) && (
      <div className={s.actions}>
        {d.areas.length < d.maxAreas && !adding && (
          <button type="button" className={s.button} onClick={() => setAdding(true)}>
            Add an area
          </button>
        )}
        {d.chosen && (
          <button type="button" className={s.button} disabled={set.isPending} onClick={() => set.mutate(null)}>
            Use the built-in hot spots
          </button>
        )}
      </div>
      )}
      {d.areas.length >= d.maxAreas && <p className={s.faint}>At most {d.maxAreas} areas, to leave most of the allowance free.</p>}
      {adding && d.areas.length < d.maxAreas && <AddArea d={d} busy={set.isPending} onAdd={(a) => save([...d.areas, a])} />}
    </section>
  );
}
