import type { ApiLooks } from '@tesserae/core';
import { Link } from '../../router';
import { formatDate } from '../../time';
import s from './Look.module.css';

/** The looks stored with the replays, as cards with the picture after. */
export function StoredLooks({ looks }: { looks: ApiLooks | undefined }) {
  if (!looks?.stored.length) return null;
  return (
    <ul className={s.cards}>
      {looks.stored.map((x) => (
        <li key={x.replayId}>
          <Link to={`/imagery/place?replay=${x.replayId}`} className={s.card}>
            {x.thumbnail ? <img src={x.thumbnail} alt="" loading="lazy" width={512} height={512} /> : <span className={s.noThumb} />}
            <span className={s.cardText}>
              <strong>{x.placeName}</strong>
              <span className={s.faint}>
                {x.title} · {formatDate(x.at, 'utc')} · {x.km} km across
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
