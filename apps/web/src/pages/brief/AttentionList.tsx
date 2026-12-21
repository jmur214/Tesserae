import { EVIDENCE_KIND_LABEL, type ApiAttention, type ApiYours, type ApiYoursKind } from '@tesserae/core';
import { Flag, MapPin, Package, Satellite, Star, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useAttention, useMethods } from '../../api';
import { Basis } from '../../components/Basis';
import { ExportMenu } from '../../components/ExportMenu';
import { ModeBadge } from '../../components/ModeBadge';
import { Panel } from '../../components/Panel';
import { SeverityMark } from '../../components/SeverityMark';
import { DOMAIN_LABEL } from '../../domains';
import type { Row } from '../../export';
import { useMapLink } from '../../mapLinks';
import { Link, setParam } from '../../router';
import s from './Brief.module.css';

const FIRST = 8;
const open = (id: string) => setParam('open', id);

function rowsFor(items: ApiAttention[]): Row[] {
  return items.map((i, n) => ({
    rank: n + 1,
    severity: i.severity,
    domain: i.domain,
    headline: i.headline,
    reasons: i.reasons.map((r) => r.text).join(' | '),
    sources: [...new Set(i.reasons.map((r) => r.basis.sourceName))].join(' | '),
    modes: [...new Set(i.reasons.map((r) => r.basis.mode))].join(' | '),
    data_times: [...new Set(i.reasons.map((r) => r.basis.dataTime ?? 'not stated'))].join(' | '),
    evidence: i.evidenceKinds.join(' | '),
    rule: i.rule,
    subject_id: i.subjectId,
    included: i.children.map((c) => c.subjectId).join(' | '),
    first_seen: i.firstSeen,
    new_since_last_visit: i.isNew,
    watched: i.watched,
  }));
}

const YOURS_TAG: Record<ApiYoursKind, { icon: LucideIcon; text: (first: ApiYours) => string }> = {
  software: { icon: Package, text: () => 'In software you run' },
  place: { icon: MapPin, text: (y) => `Near ${y.entry}` },
  country: { icon: Flag, text: () => 'In a country you follow' },
  satellite: { icon: Satellite, text: () => 'A satellite you follow' },
};

/** One tag for each kind of thing of yours the item concerns. */
function YoursTags({ yours }: { yours: ApiYours[] }) {
  const kinds = [...new Set(yours.map((y) => y.kind))];
  return (
    <>
      {kinds.map((k) => {
        const t = YOURS_TAG[k];
        const Icon = t.icon;
        return (
          <span key={k} className={s.watched}>
            <Icon size={13} aria-hidden /> {t.text(yours.find((y) => y.kind === k)!)}
          </span>
        );
      })}
    </>
  );
}

function Item({ item, ruleTitle, mapHref }: { item: ApiAttention; ruleTitle: string; mapHref: string | null }) {
  const [more, setMore] = useState(false);
  const reasons = more ? item.reasons : item.reasons.slice(0, 2);
  const modes = [...new Set(item.reasons.map((r) => r.basis.mode))];
  return (
    <li className={s.item}>
      <div className={s.itemSeverity}>
        <SeverityMark level={item.severity} />
      </div>
      <div className={s.itemBody}>
        <p className={s.itemTags}>
          <span>{DOMAIN_LABEL[item.domain]}</span>
          {item.isNew && <span className={s.new}>New since your last visit</span>}
          {item.watched && (
            <span className={s.watched}>
              <Star size={13} aria-hidden fill="currentColor" /> Watching
            </span>
          )}
          <YoursTags yours={item.yours} />
        </p>
        <h3 className={s.itemTitle}>
          <button type="button" className={`linklike ${s.itemLink}`} onClick={() => open(item.subjectId)}>
            {item.headline}
          </button>
        </h3>
        {item.yours.map((y) => (
          <p key={y.entryId} className={s.yours}>
            Yours: {y.entry}. {y.why.join(' ')}
          </p>
        ))}
        <ul className={s.reasons}>
          {reasons.map((r, i) => (
            <li key={i}>
              <span className={s.reasonText}>{r.text}</span>
              <Basis basis={r.basis} badge={false} className={s.reasonBasis} />
            </li>
          ))}
        </ul>
        {item.reasons.length > 2 && (
          <button type="button" className={`linklike ${s.small}`} onClick={() => setMore(!more)} aria-expanded={more}>
            {more ? 'Fewer reasons' : `${item.reasons.length - 2} more ${item.reasons.length - 2 === 1 ? 'reason' : 'reasons'}`}
          </button>
        )}
        {item.children.length > 0 && (
          <details className={s.children}>
            <summary>
              {item.children.length} {item.children.length === 1 ? 'item' : 'items'} included
            </summary>
            <ul>
              {item.children.map((c) => (
                <li key={c.subjectId}>
                  <button type="button" className="linklike" onClick={() => open(c.subjectId)}>
                    {c.label}
                  </button>
                  {c.detail && <span className={s.faint}> · {c.detail}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className={s.itemMeta}>
          {modes.map((m) => (
            <ModeBadge key={m} mode={m} />
          ))}
          <span>Rule: {ruleTitle}</span>
          <span>Evidence: {item.evidenceKinds.map((k) => EVIDENCE_KIND_LABEL[k].toLowerCase()).join(', ') || 'none recorded'}</span>
          {mapHref && (
            <Link to={mapHref} className={s.mapLink}>
              <MapPin size={13} aria-hidden /> Show on map
            </Link>
          )}
        </p>
      </div>
    </li>
  );
}

/** Ranked by severity, then what you watch, then your software, then what is new, with domains taking turns within a level. */
export function AttentionList() {
  const q = useAttention();
  const methods = useMethods();
  const [all, setAll] = useState(false);
  const items = q.data?.items ?? [];
  const shown = all ? items : items.slice(0, FIRST);
  const ruleTitle = (id: string) => methods.data?.rules.find((r) => r.id === id)?.title ?? id;
  const mapLink = useMapLink();
  return (
    <Panel
      title="Needs attention"
      subtitle={q.data ? `${items.length} ${items.length === 1 ? 'item' : 'items'}, most severe first. Each says why and who says so.` : undefined}
      state={q.isPending ? 'loading' : q.isError ? 'failed' : items.length ? 'ready' : 'empty'}
      emptyText="No attention rule is met in the data held. That is a statement about these sources, not a guarantee."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      actions={q.data && items.length > 0 ? <ExportMenu name="attention" rows={() => rowsFor(items)} meta={{ list: 'Needs attention', failed: q.data.failed, notes: q.data.notes }} /> : null}
      footer={
        q.data && (q.data.failed.length > 0 || q.data.notes.length > 0) ? (
          <div className={s.notes}>
            {q.data.failed.map((f) => (
              <p key={f.domain} className={s.failedNote} role="alert">
                {DOMAIN_LABEL[f.domain]} rules could not all run: {f.error}. The rest of the list stands.
              </p>
            ))}
            {q.data.notes.map((n) => (
              <p key={n.text}>{n.text}</p>
            ))}
          </div>
        ) : undefined
      }
    >
      <ol className={s.items}>
        {shown.map((i) => (
          <Item key={i.key} item={i} ruleTitle={ruleTitle(i.rule)} mapHref={mapLink(i.subjectId)} />
        ))}
      </ol>
      {items.length > FIRST && (
        <button type="button" className={s.showAll} onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? `Show the first ${FIRST}` : `Show all ${items.length}`}
        </button>
      )}
    </Panel>
  );
}
