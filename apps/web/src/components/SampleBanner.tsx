import { Archive } from 'lucide-react';
import { useSources } from '../api';
import { usePrefs } from '../prefs';
import { Link } from '../router';
import { formatDate } from '../time';
import s from './SampleBanner.module.css';

/** Always visible while any source is showing a stored sample. */
export function SampleBanner() {
  const { data } = useSources();
  const { zone } = usePrefs();
  if (!data) return null;
  const sampled = data.sources.filter((x) => x.mode === 'sample');
  if (!sampled.length) return null;
  const captures = sampled.flatMap((x) => x.endpoints.map((e) => e.sample?.capturedAt).filter((t): t is string => !!t)).sort();
  const first = captures[0];
  const last = captures.at(-1);
  const when = first && last ? (formatDate(first, zone) === formatDate(last, zone) ? formatDate(first, zone) : `${formatDate(first, zone)} to ${formatDate(last, zone)}`) : null;
  const all = sampled.length === data.sources.filter((x) => x.mode !== 'none').length;
  return (
    <div className={s.banner} role="status">
      <Archive size={16} aria-hidden />
      <span>
        {all ? 'Showing stored samples of real data' : `${sampled.length} sources are showing stored samples of real data`}
        {when ? `, captured ${when}` : ''}. {all ? 'Nothing on screen is live.' : 'Those parts are not live.'}
      </span>
      <Link to="/sources">Sources</Link>
    </div>
  );
}
