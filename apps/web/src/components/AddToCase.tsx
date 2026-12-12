import { FolderPlus } from 'lucide-react';
import { useState } from 'react';
import { useCaseActions, useCases } from '../api';
import { Link } from '../router';
import s from './AddToCase.module.css';

const NEW = '__new__';

/**
 * Pin an item to a case: a native menu, so it works the same with a mouse,
 * a keyboard and a phone's own picker. "New case" makes one named after
 * the item, which can be renamed on the Cases screen.
 */
export function AddToCase({ subjectId, label }: { subjectId: string; label: string }) {
  const cases = useCases();
  const { create, pin } = useCaseActions();
  const [pinned, setPinned] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = create.isPending || pin.isPending;

  const choose = async (value: string) => {
    setError(null);
    try {
      const target = value === NEW ? await create.mutateAsync(label) : cases.data?.cases.find((c) => c.id === value);
      if (!target) return;
      await pin.mutateAsync({ id: target.id, subjectId });
      setPinned({ id: target.id, title: target.title });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <span className={s.wrap}>
      <span className={s.field}>
        <FolderPlus size={16} aria-hidden className={s.icon} />
        <select
          className={s.select}
          aria-label="Add to case"
          value=""
          disabled={busy}
          onChange={(e) => void choose(e.target.value)}
        >
          <option value="" disabled>
            {busy ? 'Pinning…' : 'Add to case'}
          </option>
          {cases.data?.cases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title} ({c.items})
            </option>
          ))}
          <option value={NEW}>New case…</option>
        </select>
      </span>
      {pinned && (
        <span role="status" className={s.done}>
          Pinned to <Link to={`/cases?case=${encodeURIComponent(pinned.id)}`}>{pinned.title}</Link>
        </span>
      )}
      {error && (
        <span role="alert" className={s.error}>
          Could not pin it: {error}
        </span>
      )}
    </span>
  );
}
