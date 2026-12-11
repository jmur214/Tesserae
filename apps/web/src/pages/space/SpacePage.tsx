import type { ApiAttention } from '@tesserae/core';
import { Globe2 } from 'lucide-react';
import { useAttention, usePosture } from '../../api';
import { Basis } from '../../components/Basis';
import { SeverityMark } from '../../components/SeverityMark';
import { Link, setParam } from '../../router';
import { SpacePanel } from '../cyber/SpacePanel';
import { ApproachesPanel } from './ApproachesPanel';
import { BehaviourPanel, ReentriesPanel } from './BehaviourPanel';
import { LaunchesPanel } from './LaunchesPanel';
import { PassPlanner } from './PassPlanner';
import { WeatherPanel } from './WeatherPanel';
import p from '../Page.module.css';
import s from './Space.module.css';

/** For a close approach to a station: the two catalogue numbers, so it can be replayed. */
function replayOf(a: ApiAttention): string | null {
  if (a.rule !== 'crewed-approaches') return null;
  const first = /^sat:(\d+)$/.exec(a.subjectId)?.[1];
  const second = /^sat:(\d+)$/.exec(a.children[0]?.subjectId ?? '')?.[1];
  return first && second ? `${first}-${second}` : null;
}

function Lead({ item }: { item: ApiAttention }) {
  const replay = replayOf(item);
  return (
    <div className={s.lead}>
      <SeverityMark level={item.severity} />
      <h1 className={p.lead}>{item.headline}</h1>
      <ul className={s.leadReasons}>
        {item.reasons.map((r, i) => (
          <li key={i}>
            <span>{r.text}</span> <Basis basis={r.basis} badge={false} />
          </li>
        ))}
      </ul>
      <p className={s.leadActions}>
        {replay && (
          <Link to={`/orbit?replay=${replay}`} className={s.primaryLink}>
            <Globe2 size={16} aria-hidden /> Replay on the globe
          </Link>
        )}
        <button type="button" className={s.ghostBtn} onClick={() => setParam('open', item.subjectId)}>
          Details
        </button>
      </p>
    </div>
  );
}

export default function SpacePage() {
  const att = useAttention();
  const posture = usePosture();
  const items = (att.data?.items ?? []).filter((x) => x.domain === 'space');
  const top = items[0];
  const rest = items.slice(1, 5);
  const sentence = posture.data?.domains.find((d) => d.domain === 'space')?.sentence;
  return (
    <div className={s.page}>
      <header className={p.head}>
        <p className={p.kicker}>Space</p>
        {top ? (
          <Lead item={top} />
        ) : (
          <h1 className={p.lead}>{att.isPending ? 'Space' : (sentence ?? 'Nothing in space needs attention in the data held')}</h1>
        )}
        {rest.length > 0 && (
          <div className={s.also}>
            <p className={s.faint}>Also needs attention</p>
            <ul>
              {rest.map((x) => (
                <li key={x.key}>
                  <SeverityMark level={x.severity} />
                  <button type="button" className="linklike" onClick={() => setParam('open', x.subjectId)}>
                    {x.headline}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </header>

      <div className={s.columns}>
        <div className={s.main}>
          <WeatherPanel />
          <PassPlanner />
          <ApproachesPanel />
          <LaunchesPanel />
        </div>
        <aside className={s.side} aria-label="Behaviour, re-entries and space software">
          <BehaviourPanel />
          <ReentriesPanel />
          <SpacePanel />
        </aside>
      </div>
    </div>
  );
}
