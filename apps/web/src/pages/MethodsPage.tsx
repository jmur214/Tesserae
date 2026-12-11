import { EVIDENCE_KIND_LABEL, type EvidenceKind, type Severity } from '@tesserae/core';
import { ModeBadge } from '../components/ModeBadge';
import { Panel } from '../components/Panel';
import { SeverityMark } from '../components/SeverityMark';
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
        <p className={s.pending}>The rules that set each level are written here as they are built, from M1.</p>
      </Panel>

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
        <p className={s.pending}>Corroboration across kinds, with base rates, arrives with the fusion work in M4.</p>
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
