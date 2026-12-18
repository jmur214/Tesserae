import { EVIDENCE_KIND_LABEL, type ApiRuleMethod, type EvidenceKind, type Severity } from '@tesserae/core';
import { useMapLayers, useMethods } from '../api';
import { ModeBadge } from '../components/ModeBadge';
import { Panel } from '../components/Panel';
import { SeverityMark } from '../components/SeverityMark';
import { TierMark } from '../components/TierMark';
import { DOMAIN_LABEL, DOMAIN_ORDER } from '../domains';
import { setParam } from '../router';
import p from './Page.module.css';
import s from './MethodsPage.module.css';

const SEVERITY_MEANING: Record<Severity, string> = {
  routine: 'Normal background. Nothing needs action.',
  elevated: 'Above normal. Worth knowing; no action yet.',
  high: 'Likely to matter to you soon. Read the reason.',
  severe: 'Acting now is warranted. Always backed by at least one named rule and its sources.',
};

const EVIDENCE_MEANING: Record<EvidenceKind, string> = {
  signals: 'Radio and electronic emissions, including your own receiver.',
  communications: 'Messages carried over radio links.',
  imagery: 'Satellite and aerial pictures.',
  signatures: 'Physical measurements: seismic, atmospheric, space weather.',
  financial: 'Money, sanctions, ownership and trade.',
  social: 'Public posts and community reporting.',
  published: 'Official advisories, catalogues and news.',
  network: 'Internet routing, reachability and scanning.',
};

export function MethodsPage() {
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Reference</p>
        <h1 className={p.title}>Methods</h1>
        <p className={p.intro}>How each figure, level and ranking is worked out, and what it cannot tell you.</p>
      </header>

      <Panel title="How current the data is">
        <dl className={s.terms}>
          <dt>
            <ModeBadge mode="live" />
          </dt>
          <dd className={s.body}>Fetched from the source on schedule, and its own timestamp is within the source’s limit.</dd>
          <dt>
            <ModeBadge mode="cached" />
          </dt>
          <dd className={s.body}>The last good response, kept because a newer one failed or has not come. Its age is shown.</dd>
          <dt>
            <ModeBadge mode="sample" />
          </dt>
          <dd className={s.body}>
            A stored capture of a real response, used when the app is offline or a source has no key. Every sample records when, how and from
            where it was captured, and anything left out. Samples are never presented as current.
          </dd>
        </dl>
      </Panel>

      <div className={p.grid2}>
        <Panel title="Times">
          <div className={s.body}>
            <p>
              Every figure carries the <strong>data’s own time</strong>, read from the response, not the time we fetched it: a cached copy of
              an old file is still old.
            </p>
            <p>A source is shown as out of date when its data is older than the limit set for it, which is listed on its Sources entry.</p>
            <p>Times are in UTC unless you switch to local time. Hovering a time shows the other zone.</p>
          </div>
        </Panel>

        <Panel title="Identity">
          <div className={s.body}>
            <p>
              Things are identified by <strong>official identifiers</strong>, never by name: CVE IDs, satellite catalogue numbers, ASNs,
              ISO country codes. Two records are joined only when they share one.
            </p>
            <p>
              Satellite catalogue numbers passed 99999 in July 2026. Those objects do not fit the two-line element format, so orbital elements
              are read in the newer OMM format.
            </p>
          </div>
        </Panel>
      </div>

      <Panel title="Levels" subtitle="The same four steps everywhere, shown by bar, colour and word together.">
        <dl className={s.terms}>
          {(Object.keys(SEVERITY_MEANING) as Severity[]).map((lvl) => (
            <div key={lvl} className={s.pair}>
              <dt>
                <SeverityMark level={lvl} />
              </dt>
              <dd className={s.body}>{SEVERITY_MEANING[lvl]}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <Panel title="How the brief is put together">
        <div className={s.body}>
          <p>
            <strong>Posture.</strong> A domain’s level is the highest level among the items its rules raise. A domain whose sources hold no
            data is <em>not assessed</em>, never routine. The overall level is the highest domain level, and names the domains that set it.
          </p>
          <p>
            <strong>Ranking.</strong> Items are ordered by level, then whether you watch them, then whether they are new since your last
            visit, then by time. Within each level the domains take turns, so many items in one domain cannot bury another.
          </p>
          <p>
            <strong>Since you last looked.</strong> A change is recorded when a newer reading of a source differs from the one before it. The
            first reading of each source is the baseline and never counts as change. A visit ends after half an hour without opening the
            brief.
          </p>
          <p>
            <strong>Left out on purpose.</strong> When a rule leaves something out because it looks like a fault in the measurement, the list
            and the domain’s limits say what was left out and why.
          </p>
        </div>
      </Panel>

      <RulesPanel />
      <TiersPanel />
      <NewsPanel />
      <AlertsPanel />
      <YoursPanel />

      <MapPanel />

      <Panel title="Kinds of evidence" subtitle="Findings count how many independent kinds support them, not how many sources.">
        <dl className={s.terms}>
          {(Object.keys(EVIDENCE_MEANING) as EvidenceKind[]).map((k) => (
            <div key={k} className={s.pair}>
              <dt>
                <strong>{EVIDENCE_KIND_LABEL[k]}</strong>
              </dt>
              <dd className={s.body}>{EVIDENCE_MEANING[k]}</dd>
            </div>
          ))}
        </dl>
        <p className={s.pending}>Corroboration across kinds, with base rates, arrives with the fusion work in M6.</p>
      </Panel>

      <Panel title="Limits that never change">
        <div className={s.body}>
          <p>
            <strong>Receive only.</strong> Your radio is used to listen. Nothing in this app transmits.
          </p>
          <p>
            <strong>Passive only.</strong> Investigating an address, domain or file never contacts it. Only published sources are read.
          </p>
          <p>
            <strong>Open sources.</strong> Everything is publicly and legally available, or collected with your own equipment.
          </p>
        </div>
      </Panel>
    </div>
  );
}

function Rule({ rule }: { rule: ApiRuleMethod }) {
  return (
    <article className={s.rule} id={`rule-${rule.id}`}>
      <h3 className={s.ruleTitle}>{rule.title}</h3>
      <div className={s.body}>
        {rule.method.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
      <p className={s.ruleSources}>
        Reads:{' '}
        {rule.sources.map((src, i) => (
          <span key={src.id}>
            {i > 0 && ', '}
            <button type="button" className="linklike" onClick={() => setParam('open', `source:${src.id}`)}>
              {src.name}
            </button>
          </span>
        ))}
      </p>
    </article>
  );
}

/** The vulnerability tiers, from the text the tier engine carries in code. */
function TiersPanel() {
  const q = useMethods();
  return (
    <Panel
      title="Vulnerability urgency"
      subtitle="Each vulnerability sits in the highest tier whose rule it meets. Tiers are rules, not scores."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <dl className={s.terms}>
        {q.data?.tiers.map((t) => (
          <div key={t.tier} className={s.pair}>
            <dt>
              <TierMark tier={t.tier} />
            </dt>
            <dd className={s.body}>{t.rule}</dd>
          </div>
        ))}
      </dl>
      <div className={s.body}>
        {q.data?.vulnMethod.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
      <p className={s.ruleSources}>
        Reads:{' '}
        {q.data?.vulnSources.map((src, i) => (
          <span key={src.id}>
            {i > 0 && ', '}
            <button type="button" className="linklike" onClick={() => setParam('open', `source:${src.id}`)}>
              {src.name}
            </button>
          </span>
        ))}
      </p>
    </Panel>
  );
}

/** How headlines are matched to what they name, from the text the matcher carries in code. */
function NewsPanel() {
  const q = useMethods();
  return (
    <Panel
      title="Names in news headlines"
      subtitle="How the Cyber screen and each dossier find what a headline names."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <div className={s.body}>
        {q.data?.newsMethod.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
      <p className={s.ruleSources}>
        Reads:{' '}
        {q.data?.newsSources.map((src, i) => (
          <span key={src.id}>
            {i > 0 && ', '}
            <button type="button" className="linklike" onClick={() => setParam('open', `source:${src.id}`)}>
              {src.name}
            </button>
          </span>
        ))}
      </p>
    </Panel>
  );
}

/** The map's layers, from the text each layer carries in code. */
function MapPanel() {
  const q = useMapLayers();
  return (
    <Panel
      title="Map layers"
      subtitle="What each layer on the Map screen draws, how each mark is placed, and what it leaves out."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <div className={s.rules}>
        {q.data?.layers.map((l) => (
          <section key={l.id} className={s.ruleGroup} aria-label={l.title}>
            <h3 className={s.ruleDomain}>{l.title}</h3>
            <div className={s.body}>
              <p>
                {l.mark}
                {l.scale ? ` ${l.scale}` : ''}
              </p>
              {l.method.map((m) => (
                <p key={m}>{m}</p>
              ))}
            </div>
            <p className={s.ruleSources}>
              Reads:{' '}
              {l.sources.map((src, i) => (
                <span key={src.id}>
                  {i > 0 && ', '}
                  <button type="button" className="linklike" onClick={() => setParam('open', `source:${src.id}`)}>
                    {src.name}
                  </button>
                </span>
              ))}
            </p>
          </section>
        ))}
        {q.data && <p className={s.body}>{q.data.basemap.notes.join(' ')}</p>}
      </div>
    </Panel>
  );
}

/** How the software you run is matched, from the text the matcher carries in code. */
function YoursPanel() {
  const q = useMethods();
  return (
    <Panel
      title="What’s yours"
      subtitle="How the software you run is matched to vulnerabilities, and what it changes in the order."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      id="yours"
    >
      <div className={s.body}>
        {q.data?.profileMethod.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
    </Panel>
  );
}

/** The standing rules behind the Alerts screen, from the text each carries in code. */
function AlertsPanel() {
  const q = useMethods();
  return (
    <Panel
      title="Alerts"
      subtitle="How the standing rules read the changes the sources record, and what each one fires on."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      id="alerts"
    >
      <div className={s.body}>
        {q.data?.alertMethod.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
      <div className={s.rules}>
        {q.data?.alertRules.map((r) => (
          <article key={r.id} className={s.rule} id={`alert-rule-${r.id}`}>
            <h3 className={s.ruleTitle}>
              {r.title} <span className={s.ruleSources}>version {r.version}</span>
            </h3>
            <div className={s.body}>
              <p>{r.fires}</p>
              {r.method.map((m) => (
                <p key={m}>{m}</p>
              ))}
              <p>{r.why}</p>
            </div>
          </article>
        ))}
      </div>
    </Panel>
  );
}

/** The attention rules, from the text each rule carries in code: the description cannot drift from what runs. */
function RulesPanel() {
  const q = useMethods();
  return (
    <Panel
      title="Attention rules"
      subtitle="Every item on the brief names the rule that raised it. This text is the rule’s own description."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      <div className={s.rules}>
        {DOMAIN_ORDER.map((d) => {
          const rules = q.data?.rules.filter((r) => r.domain === d) ?? [];
          if (!rules.length) return null;
          return (
            <section key={d} className={s.ruleGroup}>
              <h3 className={s.ruleDomain}>{DOMAIN_LABEL[d]}</h3>
              {rules.map((r) => (
                <Rule key={r.id} rule={r} />
              ))}
            </section>
          );
        })}
      </div>
    </Panel>
  );
}
