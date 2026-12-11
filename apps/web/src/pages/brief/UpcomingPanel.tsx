import type { ApiUpcomingItem } from '@tesserae/core';
import { CalendarClock, Rocket, Sun } from 'lucide-react';
import { useUpcoming } from '../../api';
import { Basis } from '../../components/Basis';
import { ExportMenu } from '../../components/ExportMenu';
import { Panel } from '../../components/Panel';
import { TimeText } from '../../components/TimeText';
import type { Row } from '../../export';
import { usePrefs } from '../../prefs';
import { setParam } from '../../router';
import { formatTime } from '../../time';
import s from './Brief.module.css';

const ICON = { launch: Rocket, forecast: Sun, deadline: CalendarClock };
const KIND = { launch: 'Launch', forecast: 'Forecast', deadline: 'Deadline' };
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Items known only to the day are grouped by their UTC day; timed items by the chosen zone. */
function dayKey(i: ApiUpcomingItem, zone: 'utc' | 'local') {
  const d = new Date(i.time);
  const utc = zone === 'utc' || i.timePrecision === 'Day';
  const [wd, day, mo] = utc ? [d.getUTCDay(), d.getUTCDate(), d.getUTCMonth()] : [d.getDay(), d.getDate(), d.getMonth()];
  return `${WEEKDAYS[wd]} ${day} ${MONTHS[mo]}`;
}

function When({ i }: { i: ApiUpcomingItem }) {
  const { zone } = usePrefs();
  if (i.timePrecision === 'Day') return <span className={s.when}>All day</span>;
  const t = formatTime(i.time, zone).split(' ').slice(-2).join(' ');
  return (
    <span className={s.when} title={i.timePrecision ? `Time known to the ${i.timePrecision.toLowerCase()}` : undefined}>
      {t}
      {i.timePrecision && i.timePrecision !== 'Minute' && i.timePrecision !== 'Second' && <span className={s.approx}>to the {i.timePrecision.toLowerCase()}</span>}
    </span>
  );
}

const rows = (items: ApiUpcomingItem[]): Row[] =>
  items.map((i) => ({
    time: i.time,
    time_precision: i.timePrecision,
    kind: i.kind,
    domain: i.domain,
    title: i.title,
    detail: i.detail,
    subject_id: i.subjectId,
    source: i.basis.sourceName,
    mode: i.basis.mode,
    data_time: i.basis.dataTime,
  }));

/** The two days after the newest data: launches, forecasts and deadlines. */
export function UpcomingPanel() {
  const q = useUpcoming();
  const { zone } = usePrefs();
  const items = q.data?.items ?? [];
  const days = new Map<string, ApiUpcomingItem[]>();
  for (const i of items) days.set(dayKey(i, zone), [...(days.get(dayKey(i, zone)) ?? []), i]);
  return (
    <Panel
      title="Next 48 hours"
      subtitle={
        q.data ? (
          <>
            Counted from the newest data, <TimeText iso={q.data.from} />, not from now.
          </>
        ) : undefined
      }
      state={q.isPending ? 'loading' : q.isError ? 'failed' : items.length ? 'ready' : 'empty'}
      emptyText="Nothing scheduled in the data held for the next two days."
      error={q.error?.message}
      onRetry={() => void q.refetch()}
      actions={items.length ? <ExportMenu name="next-48-hours" rows={() => rows(items)} meta={{ from: q.data?.from, to: q.data?.to }} /> : null}
    >
      <div className={s.days}>
        {[...days].map(([day, list]) => (
          <section key={day}>
            <h3 className={s.day}>{day}</h3>
            <ul className={s.upcoming}>
              {list.map((i) => {
                const Icon = ICON[i.kind];
                return (
                  <li key={i.key}>
                    <When i={i} />
                    <div className={s.upBody}>
                      <p className={s.upTitle}>
                        <Icon size={15} aria-label={KIND[i.kind]} className={s.upIcon} />
                        {i.subjectId ? (
                          <button type="button" className="linklike" onClick={() => setParam('open', i.subjectId!)}>
                            {i.title}
                          </button>
                        ) : (
                          <span>{i.title}</span>
                        )}
                      </p>
                      {i.detail && <p className={s.upDetail}>{i.detail}</p>}
                      <Basis basis={i.basis} badge={false} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {q.data && q.data.failed.length > 0 && (
        <p className={s.failedNote} role="alert">
          Not shown: {q.data.failed.map((f) => f.error).join('; ')}
        </p>
      )}
    </Panel>
  );
}
