import { ArrowRight, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { ApiNewsMention } from '@tesserae/core';
import { useBreaches, useInfra, useInternetHealth, useNews, useRansomware, useThreats } from '../../api';
import { Basis } from '../../components/Basis';
import { Indicator } from '../../components/Indicator';
import { Panel } from '../../components/Panel';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import { TrendChart } from '../../components/TrendChart';
import { Link, setParam } from '../../router';
import s from './Threat.module.css';

const num = (n: number) => n.toLocaleString('en-GB');
const open = (id: string) => setParam('open', id);

function millions(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e4 ? `${Math.round(n / 1000)} thousand` : num(n);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A source's calendar date, "11 Dec 2026". Read in UTC so a date without a time never shifts a day. */
function calendarDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const investigate = (q: string) => `/investigate?q=${encodeURIComponent(q)}`;

/** A visible credit with a link, as each source's licence asks. */
function Credit({ name, href, licence }: { name: string; href: string; licence: string }) {
  return (
    <p className={s.credit}>
      Data from{' '}
      <a href={href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        {name}
      </a>
      , {licence}.
    </p>
  );
}

/** Software named on stored infrastructure lists, and who ATT&CK says uses it. */
function OnInfrastructure() {
  const q = useThreats();
  const [all, setAll] = useState(false);
  const rows = q.data?.onInfrastructure ?? [];
  return (
    <Panel
      title="Software behind listed servers"
      subtitle="Software the stored command-and-control list names, and the groups and campaigns ATT&CK links to it."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : rows.length ? 'ready' : 'empty'}
      emptyText="No stored infrastructure list names software that ATT&CK describes."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      {rows.map((r) => {
        const users = all ? r.users : r.users.slice(0, 6);
        return (
          <div key={r.software.id} className={s.block}>
            <p className={s.headline}>
              <button type="button" className="linklike" onClick={() => open(r.software.id)}>
                {r.software.label}
              </button>{' '}
              <span className={s.oid}>{r.software.officialId}</span>: {num(r.listed)} hosts listed, {num(r.users.length)} groups and campaigns in ATT&CK
            </p>
            <ul className={s.chips}>
              {users.map((u) => (
                <li key={u.id}>
                  <button type="button" className={s.chip} onClick={() => open(u.id)}>
                    {u.label}
                    <span className={s.chipMeta}>{u.type === 'campaign' ? 'campaign' : u.officialId}</span>
                  </button>
                </li>
              ))}
            </ul>
            {r.users.length > users.length && (
              <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(true)}>
                Show all {r.users.length}
              </button>
            )}
            <Link to={`/investigate?q=${encodeURIComponent(r.software.officialId)}`} className={s.go}>
              Pivot from {r.software.label} <ArrowRight size={14} aria-hidden />
            </Link>
          </div>
        );
      })}
      {q.data && q.data.notes.length > 1 && <p className={s.note}>{q.data.notes[1]}</p>}
      {q.data?.basis && <Basis basis={q.data.basis} />}
    </Panel>
  );
}

/** The infrastructure lists and the networks that host the most listed servers. */
function Infrastructure() {
  const q = useInfra();
  const d = q.data;
  const max = Math.max(1, ...(d?.networks.map((n) => n.c2) ?? [1]));
  return (
    <Panel
      title="Attacker infrastructure"
      subtitle="Stored lists of hostile addresses, and the networks they sit in."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : d?.lists.length ? 'ready' : 'empty'}
      emptyText="No infrastructure list is stored."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      {d && (
        <>
          <ul className={s.lists}>
            {d.lists.map((l) => (
              <li key={`${l.sourceId}-${l.what}`}>
                <span className={s.figure}>{num(l.count)}</span>
                <span>
                  {l.what}
                  {l.sampleNote && <span className={s.faint}> {l.sampleNote}</span>}
                </span>
                <Basis basis={l.basis} badge={false} className={s.basis} />
              </li>
            ))}
          </ul>
          {d.networks.length > 0 && (
            <>
              <h3 className={s.sub}>Networks holding the most listed servers</h3>
              <ol className={s.networks}>
                {d.networks.map((n) => (
                  <li key={n.node.id}>
                    <Link to={`/investigate?q=${encodeURIComponent(n.node.officialId ?? n.node.id)}`} className={s.netName}>
                      {n.node.label}
                    </Link>
                    <span className={s.bar} aria-hidden>
                      <span style={{ inlineSize: `${(n.c2 / max) * 100}%` }} />
                    </span>
                    <span className={s.netFigures}>
                      {num(n.c2)} listed servers
                      {n.addresses !== null ? ` · ${millions(n.addresses)} addresses` : ''}
                    </span>
                  </li>
                ))}
              </ol>
              <p className={s.note}>{d.notes[0]}</p>
            </>
          )}
          {d.example && (
            <Link to={`/investigate?q=${encodeURIComponent(d.example)}`} className={s.go}>
              Investigate a listed address: <Indicator value={d.example} /> <ArrowRight size={14} aria-hidden />
            </Link>
          )}
        </>
      )}
    </Panel>
  );
}

/** Claims on criminal leak sites: who posts the most, and the newest posts. */
function Ransomware() {
  const q = useRansomware();
  const d = q.data;
  const max = Math.max(1, ...(d?.groups.map((g) => g.claims) ?? [1]));
  return (
    <Panel
      title="Ransomware leak-site claims"
      subtitle="Victims that criminal groups name on their leak sites, as RansomLook records them."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : d?.total ? 'ready' : 'empty'}
      emptyText="No ransomware claims are stored."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      {d && d.from && d.to && (
        <>
          <p className={s.headline}>
            {num(d.total)} claims from {num(d.groupCount)} groups, first seen between {calendarDate(d.from)} and {calendarDate(d.to)}
          </p>
          {d.trend && (
            <div className={s.trend}>
              <TrendChart trend={{ ...d.trend, title: 'Claims first seen per day' }} showBasis={false} />
            </div>
          )}
          <h3 className={s.sub}>Groups posting the most</h3>
          <ol className={s.networks}>
            {d.groups.map((g) => (
              <li key={g.node.id}>
                <Link to={investigate(g.node.id)} className={s.netName}>
                  {g.node.label}
                </Link>
                <span className={s.bar} aria-hidden>
                  <span style={{ inlineSize: `${(g.claims / max) * 100}%` }} />
                </span>
                <span className={s.netFigures}>
                  {num(g.claims)} claims · latest <TimeText iso={g.latest} />
                </span>
              </li>
            ))}
          </ol>
          <h3 className={s.sub}>Newest claims</h3>
          <ul className={s.campaigns}>
            {d.recent.map((c) => (
              <li key={c.node.id}>
                <Link to={investigate(c.node.id)}>{c.node.label}</Link>
                <span className={s.faint}>
                  claimed by {c.group.label} · first seen <TimeText iso={c.discovered} />
                </span>
              </li>
            ))}
          </ul>
          {d.notes.map((n) => (
            <p key={n} className={s.note}>
              {n}
            </p>
          ))}
          {d.basis && <Basis basis={d.basis} />}
          <Credit name="RansomLook" href="https://www.ransomlook.io/" licence="CC BY 4.0" />
        </>
      )}
    </Panel>
  );
}

/** Breaches Have I Been Pwned added most recently. */
function Breaches() {
  const q = useBreaches();
  const d = q.data;
  const [all, setAll] = useState(false);
  const rows = d?.recent ?? [];
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <Panel
      title="Breaches added to Have I Been Pwned"
      subtitle={d?.to ? `In the ${d.windowDays} days to the newest addition, on ${calendarDate(d.to)}.` : undefined}
      state={q.isPending ? 'loading' : q.isError ? 'failed' : rows.length ? 'ready' : 'empty'}
      emptyText={d?.total ? `None of the ${num(d.total)} stored breaches was added in the ${d.windowDays} days to the newest addition.` : 'No breach catalogue is stored.'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      {d && (
        <>
          <ol className={s.breaches}>
            {shown.map((b) => (
              <li key={b.node.id}>
                <span className={s.breachHead}>
                  <Link to={investigate(b.node.id)}>{b.node.label}</Link>
                  <span className={s.breachCount}>{millions(b.pwnCount)} accounts</span>
                </span>
                <span className={s.faint}>
                  {b.domain && (
                    <>
                      <Indicator value={b.domain} /> ·{' '}
                    </>
                  )}
                  {b.breachDate ? `breached ${calendarDate(b.breachDate)}` : 'breach date not stated'} · added {calendarDate(b.addedDate)}
                </span>
                {b.dataClasses.length > 0 && (
                  <span className={s.classes}>
                    {b.dataClasses.slice(0, 4).join(', ')}
                    {b.dataClasses.length > 4 ? `, and ${b.dataClasses.length - 4} more` : ''}
                  </span>
                )}
                {b.flags.map((f) => (
                  <span key={f} className={s.flag}>
                    {f}
                  </span>
                ))}
              </li>
            ))}
          </ol>
          {rows.length > shown.length && (
            <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(true)}>
              Show all {rows.length}
            </button>
          )}
          {d.notes.map((n) => (
            <p key={n} className={s.note}>
              {n}
            </p>
          ))}
          {d.basis && <Basis basis={d.basis} />}
          <Credit name="Have I Been Pwned" href="https://haveibeenpwned.com/" licence="CC BY 4.0" />
        </>
      )}
    </Panel>
  );
}

/** What a headline names. A name several entries carry links to each, and none is chosen. */
function Mention({ m }: { m: ApiNewsMention }) {
  if (m.refs.length === 1) {
    const r = m.refs[0]!;
    return (
      <li>
        <Link to={investigate(r.id)} className={s.chip}>
          {m.text}
          <span className={s.chipMeta}>{r.kind}</span>
        </Link>
      </li>
    );
  }
  return (
    <li className={s.shared}>
      <span className={s.faint}>“{m.text}”, a name {m.refs.length} entries carry:</span>
      {m.refs.map((r) => (
        <Link key={r.id} to={investigate(r.id)} className={s.chip}>
          {r.label}
          <span className={s.chipMeta}>{r.kind}</span>
        </Link>
      ))}
    </li>
  );
}

/** Security news and research headlines that name a vulnerability, group, software or actor Tesserae holds. */
function News() {
  const q = useNews();
  const d = q.data;
  const [all, setAll] = useState(false);
  const rows = d?.items ?? [];
  const shown = all ? rows : rows.slice(0, 6);
  return (
    <Panel
      title="Named in security news"
      subtitle={d?.to ? `Headlines from the ${d.windowDays} days to the newest stored one, on ${calendarDate(d.to)}, that name something Tesserae holds.` : undefined}
      state={q.isPending ? 'loading' : q.isError ? 'failed' : rows.length ? 'ready' : 'empty'}
      emptyText={d?.headlines ? `None of the ${num(d.headlines)} headlines in the window names something Tesserae holds.` : 'No news feed holds headlines yet.'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      {d && (
        <>
          <p className={s.headline}>
            {num(d.naming)} of {num(d.headlines)} headlines name a vulnerability, group, software or actor
          </p>
          <ol className={s.news}>
            {shown.map((h) => (
              <li key={h.id}>
                {h.url ? (
                  <a href={h.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={s.newsTitle}>
                    {h.title} <ExternalLink size={12} aria-hidden />
                  </a>
                ) : (
                  <span className={s.newsTitle}>{h.title}</span>
                )}
                <span className={s.faint}>
                  {h.publisher} ·{' '}
                  {h.dated ? (
                    <TimeText iso={h.time} />
                  ) : (
                    <>
                      undated, first held <TimeText iso={h.time} />
                    </>
                  )}
                </span>
                <ul className={s.chips} aria-label="Named in this headline">
                  {h.mentions.map((m) => (
                    <Mention key={m.text} m={m} />
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          {rows.length > shown.length && (
            <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(true)}>
              Show all {rows.length}
            </button>
          )}
          {d.notes.map((n) => (
            <p key={n} className={s.note}>
              {n}
            </p>
          ))}
          {d.basis.length > 0 && (
            <p className={s.faint}>
              From {d.basis.length} news and research feeds; each headline links to its publisher. Every feed’s data time is on the Sources page.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

/** Country outages as the brief raises them, and what is not shown yet. */
function InternetHealth() {
  const q = useInternetHealth();
  const d = q.data;
  const [all, setAll] = useState(false);
  const items = d?.outages.items ?? [];
  const shown = all ? items : items.slice(0, 5);
  return (
    <Panel
      title="Internet health"
      subtitle="Country outages from IODA, raised by the same rule as the brief, and what is not shown yet."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      {d && (
        <>
          {d.outages.state === 'held' ? (
            <>
              <p className={s.headline}>
                {items.length
                  ? `${num(items.length)} ${items.length === 1 ? 'country has an outage' : 'countries have an outage'} that meets the bar`
                  : 'No country has an outage that meets the bar'}
              </p>
              <ol className={s.outages}>
                {shown.map((i) => (
                  <li key={i.key}>
                    <SeverityMark level={i.severity} />
                    <span className={s.outageBody}>
                      <button type="button" className="linklike" onClick={() => open(i.subjectId)}>
                        {i.headline}
                      </button>
                      <span className={s.faint}>{i.reasons[0]?.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
              {items.length > shown.length && (
                <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(true)}>
                  Show all {items.length}
                </button>
              )}
            </>
          ) : (
            <p className={s.headline}>No outage data is stored</p>
          )}
          {d.outages.notes.map((n) => (
            <p key={n} className={s.note}>
              {n}
            </p>
          ))}
          {d.outages.basis && <Basis basis={d.outages.basis} />}
          <h3 className={s.sub}>Routing hijacks and leaks</h3>
          <p className={s.note}>{d.routing.text}</p>
        </>
      )}
    </Panel>
  );
}

function RecentCampaigns() {
  const q = useThreats();
  const rows = q.data?.recentCampaigns ?? [];
  return (
    <Panel
      title="Campaigns ATT&CK last saw most recently"
      subtitle="As ATT&CK states it from published reporting, usually months after the activity."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : rows.length ? 'ready' : 'empty'}
      emptyText="No campaign in the stored release states when it was last seen."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <ol className={s.campaigns}>
        {rows.map((c) => (
          <li key={c.id}>
            <button type="button" className="linklike" onClick={() => open(c.id)}>
              {c.label}
            </button>
            <span className={s.faint}>
              {c.officialId} · last seen {c.lastSeen?.slice(0, 7)} · {c.techniqueCount} techniques
            </span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function Restructured() {
  const q = useThreats();
  const d = q.data;
  const rows = d?.changed ?? [];
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, 5);
  return (
    <Panel
      title="Restructured in ATT&CK this year"
      subtitle={d?.release ? `Revoked or deprecated in the year to ATT&CK ${d.release}. Every link to a revoked ID is followed to its successor.` : undefined}
      state={q.isPending ? 'loading' : q.isError ? 'failed' : rows.length ? 'ready' : 'empty'}
      emptyText="Nothing was revoked or deprecated in the year to the stored release."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <p className={s.headline}>
        {num(rows.filter((r) => r.status === 'revoked').length)} revoked, {num(rows.filter((r) => r.status === 'deprecated').length)} deprecated
      </p>
      <ul className={s.changed}>
        {shown.map((c) => (
          <li key={c.id}>
            <button type="button" className="linklike" onClick={() => open(c.id)}>
              <span className={s.oid}>{c.officialId}</span> {c.label}
            </button>
            <span className={s.faint}>
              {c.successor ? (
                <>
                  <ArrowRight size={12} aria-hidden /> {c.successor.officialId} {c.successor.label}
                </>
              ) : (
                'deprecated, no successor'
              )}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > shown.length && (
        <button type="button" className={`linklike ${s.more}`} onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}
    </Panel>
  );
}

export function ThreatLandscape() {
  return (
    <section className={s.section} aria-labelledby="threat-landscape">
      <h2 id="threat-landscape" className={s.title}>
        Threat landscape
      </h2>
      <div className={s.grid}>
        <Infrastructure />
        <OnInfrastructure />
        <Ransomware />
        <Breaches />
        <News />
        <InternetHealth />
        <RecentCampaigns />
        <Restructured />
      </div>
    </section>
  );
}
