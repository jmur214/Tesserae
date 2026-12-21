/**
 * Fusion: what more than one kind of evidence agrees on. Each finding comes
 * from a written rule; the rules are tested on documented past events and
 * on controls where nothing should be found, and the page shows both.
 */
import { EVIDENCE_KIND_LABEL, type ApiFinding, type ApiFindings, type ApiFusionExamined, type ApiFusionRule, type ApiReplay } from '@tesserae/core';
import { CircleCheck, CircleX, ExternalLink } from 'lucide-react';
import { useFindings, useReplays } from '../../api';
import { BasisList } from '../../components/Basis';
import { Corroboration, KindChips, offsetText } from '../../components/fusion/FindingPieces';
import { Panel } from '../../components/Panel';
import { TimeText } from '../../components/TimeText';
import { useMapLink } from '../../mapLinks';
import { Link, setParam } from '../../router';
import p from '../Page.module.css';
import s from './FusionPage.module.css';

const num = (n: number) => n.toLocaleString('en-GB');
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const open = (id: string) => setParam('open', id);

function FindingCard({ f, mapHref }: { f: ApiFinding; mapHref: string | null }) {
  return (
    <article className={s.card}>
      <div className={s.cardHead}>
        <Corroboration f={f} />
        <KindChips kinds={f.kinds} />
      </div>
      <h3 className={s.cardTitle}>
        <button type="button" className="linklike" onClick={() => open(f.id)}>
          {f.headline}
        </button>
      </h3>
      <p className={s.meta}>
        <TimeText iso={f.time} />
        {f.place && <> · {f.place}</>}
      </p>
      <ul className={s.pieceLines}>
        {f.pieces.map((x, i) => (
          <li key={`${x.kind}-${i}`} className={x.counted ? '' : s.uncounted}>
            <span className={s.pieceRole}>{x.role === 'anchor' ? 'Started from' : EVIDENCE_KIND_LABEL[x.kind]}</span>
            <span>
              {x.label}
              {x.role === 'support' && (
                <span className={s.faint}>
                  {' '}
                  · {[x.timing ?? (x.offsetSeconds == null ? null : offsetText(x.offsetSeconds)), x.distanceKm == null ? null : `${num(x.distanceKm)} km`].filter(Boolean).join(', ')}
                </span>
              )}
              {!x.counted && <span className={s.faint}> · shown, not counted</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className={s.says}>{f.says}</p>
      <div className={s.cardFoot}>
        <button type="button" className={s.secondary} onClick={() => open(f.id)}>
          Open the finding
        </button>
        {mapHref && (
          <Link to={mapHref} className={s.secondary}>
            Show on map
          </Link>
        )}
        <span className={s.faint}>
          {f.rule.title}, version {f.rule.version}
        </span>
      </div>
    </article>
  );
}

function Examined({ e }: { e: ApiFusionExamined }) {
  return (
    <li className={s.examined}>
      <div className={s.examinedHead}>
        <span className={s.examinedTitle}>{e.title}</span>
        <span className={s.faint}>
          {plural(e.anchors, 'item')} examined, {plural(e.findings, 'finding')}
        </span>
      </div>
      {e.anchors === 0 && e.idle && <p className={s.idle}>{e.idle}</p>}
      {e.reasons.length > 0 && (
        <ul className={s.reasons}>
          {e.reasons.map((r) => (
            <li key={r.text}>
              <span className={s.reasonCount}>{num(r.count)}</span>
              <span>{r.text}</span>
            </li>
          ))}
        </ul>
      )}
      {e.without.length > 0 && (
        <details className={s.details}>
          <summary>{e.without.length < e.anchors - e.findings ? `The latest ${e.without.length} that made none` : 'Each item that made none'}</summary>
          <ul className={s.without}>
            {e.without.map((w, i) => (
              <li key={`${w.subjectId ?? w.label}-${i}`}>
                {w.subjectId ? (
                  <button type="button" className="linklike" onClick={() => open(w.subjectId!)}>
                    {w.label}
                  </button>
                ) : (
                  <span>{w.label}</span>
                )}
                <span className={s.faint}>
                  {' '}
                  · <TimeText iso={w.time} />
                </span>
                <span className={s.withoutWhy}>{w.reasons.join(' ')}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function ReplayCard({ r }: { r: ApiReplay }) {
  const reasons = r.examined.flatMap((e) => [...(e.idle ? [e.idle] : []), ...e.reasons.map((x) => x.text)]).slice(0, 3);
  return (
    <article className={s.card}>
      <div className={s.cardHead}>
        <span className={`${s.verdict} ${r.passed ? s.pass : s.fail}`}>
          {r.passed ? <CircleCheck size={16} aria-hidden /> : <CircleX size={16} aria-hidden />}
          {r.passed ? 'As expected' : 'Not as expected'}
        </span>
        <span className={s.tag}>{r.control ? 'Control' : 'Replay'}</span>
      </div>
      <h3 className={s.cardTitle}>{r.title}</h3>
      <p className={s.meta}>
        <TimeText iso={r.time} /> · {r.place}
      </p>
      <p className={s.summary}>{r.summary}</p>
      <p className={s.expect}>
        <span className={s.expectLabel}>Expected</span>{' '}
        {r.expected ? (
          <>
            a finding counting <KindChips kinds={r.expected} />
          </>
        ) : (
          'no finding: nothing beyond the usual happened here.'
        )}
      </p>
      <p className={s.expect}>
        <span className={s.expectLabel}>Found</span>{' '}
        {r.findings.length === 0
          ? 'no finding.'
          : r.findings.map((f) => (
              <button key={f.id} type="button" className="linklike" onClick={() => open(f.id)}>
                {f.label}: {f.kinds.map((k) => EVIDENCE_KIND_LABEL[k].toLowerCase()).join(' and ')}
              </button>
            ))}
      </p>
      {r.findings.length === 0 && reasons.length > 0 && (
        <ul className={s.why}>
          {reasons.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      <details className={s.details}>
        <summary>Where the captured data came from</summary>
        <ul className={s.provenance}>
          {r.provenance.map((x) => (
            <li key={x.sourceId + x.text}>
              <strong>{x.sourceName}</strong> {x.text}
              {x.url && (
                <>
                  {' '}
                  <a href={x.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                    query <ExternalLink size={12} aria-hidden />
                  </a>
                </>
              )}
            </li>
          ))}
        </ul>
      </details>
      <p className={s.reference}>
        <a href={r.reference.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          {r.reference.label} <ExternalLink size={12} aria-hidden />
        </a>
      </p>
    </article>
  );
}

function Rule({ rule }: { rule: ApiFusionRule }) {
  return (
    <li className={s.rule}>
      <h3 className={s.ruleTitle}>
        {rule.title} <span className={s.faint}>version {rule.version}</span>
      </h3>
      <p>
        <span className={s.expectLabel}>Starts from</span> {rule.anchor}
      </p>
      <ul className={s.supports}>
        {rule.supports.map((x) => (
          <li key={x.kind + x.text}>
            <span className={s.kindName}>{EVIDENCE_KIND_LABEL[x.kind]}</span> {x.text}
          </li>
        ))}
      </ul>
      <p className={s.says}>Says: “{rule.says}”</p>
      <details className={s.details}>
        <summary>How it decides</summary>
        <div className={s.method}>
          {rule.method.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </div>
      </details>
    </li>
  );
}

function lead(d: ApiFindings | undefined, failed: boolean): string {
  if (!d) return failed ? 'Fusion' : 'Reading the sources…';
  const n = d.findings.length;
  if (!n) return 'No corroborated findings in the data held';
  const well = d.findings.filter((f) => f.corroboration === 'well-corroborated').length;
  return `${plural(n, 'corroborated finding')}${well ? `, ${num(well)} well corroborated` : ''}`;
}

export function FusionPage() {
  const q = useFindings();
  const replays = useReplays();
  const mapLink = useMapLink();
  const d = q.data;
  const anchors = d?.examined.reduce((n, e) => n + e.anchors, 0) ?? 0;
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Fusion</p>
        <h1 className={p.lead}>{lead(d, q.isError)}</h1>
        <p className={p.intro}>
          A finding links two or more independent kinds of evidence by a written rule. It says they are consistent with one another, never that one
          caused the other. One kind on its own is never a finding.
        </p>
      </header>

      <Panel
        title="Findings"
        subtitle={d ? `From ${plural(anchors, 'item')} examined by ${plural(d.rules.length, 'rule')}, newest first.` : undefined}
        state={q.isPending ? 'loading' : q.isError ? 'failed' : d && d.findings.length ? 'ready' : 'empty'}
        error={q.error?.message}
        onRetry={() => void q.refetch()}
        emptyText="No item held has a second kind of evidence beside it. Why each made none is below."
        footer={d && d.bases.length > 0 ? <BasisList bases={d.bases} /> : undefined}
      >
        {d && (
          <div className={s.cards}>
            {d.findings.map((f) => (
              <FindingCard key={f.id} f={f} mapHref={mapLink(f.id)} />
            ))}
          </div>
        )}
      </Panel>

      {d && (
        <Panel title="What was examined" subtitle="For each rule: how many items it started from, and why those that made no finding made none.">
          <ul className={s.examinedList}>
            {d.examined.map((e) => (
              <Examined key={e.rule} e={e} />
            ))}
          </ul>
          {d.notes.length > 0 && (
            <ul className={s.notes}>
              {d.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      <Panel
        title="Replays and controls"
        subtitle="The rules run on data captured from documented past events, where they should find something, and from controls, where they should find nothing. History, not current."
        state={replays.isPending ? 'loading' : replays.isError ? 'failed' : replays.data?.replays.length ? 'ready' : 'empty'}
        error={replays.error?.message}
        onRetry={() => void replays.refetch()}
        emptyText="No replay data is held."
      >
        {replays.data && (
          <>
            <div className={s.cards}>
              {replays.data.replays.map((r) => (
                <ReplayCard key={r.id} r={r} />
              ))}
            </div>
            {replays.data.notes.length > 0 && (
              <ul className={s.notes}>
                {replays.data.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>

      {d && (
        <Panel title="Rules" subtitle="Each rule is versioned: a change to a distance, a window or a base rate makes a new version." id="rules">
          <ul className={s.rules}>
            {d.rules.map((r) => (
              <Rule key={r.id} rule={r} />
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
