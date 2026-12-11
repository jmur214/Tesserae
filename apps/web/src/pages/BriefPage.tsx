import type { ApiSource, ApiSources } from '@tesserae/core';
import { useSources } from '../api';
import { Panel } from '../components/Panel';
import { SourcedFigure } from '../components/SourcedFigure';
import { usePrefs } from '../prefs';
import { setParam } from '../router';
import { formatCount, formatDate } from '../time';
import p from './Page.module.css';
import s from './BriefPage.module.css';

interface FigureSpec {
  source: string;
  endpoint: string;
  label: string;
}

/**
 * Figures read straight from record counts in stored responses. Each one
 * names its source, mode and data time. Nothing here is computed or scored
 * yet: posture and ranking arrive with the M1 briefing.
 */
const FIGURES: Record<'cyber' | 'geo' | 'space', { title: string; figures: FigureSpec[] }> = {
  cyber: {
    title: 'Cyber',
    figures: [
      { source: 'cisa-kev', endpoint: 'catalog', label: 'vulnerabilities on CISA’s Known Exploited Vulnerabilities list' },
      { source: 'cisa-csaf', endpoint: 'changes', label: 'CISA industrial-control advisory files on record' },
    ],
  },
  geo: {
    title: 'Geopolitics',
    figures: [
      { source: 'usgs-earthquakes', endpoint: 'm45-week', label: 'earthquakes of magnitude 4.5 or more in the seven days to the data time' },
      { source: 'gdacs', endpoint: 'events', label: 'orange and red disaster alerts listed by GDACS' },
    ],
  },
  space: {
    title: 'Space',
    figures: [
      { source: 'celestrak-gp', endpoint: 'active', label: 'active satellites with current orbital elements' },
      { source: 'celestrak-satcat', endpoint: 'satcat', label: 'objects in the public satellite catalogue, including debris and decayed objects' },
    ],
  },
};

function Figure({ spec, sources }: { spec: FigureSpec; sources: ApiSource[] }) {
  const src = sources.find((x) => x.id === spec.source);
  const e = src?.endpoints.find((x) => x.name === spec.endpoint);
  if (!src || !e || e.records === null) {
    return <p className={p.faint}>No data stored yet for {src?.name ?? spec.source}.</p>;
  }
  return (
    <SourcedFigure
      value={formatCount(e.records)}
      label={spec.label}
      provenance={{
        source: src.name,
        mode: e.mode,
        dataTime: e.dataTime,
        obtainedAt: e.mode === 'sample' ? (e.sample?.capturedAt ?? null) : e.obtainedAt,
        stale: e.stale,
        onOpenSource: () => setParam('open', `source:${src.id}`),
      }}
    />
  );
}

function leadSentence(data: ApiSources, zone: 'utc' | 'local') {
  const withData = data.sources.filter((x) => x.mode !== 'none');
  const sampled = withData.filter((x) => x.mode === 'sample');
  const captured = sampled
    .flatMap((x) => x.endpoints.map((e) => e.sample?.capturedAt))
    .filter((t): t is string => !!t)
    .sort();
  if (sampled.length === withData.length && captured.length) {
    return {
      lead: 'Running on stored samples of real data.',
      intro: `${withData.length} of ${data.sources.length} sources hold real captures from ${formatDate(captured.at(-1)!, zone)}. The briefing (posture, what needs attention and what changed) is built on them next.`,
    };
  }
  return {
    lead: `${withData.length - sampled.length} of ${data.sources.length} sources are collecting live.`,
    intro: 'The briefing (posture, what needs attention and what changed) is built on them next.',
  };
}

export function BriefPage() {
  const q = useSources();
  const { zone } = usePrefs();
  const head = q.data ? leadSentence(q.data, zone) : null;

  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Brief · {formatDate(new Date().toISOString(), zone)}</p>
        <h1 className={p.lead}>{head?.lead ?? 'Loading the brief…'}</h1>
        {head && <p className={p.intro}>{head.intro}</p>}
      </header>

      <div className={p.grid3}>
        {(Object.keys(FIGURES) as (keyof typeof FIGURES)[]).map((d) => (
          <Panel
            key={d}
            title={FIGURES[d].title}
            state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
            error={q.error?.message}
            onRetry={() => void q.refetch()}
          >
            <div className={s.figures}>
              {q.data && FIGURES[d].figures.map((f) => <Figure key={f.source + f.endpoint} spec={f} sources={q.data.sources} />)}
            </div>
          </Panel>
        ))}
      </div>

      <Panel title="Coming to this page" subtitle="Each needs the M1 rules and collectors; none is shown until it is real.">
        <ul className={s.next}>
          <li>
            <strong>Overall posture</strong> in one sentence, with the rule that set it, and a posture for each domain.
          </li>
          <li>
            <strong>Needs attention</strong>: a ranked list, each item with its reason and its sources.
          </li>
          <li>
            <strong>Since you last looked</strong>: what is new or changed since your previous visit.
          </li>
          <li>
            <strong>Next 48 hours</strong>: launches, forecasts and scheduled events.
          </li>
        </ul>
      </Panel>
    </div>
  );
}
