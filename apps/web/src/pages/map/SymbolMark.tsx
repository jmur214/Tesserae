/** The map's marks as page elements: pins, the chosen mark, the lists and the key. The picture draws the same shapes. */
import type { ApiMapLayerInfo, ApiMapPoint, ApiMapRaisedKind, ApiMapSymbol, Severity } from '@tesserae/core';
import s from './Map.module.css';
import { SYMBOL_BOX, SYMBOL_PATHS } from './symbol-paths';
import { FAMILY, lookOf, type Family, type Look } from './symbols';

/** A picture on its own, `size` wide, centred on 0, 0. */
export function SymbolPath({ symbol, size, className, turn = 0 }: { symbol: ApiMapSymbol | 'hull'; size: number; className?: string; turn?: number }) {
  const k = size / SYMBOL_BOX;
  return <path d={SYMBOL_PATHS[symbol]} data-symbol={symbol} className={className} transform={`rotate(${turn}) scale(${k}) translate(${-SYMBOL_BOX / 2},${SYMBOL_BOX / 2})`} />;
}

/** A mark round 0, 0, in CSS pixels. As a dot when there was no room for more. */
export function SymbolMark({ look, placed, dot = false, severity = null }: { look: Look; placed: ApiMapPoint['placed']; dot?: boolean; severity?: Severity | null }) {
  const cls = `${s.symbolMark} ${s[`fam_${look.family}`]} ${s[`at_${placed}`]} ${severity ? s[`markSev_${severity}`] : ''}`;
  if (dot || look.form === 'dot') return <g className={cls}><circle r={look.dot} className={s.symbolDot} /></g>;
  if (look.form === 'ripple')
    return (
      <g className={cls}>
        <circle r={look.r} className={s.rippleOut} />
        <circle r={look.r * 0.62} className={s.rippleIn} />
        <circle r={Math.max(2, look.r * 0.22)} className={s.symbolDot} />
      </g>
    );
  if (look.form === 'craft')
    return (
      <g className={cls}>
        <SymbolPath symbol={look.symbol === 'ship' ? 'hull' : look.symbol} size={look.r * 2} turn={look.heading} className={s.craft} />
      </g>
    );
  return (
    <g className={cls}>
      <circle r={look.r} className={s.badgeDisc} />
      <SymbolPath symbol={look.symbol} size={look.r * 1.4} className={s.badgePicture} />
    </g>
  );
}

/** A picture in its disc, for the lists and the key. */
export function SymbolIcon({ symbol, family = FAMILY[symbol], placed = 'point', size = 20 }: { symbol: ApiMapSymbol; family?: Family; placed?: ApiMapPoint['placed']; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-10 -10 20 20" aria-hidden className={s.icon}>
      <SymbolMark look={{ form: 'badge', symbol, family, r: 9, dot: 2, heading: 0 }} placed={placed} />
    </svg>
  );
}

/** An earthquake's rings, for the lists and the key. */
export function RippleIcon() {
  return (
    <svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden className={s.icon}>
      <SymbolMark look={{ form: 'ripple', symbol: 'quake', family: 'hazard', r: 9, dot: 2, heading: 0 }} placed="point" />
    </svg>
  );
}

/** What a layer's marks look like, for the lists and the key. */
export function LayerIcon({ info }: { info: Pick<ApiMapLayerInfo, 'id' | 'symbol'> }) {
  return info.id === 'quakes' ? <RippleIcon /> : <SymbolIcon symbol={info.symbol} family={lookOf(info, { size: 0 }).family} />;
}

/** A small pin, for the lists and the key. */
export function PinBadge({ kind, severity, isNew = false }: { kind: ApiMapRaisedKind; severity: Severity; isNew?: boolean }) {
  return (
    <svg width="26" height="26" viewBox="-13 -13 26 26" aria-hidden className={`${s.pinBadge} ${s[`pin_${severity}`]}`}>
      {isNew && <circle r={12.25} className={s.pinNew} />}
      <circle r={isNew ? 9.5 : 11.5} className={s.pinDot} />
      <SymbolPath symbol={kind} size={isNew ? 13 : 16} className={s.pinIcon} />
    </svg>
  );
}
