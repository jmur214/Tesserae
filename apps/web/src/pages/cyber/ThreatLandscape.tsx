import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { useInfra, useThreats } from '../../api';
import { Basis } from '../../components/Basis';
import { Indicator } from '../../components/Indicator';
import { Panel } from '../../components/Panel';
import { Link, setParam } from '../../router';
import s from './Threat.module.css';

const num = (n: number) => n.toLocaleString('en-GB');
const open = (id: string) => setParam('open', id);

function millions(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e4 ? `${Math.round(n / 1000)} thousand` : num(n);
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
        <RecentCampaigns />
        <Restructured />
      </div>
    </section>
  );
}
