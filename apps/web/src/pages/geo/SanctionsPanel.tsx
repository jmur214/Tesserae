import type { ApiSanctionsPanel } from '@tesserae/core';
import { Basis } from '../../components/Basis';
import { Panel } from '../../components/Panel';
import { TimeText } from '../../components/TimeText';
import { Link } from '../../router';
import { countryHref } from './CountryFinder';
import s from './Geo.module.css';

const num = (n: number) => n.toLocaleString('en-GB');
/** "OFAC SDN list" → "OFAC SDN", "UK Sanctions List" → "UK", the EU's → "EU", the UN's → "UN": the lists are named in full above. */
const shortName = (name: string) =>
  name.replace(/^UK Sanctions List$/, 'UK').replace(/^EU financial sanctions list$/i, 'EU').replace(/^UN Security Council Consolidated List$/, 'UN').replace(/ list$/i, '');

/** The sanctions lists held: what each holds, its newest listings, and the countries they name most. */
export function SanctionsPanel({ panel, loading }: { panel: ApiSanctionsPanel | undefined; loading: boolean }) {
  const lists = panel?.lists ?? [];
  const subset = lists.some((l) => l.subset);
  return (
    <Panel
      title="Sanctions lists"
      subtitle="Who the lists name, by country: an entity’s address, a person’s nationality, a ship’s flag."
      state={loading ? 'loading' : lists.length ? 'ready' : 'empty'}
      emptyText={panel?.notes[0] ?? 'No sanctions list is held.'}
      sample={subset ? 'Stored samples: the bundled ones are subsets of their lists, so their counts describe the subsets.' : undefined}
    >
      <ul className={s.lists}>
        {lists.map((l) => (
          <li key={l.sourceId} className={s.list}>
            <p className={s.listHead}>
              <span className={s.listName}>{l.name}</span>
              <span className={s.listCount}>
                {num(l.entries)} listings held{l.placed < l.entries ? `, ${num(l.placed)} naming a country` : ''}
              </span>
            </p>
            <p className={s.listBasis}>
              <Basis basis={l.basis} />
            </p>
            {l.sampleNote && <p className={s.small}>{l.sampleNote}</p>}
            {l.recentCount === null ? (
              <p className={s.small}>This list carries no listing dates, so it has no recent listings here.</p>
            ) : l.recent.length ? (
              <>
                <p className={s.subhead}>
                  Listed in the 90 days before the list’s date: {num(l.recentCount)}
                </p>
                <ul className={s.recent}>
                  {l.recent.map((r) => (
                    <li key={r.id}>
                      <Link to={`/investigate?q=${encodeURIComponent(r.id)}`}>{r.label}</Link>
                      <span className={s.small}>
                        {' '}
                        {r.detail} · <TimeText iso={r.time} day />
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className={s.small}>Nothing listed in the 90 days before the list’s date.</p>
            )}
          </li>
        ))}
      </ul>
      {panel && panel.countries.length > 0 && (
        <>
          <h3 className={s.subhead}>Countries the lists name most</h3>
          <p className={s.small}>Per list: listings that name the country by address or nationality, then ships under its flag.</p>
          <ol className={s.sancCountries}>
            {panel.countries.map((c) => (
              <li key={c.iso2}>
                <Link to={countryHref(c.iso2)} className={s.leaderName}>
                  {c.name}
                </Link>
                <ul className={s.byList}>
                  {c.byList
                    .filter((b) => b.named || b.flagged)
                    .map((b) => (
                      <li key={b.sourceId}>
                        <span className={s.byListName}>{shortName(lists.find((l) => l.sourceId === b.sourceId)?.name ?? b.sourceId)}</span>
                        <span>
                          {[b.named ? `${num(b.named)} named` : null, b.flagged ? `${num(b.flagged)} ${b.flagged === 1 ? 'ship' : 'ships'}` : null].filter(Boolean).join(' · ')}
                        </span>
                      </li>
                    ))}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
      {panel && (
        <ul className={s.notes}>
          {panel.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
