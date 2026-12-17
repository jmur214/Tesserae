import type { ApiItem, ApiItemLink } from '@tesserae/core';
import { ExternalLink, Search } from 'lucide-react';
import { useState } from 'react';
import { ApiError, useItem } from '../api';
import { exportList } from '../export';
import { Link, setParam } from '../router';
import { displayId, isIndicatorId } from './Indicator';
import { Basis } from './Basis';
import { Facts } from './Fact';
import { SeverityMark } from './SeverityMark';
import { TimeText } from './TimeText';
import { WatchButton } from './WatchButton';
import { AddToCase } from './AddToCase';
import { VulnUrgency } from './vuln/VulnUrgency';
import { OrbitDetail } from './orbit/OrbitDetail';
import { ThreatDetail } from './threat/ThreatDetail';
import { FindingDetail } from './fusion/FindingPieces';
import s from './ItemDetail.module.css';

const RELATION: Record<string, { out: string; in: string }> = {
  about: { out: 'About', in: 'Events about it' },
  covers: { out: 'Covers', in: 'Covered by advisories' },
  mentions: { out: 'Mentions', in: 'Mentioned in reports' },
  'launches-from': { out: 'Launches from', in: 'Launches from here' },
  affects: { out: 'Affects', in: 'Vulnerabilities in it' },
};
const relationLabel = (l: ApiItemLink) => RELATION[l.relation]?.[l.direction] ?? `${l.relation} (${l.direction === 'out' ? 'to' : 'from'})`;

const open = (id: string) => setParam('open', id);

/** A vulnerability is named by its ID first, then its title when a source gives one. */
function linkText(l: ApiItemLink): string {
  if (l.kind !== 'cve') return l.label ?? l.id;
  const cve = l.id.slice('cve:'.length);
  return l.label && l.label !== cve ? `${cve}: ${l.label}` : cve;
}

function Links({ links }: { links: ApiItemLink[] }) {
  const [all, setAll] = useState<Record<string, boolean>>({});
  const groups = new Map<string, ApiItemLink[]>();
  for (const l of links) groups.set(relationLabel(l), [...(groups.get(relationLabel(l)) ?? []), l]);
  return (
    <div className={s.groups}>
      {[...groups].map(([label, items]) => {
        const shown = all[label] ? items : items.slice(0, 8);
        return (
          <div key={label}>
            <h4 className={s.groupTitle}>
              {label} <span className={s.count}>{items.length}</span>
            </h4>
            <ul className={s.links}>
              {shown.map((l) => (
                <li key={`${l.id}-${l.relation}-${l.direction}`}>
                  <button type="button" className="linklike" onClick={() => open(l.id)}>
                    {linkText(l)}
                  </button>
                  {l.time && (
                    <span className={s.faint}>
                      {' '}
                      · <TimeText iso={l.time} />
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {items.length > shown.length && (
              <button type="button" className={`linklike ${s.more}`} onClick={() => setAll({ ...all, [label]: true })}>
                Show all {items.length}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Body({ item }: { item: ApiItem }) {
  const where = item.location ? `${item.location.lat.toFixed(2)}, ${item.location.lon.toFixed(2)}` : null;
  return (
    <div className={s.stack}>
      <div className={s.lead}>
        {item.summary && <p className={s.summary}>{item.summary}</p>}
        <div className={s.meta}>
          {item.severity && <SeverityMark level={item.severity} />}
          {item.when ? (
            <span>{item.when}</span>
          ) : (
            item.time && (
              <span>
                <TimeText iso={item.time} day={item.day} />
              </span>
            )
          )}
          {where && (
            <span title="As the source reports it">
              {where}
              {item.location?.note && `, ${item.location.note}`}
            </span>
          )}
          <code className={s.id}>{displayId(item.id)}</code>
        </div>
        <div className={s.actions}>
          {isIndicatorId(item.id) && (
            <Link to={`/investigate?q=${encodeURIComponent(item.id)}`} className={s.secondary + ' ' + s.withIcon}>
              <Search size={14} aria-hidden /> Investigate
            </Link>
          )}
          {!item.finding && (
            <>
              <WatchButton id={item.id} watched={item.watched} />
              <AddToCase subjectId={item.id} label={item.label} />
            </>
          )}
          <button
            type="button"
            className={s.secondary}
            onClick={() => exportList(item.id.replace(/[^a-z0-9]+/gi, '-'), 'json', [], { item })}
          >
            Download JSON
          </button>
        </div>
      </div>

      {item.vuln && <VulnUrgency v={item.vuln} />}

      {item.orbit && <OrbitDetail o={item.orbit} id={Number(item.id.slice('sat:'.length))} />}

      {item.threat && <ThreatDetail t={item.threat} id={item.id} />}

      {item.finding && <FindingDetail f={item.finding} />}

      {item.attention.length > 0 && (
        <section className={s.raised} aria-label="On the brief">
          <h3 className={s.sectionTitle}>On the brief</h3>
          <ul>
            {item.attention.map((a) => (
              <li key={a.rule + a.headline}>
                <SeverityMark level={a.severity} />
                <span>{a.headline}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!item.finding && (
        <section>
          <h3 className={s.sectionTitle}>
            What the sources say <span className={s.count}>{item.statements.length}</span>
          </h3>
          {item.statements.length === 0 ? (
            <p className={s.faint}>
              {item.kind === 'product'
                ? 'This is an entry in Tesserae’s own watchlist of space software, not a statement from a source. The vulnerabilities below are linked to it by OSV’s records or by the CVE records themselves; the Methods page says how.'
                : 'No source has made a statement about this yet. It is known only as a place other items point to.'}
            </p>
          ) : (
            <div className={s.statements}>
              {item.statements.map((st, i) => (
                <article key={`${st.basis.sourceId}-${i}`} className={s.statement}>
                  <header className={s.statementHead}>
                    <Basis basis={st.basis} />
                    {st.url && (
                      <a href={st.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={s.external}>
                        Record at source <ExternalLink size={13} aria-hidden />
                      </a>
                    )}
                  </header>
                  <Facts facts={st.facts} />
                  <p className={s.licence}>Licence: {st.licence}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {item.links.length > 0 && (
        <section>
          <h3 className={s.sectionTitle}>Related</h3>
          <Links links={item.links} />
        </section>
      )}

      {!item.finding && (
        <section>
          <h3 className={s.sectionTitle}>History</h3>
          {item.journal.length === 0 ? (
            <p className={s.faint}>No change recorded. Changes are recorded from the second time a source is read, so the first reading is the baseline.</p>
          ) : (
            <ol className={s.history}>
              {item.journal.map((j) => (
                <li key={j.id}>
                  <span className={s.when}>
                    <TimeText iso={j.at} />
                  </span>
                  <span>{j.summary}</span>
                  <span className={s.faint}>{j.basis.sourceName}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}

/** Anything that can be opened from a list: what each source says about it, what it links to, and how it changed. */
export function ItemDetail({ id }: { id: string }) {
  const q = useItem(id);
  if (q.isPending) {
    return (
      <div className={s.loading} aria-label="Loading">
        <span />
        <span />
        <span />
      </div>
    );
  }
  if (q.error instanceof ApiError && q.error.status === 404) {
    return (
      <div className={s.stack}>
        <p>Nothing is stored about this yet.</p>
        <p className={s.faint}>
          No source has said anything about <code>{displayId(id)}</code>. Nothing was looked up: Tesserae only reads what its sources have already
          published.
        </p>
      </div>
    );
  }
  if (q.isError) {
    return (
      <div role="alert" className={s.stack}>
        <p className={s.failed}>This item could not load.</p>
        <p className={s.faint}>{(q.error as Error).message}</p>
        <button type="button" className={s.secondary} onClick={() => void q.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  return <Body item={q.data} />;
}
