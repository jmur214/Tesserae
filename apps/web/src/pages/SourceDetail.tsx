import { EVIDENCE_KIND_LABEL, type ApiEndpoint, type ApiSourceDetail } from '@tesserae/core';
import { ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSource } from '../api';
import { ModeBadge } from '../components/ModeBadge';
import { Panel } from '../components/Panel';
import { TimeText } from '../components/TimeText';
import { ageOf, formatAge, formatCount, formatEvery } from '../time';
import s from './SourceDetail.module.css';

const REDISTRIBUTION_TEXT = {
  bundled: 'Samples are committed with the app, within the licence terms.',
  'local-only': 'The terms do not allow redistribution: samples stay on your machine, and tests use structure-only fixtures.',
  'to-settle': 'Redistribution not yet settled: treated as local-only until it is.',
} as const;

const ROUTE_TEXT = { direct: 'directly from the source', mirror: 'from a mirror the source maintains', intermediary: 'through a fetch service' } as const;

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={s.ext}>
      {children}
      <ExternalLink size={13} aria-hidden />
    </a>
  );
}

function EndpointBlock({ e, day }: { e: ApiEndpoint; day: boolean }) {
  return (
    <div className={s.endpoint}>
      <div className={s.endpointName}>
        <span>{e.description.replace(/\.$/, '')}</span>
        <ModeBadge mode={e.mode} at={e.mode === 'sample' ? e.sample?.capturedAt : e.obtainedAt} dataTime={e.dataTime} />
      </div>
      <p className={s.small}>
        {e.records !== null ? `${formatCount(e.records)} records` : 'No records stored'}
        {e.dataTime && (
          <>
            {' · data '}
            <TimeText iso={e.dataTime} day={day} /> ({formatAge(ageOf(e.dataTime))} old)
          </>
        )}
        {e.captureOnly && ' · captured on request, not on a schedule'}
      </p>
      {e.sample && (
        <p className={s.small}>
          Sample captured <TimeText iso={e.sample.capturedAt} /> {ROUTE_TEXT[e.sample.route]}
          {e.sample.scope === 'local' ? ', kept on this machine only' : ''}.
        </p>
      )}
      {e.sample?.truncation && <p className={s.subset}>Subset: {e.sample.truncation.kept}</p>}
      {e.lastRun?.outcome === 'failed' && <p className={s.fail}>Last attempt failed: {e.lastRun.error}</p>}
      {e.lastRun?.checks.map((c) => (
        <p key={c.check} className={s.check}>
          Flagged ({c.check}): {c.message}
        </p>
      ))}
    </div>
  );
}

export function SourceDetailBody({ d }: { d: ApiSourceDetail }) {
  return (
    <div>
      <section className={s.section}>
        <p className={s.text}>{d.description}</p>
        <dl className={s.dl}>
          <dt>Provider</dt>
          <dd>
            <External href={d.homepage}>{d.provider}</External>
          </dd>
          <dt>Evidence</dt>
          <dd>{EVIDENCE_KIND_LABEL[d.evidenceKind]}</dd>
          <dt>Status</dt>
          <dd>
            <ModeBadge mode={d.mode} dataTime={d.dataTime} />
          </dd>
          <dt>Out of date after</dt>
          <dd>{formatAge(d.cadence.staleAfterSeconds)} without new data</dd>
        </dl>
      </section>

      <section className={s.section}>
        <h3 className={s.h}>What it provides</h3>
        {d.endpoints.map((e) => (
          <EndpointBlock key={e.name} e={e} day={d.dataDay} />
        ))}
      </section>

      <section className={s.section}>
        <h3 className={s.h}>Licence</h3>
        <p className={s.text}>{d.licence.url ? <External href={d.licence.url}>{d.licence.name}</External> : d.licence.name}</p>
        {d.licence.attribution && <p className={s.small}>Credit: {d.licence.attribution}</p>}
        <p className={s.small}>{REDISTRIBUTION_TEXT[d.licence.redistribution]}</p>
        {d.licence.note && <p className={s.small}>{d.licence.note}</p>}
      </section>

      <section className={s.section}>
        <h3 className={s.h}>Access</h3>
        <dl className={s.dl}>
          <dt>Key</dt>
          <dd>
            {d.auth.kind === 'none'
              ? 'None needed'
              : `${d.auth.env.join(', ')}: ${d.auth.configured ? 'set' : 'not set'}${d.auth.kind === 'key-optional' ? ' (optional)' : ''}`}
          </dd>
          <dt>Source updates</dt>
          <dd>{formatEvery(d.cadence.updatesEverySeconds)}</dd>
          <dt>Fetched</dt>
          <dd>{formatEvery(d.cadence.fetchEverySeconds)}</dd>
          <dt>Contacts</dt>
          <dd className="mono">{d.hosts.join(', ')}</dd>
          <dt>Default order</dt>
          <dd>{d.defaults.order}</dd>
          {d.defaults.pagination && (
            <>
              <dt>Paging</dt>
              <dd>{d.defaults.pagination}</dd>
            </>
          )}
        </dl>
      </section>

      {d.traps.length > 0 && (
        <section className={s.section}>
          <h3 className={s.h}>Known traps</h3>
          <ul className={s.traps}>
            {d.traps.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
      )}

      <section className={s.section}>
        <h3 className={s.h}>Run ledger</h3>
        {d.runs.length ? (
          <ul className={s.runs}>
            {d.runs.slice(0, 12).map((r) => (
              <li key={r.id}>
                <span className={`${s.outcome} ${s[r.outcome]}`}>{r.outcome === 'ok' ? 'OK' : r.outcome === 'flagged' ? 'Flagged' : 'Failed'}</span>
                <TimeText iso={r.startedAt} />
                <span>
                  {r.endpoint} · {r.mode === 'sample' ? 'from sample' : 'live'}
                  {r.outcome !== 'failed' ? ` · ${formatCount(r.records)} records` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.small}>No runs yet.</p>
        )}
      </section>
    </div>
  );
}

export function SourceDetail({ id }: { id: string }) {
  const q = useSource(id);
  if (q.data) return <SourceDetailBody d={q.data} />;
  return <Panel title="Source" state={q.isError ? 'failed' : 'loading'} error={q.error?.message} onRetry={() => void q.refetch()} />;
}
