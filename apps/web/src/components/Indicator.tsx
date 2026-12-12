import { defang } from '@tesserae/core';
import s from './Indicator.module.css';

const INDICATOR = /^(ip|domain|url):/;

/** An address, domain or URL: shown defanged everywhere, never as a link. */
export const isIndicatorId = (id: string) => INDICATOR.test(id);

/** An entity ID as it may be shown: an indicator's value is defanged. */
export function displayId(id: string): string {
  const m = INDICATOR.exec(id);
  return m ? `${m[1]}:${defang(id.slice(m[0].length))}` : id;
}

/**
 * An indicator as plain text. The value arrives defanged from the server
 * and is defanged again here, so a raw value can never slip through. It is
 * never a link, so a click can never reach the host.
 */
export function Indicator({ value, className }: { value: string; className?: string }) {
  const safe = /\[\.\]|\[:\/\/\]|^hxxp/i.test(value) ? value : defang(value);
  return <span className={`${s.indicator} ${className ?? ''}`}>{safe}</span>;
}
