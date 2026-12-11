import type { ApiDomainPosture } from '@tesserae/core';
import { ArrowRight, Info } from 'lucide-react';
import { usePosture } from '../../api';
import { Basis } from '../../components/Basis';
import { Panel } from '../../components/Panel';
import { SeverityMark } from '../../components/SeverityMark';
import { DOMAIN_LABEL } from '../../domains';
import { Link, setParam } from '../../router';
import { screenFor } from '../../screens';
import p from '../Page.module.css';
import s from './Brief.module.css';

function newest(d: ApiDomainPosture) {
  return [...d.basis].filter((b) => b.dataTime).sort((a, b) => b.dataTime!.localeCompare(a.dataTime!))[0] ?? null;
}

function DomainCard({ d }: { d: ApiDomainPosture }) {
  const latest = newest(d);
  const screen = screenFor(`/${d.domain}`);
  return (
    <Panel
      as="article"
      title={DOMAIN_LABEL[d.domain]}
      actions={d.level ? <SeverityMark level={d.level} /> : <span className={s.notAssessed}>Not assessed</span>}
    >
      <div className={s.card}>
        {d.level && d.level !== 'routine' && d.drivers.length > 0 ? (
          <ul className={s.drivers}>
            {d.drivers.map((x) => (
              <li key={x.key}>
                <button type="button" className={`linklike ${s.driver}`} onClick={() => setParam('open', x.subjectId)}>
                  {x.headline}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={s.cardSentence}>{d.sentence}</p>
        )}
        <div className={s.cardFoot}>
          <p className={s.faint}>
            {d.basis.length} of its sources hold data{latest ? '; newest:' : '.'}
          </p>
          {latest && <Basis basis={latest} />}
          {d.gaps.length > 0 && (
            <details className={s.gaps}>
              <summary>
                <Info size={14} aria-hidden /> {d.gaps.length === 1 ? 'One limit' : `${d.gaps.length} limits`} on what this can see
              </summary>
              <ul>
                {d.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </details>
          )}
          {screen && !screen.arrives && (
            <Link to={screen.path} className={s.openScreen}>
              Open {screen.label} <ArrowRight size={14} aria-hidden />
            </Link>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** One card per domain. A domain with no data says "not assessed", never routine. */
export function DomainCards() {
  const q = usePosture();
  if (!q.data) {
    return (
      <div className={p.grid3}>
        {(['cyber', 'geo', 'space'] as const).map((d) => (
          <Panel key={d} title={DOMAIN_LABEL[d]} state={q.isPending ? 'loading' : 'failed'} error={q.error?.message} onRetry={() => void q.refetch()} />
        ))}
      </div>
    );
  }
  return (
    <div className={p.grid3}>
      {q.data.domains.map((d) => (
        <DomainCard key={d.domain} d={d} />
      ))}
    </div>
  );
}
