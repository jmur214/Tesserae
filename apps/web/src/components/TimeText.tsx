import { usePrefs } from '../prefs';
import { formatDate, formatTime } from '../time';

/**
 * A time in the chosen zone; hovering shows it in the other zone. A `day` is
 * a calendar date the source gives without a clock time, so it is shown as
 * that date, never converted to a zone or given a time it does not have.
 */
export function TimeText({ iso, day, className }: { iso: string; day?: boolean; className?: string }) {
  const { zone } = usePrefs();
  if (day)
    return (
      <time dateTime={iso.slice(0, 10)} title="A date; the source gives no time of day" className={className}>
        {formatDate(iso, 'utc')}
      </time>
    );
  return (
    <time dateTime={iso} title={formatTime(iso, zone === 'utc' ? 'local' : 'utc')} className={className}>
      {formatTime(iso, zone)}
    </time>
  );
}
