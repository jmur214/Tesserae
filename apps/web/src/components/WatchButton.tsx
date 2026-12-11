import { Star } from 'lucide-react';
import { useWatchToggle } from '../api';
import s from './WatchButton.module.css';

/** Watching puts an item's changes on the brief and moves it up the attention list. */
export function WatchButton({ id, watched }: { id: string; watched: boolean }) {
  const m = useWatchToggle(id);
  const on = m.isPending ? !!m.variables : watched;
  return (
    <span className={s.wrap}>
      <button type="button" className={`${s.button} ${on ? s.on : ''}`} aria-pressed={on} onClick={() => m.mutate(!on)} disabled={m.isPending}>
        <Star size={16} aria-hidden fill={on ? 'currentColor' : 'none'} />
        {on ? 'Watching' : 'Watch'}
      </button>
      {m.isError && (
        <span role="alert" className={s.error}>
          Could not {on ? 'stop watching' : 'watch'}: {(m.error as Error).message}
        </span>
      )}
    </span>
  );
}
