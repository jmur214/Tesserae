/**
 * Yours (M9): the software you run. Vulnerabilities in it come first in the
 * brief and on the Cyber screen, each saying which record named it. Entries
 * are spellings the stored records use, or GitHub repositories: nothing typed
 * here is searched for in text, and the list never leaves this machine.
 */
import type { ApiProfile, ApiProfileSoftware, ApiSoftwareSpelling, ApiTier } from '@tesserae/core';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { useProfile, useProfileActions, useSpellings } from '../../api';
import { Panel } from '../../components/Panel';
import { TIER_LABEL, TIER_ORDER } from '../../components/TierMark';
import { Link } from '../../router';
import p from '../Page.module.css';
import s from './Yours.module.css';

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** "4 exploited, 1 weaponised": the tiers that hold any, most urgent first. */
function tierText(counts: Partial<Record<ApiTier, number>>): string {
  return TIER_ORDER.filter((t) => counts[t])
    .map((t) => `${counts[t]!.toLocaleString('en-GB')} ${TIER_LABEL[t].toLowerCase()}`)
    .join(', ');
}

function lead(d: ApiProfile | undefined): string {
  if (!d) return 'Yours';
  if (!d.software.length) return 'No software added yet. Add what you run, and vulnerabilities in it come first.';
  const exploited = d.counts.exploited ?? 0;
  if (!d.total) return `${count(d.software.length, 'entry', 'entries')} added. No stored vulnerability names any of them.`;
  return `${count(d.total, 'stored vulnerability', 'stored vulnerabilities')} ${d.total === 1 ? 'is' : 'are'} in the software you run${exploited ? `, ${exploited.toLocaleString('en-GB')} of ${d.total === 1 ? 'it' : 'them'} exploited` : ''}.`;
}

/** How an entry or a spelling is identified, in words. */
function identifiedBy(x: { kind: 'product' | 'repo'; vendor: string | null; product: string | null; repo: string | null }): string {
  return x.kind === 'repo' ? `GitHub repository ${x.repo}` : `Vendor “${x.vendor}”, product “${x.product}”`;
}

type Spelling = Pick<ApiSoftwareSpelling, 'kind' | 'vendor' | 'product' | 'repo'>;
const asNew = (x: Spelling) => (x.kind === 'repo' ? { kind: 'repo' as const, repo: x.repo! } : { kind: 'product' as const, vendor: x.vendor!, product: x.product! });

function SpellingRow({ sp, action }: { sp: ApiSoftwareSpelling; action: string }) {
  const { add } = useProfileActions();
  return (
    <li className={s.spelling}>
      <div className={s.spellingText}>
        <p className={s.spellingLabel}>{sp.label}</p>
        <p className={s.faint}>
          {identifiedBy(sp)} · {sp.sources.join(', ')} · {count(sp.records, 'vulnerability', 'vulnerabilities')}
        </p>
      </div>
      {sp.added ? (
        <span className={s.added}>Added</span>
      ) : (
        <button type="button" className={s.secondary} onClick={() => add.mutate(asNew(sp))} disabled={add.isPending} aria-label={`${action}: ${sp.label}`}>
          {action}
        </button>
      )}
    </li>
  );
}

function Entry({ e }: { e: ApiProfileSoftware }) {
  const { remove } = useProfileActions();
  return (
    <li className={s.entry}>
      <div className={s.entryHead}>
        <div>
          <p className={s.entryLabel}>{e.label}</p>
          <p className={s.faint}>{e.kind === 'repo' ? `GitHub repository ${e.repo}` : `Matched as vendor “${e.vendor}” and product “${e.product}”, in any letter case`}</p>
        </div>
        <button type="button" className={s.quiet} onClick={() => remove.mutate(e.id)} disabled={remove.isPending} aria-label={`Remove ${e.label}`}>
          Remove
        </button>
      </div>
      <p className={s.matches}>
        {e.total ? (
          <>
            {count(e.total, 'stored vulnerability', 'stored vulnerabilities')}: {tierText(e.counts)}.{' '}
            <Link to="/cyber?mine=1" className="linklike">
              See them
            </Link>
          </>
        ) : (
          'No stored vulnerability names it.'
        )}
      </p>
      {e.alsoSpelled.length > 0 && (
        <details className={s.also}>
          <summary>Other spellings on the same records ({e.alsoSpelled.length})</summary>
          <p className={s.faint}>Sources spell one product in different ways. These are never joined for you: add the ones that are the same software.</p>
          <ul className={s.spellings}>
            {e.alsoSpelled.map((sp) => (
              <SpellingRow key={`${sp.kind}:${sp.vendor}:${sp.product}:${sp.repo}`} sp={sp} action="Add" />
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function AddSoftware() {
  const [q, setQ] = useState('');
  const deferred = useDeferredValue(q.trim());
  const found = useSpellings(deferred);
  const { add } = useProfileActions();
  const [repo, setRepo] = useState('');
  const submitRepo = (ev: FormEvent) => {
    ev.preventDefault();
    if (repo.trim()) add.mutate({ kind: 'repo', repo: repo.trim() }, { onSuccess: () => setRepo('') });
  };
  const list = found.data?.spellings ?? [];
  return (
    <Panel title="Add software" subtitle="Choose a spelling the stored records use. Search finds spellings, never words in a description.">
      <label htmlFor="spelling-search" className={s.visuallyHidden}>
        Search the spellings the records use
      </label>
      <input id="spelling-search" type="search" className={s.input} value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="A vendor or product, e.g. tomcat" maxLength={100} />
      {deferred && found.data && (
        <p className={s.faint}>
          {found.data.total ? `${count(found.data.total, 'spelling')} contain “${deferred}”${found.data.total > list.length ? `; the ${list.length} most used are shown` : ''}.` : `No spelling the records use contains “${deferred}”.`}
        </p>
      )}
      {!deferred && <p className={s.faint}>The most used spellings first.</p>}
      {list.length > 0 && (
        <ul className={s.spellings} aria-label="Spellings the records use">
          {list.map((sp) => (
            <SpellingRow key={`${sp.kind}:${sp.vendor}:${sp.product}:${sp.repo}`} sp={sp} action="Add" />
          ))}
        </ul>
      )}
      <form className={s.repoForm} onSubmit={submitRepo}>
        <label htmlFor="repo-input" className={s.repoLabel}>
          Or a GitHub repository
        </label>
        <div className={s.row}>
          <input id="repo-input" className={s.input} value={repo} onChange={(ev) => setRepo(ev.target.value)} placeholder="owner/name" maxLength={200} />
          <button type="submit" className={s.secondary} disabled={add.isPending || !repo.trim()}>
            Add repository
          </button>
        </div>
        {add.isError && <p className={s.error}>Not added: a repository is owner/name, or its github.com address.</p>}
      </form>
    </Panel>
  );
}

export function YoursPage() {
  const q = useProfile();
  const d = q.data;
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Yours</p>
        <h1 className={p.lead}>{lead(d)}</h1>
        <p className={p.intro}>
          Vulnerabilities in software you run come first in the brief and on the Cyber screen, after anything you watch, and each says which record named it. Their level never
          changes. This list stays on this machine: no source is ever asked about it.
        </p>
      </header>
      <div className={s.layout}>
        <Panel
          title="Software you run"
          subtitle="Each entry matches only the records that use its exact spelling, or name or link into its repository."
          state={q.isPending ? 'loading' : q.isError ? 'failed' : d && d.software.length ? 'ready' : 'empty'}
          error={q.error?.message}
          onRetry={() => void q.refetch()}
          emptyText="Nothing added yet. Choose from the spellings the records use, beside this list."
        >
          {d && (
            <ul className={s.entries}>
              {d.software.map((e) => (
                <Entry key={e.id} e={e} />
              ))}
            </ul>
          )}
        </Panel>
        <div className={s.side}>
          <AddSoftware />
          <Panel title="How it matches">
            <ul className={s.method}>
              {(d?.method ?? []).slice(0, 3).map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <p className={s.faint}>
              In full on the{' '}
              <Link to="/methods" className="linklike">
                Methods
              </Link>{' '}
              page.
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}
