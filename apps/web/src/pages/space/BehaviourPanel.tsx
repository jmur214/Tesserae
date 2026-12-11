import { useApproaches, useReentries } from '../../api';
import { Basis } from '../../components/Basis';
import { Panel } from '../../components/Panel';
import { TYPE_LABEL } from '../../orbit/format';
import { setParam } from '../../router';
import s from './Space.module.css';

const open = (id: number) => setParam('open', `sat:${id}`);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateText = (d: string) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** Objects that stay together, and what Tesserae cannot yet judge. */
export function BehaviourPanel() {
  const q = useApproaches();
  const sc = q.data?.screening;
  const co = sc?.coLocated ?? [];
  const surprising = co.filter((c) => !c.catalogueDocked);
  const docked = co.filter((c) => c.catalogueDocked);
  return (
    <Panel
      title="Behaviour"
      subtitle="What the elements say objects are doing. Estimates, not observations."
      id="behaviour"
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      footer={sc?.basis && <Basis basis={sc.basis} />}
    >
      <h3 className={s.subhead}>Staying together</h3>
      {sc?.status === 'running' ? (
        <p className={s.help}>Tesserae’s screening is running…</p>
      ) : co.length === 0 ? (
        <p className={s.empty}>No object stays within 2 km of a crewed station or a watched object.</p>
      ) : (
        <>
          {surprising.length > 0 && (
            <ul className={s.behaviour}>
              {surprising.map((c) => (
                <li key={`${c.primary.noradId}:${c.secondary.noradId}`}>
                  <button type="button" className="linklike" onClick={() => open(c.secondary.noradId)}>
                    {c.secondary.name}
                  </button>{' '}
                  <span className={s.faint}>({c.secondary.noradId})</span> stays within <strong>{c.maxKm.toFixed(1)} km</strong> of {c.primary.name}, but the
                  catalogue does not record it as docked.
                </li>
              ))}
            </ul>
          )}
          {docked.length > 0 && (
            <p className={s.behaviourDocked}>
              {docked.length} {docked.length === 1 ? 'object' : 'objects'} docked as the catalogue also records:{' '}
              {docked.map((c, i) => (
                <span key={c.secondary.noradId}>
                  {i > 0 && ', '}
                  <button type="button" className="linklike" onClick={() => open(c.secondary.noradId)}>
                    {c.secondary.name}
                  </button>{' '}
                  to {c.primary.name.replace(/ \(.*\)$/, '')}
                </span>
              ))}
              .
            </p>
          )}
          <p className={s.help}>
            “Staying together” means never more than 2 km apart over the first orbit of the screening window. No standard published method for this was found, so treat it as
            an unvalidated rule of thumb.
          </p>
        </>
      )}
      <h3 className={s.subhead}>Manoeuvres</h3>
      <p className={s.gap}>
        Not assessed yet. Spotting a manoeuvre needs successive element sets for the same object, and Tesserae does not yet keep that history. Space-Track’s history needs an
        account.
      </p>
    </Panel>
  );
}

export function ReentriesPanel() {
  const q = useReentries();
  const d = q.data;
  return (
    <Panel
      title="Re-entries"
      subtitle={d?.window ? `${d.recent.length} objects re-entered between ${dateText(d.window.from)} and ${dateText(d.window.to)}, by the catalogue.` : undefined}
      id="reentries"
      state={q.isPending ? 'loading' : q.isError ? 'failed' : d && (d.recent.length || d.low.length) ? 'ready' : 'empty'}
      emptyText="No re-entry or low orbit in the data held."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      footer={d?.basis && <Basis basis={d.basis} />}
    >
      {d && (
        <>
          <h3 className={s.subhead}>Most recent</h3>
          <ul className={s.reentries}>
            {d.recent.slice(0, 6).map((x) => (
              <li key={x.noradId}>
                <span className={s.reDate}>{dateText(x.decayDate)}</span>
                <span>
                  <button type="button" className="linklike" onClick={() => open(x.noradId)}>
                    {x.name}
                  </button>{' '}
                  <span className={s.faint}>
                    {TYPE_LABEL[x.type]?.toLowerCase() ?? x.type}
                    {x.owner ? `, ${x.owner.name ?? x.owner.code}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {d.low.length > 0 && (
            <>
              <h3 className={s.subhead}>Lowest orbits held, by perigee</h3>
              <ul className={s.reentries}>
                {d.low.slice(0, 5).map((x) => (
                  <li key={x.noradId}>
                    <span className={s.reDate}>{Math.round(x.perigeeKm)} km</span>
                    <span>
                      <button type="button" className="linklike" onClick={() => open(x.noradId)}>
                        {x.name}
                      </button>{' '}
                      <span className={s.faint}>highest point {Math.round(x.apogeeKm)} km</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className={s.help}>{d.lowNote}</p>
            </>
          )}
        </>
      )}
    </Panel>
  );
}
