import type { ApiSource, Domain } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL } from '@tesserae/core';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { useSources } from '../api';
import { ModeBadge } from '../components/ModeBadge';
import { Panel } from '../components/Panel';
import { TimeText } from '../components/TimeText';
import { setParam } from '../router';
import { ageOf, formatAge } from '../time';
import { attentionReason } from './attention';
import p from './Page.module.css';
import s from './SourcesPage.module.css';

const DOMAIN_LABEL: Record<Domain, string> = { cyber: 'Cyber', geo: 'Geopolitics', space: 'Space' };

const open = (id: string) => setParam('open', `source:${id}`);

function SourceRow({ source }: { source: ApiSource }) {
  const sampleAt =
    source.endpoints
      .map((e) => e.sample?.capturedAt)
      .filter((t): t is string => !!t)
      .sort()
      .at(-1) ?? null;
  const liveAt =
    source.endpoints
      .map((e) => e.obtainedAt)
      .filter((t): t is string => !!t)
      .sort()
      .at(-1) ?? null;
  const problem = source.endpoints.find((e) => e.lastRun?.outcome === 'failed');
  return (
    <li className={s.row}>
      <div className={s.rowTop}>
        <button type="button" className={`${s.name} linklike`} onClick={() => open(source.id)}>
          {source.name}
        </button>
        <span className={s.provider}>
          {source.provider} · {EVIDENCE_KIND_LABEL[source.evidenceKind]}
        </span>
      </div>
      <p className={s.desc}>{source.description}</p>
      {source.lookup ? (
        <div className={s.meta}>
          <span>Lookup service: asked only when you press its button in Investigate, never while Local only is on. Answers are shown, never stored.</span>
          <span>{source.licence.name}</span>
        </div>
      ) : (
        <div className={s.meta}>
          <ModeBadge mode={source.mode} at={source.mode === 'sample' ? sampleAt : liveAt} dataTime={source.dataTime} />
          {source.dataTime ? (
            <span>
              data <TimeText iso={source.dataTime} day={source.dataDay} /> ({formatAge(ageOf(source.dataTime))} old)
            </span>
          ) : (
            <span>no data yet</span>
          )}
          <span>{source.licence.name}</span>
          {problem && <span className={s.problem}>Last attempt failed</span>}
        </div>
      )}
    </li>
  );
}

export function SourcesPage() {
  const q = useSources();
  const data = q.data;
  const offline = data?.offline ?? true;
  const attention = data ? data.sources.map((x) => ({ x, why: attentionReason(x, offline) })).filter((a) => a.why) : [];
  const collected = data?.sources.filter((x) => !x.lookup) ?? [];
  const lookups = (data?.sources.length ?? 0) - collected.length;
  const counts = (['live', 'cached', 'sample', 'none'] as const).map((m) => [m, collected.filter((x) => x.mode === m).length] as const).filter(([, n]) => n);
  const domains: Domain[] = ['cyber', 'geo', 'space'];

  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Reference</p>
        <h1 className={p.title}>Sources</h1>
        <p className={p.intro}>Where every figure comes from, how current it is, and the terms it is used under.</p>
      </header>

      <Panel
        title={attention.length ? `${attention.length} ${attention.length === 1 ? 'source needs' : 'sources need'} attention` : 'Sources needing attention'}
        state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
        error={q.error?.message}
        onRetry={() => void q.refetch()}
        subtitle={
          data && (
            <span className={s.summary}>
              {data.sources.length} sources: {counts.map(([m, n]) => `${n} ${m === 'none' ? 'not collected' : m}`).join(', ')}
              {lookups ? `, and ${lookups} lookup ${lookups === 1 ? 'service' : 'services'} asked only on request` : ''}.{' '}
              {offline ? 'Live collection is off.' : 'Collecting live.'}
            </span>
          )
        }
      >
        {attention.length ? (
          <ul className={`${p.list} ${s.attention}`}>
            {attention.map(({ x, why }) => (
              <li key={x.id}>
                <TriangleAlert size={18} className={s.attentionIcon} aria-hidden />
                <span>
                  <button type="button" className={`${s.attentionName} linklike`} onClick={() => open(x.id)}>
                    {x.name}
                  </button>
                  <span className={s.provider}> · {x.provider}</span>
                </span>
                <p className={s.attentionWhy}>{why}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.allGood}>
            <CircleCheck size={18} aria-hidden /> Every source is working.
          </p>
        )}
      </Panel>

      {data &&
        domains.map((d) => {
          const list = data.sources.filter((x) => x.domains[0] === d);
          if (!list.length) return null;
          return (
            <Panel key={d} title={DOMAIN_LABEL[d]} subtitle={`${list.length} sources`}>
              <ul className={p.list}>
                {list.map((x) => (
                  <SourceRow key={x.id} source={x} />
                ))}
              </ul>
            </Panel>
          );
        })}
    </div>
  );
}
