/**
 * Yours (M9): the software you run, and the places, countries and satellites
 * you follow. Items about them come first in the brief (vulnerabilities on
 * the Cyber screen too), each saying which record, position or code matched.
 * Software entries are spellings the stored records use, or GitHub
 * repositories; a satellite is a catalogue number. Nothing typed here is
 * searched for in text, and the list never leaves this machine.
 */
import type { ApiProfile, ApiProfileInterest, ApiProfileSoftware, ApiSoftwareSpelling, ApiTier } from '@tesserae/core';
import { useDeferredValue, useState, type FormEvent } from 'react';
import { useProfile, useProfileActions, useProfileCountries, useSearch, useSpellings } from '../../api';
import { SeverityMark } from '../../components/SeverityMark';
import { Panel } from '../../components/Panel';
import { TIER_LABEL, TIER_ORDER } from '../../components/TierMark';
import { Link, setParam } from '../../router';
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
  if (!d.software.length && !d.interests.length) return 'Nothing added yet. Add what you run and what you follow, and items about them come first.';
  if (!d.software.length) {
    const n = new Set(d.interests.flatMap((e) => e.brief.map((b) => b.subjectId))).size;
    return n ? `${count(n, 'item')} in the brief ${n === 1 ? 'concerns' : 'concern'} what you follow.` : 'Nothing in the brief concerns what you follow at the moment.';
  }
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

const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;

function interestDetail(e: ApiProfileInterest): string {
  if (e.kind === 'place') return `${deg(e.lat!, 'N', 'S')}, ${deg(e.lon!, 'E', 'W')}, within ${e.radiusKm} km of the position a source gives`;
  if (e.kind === 'country') return `ISO code ${e.iso2}: the source’s own code, or a position on its land where none is given`;
  return `Catalogue number ${e.norad}`;
}

const KIND_WORD: Record<ApiProfileInterest['kind'], string> = { place: 'Place', country: 'Country', satellite: 'Satellite' };

function Interest({ e }: { e: ApiProfileInterest }) {
  const { removeInterest } = useProfileActions();
  return (
    <li className={s.entry}>
      <div className={s.entryHead}>
        <div>
          <p className={s.kind}>{KIND_WORD[e.kind]}</p>
          <p className={s.entryLabel}>{e.label}</p>
          <p className={s.faint}>{interestDetail(e)}</p>
        </div>
        <button type="button" className={s.quiet} onClick={() => removeInterest.mutate(e.id)} disabled={removeInterest.isPending} aria-label={`Remove ${e.label}`}>
          Remove
        </button>
      </div>
      {e.brief.length ? (
        <ul className={s.briefItems} aria-label={`In the brief for ${e.label}`}>
          {e.brief.map((b) => (
            <li key={b.subjectId}>
              <SeverityMark level={b.severity} />
              <button type="button" className={`linklike ${s.briefLink}`} onClick={() => setParam('open', b.subjectId)}>
                {b.headline}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.matches}>Nothing in the brief concerns it at the moment.</p>
      )}
    </li>
  );
}

function AddPlace({ radii }: { radii: number[] }) {
  const { addPlace } = useProfileActions();
  const [label, setLabel] = useState('');
  const [pos, setPos] = useState('');
  const [radius, setRadius] = useState(radii.includes(100) ? 100 : radii[0]!);
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(pos);
  const lat = m ? Number(m[1]) : NaN;
  const lon = m ? Number(m[2]) : NaN;
  const valid = label.trim().length > 0 && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (valid) addPlace.mutate({ label: label.trim(), lat, lon, radiusKm: radius }, { onSuccess: () => (setLabel(''), setPos('')) });
  };
  return (
    <form className={s.follow} onSubmit={submit} aria-label="Add a place">
      <p className={s.followTitle}>A place</p>
      <div className={s.fields}>
        <label className={s.field}>
          <span>Name</span>
          <input className={s.input} value={label} onChange={(ev) => setLabel(ev.target.value)} placeholder="e.g. Home" maxLength={60} />
        </label>
        <label className={s.field}>
          <span>Latitude, longitude</span>
          <input className={s.input} value={pos} onChange={(ev) => setPos(ev.target.value)} placeholder="e.g. 52.52, 13.40" inputMode="decimal" />
        </label>
        <label className={s.field}>
          <span>Within</span>
          <select className={s.input} value={radius} onChange={(ev) => setRadius(Number(ev.target.value))}>
            {radii.map((r) => (
              <option key={r} value={r}>
                {r} km
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className={s.row}>
        <button type="submit" className={s.secondary} disabled={!valid || addPlace.isPending}>
          Add place
        </button>
        <span className={s.faint}>Kept to two decimals, about a kilometre.</span>
      </div>
      {pos.trim() !== '' && !m && <p className={s.error}>Write it as two numbers in decimal degrees, latitude first: 52.52, 13.40.</p>}
      {addPlace.isError && <p className={s.error}>Not added: a name, a latitude from -90 to 90 and a longitude from -180 to 180.</p>}
    </form>
  );
}

function AddCountry({ following }: { following: ReadonlySet<string> }) {
  const { addCountry } = useProfileActions();
  const list = useProfileCountries();
  const [iso2, setIso2] = useState('');
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (iso2) addCountry.mutate(iso2, { onSuccess: () => setIso2('') });
  };
  return (
    <form className={s.follow} onSubmit={submit} aria-label="Add a country">
      <label className={s.field}>
        <span className={s.followTitle}>A country</span>
        <select className={s.input} value={iso2} onChange={(ev) => setIso2(ev.target.value)} disabled={!list.data}>
          <option value="">{list.data ? 'Choose a country' : 'Loading countries…'}</option>
          {(list.data?.countries ?? [])
            .filter((c) => !following.has(c.iso2))
            .map((c) => (
              <option key={c.iso2} value={c.iso2}>
                {c.name}
              </option>
            ))}
        </select>
      </label>
      <div className={s.row}>
        <button type="submit" className={s.secondary} disabled={!iso2 || addCountry.isPending}>
          Add country
        </button>
      </div>
    </form>
  );
}

function AddSatellite({ following }: { following: ReadonlySet<number> }) {
  const { addSatellite } = useProfileActions();
  const [q, setQ] = useState('');
  const deferred = useDeferredValue(q.trim());
  const found = useSearch(deferred);
  const sats = (found.data?.results ?? []).filter((r) => r.kind === 'sat').slice(0, 6);
  return (
    <div className={s.follow} role="group" aria-label="Add a satellite">
      <label className={s.field}>
        <span className={s.followTitle}>A satellite</span>
        <input type="search" className={s.input} value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="A name or catalogue number, e.g. 25544" maxLength={100} />
      </label>
      {deferred.length >= 2 && found.data && !sats.length && <p className={s.faint}>No held satellite matches “{deferred}”.</p>}
      {sats.length > 0 && (
        <ul className={s.spellings} aria-label="Satellites held">
          {sats.map((r) => {
            const norad = Number(r.id.slice(4));
            return (
              <li key={r.id} className={s.spelling}>
                <div className={s.spellingText}>
                  <p className={s.spellingLabel}>{r.label}</p>
                  <p className={s.faint}>Catalogue number {norad}</p>
                </div>
                {following.has(norad) ? (
                  <span className={s.added}>Added</span>
                ) : (
                  <button type="button" className={s.secondary} onClick={() => addSatellite.mutate(norad)} disabled={addSatellite.isPending} aria-label={`Add: ${r.label}`}>
                    Add
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Following({ q }: { q: ReturnType<typeof useProfile> }) {
  const d = q.data;
  const interests = d?.interests ?? [];
  return (
    <Panel
      title="Places, countries and satellites"
      subtitle="Matched by the position or country code a source gives, or by catalogue number: never by a name."
      state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
      error={q.error?.message}
      onRetry={() => void q.refetch()}
    >
      {interests.length > 0 ? (
        <ul className={s.entries}>
          {interests.map((e) => (
            <Interest key={e.id} e={e} />
          ))}
        </ul>
      ) : (
        <p className={s.faint}>Nothing followed yet.</p>
      )}
      <div className={s.follows}>
        <AddPlace radii={d?.radii ?? [25, 50, 100, 250, 500]} />
        <AddCountry following={new Set(interests.filter((e) => e.iso2).map((e) => e.iso2!))} />
        <AddSatellite following={new Set(interests.filter((e) => e.norad !== null).map((e) => e.norad!))} />
      </div>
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
          Vulnerabilities in software you run, and items near your places, in your countries or about your satellites, come first in the brief after anything you watch, and each
          says why. Their level never changes. This list stays on this machine: no source is ever asked about it.
        </p>
      </header>
      <div className={s.layout}>
        <div className={s.side}>
          <Panel
            title="Software you run"
            subtitle="Each entry matches only the records that use its exact spelling, or name or link into its repository."
            state={q.isPending ? 'loading' : q.isError ? 'failed' : d && d.software.length ? 'ready' : 'empty'}
            error={q.error?.message}
            onRetry={() => void q.refetch()}
            emptyText="Nothing added yet. Choose from the spellings the records use, under Add software."
          >
            {d && (
              <ul className={s.entries}>
                {d.software.map((e) => (
                  <Entry key={e.id} e={e} />
                ))}
              </ul>
            )}
          </Panel>
          <Following q={q} />
        </div>
        <div className={s.side}>
          <AddSoftware />
          <Panel title="How it matches">
            <ul className={s.method}>
              {[0, 2, 4, 5, 6].flatMap((i) => (d?.method[i] ? [d.method[i]] : [])).map((m) => (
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
