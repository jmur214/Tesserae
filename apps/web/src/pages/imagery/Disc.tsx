/**
 * One satellite's picture of the Earth, drawn from its stored codes, with
 * lines over it in its own pixel coordinates. Zooms and pans in one
 * transform; the pointer reads the code under it.
 */
import type { ApiImageryFrame, ApiImagerySatellite } from '@tesserae/core';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { loadCodes, type Codes } from '../../imagery/decode';
import { shade } from '../../imagery/raster';
import { GREY } from './stretch';
import s from './Imagery.module.css';

const K_MAX = 12;

/** A pixel of the image and its code. */
export interface Reading {
  col: number;
  row: number;
  code: number;
}

export function Disc({
  sat,
  frame,
  outlines,
  ring,
  reading,
  onRead,
}: {
  sat: ApiImagerySatellite;
  frame: ApiImageryFrame;
  outlines: string;
  ring: string;
  reading: Reading | null;
  onRead: (r: Reading | null) => void;
}) {
  const { width: W, height: H } = sat.nav;
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [codes, setCodes] = useState<Codes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  // A tap keeps its reading; a mouse reads as it moves.
  const pinned = useRef(false);

  useEffect(() => {
    let live = true;
    loadCodes(frame.url).then(
      (c) => {
        if (!live) return;
        if (c.width !== W || c.height !== H) setError(`The image is ${c.width} by ${c.height} pixels, not the ${W} by ${H} its navigation gives: not drawn.`);
        else {
          setError(null);
          setCodes(c);
        }
      },
      (e: Error) => live && setError(`The image could not load: ${e.message}.`),
    );
    return () => {
      live = false;
    };
  }, [frame.url, W, H]);

  // The previous scan stays on screen until the next is drawn.
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!codes || !ctx) return;
    const px = shade(codes.codes, GREY);
    ctx.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), W, H), 0, 0);
  }, [codes, W, H]);

  // The reading follows the scan on screen.
  useEffect(() => {
    if (codes && reading) {
      const code = codes.codes[reading.row * W + reading.col] ?? 0;
      if (code !== reading.code) onRead({ ...reading, code });
    }
  }, [codes, reading, onRead, W]);

  const clamp = useCallback((v: { k: number; x: number; y: number }) => {
    const size = box.current?.clientWidth ?? 1;
    const k = Math.min(K_MAX, Math.max(1, v.k));
    return { k, x: Math.min(0, Math.max(size - size * k, v.x)), y: Math.min(0, Math.max(size - size * k, v.y)) };
  }, []);
  /** Zoom by a factor about a point in the box, in CSS pixels. */
  const zoomAt = useCallback(
    (factor: number, cx?: number, cy?: number) =>
      setView((v) => {
        const size = box.current?.clientWidth ?? 1;
        const px = cx ?? size / 2;
        const py = cy ?? size / 2;
        const k = Math.min(K_MAX, Math.max(1, v.k * factor));
        const f = k / v.k;
        return clamp({ k, x: px - (px - v.x) * f, y: py - (py - v.y) * f });
      }),
    [clamp],
  );
  const local = (clientX: number, clientY: number) => {
    const r = box.current!.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  };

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

  const read = (clientX: number, clientY: number): Reading | null => {
    const at = local(clientX, clientY);
    const size = box.current!.clientWidth;
    const col = Math.floor((((at.x - view.x) / view.k) * W) / size);
    const row = Math.floor((((at.y - view.y) / view.k) * H) / size);
    if (col < 0 || row < 0 || col >= W || row >= H) return null;
    return { col, row, code: codes?.codes[row * W + col] ?? 0 };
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
      // A click or tap pins the reading there; another unpins it for a mouse.
      const r = read(e.clientX, e.clientY);
      pinned.current = e.pointerType !== 'mouse' || !pinned.current;
      onRead(r);
    }
  };

  const mark = reading ? { x: reading.col + 0.5, y: reading.row + 0.5 } : null;
  return (
    <div className={s.discWrap}>
      <div
        ref={box}
        className={s.disc}
        style={{ touchAction: view.k > 1 ? 'none' : 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
        onPointerLeave={() => !pinned.current && onRead(null)}
        role="img"
        aria-label={`${sat.position} infrared image, scan ending ${frame.scanEnd.slice(11, 16)} UTC. Point or tap to read the temperature; the panel beside it says what it reads.`}
      >
        <div className={`${s.content} ${view.k >= 3 ? s.pixelated : ''}`} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <canvas ref={canvas} width={W} height={H} className={s.canvas} />
          <svg className={s.lines} viewBox={`0 0 ${W} ${H}`} aria-hidden>
            {ring && <path d={ring} className={s.ring} />}
            {outlines && <path d={outlines} className={s.outline} />}
            {mark && (
              <g className={s.mark}>
                <circle cx={mark.x} cy={mark.y} r={(10 * W) / 1400 / view.k} />
              </g>
            )}
          </svg>
        </div>
        {!codes && !error && <p className={s.loading}>Drawing the image…</p>}
        {error && (
          <p className={s.loading} role="alert">
            {error}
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
        <button type="button" onClick={() => setView({ k: 1, x: 0, y: 0 })} aria-label="Show the whole disc" disabled={view.k === 1}>
          <RotateCcw size={16} aria-hidden />
        </button>
      </div>
    </div>
  );
}
