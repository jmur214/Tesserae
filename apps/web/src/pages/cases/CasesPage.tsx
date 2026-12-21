/**
 * Cases: what you pin, frozen as the sources stated it, with your notes,
 * and all of it out as STIX 2.1, a MISP event or CSV.
 */
import type { ApiCase, ApiCaseItem } from '@tesserae/core';
import { Archive, Download, MapPin, Search } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiError, caseExportUrl, useCase, useCaseActions, useCases } from '../../api';
import { Basis } from '../../components/Basis';
import { Indicator } from '../../components/Indicator';
import { Panel } from '../../components/Panel';
import { TimeText } from '../../components/TimeText';
import { useMapLink } from '../../mapLinks';
import { Link, navigate, setParam, useLocation } from '../../router';
import p from '../Page.module.css';
import s from './Cases.module.css';

const INDICATOR_KINDS = new Set(['ip', 'domain', 'url']);
/** Sanctions listings, ships, wallets and companies: known only from the lists and registers joined in Investigate. */
const DOSSIER_ONLY = new Set(['listing', 'vessel', 'wallet', 'company']);
const INVESTIGABLE = new Set(['ip', 'domain', 'url', 'asn', 'cve', 'attack', 'actor', 'sparta', 'country', ...DOSSIER_ONLY]);
/** Kinds with an item of their own in the detail panel; addresses and networks are investigated instead. */
const HAS_ITEM = (kind: string) => !INDICATOR_KINDS.has(kind) && kind !== 'asn' && !DOSSIER_ONLY.has(kind);

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

export function CasesPage() {
  const { search } = useLocation();
  const id = search.get('case');
  return id ? <CaseView key={id} id={id} /> : <CaseList />;
}

/* ------------------------------------------------------------------ */
/* All cases                                                           */
/* ------------------------------------------------------------------ */

function CaseList() {
  const cases = useCases();
  const { create } = useCaseActions();
  const [title, setTitle] = useState('');
  const list = cases.data?.cases ?? [];
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const c = await create.mutateAsync(title.trim() || 'Untitled case');
    navigate(`/cases?case=${encodeURIComponent(c.id)}`);
  };
  const latest = list[0];
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Cases</p>
        <h1 className={p.lead}>
          {cases.isLoading ? 'Cases' : latest ? `${plural(list.length, 'case', 'cases')}. The latest is “${latest.title}”.` : 'No cases yet'}
        </h1>
        <p className={p.intro}>
          A case holds what you pin to it. A pin freezes what each source said at that moment, with the hash of the raw response it came from, so the evidence
          stays even if the stored data is rebuilt. A case exports as STIX 2.1, a MISP event or CSV.
        </p>
      </header>

      <form className={s.newForm} onSubmit={(e) => void submit(e)}>
        <label htmlFor="new-case" className={s.newLabel}>
          New case
        </label>
        <input id="new-case" className={s.input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What it is about" maxLength={200} />
        <button type="submit" className={s.primary} disabled={create.isPending}>
          Create case
        </button>
      </form>

      {cases.isError ? (
        <Panel title="Your cases" state="failed" error={(cases.error as Error).message} onRetry={() => void cases.refetch()} />
      ) : cases.isLoading ? (
        <Panel title="Your cases" state="loading" />
      ) : list.length ? (
        <Panel title="Your cases" subtitle="Most recently changed first.">
          <ul className={s.caseList}>
            {list.map((c) => (
              <li key={c.id} className={s.caseRow}>
                <Link to={`/cases?case=${encodeURIComponent(c.id)}`} className={s.caseTitle}>
                  {c.title}
                </Link>
                <span className={s.caseMeta}>
                  {plural(c.items, 'item pinned', 'items pinned')} · changed <TimeText iso={c.updatedAt} />
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <Panel title="How to start one">
          <ol className={s.steps}>
            <li>Open anything: a vulnerability, a group, a technique, an address, a satellite.</li>
            <li>Choose “Add to case”, then a case or “New case”.</li>
            <li>Add notes here, and export the case for another tool.</li>
          </ol>
        </Panel>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* One case                                                            */
/* ------------------------------------------------------------------ */

function CaseView({ id }: { id: string }) {
  const c = useCase(id);
  if (c.isError && c.error instanceof ApiError && c.error.status === 404) {
    return (
      <div className={p.stack}>
        <header className={p.head}>
          <p className={p.kicker}>
            <Link to="/cases">Cases</Link>
          </p>
          <h1 className={p.title}>No such case</h1>
          <p className={p.intro}>It may have been deleted. Your other cases are on the Cases screen.</p>
        </header>
      </div>
    );
  }
  if (c.isError) return <Panel title="The case could not load" state="failed" error={(c.error as Error).message} onRetry={() => void c.refetch()} as="div" />;
  if (!c.data) return <Panel title="Case" state="loading" as="div" />;
  return <CaseBody c={c.data} />;
}

function CaseBody({ c }: { c: ApiCase }) {
  const asNotes = c.pinned.filter((i) => i.exports.stix === 'note' || i.exports.misp === 'note').length;
  const fromSample = c.pinned.some((i) => i.snapshot.provenance.some((x) => x.mode === 'sample'));
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>
          <Link to="/cases">Cases</Link>
        </p>
        <TitleEditor key={c.title} c={c} />
        <p className={s.meta}>
          {plural(c.pinned.length, 'item pinned', 'items pinned')} · created <TimeText iso={c.createdAt} /> · changed <TimeText iso={c.updatedAt} />
        </p>
      </header>

      <div className={s.columns}>
        <div className={s.main}>
          {c.pinned.length ? (
            <Panel title="Pinned" subtitle="As each source stated it when pinned. Open or investigate one to see what the sources say now.">
              <ol className={s.items}>
                {c.pinned.map((i) => (
                  <PinnedItem key={i.subjectId} caseId={c.id} item={i} />
                ))}
              </ol>
            </Panel>
          ) : (
            <Panel title="Nothing pinned yet">
              <p className={p.muted}>Open anything in Tesserae and choose “Add to case”. Investigate has it under each verdict.</p>
            </Panel>
          )}
        </div>
        <aside className={s.side} aria-label="Notes and export">
          <Panel title="Export" subtitle="Everything pinned, as it was when pinned, with its sources.">
            <ExportButtons c={c} />
            {c.pinned.length > 0 && (
              <p className={s.small}>
                {asNotes === 1 && '1 item has no object of its kind in STIX or MISP (a satellite, a launch, a ship in STIX), so it goes as a note with its identifier and sources. '}
                {asNotes > 1 &&
                  `${asNotes.toLocaleString('en-GB')} items have no object of their kind in STIX or MISP (a satellite, a launch, a ship in STIX), so each goes as a note with its identifier and sources. `}
                An address, domain or URL becomes an indicator only if a stored list named it when it was pinned. Otherwise it goes out as a plain observable:
                being in a case is not evidence of being hostile.
              </p>
            )}
            {fromSample && (
              <p className={s.sampleNote}>
                <Archive size={15} aria-hidden /> Some of this came from stored samples. Every exported note and comment says so.
              </p>
            )}
          </Panel>
          <NotesEditor key={c.id} c={c} />
          <DeleteCase c={c} />
        </aside>
      </div>
    </div>
  );
}

function TitleEditor({ c }: { c: ApiCase }) {
  const { update } = useCaseActions();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(c.title);
  if (!editing) {
    return (
      <div className={s.titleRow}>
        <h1 className={p.lead}>{c.title}</h1>
        <button type="button" className={s.quiet} onClick={() => setEditing(true)}>
          Rename
        </button>
      </div>
    );
  }
  const save = async (e: FormEvent) => {
    e.preventDefault();
    await update.mutateAsync({ id: c.id, title: text });
    setEditing(false);
  };
  return (
    <form className={s.titleForm} onSubmit={(e) => void save(e)}>
      <label htmlFor="case-title" className="visually-hidden">
        Case name
      </label>
      <input id="case-title" className={s.input} value={text} onChange={(e) => setText(e.target.value)} maxLength={200} autoFocus />
      <button type="submit" className={s.primary} disabled={update.isPending}>
        Save
      </button>
      <button type="button" className={s.quiet} onClick={() => setEditing(false)}>
        Cancel
      </button>
    </form>
  );
}

function ExportButtons({ c }: { c: ApiCase }) {
  if (!c.pinned.length) {
    return <p className={p.muted}>Nothing is pinned yet.</p>;
  }
  return (
    <div className={s.exportButtons}>
      <a className={s.primary} href={caseExportUrl(c.id, 'stix')} download>
        <Download size={15} aria-hidden /> STIX 2.1 bundle
      </a>
      <a className={s.secondary} href={caseExportUrl(c.id, 'misp')} download>
        <Download size={15} aria-hidden /> MISP event
      </a>
      <a className={s.secondary} href={caseExportUrl(c.id, 'csv')} download>
        <Download size={15} aria-hidden /> CSV
      </a>
    </div>
  );
}

/** How the exchange formats carry an item, when either has no object of its kind. */
function carryText(e: ApiCaseItem['exports']): string | null {
  if (e.stix === 'object' && e.misp === 'object') return null;
  if (e.stix === 'note' && e.misp === 'note') return 'goes to STIX and MISP as a note';
  return e.stix === 'note' ? 'goes to STIX as a note' : 'goes to MISP as an annotation';
}

function NotesEditor({ c }: { c: ApiCase }) {
  const { update } = useCaseActions();
  const [text, setText] = useState(c.notes);
  const dirty = text !== c.notes;
  return (
    <Panel title="Notes" subtitle="Markdown. Kept with the case and exported with it.">
      <form
        className={s.notesForm}
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ id: c.id, notes: text });
        }}
      >
        <label htmlFor="case-notes" className="visually-hidden">
          Notes on this case
        </label>
        <textarea id="case-notes" className={s.textarea} value={text} onChange={(e) => setText(e.target.value)} rows={8} />
        <div className={s.saveRow}>
          <button type="submit" className={s.secondary} disabled={!dirty || update.isPending}>
            Save notes
          </button>
          <span role="status" className={s.small}>
            {update.isPending ? 'Saving…' : update.isError ? `Not saved: ${(update.error as Error).message}` : dirty ? 'Not saved yet' : update.isSuccess ? 'Saved' : ''}
          </span>
        </div>
      </form>
    </Panel>
  );
}

function DeleteCase({ c }: { c: ApiCase }) {
  const { remove } = useCaseActions();
  return (
    <button
      type="button"
      className={s.danger}
      disabled={remove.isPending}
      onClick={() => {
        if (!window.confirm(`Delete “${c.title}” and its ${plural(c.pinned.length, 'pin', 'pins')}? This cannot be undone.`)) return;
        remove.mutate(c.id, { onSuccess: () => navigate('/cases') });
      }}
    >
      Delete this case
    </button>
  );
}

function PinnedItem({ caseId, item }: { caseId: string; item: ApiCaseItem }) {
  const { unpin } = useCaseActions();
  const mapHref = useMapLink()(item.subjectId);
  const snap = item.snapshot;
  const sha = snap.provenance.filter((x) => x.rawSha256).length;
  return (
    <li className={s.item}>
      <p className={s.kind}>{snap.kindLabel}</p>
      <h3 className={s.itemTitle}>{INDICATOR_KINDS.has(item.kind) ? <Indicator value={snap.label} /> : snap.label}</h3>
      {snap.summary && <p className={s.summary}>{snap.summary}</p>}
      <p className={s.small}>
        Pinned <TimeText iso={item.pinnedAt} />
        {carryText(item.exports) && ` · ${carryText(item.exports)}`}
      </p>
      {snap.provenance.length > 0 ? (
        <details className={s.evidence}>
          <summary>
            Evidence: {plural(snap.provenance.length, 'source', 'sources')}
            {sha ? `, ${plural(sha, 'raw response', 'raw responses')} by hash` : ''}
          </summary>
          <ul>
            {snap.provenance.map((x) => (
              <li key={x.sourceId}>
                <Basis basis={{ sourceId: x.sourceId, sourceName: x.sourceName, mode: x.mode, dataTime: x.dataTime, obtainedAt: x.obtainedAt, stale: false }} />
                {x.rawSha256 && (
                  <span className={s.hash}>
                    SHA-256 <code>{x.rawSha256}</code>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className={s.small}>No source made a statement about it directly when it was pinned.</p>
      )}
      <ItemNote key={item.note} caseId={caseId} item={item} />
      <div className={s.itemActions}>
        {HAS_ITEM(item.kind) && (
          <button type="button" className={s.secondary} onClick={() => setParam('open', item.subjectId)}>
            Open
          </button>
        )}
        {INVESTIGABLE.has(item.kind) && (
          <Link to={`/investigate?q=${encodeURIComponent(item.subjectId)}`} className={s.secondary}>
            <Search size={14} aria-hidden /> Investigate
          </Link>
        )}
        {mapHref && (
          <Link to={mapHref} className={s.secondary}>
            <MapPin size={14} aria-hidden /> Show on map
          </Link>
        )}
        <button
          type="button"
          className={s.quiet}
          disabled={unpin.isPending}
          onClick={() => unpin.mutate({ id: caseId, subjectId: item.subjectId })}
          aria-label={`Remove ${snap.label} from this case`}
        >
          Remove
        </button>
      </div>
    </li>
  );
}

function ItemNote({ caseId, item }: { caseId: string; item: ApiCaseItem }) {
  const { note } = useCaseActions();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.note);
  if (!editing) {
    return (
      <div className={s.note}>
        {item.note && <p className={s.noteText}>{item.note}</p>}
        <button type="button" className={`${s.quiet} ${s.noteButton}`} onClick={() => setEditing(true)}>
          {item.note ? 'Edit note' : 'Add a note'}
        </button>
      </div>
    );
  }
  return (
    <form
      className={s.note}
      onSubmit={(e) => {
        e.preventDefault();
        note.mutate({ id: caseId, subjectId: item.subjectId, note: text }, { onSuccess: () => setEditing(false) });
      }}
    >
      <label className="visually-hidden" htmlFor={`note-${item.subjectId}`}>
        Note on {item.snapshot.label}
      </label>
      <textarea id={`note-${item.subjectId}`} className={s.textarea} rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      <div className={s.saveRow}>
        <button type="submit" className={s.secondary} disabled={note.isPending}>
          Save note
        </button>
        <button type="button" className={s.quiet} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
