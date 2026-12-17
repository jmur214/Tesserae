/**
 * Reading a receiver pass under the pointer: the place of a cell of the
 * placed picture, the picture line seen there, and the time that line was
 * scanned.
 */
import type { ApiReceiverPass, ApiReceiverPassSummary } from '@tesserae/core';
import { wrapLon } from '@tesserae/core';
import type { TimeZoneMode } from '../prefs';
import { clockOf, formatDate } from '../time';

type View = NonNullable<ApiReceiverPass['view']>;

/** The place at a point of the view, in cells (fractional; a cell's centre is at .5). */
export function cellPlace(v: View, cx: number, cy: number): { lat: number; lon: number } {
  return { lat: v.latMax - cy * v.res, lon: wrapLon(v.lonMin + (cx * v.res) / v.kx) };
}

const NONE = 65_535;

export function decodeLines(v: View): Uint16Array {
  const bin = atob(v.lines.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // Little-endian on the wire; every browser this runs in is little-endian too, but read it plainly.
  const out = new Uint16Array(bytes.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = bytes[2 * i]! | (bytes[2 * i + 1]! << 8);
  return out;
}

/**
 * The picture line seen at a cell, from the line lookup (a sample every
 * `step` cells): interpolated between the four samples around it where all
 * four saw the pass, else the nearest that did. Null where none did.
 */
export function lineAt(v: View, lines: Uint16Array, cx: number, cy: number): number | null {
  const { step, width, height } = v.lines;
  // Sample k is the line seen at cell k·step.
  const gx = Math.floor(cx) / step;
  const gy = Math.floor(cy) / step;
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(gx)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(gy)));
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, gx - x0));
  const fy = Math.max(0, Math.min(1, gy - y0));
  const at = (x: number, y: number) => lines[y * width + x]!;
  const q = [at(x0, y0), at(x1, y0), at(x0, y1), at(x1, y1)];
  if (q.every((l) => l !== NONE)) {
    const top = q[0]! * (1 - fx) + q[1]! * fx;
    const bottom = q[2]! * (1 - fx) + q[3]! * fx;
    return Math.round(top * (1 - fy) + bottom * fy);
  }
  const near = [
    [q[0]!, fx ** 2 + fy ** 2],
    [q[1]!, (1 - fx) ** 2 + fy ** 2],
    [q[2]!, fx ** 2 + (1 - fy) ** 2],
    [q[3]!, (1 - fx) ** 2 + (1 - fy) ** 2],
  ]
    .filter(([l]) => l !== NONE)
    .sort((a, b) => a[1]! - b[1]!);
  return near.length ? near[0]![0]! : null;
}

/** When a picture line was scanned, ISO, or null when its block's time was dropped. */
export function timeOfLine(p: ApiReceiverPass, line: number): string | null {
  if (!p.start) return null;
  const { blockS, linesPerBlock, lineS } = p.timing;
  const b = blockS[Math.floor(line / linesPerBlock)];
  if (b === null || b === undefined) return null;
  return new Date(Date.parse(p.start) + (b + (line % linesPerBlock) * lineS) * 1000).toISOString();
}

/** "16 November 2023, 04:06 to 04:11 UTC". */
export function passWhen(x: Pick<ApiReceiverPassSummary, 'start' | 'end'>, zone: TimeZoneMode): string {
  if (!x.start) return 'time unknown';
  const a = clockOf(x.start, zone);
  const b = x.end ? clockOf(x.end, zone) : null;
  return `${formatDate(x.start, zone)}, ${b && b.hm !== a.hm ? `${a.hm} to ${b.hm}` : a.hm} ${a.zone}`;
}
