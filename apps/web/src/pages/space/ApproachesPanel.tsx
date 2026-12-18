import type { ApiBasis, ApiSocratesApproach } from '@tesserae/core';
import { useApproaches } from '../../api';
import { Basis } from '../../components/Basis';
import { ExportMenu } from '../../components/ExportMenu';
import { Panel } from '../../components/Panel';
import type { Row } from '../../export';
import { Link } from '../../router';
import { dayTime, km, TYPE_LABEL } from '../../orbit/format';
import s from './Space.module.css';

const WHY: Record<ApiSocratesApproach['why'], string> = { crewed: 'Crewed station', watched: 'Watched', radio: 'Radio satellite', closest: 'Closest in the list' };

/** CelesTrak's list as held, every pair, with Tesserae's own figure beside each where it has one. */
const approachRows = (items: ApiSocratesApproach[], basis: ApiBasis): Row[] =>
  items.map((x) => ({
    why: WHY[x.why],
    object_a: x.a.name,
    norad_a: x.a.noradId,
    elements_epoch_a: x.a.elementsEpoch,
    object_b: x.b.name,
    norad_b: x.b.noradId,
    type_b: x.b.type,
    elements_epoch_b: x.b.elementsEpoch,
    celestrak_tca: x.tca,
    celestrak_range_km: x.rangeKm,
    speed_km_s: x.speedKmS,
    tesserae_tca: x.ours?.tca,
    tesserae_miss_km: x.ours ? Math.round(x.ours.missKm * 1000) / 1000 : null,
    tesserae_lacks_elements_for: x.oursMissing.join(' '),
    source: basis.sourceName,
    mode: basis.mode,
    data_time: basis.dataTime,
    obtained_at: basis.obtainedAt,
  }));

export function ApproachesPanel() {
  const q = useApproaches();
  const soc = q.data?.socrates;
  const sc = q.data?.screening;
  const items = (soc?.items ?? []).filter((x) => x.why !== 'closest').slice(0, 5);
  return (
    <Panel
      title="Close approaches"
      subtitle="CelesTrak’s screening of the whole public catalogue, with Tesserae’s own figure beside each."
      id="approaches"
      state={q.isPending ? 'loading' : q.isError ? 'failed' : items.length ? 'ready' : 'empty'}
      emptyText="CelesTrak’s list has no approach to a crewed station, watched object or radio satellite."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      footer={soc && <Basis basis={soc.basis} />}
      actions={
        soc && soc.items.length ? (
          <ExportMenu name="close-approaches" rows={() => approachRows(soc.items, soc.basis)} meta={{ note: 'Screening figures from public elements: good to about a kilometre at best. No collision probability.' }} />
        ) : null
      }
    >
      <ul className={s.approaches}>
        {items.map((x) => {
          // The server puts the station, watched or radio object first.
          const [p, o] = [x.a, x.b];
          return (
            <li key={x.key} className={s.approach}>
              <p className={s.faint}>{WHY[x.why]}</p>
              <p className={s.pair}>
                {p.name} and {o.name}{' '}
                <span className={s.faint}>
                  ({o.noradId}
                  {o.type ? `, ${TYPE_LABEL[o.type]?.toLowerCase() ?? o.type}` : ''})
                </span>
              </p>
              <p className={s.figures}>
                <span>
                  CelesTrak <strong>{km(x.rangeKm)} km</strong> at {dayTime(x.tca)} UTC, {x.speedKmS.toFixed(1)} km/s
                </span>
                <span>
                  {x.ours ? (
                    <>
                      Tesserae <strong>{km(x.ours.missKm)} km</strong> at {x.ours.tca.slice(11, 19)}
                    </>
                  ) : x.oursMissing.length ? (
                    `Tesserae holds no elements for ${x.oursMissing.join(', ')}`
                  ) : (
                    'Tesserae finds no approach within 100 km then'
                  )}
                </span>
              </p>
              {!x.oursMissing.length && (
                <Link to={`/orbit?replay=${p.noradId}-${o.noradId}`} className={s.replayLink}>
                  Replay on the globe
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {sc && sc.status === 'ready' && (
        <p className={s.screened}>
          Tesserae’s own screening of {sc.primaries.map((x) => x.name).join(' and ')} against {sc.held.toLocaleString('en-GB')} element sets found{' '}
          <strong>
            {sc.approaches.length} {sc.approaches.length === 1 ? 'approach' : 'approaches'} under {sc.thresholdKm} km
          </strong>{' '}
          in three days. <Link to="/orbit">Open the Orbit screen</Link>
        </p>
      )}
      {sc && sc.status === 'running' && <p className={s.screened}>Tesserae’s own screening is running…</p>}
      <p className={s.help}>
        Public elements are good to roughly a kilometre at best and degrade by kilometres a day, so these are screening figures. No collision probability is shown: it needs
        data only operators hold.{soc?.subset ? ` ${soc.subset}` : ''}
      </p>
    </Panel>
  );
}
