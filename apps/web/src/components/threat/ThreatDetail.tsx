import type { ApiThreatDetail, ApiThreatLink, ApiThreatRefTo } from '@tesserae/core';
import { ArrowRight, ExternalLink, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, setParam } from '../../router';
import { Basis } from '../Basis';
import { TimeText } from '../TimeText';
import { TierMark } from '../TierMark';
import s from './ThreatDetail.module.css';

const open = (id: string) => setParam('open', id);

function RefButton({ r }: { r: ApiThreatRefTo }) {
  return (
    <button type="button" className="linklike" onClick={() => open(r.id)}>
      <span className={s.oid}>{r.officialId}</span> {r.label}
    </button>
  );
}

/** A paragraph that shows its first few lines until asked for the rest. */
function Clamped({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > 420;
  return (
    <div>
      <p className={`${s.description} ${!all && long ? s.clamped : ''}`}>{text}</p>
      {long && (
        <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'Read all of it'}
        </button>
      )}
    </div>
  );
}

function LinkList({ links, max = 8, statements = true }: { links: ApiThreatLink[]; max?: number; statements?: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? links : links.slice(0, max);
  return (
    <>
      <ul className={s.links}>
        {shown.map((l) => (
          <li key={`${l.id}-${l.via?.id ?? ''}`}>
            <div className={s.linkHead}>
              <button type="button" className="linklike" onClick={() => open(l.id)}>
                {l.type === 'vulnerability' ? (
                  <>
                    <span className={s.oid}>{l.officialId}</span>
                    {l.label !== l.officialId ? ` ${l.label}` : ''}
                  </>
                ) : (
                  <>
                    <span className={s.oid}>{l.officialId.length > 12 ? 'MISP' : l.officialId}</span> {l.label}
                  </>
                )}
              </button>
              {l.tier && <TierMark tier={l.tier} compact />}
            </div>
            {statements && l.statement && <p className={s.statement}>{l.statement}</p>}
            {l.via && l.type !== 'vulnerability' && (
              <p className={s.via}>
                The source named {l.via.officialId} {l.via.label}, which ATT&CK has since replaced.
              </p>
            )}
            {l.via && l.type === 'vulnerability' && (
              <p className={s.via}>
                Through <RefButton r={l.via} />
              </p>
            )}
            {l.refs.length > 0 && (
              <p className={s.refs}>
                {l.refs.slice(0, 3).map((r) =>
                  r.url ? (
                    <a key={r.name} href={r.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                      {r.name} <ExternalLink size={12} aria-hidden />
                    </a>
                  ) : (
                    <span key={r.name}>{r.name}</span>
                  ),
                )}
                {l.refs.length > 3 && <span className={s.faint}>and {l.refs.length - 3} more</span>}
              </p>
            )}
          </li>
        ))}
      </ul>
      {links.length > shown.length && (
        <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(true)}>
          Show all {links.length}
        </button>
      )}
    </>
  );
}

function Techniques({ t }: { t: ApiThreatDetail }) {
  const [all, setAll] = useState(false);
  const groups = all ? t.techniques : t.techniques.slice(0, 4);
  return (
    <section className={s.section} aria-label="Techniques">
      <h3 className={s.title}>
        Techniques <span className={s.count}>{t.techniqueCount}</span>
      </h3>
      <p className={s.help}>By tactic, in ATT&CK’s order. A technique that serves two tactics is listed under both.</p>
      <div className={s.tactics}>
        {groups.map((g) => (
          <div key={g.tactic?.id ?? 'none'} className={s.tactic}>
            <h4 className={s.sub}>
              {g.tactic ? g.tactic.label : 'No tactic stated'} <span className={s.count}>{g.techniques.length}</span>
            </h4>
            <ul className={s.chips}>
              {g.techniques.map((x) => (
                <li key={x.id}>
                  <button type="button" className={s.chip} onClick={() => open(x.id)} title={x.statement ?? undefined}>
                    <span className={s.oid}>{x.officialId}</span> {x.label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {t.techniques.length > groups.length && (
        <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(true)}>
          Show all {t.techniques.length} tactics
        </button>
      )}
    </section>
  );
}

const STATUS_TEXT = { current: null, revoked: 'Revoked', deprecated: 'Deprecated' } as const;

/** Actors, software and techniques: what links to what, each link as its source states it. */
export function ThreatDetail({ t, id }: { t: ApiThreatDetail; id: string }) {
  const isAttack = id.startsWith('attack:');
  return (
    <div className={s.stack}>
      {t.status !== 'current' && (
        <div className={s.status} role="note">
          <strong>{STATUS_TEXT[t.status]} by ATT&CK.</strong>{' '}
          {t.successor ? (
            <>
              Replaced by <RefButton r={t.successor} />. Links that name this ID are followed to it.
            </>
          ) : (
            'It has no successor; it stays so old references still resolve.'
          )}
        </div>
      )}

      <div className={s.actions}>
        <Link to={`/investigate?q=${encodeURIComponent(id)}`} className={s.investigate}>
          <Search size={15} aria-hidden /> Investigate and pivot from here
        </Link>
        <Basis basis={t.basis} />
        {t.release && <span className={s.faint}>ATT&CK {t.release}</span>}
      </div>

      {t.description && <Clamped text={t.description} />}

      {(t.aliases.length > 0 || t.tactics.length > 0 || t.platforms.length > 0 || t.parent || t.firstSeen) && (
        <dl className={s.facts}>
          {t.aliases.length > 0 && (
            <div>
              <dt>Other names</dt>
              <dd>{t.aliases.join(', ')}</dd>
            </div>
          )}
          {t.parent && (
            <div>
              <dt>Sub-technique of</dt>
              <dd>
                <RefButton r={t.parent} />
              </dd>
            </div>
          )}
          {t.tactics.length > 0 && (
            <div>
              <dt>Tactics</dt>
              <dd>{t.tactics.map((x) => x.label).join(', ')}</dd>
            </div>
          )}
          {t.platforms.length > 0 && (
            <div>
              <dt>Platforms</dt>
              <dd>{t.platforms.join(', ')}</dd>
            </div>
          )}
          {t.firstSeen && (
            <div>
              <dt>Seen, as ATT&CK states it</dt>
              <dd>
                {t.firstSeen.slice(0, 7)} to {t.lastSeen?.slice(0, 7) ?? 'not stated'}
              </dd>
            </div>
          )}
        </dl>
      )}

      {t.replaces.length > 0 && (
        <p className={s.help}>
          Replaces{' '}
          {t.replaces.map((r, i) => (
            <span key={r.id}>
              {i > 0 && ', '}
              <RefButton r={r} />
            </span>
          ))}
          , which ATT&CK revoked.
        </p>
      )}

      {t.vulnerabilities.length > 0 && (
        <section className={s.section} aria-label="Vulnerabilities named">
          <h3 className={s.title}>
            Vulnerabilities ATT&CK names <span className={s.count}>{t.vulnerabilities.length}</span>
          </h3>
          <p className={s.help}>Named in the text of a link, with the reports it cites. Tiers are Tesserae’s, from the vulnerability sources.</p>
          <LinkList links={t.vulnerabilities} max={6} />
        </section>
      )}

      {t.usedBy.length > 0 && (
        <section className={s.section} aria-label="Used by">
          <h3 className={s.title}>
            Used by <span className={s.count}>{t.usedBy.length}</span>
          </h3>
          <LinkList links={t.usedBy} max={8} statements={t.type !== 'technique'} />
        </section>
      )}

      {t.techniques.length > 0 && <Techniques t={t} />}

      {t.software.length > 0 && (
        <section className={s.section} aria-label="Software">
          <h3 className={s.title}>
            Software it uses <span className={s.count}>{t.software.length}</span>
          </h3>
          <ul className={s.chips}>
            {t.software.map((x) => (
              <li key={x.id}>
                <button type="button" className={s.chip} onClick={() => open(x.id)}>
                  {x.label}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(t.campaigns.length > 0 || t.attributedTo.length > 0) && (
        <section className={s.section} aria-label="Campaigns and attribution">
          <h3 className={s.title}>{t.campaigns.length ? 'Campaigns attributed to it' : 'Attributed to'}</h3>
          <LinkList links={t.campaigns.length ? t.campaigns : t.attributedTo} max={6} />
        </section>
      )}

      {t.subtechniques.length > 0 && (
        <section className={s.section} aria-label="Sub-techniques">
          <h3 className={s.title}>
            Sub-techniques <span className={s.count}>{t.subtechniques.length}</span>
          </h3>
          <ul className={s.chips}>
            {t.subtechniques.map((x) => (
              <li key={x.id}>
                <button type="button" className={s.chip} onClick={() => open(x.id)}>
                  <span className={s.oid}>{x.officialId}</span> {x.label}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {t.misp.length > 0 && (
        <section className={s.section} aria-label="Links MISP states">
          <h3 className={s.title}>{isAttack ? 'MISP actors linked to it' : 'What MISP links it to in ATT&CK'}</h3>
          <p className={s.help}>Each line is MISP’s own statement. Tesserae keeps every one of these separate.</p>
          <LinkList links={t.misp} max={6} />
        </section>
      )}

      {t.news.length > 0 && (
        <section className={s.section} aria-label="Named in news">
          <h3 className={s.title}>
            Named in news headlines <span className={s.count}>{t.newsTotal}</span>
          </h3>
          <p className={s.help}>
            Stored headlines that use one of its names. A matching name shows the headline uses it, not that the story is about this entry.
          </p>
          <ul className={s.links}>
            {t.news.map((h) => (
              <li key={h.id} className={s.same}>
                {h.url ? (
                  <a href={h.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                    {h.title} <ExternalLink size={12} aria-hidden />
                  </a>
                ) : (
                  <span>{h.title}</span>
                )}
                <span className={s.faint}>
                  {h.publisher} · {h.dated ? <TimeText iso={h.time} /> : <>undated, first held <TimeText iso={h.time} /></>} · uses “{h.matched}”
                  {h.sharedWith > 0 ? `, a name ${h.sharedWith === 1 ? 'one other entry also carries' : `${h.sharedWith} other entries also carry`}` : ''}
                </span>
              </li>
            ))}
          </ul>
          {t.newsTotal > t.news.length && <p className={s.faint}>The {t.news.length} newest of {t.newsTotal} are shown.</p>}
        </section>
      )}

      {t.sameName.length > 0 && (
        <section className={s.section} aria-label="Shares a name">
          <h3 className={s.title}>Shares a name with</h3>
          <p className={s.help}>
            Not evidence of being the same thing. Vendors reuse and reassign names, so these are kept apart; any link a source states is shown above.
          </p>
          <ul className={s.links}>
            {t.sameName.map((x) => (
              <li key={x.id} className={s.same}>
                <button type="button" className="linklike" onClick={() => open(x.id)}>
                  {x.label}
                </button>
                <span className={s.faint}>
                  {x.type === 'actor' ? 'MISP actor' : x.type} <ArrowRight size={12} aria-hidden /> {x.statement}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {t.notes.length > 0 && (
        <ul className={s.notes}>
          {t.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
