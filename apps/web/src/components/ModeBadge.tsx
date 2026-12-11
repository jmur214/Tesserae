import type { ApiMode } from '@tesserae/core';
import { Clock, Archive, CircleSlash } from 'lucide-react';
import { usePrefs } from '../prefs';
import { ageOf, formatAge, formatTime } from '../time';
import s from './ModeBadge.module.css';

export const MODE_LABEL: Record<ApiMode, string> = { live: 'Live', cached: 'Cached', sample: 'Sample', none: 'Not collected' };

/**
 * Says how current something is, in words. Sample is violet everywhere so
 * stored data can never pass for live.
 */
export function ModeBadge({ mode, at, dataTime }: { mode: ApiMode; at?: string | null; dataTime?: string | null }) {
  const { zone } = usePrefs();
  let detail: string | null = null;
  if (mode === 'sample' && at) detail = `captured ${formatTime(at, zone)}`;
  if (mode === 'cached' && dataTime) detail = `data ${formatAge(ageOf(dataTime))} old`;
  if (mode === 'live' && at) detail = `fetched ${formatAge(ageOf(at))} ago`;
  return (
    <span className={`${s.badge} ${s[mode]}`}>
      {mode === 'live' && <span className={s.dot} aria-hidden />}
      {mode === 'cached' && <Clock size={13} aria-hidden />}
      {mode === 'sample' && <Archive size={13} aria-hidden />}
      {mode === 'none' && <CircleSlash size={13} aria-hidden />}
      {MODE_LABEL[mode]}
      {detail && <span className={s.detail}>· {detail}</span>}
    </span>
  );
}
