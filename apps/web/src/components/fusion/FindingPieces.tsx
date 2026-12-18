/**
 * The pieces of a finding: the item that started it, then each piece of
 * another kind that supports it, with how far and how long from the first,
 * what it was judged against, and whether it counts.
 */
import { EVIDENCE_KIND_LABEL, type ApiFinding, type ApiFusionPiece, type EvidenceKind } from '@tesserae/core';
import { ExternalLink } from 'lucide-react';
import { useLooks, useStoredClouds } from '../../api';
import { Link, setParam } from '../../router';
import { Basis } from '../Basis';
import { TimeText } from '../TimeText';
import s from './Fusion.module.css';

/** "2 h 10 min after", "3 days before": rounded to what the timing can support. */
export function offsetText(seconds: number): string {
  const a = Math.abs(seconds);
  const side = seconds < 0 ? 'before' : 'after';
  if (a < 60) return 'at the same minute';
  if (a < 3600) return `${Math.round(a / 60)} min ${side}`;
  if (a < 48 * 3600) {
    const h = Math.floor(a / 3600);
    const m = Math.round((a % 3600) / 60 / 5) * 5;
    return `${h} h${m ? ` ${m} min` : ''} ${side}`;
  }
  return `${Math.round(a / 86400)} days ${side}`;
}

export function KindChips({ kinds }: { kinds: EvidenceKind[] }) {
  return (
    <span className={s.kinds}>
      {kinds.map((k) => (
        <span key={k} className={s.kind}>
          {EVIDENCE_KIND_LABEL[k]}
        </span>
      ))}
    </span>
  );
}

/** The corroboration in words, with the number of kinds drawn as rings: never colour alone. */
export function Corroboration({ f }: { f: Pick<ApiFinding, 'label' | 'kinds' | 'corroboration'> }) {
  return (
    <span className={`${s.corroboration} ${f.corroboration === 'well-corroborated' ? s.well : ''}`}>
      <span className={s.rings} aria-hidden>
        {f.kinds.map((k) => (
          <span key={k} />
        ))}
      </span>
      {f.label}
    </span>
  );
}

function Piece({ p }: { p: ApiFusionPiece }) {
  const where = p.distanceKm == null ? null : p.distanceKm < 1 ? 'under 1 km away' : `${p.distanceKm.toLocaleString('en-GB')} km away`;
  const when = p.timing ?? (p.offsetSeconds == null ? null : offsetText(p.offsetSeconds));
  return (
    <li className={`${s.piece} ${p.role === 'anchor' ? s.anchor : ''} ${p.counted ? '' : s.uncounted}`}>
      <span className={s.dot} aria-hidden />
      <div className={s.pieceBody}>
        <p className={s.pieceKicker}>
          {p.role === 'anchor' ? 'Started from' : 'Supported by'} · {EVIDENCE_KIND_LABEL[p.kind]}
          {!p.counted && <span className={s.notCountedTag}>not counted</span>}
        </p>
        <p className={s.pieceLabel}>
          {p.subjectId ? (
            <button type="button" className="linklike" onClick={() => setParam('open', p.subjectId)}>
              {p.label}
            </button>
          ) : (
            p.label
          )}
        </p>
        {p.detail && <p className={s.pieceDetail}>{p.detail}</p>}
        <p className={s.pieceMeta}>
          {p.role === 'anchor' ? (p.timing ?? <TimeText iso={p.time} />) : [when, where].filter(Boolean).join(', ')}
        </p>
        {p.baseRate && (
          <p className={s.baseRate}>
            <span className={s.baseRateLabel}>Judged against</span> {p.baseRate}
          </p>
        )}
        {p.notCounted && <p className={s.notCounted}>{p.notCounted}</p>}
        {p.examples.length > 0 && (
          <ul className={s.examples}>
            {p.examples.map((e, i) => (
              <li key={`${e.url ?? e.label}-${i}`}>
                {e.url ? (
                  <a href={e.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                    {e.label} <ExternalLink size={12} aria-hidden />
                  </a>
                ) : (
                  e.label
                )}
                <span className={s.faint}>
                  {' '}
                  · <TimeText iso={e.time} />
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className={s.pieceBasis}>
          <Basis basis={p.basis} />
          {p.url && (
            <a href={p.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className={s.external}>
              Record at source <ExternalLink size={12} aria-hidden />
            </a>
          )}
        </p>
      </div>
    </li>
  );
}

export function FindingPieces({ f }: { f: ApiFinding }) {
  return (
    <ol className={s.pieces} aria-label="Pieces of evidence">
      {f.pieces.map((p, i) => (
        <Piece key={`${p.role}-${p.kind}-${i}`} p={p} />
      ))}
    </ol>
  );
}

/**
 * A link to Sentinel-2's pictures of the place, before and after: the look
 * stored with a replay where there is one; otherwise the place, which the
 * look page asks the archive about only when the person presses Look.
 */
function FromOrbit({ f }: { f: ApiFinding }) {
  const looks = useLooks();
  const clouds = useStoredClouds();
  const replayId = f.id.startsWith('replay:') ? f.id.split(':')[1]! : null;
  const stored = replayId ? looks.data?.stored.find((x) => x.replayId === replayId) : undefined;
  const cloud = replayId ? clouds.data?.find((x) => x.replayId === replayId) : undefined;
  if (replayId && !stored && !cloud) return null;
  const live = `/imagery/place?lat=${f.location.lat.toFixed(5)}&lon=${f.location.lon.toFixed(5)}&at=${encodeURIComponent(f.time)}&km=5&title=${encodeURIComponent(f.headline)}`;
  return (
    <section>
      <h3 className={s.detailTitle}>From orbit</h3>
      {cloud && (
        <p className={s.faint}>
          <Link to={`/imagery/cloud?replay=${cloud.replayId}`}>Cloud when the satellites passed</Link>: {cloud.summary}
        </p>
      )}
      {(stored || !replayId) && (
        <p className={s.faint}>
          {stored ? (
            <>
              <Link to={`/imagery/place?replay=${stored.replayId}`}>Sentinel-2 before and after</Link>: the pictures stored with this replay, {stored.km} km across.
            </>
          ) : (
            <>
              <Link to={live}>Look from Sentinel-2</Link>: pictures of the place before and after, from the open archive, asked only when you press Look.
            </>
          )}
        </p>
      )}
    </section>
  );
}

/** The whole finding, for the detail panel. */
export function FindingDetail({ f }: { f: ApiFinding }) {
  const replayed = f.id.startsWith('replay:');
  return (
    <div className={s.detail}>
      <div className={s.detailHead}>
        <Corroboration f={f} />
        <KindChips kinds={f.kinds} />
      </div>
      {replayed && <p className={s.history}>Replayed from captured historical data, to test the rule. It is not current.</p>}
      <section>
        <h3 className={s.detailTitle}>How the pieces were linked</h3>
        <FindingPieces f={f} />
      </section>
      <FromOrbit f={f} />
      <section>
        <h3 className={s.detailTitle}>Rule</h3>
        <p className={s.faint}>
          {f.rule.title}, version {f.rule.version}. Every rule is listed, with its distances, windows and base rates, on the{' '}
          <Link to="/fusion">Fusion page</Link>.
        </p>
      </section>
      {f.notes.length > 0 && (
        <ul className={s.notes}>
          {f.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
