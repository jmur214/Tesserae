import { usePrefs } from '../prefs';
import { formatTime } from '../time';

/** A time in the chosen zone; hovering shows it in the other zone. */
export function TimeText({ iso, className }: { iso: string; className?: string }) {
  const { zone } = usePrefs();
  return (
    <time dateTime={iso} title={formatTime(iso, zone === 'utc' ? 'local' : 'utc')} className={className}>
      {formatTime(iso, zone)}
    </time>
  );
}
