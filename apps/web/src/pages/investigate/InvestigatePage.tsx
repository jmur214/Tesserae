import type { ApiDossier, ApiLinkStrength, ApiNode, ApiPivotEdge, ApiPivotGroup } from '@tesserae/core';
import { ArrowRight, ChevronRight, ExternalLink, Send, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, useDossier, useInfra, useLocalOnly, usePrivacy, useRipestatLookup, useThreats } from '../../api';
import { AddToCase } from '../../components/AddToCase';
import { Basis } from '../../components/Basis';
import { Facts } from '../../components/Fact';
import { Indicator, displayId } from '../../components/Indicator';
import { Panel } from '../../components/Panel';
import { TierMark } from '../../components/TierMark';
import { TimeText } from '../../components/TimeText';
import { Link, navigate, setParam, useLocation } from '../../router';
import { countryHref } from '../geo/CountryFinder';
import p from '../Page.module.css';
import s from './Investigate.module.css';

/* ------------------------------------------------------------------ */
/* The trail: where the analyst has been, for orientation              */
/* ------------------------------------------------------------------ */

const LABELS_KEY = 'tesserae.trail-labels';

function readLabels(): Record<string, string> {
  try {
    return JSON.parse(sessionStorage.getItem(LABELS_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function rememberLabels(d: ApiDossier) {
  const labels = readLabels();
  labels[d.node.id] = d.node.officialId && !d.node.label.startsWith(d.node.officialId) ? `${d.node.officialId} ${d.node.label}` : d.node.label;
  for (const g of d.pivots) for (const e of g.edges) labels[e.node.id] = e.node.officialId && !e.node.label.startsWith(e.node.officialId) ? `${e.node.officialId} ${e.node.label}` : e.node.label;
  try {
    sessionStorage.setItem(LABELS_KEY, JSON.stringify(labels));
  } catch {
    /* Storage full or off: the trail falls back to IDs. */
  }
}

const shortLabel = (id: string, labels: Record<string, string>) => {
  const l = labels[id] ?? displayId(id).replace(/^[a-z]+:/, '');
  return l.length > 34 ? `${l.slice(0, 32)}…` : l;
};

function go(q: string, from: string | null, path: string[]) {
  const params = new URLSearchParams({ q });
  if (from) params.set('from', from);
  if (path.length) params.set('path', path.join(' '));
  navigate(`/investigate?${params}`);
}

function Trail({ path, current }: { path: string[]; current: string }) {
  const labels = readLabels();
  if (!path.length) return null;
  return (
    <nav aria-label="Your path" className={s.trail}>
      <ol>
        {path.map((id, i) => (
          <li key={`${id}-${i}`}>
            <button type="button" className={s.crumb} onClick={() => go(id, path[i - 1] ?? null, path.slice(0, i))}>
              {shortLabel(id, labels)}
            </button>
            <ChevronRight size={14} aria-hidden className={s.sep} />
          </li>
        ))}
        <li aria-current="page" className={s.here}>
          {shortLabel(current, labels)}
        </li>
      </ol>
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* Pivots                                                              */
/* ------------------------------------------------------------------ */

const STRENGTH: Record<ApiLinkStrength, { word: string; help: string }> = {
  stated: { word: 'Stated by the source', help: 'A source says so, in its own words.' },
  mapped: { word: 'Mapped by Tesserae', help: 'Tesserae turns a source’s wording into an identifier with a table listed in Methods.' },
  weak: { word: 'Weak link', help: 'Shared context, such as a network, that many unrelated things share.' },
};

function EdgeRow({ e, onPivot }: { e: ApiPivotEdge; onPivot: () => void }) {
  return (
    <li className={s.edge}>
      <div className={s.edgeMain}>
        <div className={s.edgeHead}>
          {e.node.indicator ? <Indicator value={e.node.label} className={s.nodeLabel} /> : <span className={s.nodeLabel}>{e.node.label}</span>}
          <span className={s.kind}>
            {e.node.kindLabel}
            {e.node.officialId && !e.node.label.startsWith(e.node.officialId) ? ` · ${e.node.officialId}` : ''}
          </span>
          {e.tier && <TierMark tier={e.tier} compact />}
          {e.detail && <span className={s.detail}>{e.detail}</span>}
        </div>
        {e.statement && <p className={s.statement}>{e.statement}</p>}
        {e.via && (
          <p className={s.via}>
            Through {e.via.officialId} {e.via.label}
          </p>
        )}
        <div className={s.edgeFoot}>
          <Basis basis={e.basis} badge={false} />
          {e.refs.slice(0, 2).map((r) =>
            r.url ? (
              <a key={r.name} href={r.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={s.ref}>
                {r.name} <ExternalLink size={12} aria-hidden />
              </a>
            ) : (
              <span key={r.name} className={s.ref}>
                {r.name}
              </span>
            ),
          )}
          {e.refs.length > 2 && <span className={s.faint}>and {e.refs.length - 2} more reports</span>}
        </div>
      </div>
      <div className={s.edgeActions}>
        <button type="button" className={s.pivot} onClick={onPivot} aria-label={`Pivot to ${e.node.label}`}>
          Pivot <ArrowRight size={15} aria-hidden />
        </button>
        {!e.node.indicator && (
          <button type="button" className={`linklike ${s.details}`} onClick={() => setParam('open', e.node.id)}>
            Details
          </button>
        )}
      </div>
    </li>
  );
}

function PivotGroup({ g, onPivot }: { g: ApiPivotGroup; onPivot: (e: ApiPivotEdge, g: ApiPivotGroup) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? g.edges : g.edges.slice(0, 6);
  return (
    <Panel
      title={
        <span className={s.groupTitle}>
          {g.title} <span className={s.count}>{g.total.toLocaleString('en-GB')}</span>
        </span>
      }
      subtitle={
        <span className={s.strengthLine}>
          <span className={`${s.strength} ${s[g.strength]}`} title={STRENGTH[g.strength].help}>
            {STRENGTH[g.strength].word}
          </span>
          {g.note && <span>{g.note}</span>}
        </span>
      }
    >
      <ol className={s.edges}>
        {shown.map((e) => (
          <EdgeRow key={`${e.node.id}-${e.via?.id ?? ''}`} e={e} onPivot={() => onPivot(e, g)} />
        ))}
      </ol>
      {g.edges.length > shown.length && (
        <button type="button" className={s.more} onClick={() => setAll(true)}>
          {g.total > g.edges.length
            ? `Show ${g.edges.length.toLocaleString('en-GB')} of ${g.total.toLocaleString('en-GB')}`
            : `Show all ${g.edges.length.toLocaleString('en-GB')}`}
        </button>
      )}
      {g.total > g.edges.length && all && (
        <p className={s.faint}>
          The first {g.edges.length.toLocaleString('en-GB')} of {g.total.toLocaleString('en-GB')} are shown.
        </p>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* Passive-only, shown                                                 */
/* ------------------------------------------------------------------ */

function PassiveStrip({ d }: { d: ApiDossier }) {
  const toggle = useLocalOnly();
  const privacy = usePrivacy();
  const guardedHere = d.guarded.filter((h) => d.node.indicator && d.node.label.replaceAll('[.]', '.').includes(h));
  return (
    <section className={s.passive} aria-label="Passive only">
      <ShieldCheck size={18} aria-hidden className={s.shield} />
      <div className={s.passiveText}>
        <p>
          <strong>Passive.</strong> Built from stored data only.{' '}
          {d.node.indicator && guardedHere.length > 0 ? (
            <>
              Tesserae has not contacted <Indicator value={d.node.label} />, and refuses any request to it while it runs.
            </>
          ) : (
            'Nothing under investigation is contacted.'
          )}{' '}
          Live name lookup is off: it would reach name servers the owner may control.
        </p>
        <p className={s.faint}>
          {d.lookups.length === 0
            ? 'No lookup service is set up, so nothing about this leaves the app.'
            : `${d.lookups.length} lookup ${d.lookups.length === 1 ? 'service' : 'services'}: each learns what you look up.`}
          {privacy.data?.offline ? ' The app is offline, so nothing leaves it at all.' : ''}
        </p>
      </div>
      <label className={s.switch}>
        <input
          type="checkbox"
          role="switch"
          checked={d.localOnly}
          disabled={toggle.isPending}
          onChange={(e) => toggle.mutate(e.target.checked)}
        />
        <span>Local only</span>
      </label>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Lookups: asked only when a person presses the button                */
/* ------------------------------------------------------------------ */

const LOOKUP_KINDS = new Set(['ip', 'cidr', 'asn']);

function LookupPanel({ d, onPivot }: { d: ApiDossier; onPivot: (n: ApiNode) => void }) {
  const service = d.lookups.find((l) => l.sourceId === 'ripestat');
  const ask = useRipestatLookup();
  if (!service || !LOOKUP_KINDS.has(d.node.kind) || d.verdictLevel === 'special') return null;
  const resource = d.node.officialId ?? d.node.label.replaceAll('[.]', '.');
  const a = ask.data;
  return (
    <Panel title="Ask RIPEstat" subtitle="Routing and registry facts from RIPE NCC, asked for now. Shown here, never stored.">
      {!a && (
        <>
          <p className={s.learns}>
            <strong>RIPE NCC learns:</strong> {service.learns}
          </p>
          {service.state === 'available' ? (
            <button type="button" className={s.ask} disabled={ask.isPending} onClick={() => ask.mutate(resource)}>
              <Send size={15} aria-hidden />{' '}
              {ask.isPending ? (
                'Asking RIPEstat…'
              ) : (
                <>
                  Ask about {d.node.indicator ? <Indicator value={d.node.label} /> : resource}
                </>
              )}
            </button>
          ) : (
            <p className={s.faint}>
              {service.state === 'local-only'
                ? 'Local only is on, so RIPEstat is not asked. Turn it off above to ask.'
                : 'The app is running offline, so RIPEstat cannot be asked.'}
            </p>
          )}
          {ask.isError && (
            <p className={s.lookupError} role="alert">
              {(ask.error as Error).message}
            </p>
          )}
        </>
      )}
      {a && (
        <div className={s.lookup}>
          <p className={s.lookupSummary}>{a.summary}</p>
          <dl className={s.lookupFacts}>
            {a.facts.map((f) => (
              <div key={`${f.label}-${f.value}`}>
                <dt>{f.label}</dt>
                <dd>
                  {f.node ? (
                    <button type="button" className="linklike" onClick={() => onPivot(f.node!)}>
                      {f.value}
                    </button>
                  ) : (
                    f.value
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {a.notes.length > 0 && (
            <ul className={s.notes}>
              {a.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <p className={s.faint}>
            {a.name} · asked <TimeText iso={a.obtainedAt} />
            {a.dataTime ? (
              <>
                {' '}
                · routing data <TimeText iso={a.dataTime} />
              </>
            ) : (
              ' · no data time stated'
            )}{' '}
            · not stored
          </p>
          <p className={s.faint}>
            {a.attribution}{' '}
            {a.refs.map((r) =>
              r.url ? (
                <a key={r.name} href={r.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={s.ref}>
                  {r.name} <ExternalLink size={12} aria-hidden />
                </a>
              ) : null,
            )}
          </p>
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

function Examples() {
  const infra = useInfra();
  const threats = useThreats();
  const ex: { q: string; label: string; why: string }[] = [];
  if (infra.data?.example) ex.push({ q: infra.data.example, label: infra.data.example, why: 'an address on the stored command-and-control list' });
  const net = infra.data?.networks[0];
  if (net) ex.push({ q: net.node.officialId ?? net.node.id, label: net.node.label, why: `the network holding the most listed servers (${net.c2})` });
  const fam = infra.data?.families[0];
  if (fam) ex.push({ q: fam.node.officialId ?? fam.node.id, label: fam.node.label, why: 'the software the list names' });
  const camp = threats.data?.recentCampaigns[0];
  if (camp) ex.push({ q: camp.officialId, label: camp.label, why: 'the campaign ATT&CK last saw most recently' });
  if (!ex.length) return null;
  return (
    <Panel title="Start from the stored data" subtitle="Each of these is in the data Tesserae holds now.">
      <ul className={s.examples}>
        {ex.map((x) => (
          <li key={x.q}>
            <button type="button" className={s.example} onClick={() => go(x.q, null, [])}>
              {/^\d+\.\d+\.\d+\.\d+$/.test(x.label) ? <Indicator value={x.label} /> : <span>{x.label}</span>}
            </button>
            <span className={s.faint}>{x.why}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Keyed on the URL's query, so it starts from whatever is being investigated. */
function QueryForm({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) go(text.trim(), null, []);
  };
  return (
    <form className={s.form} onSubmit={submit} role="search">
      <label className="visually-hidden" htmlFor="investigate-q">
        An address, domain, URL, network, vulnerability or ATT&CK ID
      </label>
      <input
        id="investigate-q"
        className={s.input}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="An address, domain, URL, network, CVE or ATT&CK ID"
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" className={s.go}>
        Investigate
      </button>
    </form>
  );
}

const LEVEL_WORD: Record<ApiDossier['verdictLevel'], string> = {
  listed: 'Listed',
  known: 'Known',
  unlisted: 'Not listed',
  special: 'Not public',
  unrecognised: 'Not recognised',
};

export function InvestigatePage() {
  const { search } = useLocation();
  const q = search.get('id') ?? search.get('q');
  const from = search.get('from');
  const path = (search.get('path') ?? '').split(' ').filter(Boolean);
  const d = useDossier(q, from);
  const data = d.data;

  useEffect(() => {
    if (data) rememberLabels(data);
  }, [data]);

  const onPivot = (e: ApiPivotEdge) => {
    if (!data) return;
    go(e.node.id, data.node.id, [...path, data.node.id]);
    window.scrollTo({ top: 0 });
  };
  const notFound = d.error instanceof ApiError && d.error.status === 404;

  return (
    <div className={s.page}>
      <header className={p.head}>
        <p className={p.kicker}>Investigate</p>
        <QueryForm key={search.get('q') ?? ''} initial={search.get('q') ?? ''} />
      </header>

      {!q && (
        <div className={p.stack}>
          <p className={p.intro}>
            A dossier gathers what stored sources say about one thing, then lets you follow each link one hop at a time. It is passive: the thing under
            investigation is never contacted, probed or resolved, and the app refuses any request to its host.
          </p>
          <Examples />
        </div>
      )}

      {q && notFound && (
        <Panel title="Not something Tesserae can investigate" as="div">
          <p>
            <Indicator value={q} /> is not a recognised identifier. Try an IPv4 address, a domain, a URL, a network such as AS13335, a CVE, or an ATT&CK
            ID such as G0016, S0154 or T1190.
          </p>
        </Panel>
      )}

      {q && d.isPending && <Panel title="Gathering what the sources say" state="loading" as="div" />}

      {q && d.isError && !notFound && (
        <Panel title="The dossier could not load" state="failed" error={(d.error as Error).message} onRetry={() => void d.refetch()} as="div" />
      )}

      {data && (
        <div className={s.dossier} aria-busy={d.isFetching}>
          <Trail path={path} current={data.node.id} />
          <section className={s.verdict} aria-label="Verdict">
            <p className={s.nodeLine}>
              <span className={`${s.level} ${s[`level-${data.verdictLevel}`] ?? ''}`}>{LEVEL_WORD[data.verdictLevel]}</span>
              <span className={s.kind}>{data.node.kindLabel}</span>
              {data.node.indicator ? <Indicator value={data.node.label} className={s.subject} /> : <span className={s.subject}>{data.node.label}</span>}
            </p>
            <h1 className={s.verdictText}>{data.verdict}</h1>
            {data.notes.length > 0 && (
              <ul className={s.notes}>
                {data.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            <div className={s.verdictActions}>
              <AddToCase subjectId={data.node.id} label={data.node.label} />
              {data.node.kind === 'country' && (
                <Link to={countryHref(data.node.id.slice('country:'.length).toUpperCase())} className={s.countryLink}>
                  Country page: conflict, alerts, sanctions and more <ArrowRight size={14} aria-hidden />
                </Link>
              )}
            </div>
          </section>
          <PassiveStrip d={data} />

          <div className={s.columns}>
            <div className={s.main}>
              {data.pivots.length === 0 ? (
                <Panel title="Nowhere to go from here" as="div">
                  <p className={p.muted}>No stored source links this to anything else.</p>
                </Panel>
              ) : (
                data.pivots.map((g) => <PivotGroup key={g.key} g={g} onPivot={onPivot} />)
              )}
            </div>
            <aside className={s.side} aria-label="What the sources say">
              <Panel title="What the sources say" subtitle={data.statements.length ? undefined : 'No source makes a statement about it directly.'}>
                {data.statements.map((st, i) => (
                  <article key={`${st.basis.sourceId}-${i}`} className={s.statementCard}>
                    <header className={s.statementHead}>
                      <Basis basis={st.basis} />
                    </header>
                    <Facts facts={st.facts} />
                  </article>
                ))}
              </Panel>
              <LookupPanel key={data.node.id} d={data} onPivot={(n) => go(n.id, data.node.id, [...path, data.node.id])} />
            </aside>
          </div>
        </div>
      )}
    </div>
  );
}
