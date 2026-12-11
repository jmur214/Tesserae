import { useEffect, useLayoutEffect, useRef } from 'react';
import type { CatalogObject } from '../../orbit/catalog';
import { GlobeScene, type Category, type GeoJson, type GlobeStats } from '../../orbit/globe';
import s from './Orbit.module.css';

/** React's handle on the three.js scene: props in, picks and frame rate out. */
export function Globe({
  objects,
  land,
  categories,
  selected,
  speed,
  focus,
  onPick,
  onStats,
}: {
  objects: CatalogObject[];
  land: GeoJson | null;
  categories: Map<number, Category>;
  selected: number[];
  speed: number;
  /** Bump the nonce to turn the view to this object again. */
  focus: { id: number; nonce: number } | null;
  onPick: (id: number) => void;
  onStats: (s: GlobeStats) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const scene = useRef<GlobeScene | null>(null);
  const handlers = useRef({ onPick, onStats });
  useLayoutEffect(() => {
    handlers.current = { onPick, onStats };
  });

  useEffect(() => {
    let g: GlobeScene;
    try {
      g = new GlobeScene(host.current!, overlay.current!, {
        onPick: (id) => handlers.current.onPick(id),
        onStats: (x) => handlers.current.onStats(x),
      });
    } catch (e) {
      host.current!.dataset.failed = e instanceof Error ? e.message : String(e);
      return;
    }
    scene.current = g;
    // Exposed for the end-to-end tests and for measuring the frame rate by hand.
    (window as unknown as { __globe?: GlobeScene }).__globe = g;
    return () => {
      g.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    if (objects.length) scene.current?.setCatalog(objects);
  }, [objects]);
  useEffect(() => {
    if (land) scene.current?.setLand(land);
  }, [land]);
  useEffect(() => scene.current?.setCategories(categories), [categories, objects]);
  useEffect(() => scene.current?.setSelected(selected), [selected, objects]);
  useEffect(() => scene.current?.setSpeed(speed), [speed]);
  useEffect(() => {
    if (focus) scene.current?.focus(focus.id);
  }, [focus]);

  return (
    <div className={s.globe}>
      <div ref={host} className={s.canvas} />
      <div ref={overlay} className={s.overlay} aria-hidden />
    </div>
  );
}
