/** The passes from a receiver, on the Imagery screen: each opens its own page. */
import type { ApiReceiver } from '@tesserae/core';
import { Radio } from 'lucide-react';
import { ModeBadge } from '../../components/ModeBadge';
import { passWhen } from '../../imagery/pass';
import { usePrefs } from '../../prefs';
import { Link } from '../../router';
import r from './Receiver.module.css';

const SHOWN = 6;

export function ReceiverPasses({ data }: { data: ApiReceiver | undefined }) {
  const { zone } = usePrefs();
  if (!data) return null;
  const passes = data.passes.slice(0, SHOWN);
  return (
    <>
      {data.folder.state !== 'ok' && <p className={r.folder}>{data.folder.message}</p>}
      {passes.length > 0 && (
        <ul className={r.passes}>
          {passes.map((x) => (
            <li key={x.id}>
              <Link to={`/imagery/receiver?pass=${encodeURIComponent(x.id)}`} className={r.passCard}>
                <strong>{x.satellite}</strong>
                <span className={r.passMeta}>
                  {passWhen(x, zone)}
                  {x.origin === 'sample' ? (
                    <ModeBadge mode="sample" />
                  ) : (
                    <span className={r.own}>
                      <Radio size={13} aria-hidden /> Your receiver
                    </span>
                  )}
                </span>
                <span className={r.passMeta}>{x.problem ?? `${x.instrument}, channels ${x.channels.join(', ')}${x.placeable ? '' : ': shown as received, not placed'}`}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.passes.length + data.more > SHOWN && (
        <p className={r.folder}>
          {data.passes.length + data.more - SHOWN} more: <Link to="/imagery/receiver">open the newest</Link> and choose among them there.
        </p>
      )}
    </>
  );
}
