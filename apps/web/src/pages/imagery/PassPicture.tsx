/**
 * A picture from a receiver pass, with country lines over it in its own
 * units. Zooms and pans in one transform; the pointer reads a point of the
 * picture and whether anything was received there.
 */
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import s from './Receiver.module.css';

const K_MAX = 16;

/** A point of the picture, in its pixels (fractional), and whether it holds anything received. */
export interface PicturePoint {
  x: number;
  y: number;
  seen: boolean;
}

export function PassPicture({
  src,
  width: W,
  height: H,
  outlines,
  mark,
  onRead,
  label,
}: {
  src: string;
  width: number;
  height: number;
  outlines: string;
  mark: { x: number; y: number } | null;
  onRead: (p: PicturePoint | null) => void;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  // Which picture has loaded, or failed to: anything else is still loading.
  const [loaded, setLoaded] = useState<{ src: string; ok: boolean } | null>(null);
  const state = loaded?.src !== src ? 'loading' : loaded.ok ? 'ready' : 'failed';
  // Alpha of each pixel: what was received, read once the picture has loaded.
  const alpha = useRef<Uint8Array | null>(null);
  const pinned = useRef(false);

  useEffect(() => {
    alpha.current = null;
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (!live) return;
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, W, H).data;
        const a = new Uint8Array(W * H);
        for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3]!;
        alpha.current = a;
      }
      setLoaded({ src, ok: true });
    };
    img.onerror = () => live && setLoaded({ src, ok: false });
    img.src = src;
    return () => {
      live = false;
    };
  }, [src, W, H]);

  const size = () => ({ w: box.current?.clientWidth ?? 1, h: box.current?.clientHeight ?? 1 });
  const clamp = useCallback((v: { k: number; x: number; y: number }) => {
    const { w, h } = size();
    const k = Math.min(K_MAX, Math.max(1, v.k));
    return { k, x: Math.min(0, Math.max(w - w * k, v.x)), y: Math.min(0, Math.max(h - h * k, v.y)) };
  }, []);
  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) =>
      setView((v) => {
        const { w, h } = size();
        const px = cx ?? w / 2;
        const py = cy ?? h / 2;
        const k = Math.min(K_MAX, Math.max(1, v.k * factor));
        const f = k / v.k;
        return clamp({ k, x: px - (px - v.x) * f, y: py - (py - v.y) * f });
      }),
    [clamp],
  );
  // A new picture of the same pass keeps the zoom; the page gives each pass and kind its own viewer, so a new size starts afresh.

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const local = (clientX: number, clientY: number) => {
    const r = box.current!.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };
  const read = (clientX: number, clientY: number): PicturePoint | null => {
    const at = local(clientX, clientY);
    const { w, h } = size();
    const x = (((at.x - view.x) / view.k) * W) / w;
    const y = (((at.y - view.y) / view.k) * H) / h;
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    const a = alpha.current;
    return { x, y, seen: !!a && a[Math.floor(y) * W + Math.floor(x)]! > 0 };
  };

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.set(e.pointerId, local(e.clientX, e.clientY));
    moved.current = 0;
  };
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) {
      if (e.pointerType === 'mouse' && !pinned.current) onRead(read(e.clientX, e.clientY));
      return;
    }
    const now = local(e.clientX, e.clientY);
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.entries()];
      const other = a![0] === e.pointerId ? b![1] : a![1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(now.x - other.x, now.y - other.y);
      if (before > 0) zoomAt(after / before, (now.x + other.x) / 2, (now.y + other.y) / 2);
      moved.current += 10;
    } else if (!(e.pointerType === 'touch' && view.k === 1)) {
      const dx = now.x - prev.x;
      const dy = now.y - prev.y;
      moved.current += Math.abs(dx) + Math.abs(dy);
      if (moved.current >= 3 && !e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
      setView((v) => clamp({ ...v, x: v.x + dx, y: v.y + dy }));
    }
    pointers.current.set(e.pointerId, now);
  };
  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (moved.current < 6) {
      const r = read(e.clientX, e.clientY);
      pinned.current = e.pointerType !== 'mouse' || !pinned.current;
      onRead(r);
    }
  };

  return (
    <div className={`${s.pictureWrap} ${s.slotPicture}`} style={{ width: `min(100%, calc((100vh - 280px) * ${W / H}))` }}>
      <div
        ref={box}
        className={s.picture}
        style={{ aspectRatio: `${W} / ${H}`, touchAction: view.k > 1 ? 'none' : 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
        onPointerLeave={() => !pinned.current && onRead(null)}
        role="img"
        aria-label={label}
      >
        <div className={`${s.content} ${view.k >= 4 ? s.pixelated : ''}`} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <img src={src} alt="" width={W} height={H} className={s.image} draggable={false} />
          <svg className={s.lines} viewBox={`0 0 ${W} ${H}`} aria-hidden>
            {outlines && <path d={outlines} className={s.outline} />}
            {mark && <circle cx={mark.x} cy={mark.y} r={(9 * Math.max(W, H)) / 1400 / view.k} className={s.mark} />}
          </svg>
        </div>
        {state === 'loading' && <p className={s.loading}>Drawing the pass…</p>}
        {state === 'failed' && (
          <p className={s.loading} role="alert">
            The picture could not be drawn.
          </p>
        )}
      </div>
      <div className={s.zoom}>
        <button type="button" onClick={() => zoomAt(2)} aria-label="Zoom in" disabled={view.k >= K_MAX}>
          <Plus size={16} aria-hidden />
        </button>
        <button type="button" onClick={() => zoomAt(0.5)} aria-label="Zoom out" disabled={view.k <= 1}>
          <Minus size={16} aria-hidden />
        </button>
        <button type="button" onClick={() => setView({ k: 1, x: 0, y: 0 })} aria-label="Show the whole pass" disabled={view.k === 1}>
          <RotateCcw size={16} aria-hidden />
        </button>
      </div>
    </div>
  );
}
