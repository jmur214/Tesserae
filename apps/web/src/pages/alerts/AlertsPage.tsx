/**
 * Alerts: what the standing rules found in the changes the sources
 * recorded from live fetches, newest first, with the rules and the words
 * you watch beside them. A stored sample never raises an alert.
 */
import type { ApiAlert, ApiAlertEntry, ApiAlertRule, ApiAlerts } from '@tesserae/core';
import { useState, type FormEvent } from 'react';
import { useAlertActions, useAlerts } from '../../api';
import { Panel } from '../../components/Panel';
import { SeverityMark } from '../../components/SeverityMark';
import { TimeText } from '../../components/TimeText';
import { Link, setParam } from '../../router';
import p from '../Page.module.css';
import s from './Alerts.module.css';

const SHOWN = 5;

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** Addresses, domains and links are shown defanged, by the item's own panel: never as a label here. */
const INDICATOR = /^(ip|domain|url):/;

/** What tells one entry from another when their summaries match: a CVE's number, the item's name. */
function identity(e: ApiAlertEntry, title: string): string | null {
  if (INDICATOR.test(e.subjectId)) return null;
  const parts = [e.subjectId.startsWith('cve:') ? e.subjectId.slice(4) : null, e.label !== e.summary && e.label !== title && e.label !== e.subjectId.slice(4) ? e.label : null];
  const text = parts.filter(Boolean).join(' · ');
  return text || null;
}

function lead(d: ApiAlerts | undefined): string {
  if (!d) return 'Alerts';
  if (d.unread) return `${count(d.unread, 'new alert')}. The newest: ${d.alerts.find((a) => !a.read)!.title}.`;
  if (d.alerts.length) return 'No new alerts.';
  return 'No alerts yet.';
}

function EntryRow({ e, title }: { e: ApiAlertEntry; title: string }) {
  const who = identity(e, title);
  return (
    <li className={s.entry}>
      <button type="button" className="linklike" onClick={() => setParam('open', e.subjectId)}>
        {e.summary}
      </button>
      {who && <p className={s.identity}>{who}</p>}
      <p className={s.faint}>
        <button type="button" className="linklike" onClick={() => setParam('open', `source:${e.basis.sourceId}`)}>
          {e.basis.sourceName}
        </button>
        {e.basis.dataTime && (
          <>
            {' '}
            · data <TimeText iso={e.basis.dataTime} day={e.basis.day} />
          </>
        )}
        {e.basis.obtainedAt && (
          <>
            {' '}
            · {e.basis.mode === 'sample' ? 'captured' : 'fetched'} <TimeText iso={e.basis.obtainedAt} />
          </>
        )}
      </p>
    </li>
  );
}

function AlertCard({ a }: { a: ApiAlert }) {
  const [all, setAll] = useState(false);
  const { read } = useAlertActions();
  const shown = all ? a.entries : a.entries.slice(0, SHOWN);
  const span = a.firstAt === a.lastAt ? <TimeText iso={a.lastAt} /> : (
    <>
      <TimeText iso={a.firstAt} /> to <TimeText iso={a.lastAt} />
    </>
  );
  return (
    <li className={`${s.alert} ${a.read ? '' : s.unread}`} aria-label={`${a.title}${a.read ? '' : ', new'}`}>
      <div className={s.alertHead}>
        <SeverityMark level={a.level} />
        {!a.read && <span className={s.newMark}>New</span>}
        <span className={s.when}>{span}</span>
      </div>
      <h3 className={s.alertTitle}>
        {a.subjectId ? (
          <button type="button" className="linklike" onClick={() => setParam('open', a.subjectId)}>
            {a.title}
          </button>
        ) : (
          a.title
        )}
      </h3>
      <p className={s.ruleLine}>
        {a.rule.title} · {count(a.entries.length, a.rule.id === 'finding' ? 'finding' : 'change')}
      </p>
      <ul className={s.entries}>
        {shown.map((e) => (
          <EntryRow key={e.key} e={e} title={a.title} />
        ))}
      </ul>
      <div className={s.alertActions}>
        {a.entries.length > SHOWN && (
          <button type="button" className={s.quiet} onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? 'Show fewer' : `Show all ${a.entries.length}`}
          </button>
        )}
        {!a.read && (
          <button type="button" className={s.quiet} onClick={() => read.mutate([a.id])} disabled={read.isPending}>
            Mark read
          </button>
        )}
      </div>
    </li>
  );
}

function RuleRow({ r }: { r: ApiAlertRule }) {
  const { rule } = useAlertActions();
  const on = rule.isPending && rule.variables?.id === r.id ? rule.variables.on : r.on;
  return (
    <li className={s.rule}>
      <div>
        <p className={s.ruleTitle}>{r.title}</p>
        <p className={s.muted}>{r.fires}</p>
        {r.idle ? <p className={s.idle}>{r.idle}</p> : <p className={s.faint}>{r.why}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={r.title}
        className={`${s.switch} ${on ? s.switchOn : ''}`}
        onClick={() => rule.mutate({ id: r.id, on: !on })}
        disabled={rule.isPending}
      >
        <span className={s.knob} aria-hidden />
        {on ? 'On' : 'Off'}
      </button>
    </li>
  );
}

function Words({ d }: { d: ApiAlerts }) {
  const { addWord, removeWord } = useAlertActions();
  const [word, setWord] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const w = word.trim();
    if (w.length < 2) return;
    addWord.mutate(w, { onSuccess: () => setWord('') });
  };
  return (
    <Panel title="Words you watch" subtitle="A change whose item or summary holds one of these, as a whole word in any case, raises an alert. A word never joins records.">
      <form className={s.wordForm} onSubmit={submit}>
        <label htmlFor="watch-word" className={s.visuallyHidden}>
          A word to watch
        </label>
        <input id="watch-word" className={s.input} value={word} onChange={(e) => setWord(e.target.value)} placeholder="A vendor, product or name" maxLength={60} />
        <button type="submit" className={s.primary} disabled={addWord.isPending || word.trim().length < 2}>
          Watch word
        </button>
      </form>
      {addWord.isError && (
        <p role="alert" className={s.error}>
          Not kept: a word is 2 to 60 characters.
        </p>
      )}
      {d.words.length ? (
        <ul className={s.words}>
          {d.words.map((w) => (
            <li key={w.word} className={s.word}>
              {w.word}
              <button type="button" className={s.remove} aria-label={`Stop watching “${w.word}”`} onClick={() => removeWord.mutate(w.word)} disabled={removeWord.isPending}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.faint}>None yet. A word added now matches changes recorded from then on.</p>
      )}
    </Panel>
  );
}

export function AlertsPage() {
  const q = useAlerts();
  const { read } = useAlertActions();
  const d = q.data;
  return (
    <div className={p.stack}>
      <header className={p.head}>
        <p className={p.kicker}>Alerts</p>
        <h1 className={p.lead}>{lead(d)}</h1>
        <p className={p.intro}>
          Standing rules read every change the sources record from a live fetch, and the new fusion findings. A stored sample never raises an alert. Alerts show
          here only: a message by webhook or email waits for an address and a sign-in from you.
        </p>
      </header>

      <div className={s.layout}>
        <Panel
          title="Alerts"
          subtitle={
            d?.checkedAt ? (
              <>
                Newest first. The rules last read the changes <TimeText iso={d.checkedAt} />.
              </>
            ) : (
              'Newest first.'
            )
          }
          state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}
          error={q.error?.message}
          onRetry={() => void q.refetch()}
          actions={
            d && d.unread > 0 ? (
              <button type="button" className={s.secondary} onClick={() => read.mutate(undefined)} disabled={read.isPending}>
                Mark all read
              </button>
            ) : null
          }
        >
          {d && d.alerts.length > 0 && (
            <ul className={s.alerts}>
              {d.alerts.map((a) => (
                <AlertCard key={a.id} a={a} />
              ))}
            </ul>
          )}
          {d && d.alerts.length === 0 && (
            <div className={s.quietBox}>
              <p>Nothing has raised an alert.</p>
              <p className={s.faint}>
                {d.sampleOnly
                  ? 'Every source is a stored sample now, and samples never alert. Alerts begin once the app collects live.'
                  : d.since
                    ? (
                        <>
                          The rules have read every change recorded since <TimeText iso={d.since} />, when they first started.
                        </>
                      )
                    : 'The rules read each change as it is recorded.'}
              </p>
            </div>
          )}
        </Panel>

        <div className={s.side}>
          {d && <Words d={d} />}
          <Panel title="Rules" subtitle="A change goes to the first rule it meets, in this order, so it never shows twice." state={q.isPending ? 'loading' : q.isError ? 'failed' : 'ready'}>
            {d && (
              <ul className={s.rules}>
                {d.rules.map((r) => (
                  <RuleRow key={r.id} r={r} />
                ))}
              </ul>
            )}
            <p className={s.faint}>
              How each rule works is on the{' '}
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
