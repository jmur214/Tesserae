/**
 * The cloud picture on the map: the server's latitude and longitude grid
 * of infrared codes, shaded and laid on the Equal Earth projection in the
 * browser. The whole map is drawn once; zoomed in, the part in view is
 * drawn again at the screen's own resolution. Each satellite's part is
 * labelled with its scan time, and where none sees, it says so.
 */
import type { ApiMapImage } from '@tesserae/core';
import { bestView, kelvinOfCode, parallaxKm } from '@tesserae/core';
import { useEffect, useMemo, useState } from 'react';
import { blobUrlOf, loadCodes } from '../../imagery/decode';
import { cloudLut, codeAt, invert, pack, project, renderOnMap, widestGap, type LatLonGrid, type ProjectionFrame } from '../../imagery/raster';
import { usePrefs } from '../../prefs';
import type { TimeZoneMode } from '../../prefs';
import { formatTime } from '../../time';
import s from './Map.module.css';

/** The picture's grid once its codes have loaded. */
export function useCloudGrid(image: ApiMapImage | null): { grid: LatLonGrid | null; error: string | null } {
  const [state, setState] = useState<{ url: string; grid: LatLonGrid | null; error: string | null } | null>(null);
  const url = image?.url ?? null;
  useEffect(() => {
    if (!image) return;
    let live = true;
    loadCodes(image.url).then(
      (c) => {
        if (!live) return;
        if (c.width !== image.width || c.height !== image.height) setState({ url: image.url, grid: null, error: `the picture is ${c.width} by ${c.height}, not the ${image.width} by ${image.height} its grid gives` });
        else setState({ url: image.url, grid: { lon0: image.lon0, lat0: image.lat0, step: image.step, width: image.width, height: image.height, codes: c.codes }, error: null });
      },
      (e: Error) => live && setState({ url: image.url, grid: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [image]);
  return state && state.url === url ? { grid: state.grid, error: state.error } : { grid: null, error: null };
}

/** Cloud is one ink over the theme's quiet land and water: slate on light, near white on dark. */
const INK = { light: { rgb: [46, 58, 74] as [number, number, number], alpha: 0.6 }, dark: { rgb: [232, 236, 242] as [number, number, number], alpha: 0.66 } };

/** How strongly it is drawn over shaded countries, so that their shade still shows. */
const FAINT = 0.45;

/** Cloud ink and the no-data stipple, for the theme's map colours. */
function paints(dark: boolean) {
  const ink = dark ? INK.dark : INK.light;
  return dark
    ? { lut: cloudLut(ink.rgb, ink.alpha), tint: pack(210, 210, 210, 12), dot: pack(210, 214, 220, 100) }
    : { lut: cloudLut(ink.rgb, ink.alpha), tint: pack(120, 112, 100, 18), dot: pack(70, 72, 78, 115) };
}

/** The legend's swatch: the same ink, from faint to full. */
export function cloudSwatch(dark: boolean, faint = false): string {
  const { rgb, alpha } = dark ? INK.dark : INK.light;
  const by = faint ? FAINT : 1;
  return `linear-gradient(to right, rgb(${rgb.join(' ')} / ${Math.round(8 * by)}%), rgb(${rgb.join(' ')} / ${Math.round(alpha * 100 * by)}%))`;
}

/** Dots on a faint tint, sized in screen pixels: blank reads as no data, not as clear sky, and never as the hatch of a disputed area. */
function stipple(tint: number, dot: number, scale: number) {
  const period = Math.max(4, Math.round(7 * scale));
  const size = Math.max(1, Math.round(1.6 * scale));
  return (i: number, j: number) => (i % period < size && j % period < size ? dot : tint);
}

async function draw(grid: LatLonGrid, frame: ProjectionFrame, rect: { x: number; y: number; w: number; h: number }, pxW: number, pxH: number, dark: boolean, cssWidth: number) {
  const { lut, tint, dot } = paints(dark);
  const px = renderOnMap(grid, frame, rect, pxW, pxH, lut, stipple(tint, dot, pxW / Math.max(1, cssWidth)));
  return blobUrlOf(px, pxW, pxH);
}

/** An image, and where it goes, whose address is revoked when replaced or unmounted. */
function useBlob<T extends { url: string }>(): [T | null, (b: T) => void] {
  const [b, setB] = useState<T | null>(null);
  useEffect(() => () => void (b && setTimeout(() => URL.revokeObjectURL(b.url), 1000)), [b]);
  return [b, setB];
}

type Rect = { x: number; y: number; w: number; h: number };

/** Where the gap is named: the open ocean at 40° S, where marks from other layers seldom fall. */
const GAP_LABEL_LAT = -40;

/** A scan's time, with its day unless that is today: an old picture must not read as this evening's. */
const scanWords = (iso: string, zone: TimeZoneMode, now = new Date()) => {
  const t = formatTime(iso, zone, now);
  const dayOf = (x: string) => x.split(' ').slice(0, -2).join(' ');
  const old = dayOf(t) !== dayOf(formatTime(now.toISOString(), zone, now));
  return { old, day: dayOf(t), words: old ? t : t.split(' ').slice(-2).join(' ') };
};

/** When the scans in the picture ended, the oldest and the newest; and the oldest one's day, unless that is today. */
export function scanSpan(image: ApiMapImage, zone: TimeZoneMode, now = new Date()): { words: string; oldDay: string | null } {
  const ends = image.parts.map((p) => p.scanEnd).sort();
  const [first, last] = [ends[0], ends.at(-1)];
  if (!first || !last) return { words: 'time not given', oldDay: null };
  const [a, b] = [formatTime(first, zone, now), formatTime(last, zone, now)];
  const w = scanWords(first, zone, now);
  return { words: a === b ? a : `${a} to ${b}`, oldDay: w.old ? w.day : null };
}

export function CloudPicture({
  image,
  grid,
  faint = false,
  labelled = true,
  frame,
  view,
  size,
  viewH = size.h,
  cssWidth,
}: {
  image: ApiMapImage;
  grid: LatLonGrid;
  /** Drawn fainter, over countries that are shaded. */
  faint?: boolean;
  /** Each satellite's part named, with its scan's time; else the map's key gives the times. */
  labelled?: boolean;
  frame: ProjectionFrame;
  view: { k: number; x: number; y: number };
  /** The map's own width and height, in its units. */
  size: { w: number; h: number };
  /** How tall the map's view is, in its units: taller than the world on a phone. */
  viewH?: number;
  /** How wide the map is on screen, in CSS pixels. */
  cssWidth: number;
}) {
  const { theme, zone } = usePrefs();
  const dark = theme === 'dark';
  const [base, setBase] = useBlob<{ url: string }>();
  const [part, setPart] = useBlob<{ url: string; rect: Rect }>();
  const zoomed = view.k >= 1.6 && cssWidth > 0;
  const dpr = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);

  // The whole map, at twice its own units: sharp enough until zoomed in.
  useEffect(() => {
    let live = true;
    void draw(grid, frame, { x: 0, y: 0, w: size.w, h: size.h }, size.w * 2, size.h * 2, dark, cssWidth || size.w).then((u) => (live ? setBase({ url: u }) : URL.revokeObjectURL(u)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, frame, dark, size.w, size.h]);

  // Zoomed in, the part in view at the screen's resolution, once the view has settled.
  useEffect(() => {
    if (!zoomed) return;
    let live = true;
    const t = setTimeout(() => {
      const rect = { x: -view.x / view.k, y: -view.y / view.k, w: size.w / view.k, h: viewH / view.k };
      const pxW = Math.min(2600, Math.round(cssWidth * dpr));
      const pxH = Math.round((pxW * viewH) / size.w);
      void draw(grid, frame, rect, pxW, pxH, dark, cssWidth).then((u) => (live ? setPart({ url: u, rect }) : URL.revokeObjectURL(u)));
    }, 180);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, frame, dark, zoomed, view.k, view.x, view.y, cssWidth, dpr, size.w, viewH]);

  // On a narrow screen: smaller labels, names only, set further apart.
  const narrow = cssWidth > 0 && cssWidth < 560;
  // Labels: each satellite's part with its scan time, and the widest gap.
  const labels = useMemo(() => {
    const toXY = (lat: number, lon: number) => project(frame, lat, lon);
    // Neighbours at different latitudes, so their labels do not run into each other on a narrow screen.
    const parts = image.parts.map((p, i) => ({ key: p.sourceId, ...toXY(i % 2 ? (narrow ? -66 : -62) : narrow ? -46 : -50, p.subsatelliteLon), name: p.position, time: scanWords(p.scanEnd, zone) }));
    const gap = widestGap(grid, GAP_LABEL_LAT);
    return { parts, gap: gap && gap.widthDeg >= 20 ? toXY(GAP_LABEL_LAT, gap.lon) : null };
  }, [image, grid, frame, zone, narrow]);

  // About 12 CSS pixels at any zoom.
  const fs = ((narrow ? 10 : 12) * (size.w / (cssWidth || size.w))) / view.k;
  return (
    <g className={s.picture}>
      <g opacity={faint ? FAINT : undefined}>
        {base && <image href={base.url} x={0} y={0} width={size.w} height={size.h} preserveAspectRatio="none" />}
        {/* The part in view, drawn sharper; one drawn for an earlier view still sits where it belongs until the next is ready. */}
        {zoomed && part && <image href={part.url} x={part.rect.x} y={part.rect.y} width={part.rect.w} height={part.rect.h} preserveAspectRatio="none" />}
      </g>
      <g className={s.pictureLabels} style={{ fontSize: fs }}>
        {labelled &&
          labels.parts.map((p) => (
            <text key={p.key} x={p.x} y={p.y} textAnchor="middle">
              <tspan x={p.x} className={s.pictureName}>
                {p.name}
              </tspan>
              {(p.time.old || !narrow) && (
                <tspan x={p.x} dy="1.2em">
                  {narrow ? p.time.day : p.time.words}
                </tspan>
              )}
            </text>
          ))}
        {labels.gap && (
          <text x={labels.gap.x} y={labels.gap.y} textAnchor="middle">
            <tspan x={labels.gap.x} className={s.pictureName}>
              No infrared image here
            </tspan>
            {!narrow && (
              <tspan x={labels.gap.x} dy="1.2em">
                none of these satellites sees it
              </tspan>
            )}
          </text>
        )}
      </g>
    </g>
  );
}

/** What the picture holds at a place, for the map's tooltip; null off it. */
export function cloudTip(image: ApiMapImage, grid: LatLonGrid, frame: ProjectionFrame, x: number, y: number, zone: 'utc' | 'local'): { title: string; text: string } | null {
  const at = invert(frame, x, y);
  if (!at) return null;
  const code = codeAt(grid, at.lat, at.lon);
  const where = `${Math.abs(at.lat).toFixed(1)}° ${at.lat >= 0 ? 'N' : 'S'}, ${Math.abs(at.lon).toFixed(1)}° ${at.lon >= 0 ? 'E' : 'W'}`;
  const k = kelvinOfCode(code);
  if (k === null) return { title: 'No infrared image here', text: `${where}: none of the satellites held sees this place within ${image.maxZenith}° of straight down.` };
  const best = bestView(image.parts.map((p) => p.nav), at.lat, at.lon, image.maxZenith);
  const part = image.parts[best.index];
  const c = Math.round(k - 273.15);
  return {
    title: `Infrared ${Math.round(k)} K (${c < 0 ? '−' : ''}${Math.abs(c)} °C)`,
    text: `${where}. ${part ? `${part.position}, scan ended ${formatTime(part.scanEnd, zone)}. Seen ${Math.round(best.zenith)}° from overhead: a 10 km cloud top is drawn about ${Math.max(1, Math.round(parallaxKm(best.zenith, 10)))} km out.` : ''}`,
  };
}
