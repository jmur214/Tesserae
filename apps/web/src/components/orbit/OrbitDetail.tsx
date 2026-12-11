import type { ApiElements, ApiOrbitDetail } from '@tesserae/core';
import { Check, Copy, Globe2 } from 'lucide-react';
import { useState } from 'react';
import { dayTime, km } from '../../orbit/format';
import { Link } from '../../router';
import { Basis } from '../Basis';
import s from './OrbitDetail.module.css';

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={s.copy}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {done ? 'Copied' : label}
    </button>
  );
}

const ommText = (e: ApiElements) => e.omm.map(([k, v]) => `${k} = ${v}`).join('\n');

function Elements({ e }: { e: ApiElements }) {
  return (
    <div className={s.block}>
      <dl className={s.facts}>
        <div>
          <dt>Height</dt>
          <dd>
            {Math.round(e.perigeeKm).toLocaleString('en-GB')}–{Math.round(e.apogeeKm).toLocaleString('en-GB')} km
          </dd>
        </div>
        <div>
          <dt>Period</dt>
          <dd>{e.periodMin.toFixed(1)} min</dd>
        </div>
        <div>
          <dt>Inclination</dt>
          <dd>{e.inclinationDeg.toFixed(2)}°</dd>
        </div>
        <div>
          <dt>Eccentricity</dt>
          <dd>{e.eccentricity.toFixed(5)}</dd>
        </div>
      </dl>
      <p className={s.help}>
        Mean elements at epoch {e.epochText} UTC, from the “{e.group}” download. Heights are above the equator from mean elements, so they are approximate.
      </p>
      {e.sgp4Error && <p className={s.warn}>SGP4 refuses these elements: {e.sgp4Error}</p>}
      <div className={s.copyRow}>
        <CopyButton text={ommText(e)} label="Copy OMM" />
        {e.tle && <CopyButton text={`${e.name}\n${e.tle[0]}\n${e.tle[1]}`} label="Copy two-line set" />}
      </div>
      <details className={s.raw}>
        <summary>Raw elements</summary>
        {e.tle && <pre className={s.mono}>{`${e.tle[0]}\n${e.tle[1]}`}</pre>}
        <pre className={s.mono}>{ommText(e)}</pre>
        {!e.tle && <p className={s.help}>No two-line set: this object is not in a group CelesTrak publishes that way, or its number is too large for the format.</p>}
      </details>
      <Basis basis={e.basis} />
    </div>
  );
}

/** The orbit part of a satellite's detail panel: elements, owner, radio and close approaches. */
export function OrbitDetail({ o, id }: { o: ApiOrbitDetail; id: number }) {
  return (
    <section className={s.section} aria-label="Orbit">
      <h3 className={s.title}>Orbit</h3>
      {o.owner && (
        <p>
          <span className={s.label}>Owner</span> {o.owner.name ?? o.owner.code}
          {o.owner.name && <span className={s.faint}> ({o.owner.code}, the catalogue’s code)</span>}
        </p>
      )}
      {o.elements ? <Elements e={o.elements} /> : <p className={s.help}>{o.noElements}</p>}
      {o.elements && (
        <Link to={`/orbit?sat=${id}`} className={s.globe}>
          <Globe2 size={15} aria-hidden /> Show on the globe
        </Link>
      )}

      {o.radio && (
        <div className={s.block}>
          <h4 className={s.sub}>Radio</h4>
          <ul className={s.list}>
            {o.radio.downlinks.map((d) => (
              <li key={`${d.hz}-${d.mode}`}>
                <strong>{(d.hz / 1e6).toFixed(3)} MHz</strong> {d.mode}{' '}
                <span className={s.faint}>
                  · {d.rank === 'operator' ? 'the operator' : d.rank === 'heard' ? 'heard recently' : 'listed only'}
                  {d.inUse === false ? ', not in use' : d.inUse === true ? ', in use' : ''}
                  {!d.inRtlSdrRange ? ', outside an RTL-SDR’s range' : ''}
                </span>
              </li>
            ))}
          </ul>
          <Link to="/space#passes">Plan passes over your receiver</Link>
        </div>
      )}

      {(o.approaches.length > 0 || o.own.length > 0) && (
        <div className={s.block}>
          <h4 className={s.sub}>Close approaches</h4>
          <ul className={s.list}>
            {o.approaches.slice(0, 4).map((x) => {
              const other = x.a.noradId === id ? x.b : x.a;
              return (
                <li key={x.key}>
                  {other.name} <span className={s.faint}>({other.noradId})</span>: CelesTrak <strong>{km(x.rangeKm)} km</strong> at {dayTime(x.tca)} UTC
                  <span className={s.faint}>
                    ;{' '}
                    {x.ours
                      ? `Tesserae ${km(x.ours.missKm)} km at ${x.ours.tca.slice(11, 19)}`
                      : x.oursMissing.length
                        ? `Tesserae holds no elements for ${x.oursMissing.join(', ')}`
                        : 'Tesserae finds no approach within 100 km then'}
                  </span>{' '}
                  {!x.oursMissing.length && <Link to={`/orbit?replay=${x.a.noradId}-${x.b.noradId}`}>Replay</Link>}
                </li>
              );
            })}
            {o.own.slice(0, 4).map((x) => {
              const other = x.primary.noradId === id ? x.secondary : x.primary;
              return (
                <li key={x.key}>
                  {other.name} <span className={s.faint}>({other.noradId})</span>: Tesserae <strong>{km(x.missKm)} km</strong> at {dayTime(x.tca, 3)} UTC{' '}
                  <Link to={`/orbit?replay=${x.primary.noradId}-${x.secondary.noradId}`}>Replay</Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {o.coLocated.length > 0 && (
        <div className={s.block}>
          <h4 className={s.sub}>Staying together</h4>
          <ul className={s.list}>
            {o.coLocated.map((c) => {
              const other = c.primary.noradId === id ? c.secondary : c.primary;
              return (
                <li key={`${c.primary.noradId}-${c.secondary.noradId}`}>
                  {other.name} <span className={s.faint}>({other.noradId})</span> stays within {c.maxKm.toFixed(1)} km
                  {c.catalogueDocked ? ', docked as the catalogue records' : ', not recorded as docked'}.
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
