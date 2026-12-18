/**
 * Shortwave fades. A flare's X-rays thicken the lowest layer of the
 * ionosphere on the sunlit side of the Earth, and short-wave radio there is
 * absorbed for tens of minutes. The night side is not touched, which gives
 * the rule its own control.
 *
 * Flares are found in NOAA's 1-minute X-ray flux (or, for an older flare,
 * GOES's instrument files reduced the same way). The ground is measured by
 * WSPR's reports, counted per 10-minute slot and split by whether the Sun
 * was up at both ends of each path. A slot is judged against the same slot
 * on the 7 days before (its usual level) and against the half hour before
 * the flare, so the slow fall of reports as the Sun rises over a busy
 * region is not taken for a flare's sudden one.
 */
import { WSPR_COUNTING, WSPR_SLOTS, type WsprDay, type WsprSide } from '@tesserae/sources';

export const FADE = {
  /** NOAA's R2 radio blackout: the long-wave flux at 5 × 10⁻⁵ W/m² (class M5) or more. */
  flux: 5e-5,
  /** Minutes at M5 or more apart by no more than this are one flare. */
  mergeMinutes: 10,
  /** The slots looked at: from this long before the flux first reached M5 to this long after it last did. */
  leadMinutes: 10,
  afterMinutes: 30,
  /** The half hour before the slots looked at. */
  beforeMinutes: 30,
  /** Absorption falls with the square of the frequency: the low bands are judged, the high ones shown. */
  lowBands: [3, 5, 7, 10],
  highBands: [14, 18, 21, 24, 28],
  allBands: [3, 5, 7, 10, 14, 18, 21, 24, 28],
  usualDays: 7,
  minUsualDays: 5,
  /** A usual level this low is not judged: too few reports for a share to mean much. */
  minSunlit: 500,
  minDark: 200,
  /** Sunlit reports at most this share of usual, and of the half hour before… */
  fall: 0.5,
  fallFromBefore: 0.5,
  /** …while dark reports are at least this share of theirs… */
  darkHolds: 0.75,
  /** …in this many slots running. */
  slotsRunning: 2,
  /** Flares are examined over the X-ray flux held: NOAA's file keeps 7 days. */
  examineDays: 7,
} as const;

const SLOT_MS = WSPR_COUNTING.slotMinutes * 60_000;
const DAY_MS = 86_400_000;

/** Cut, not rounded, to one decimal, as NOAA cuts a class; the small margin keeps 3.0 from reading 2.9 after a division. */
export const cutToTenth = (x: number) => Math.floor(x * 10 + 1e-9) / 10;

/** NOAA's flare class of a long-wave flux: "X9.0" for 9.05 × 10⁻⁴, "M5.0", "C3.4". */
export function flareClass(flux: number): string {
  const [letter, base] = flux >= 1e-4 ? ['X', 1e-4] : flux >= 1e-5 ? ['M', 1e-5] : flux >= 1e-6 ? ['C', 1e-6] : flux >= 1e-7 ? ['B', 1e-7] : ['A', 1e-8];
  return `${letter}${cutToTenth(flux / base).toFixed(1)}`;
}

/**
 * The point under the Sun, worked out as WSPR's counts are (declination from
 * the day of the year, longitude from the hour, the equation of time left
 * out): within about 1° of latitude and 4° of longitude.
 */
export function subsolar(iso: string): { lat: number; lon: number } {
  const t = new Date(iso);
  const doy = Math.floor((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY_MS) + 1;
  const lat = -23.44 * Math.cos((2 * Math.PI * (doy + 10)) / 365);
  let lon = -15 * (t.getUTCHours() + t.getUTCMinutes() / 60 - 12);
  if (lon < -180) lon += 360;
  if (lon > 180) lon -= 360;
  return { lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 };
}

export interface FluxMinute {
  time: string;
  flux: number;
}

export interface Flare {
  /** First and last minute at M5 or more. */
  start: string;
  end: string;
  peak: string;
  peakFlux: number;
  cls: string;
  /** Minutes at M5 or more. */
  minutes: number;
  satellite: number | null;
}

/** Flares at M5 or more in 1-minute flux, oldest first. */
export function flaresIn(points: readonly FluxMinute[], satellite: number | null): Flare[] {
  const sorted = [...points].sort((a, b) => a.time.localeCompare(b.time));
  const out: Flare[] = [];
  let cur: Flare | null = null;
  for (const p of sorted) {
    if (p.flux < FADE.flux) continue;
    if (cur && Date.parse(p.time) - Date.parse(cur.end) <= FADE.mergeMinutes * 60_000) {
      cur.end = p.time;
      cur.minutes++;
      if (p.flux > cur.peakFlux) {
        cur.peakFlux = p.flux;
        cur.peak = p.time;
      }
      continue;
    }
    cur = { start: p.time, end: p.time, peak: p.time, peakFlux: p.flux, cls: '', minutes: 1, satellite };
    out.push(cur);
  }
  for (const f of out) f.cls = flareClass(f.peakFlux);
  return out;
}

/** The highest minute of flux, for saying what a quiet stretch held. */
export function highestFlux(points: readonly FluxMinute[]): FluxMinute | null {
  return points.reduce<FluxMinute | null>((m, p) => (!m || p.flux > m.flux ? p : m), null);
}

/** One side's reports in a slot against its usual level. */
export interface Part {
  n: number;
  usual: number;
  /** Days the usual level was taken over. */
  days: number;
  ratio: number;
}

export interface SlotView {
  /** Start of the 10-minute slot, ISO. */
  start: string;
  /** Sunlit paths on 3.5 to 10 MHz, sunlit paths on 14 to 28 MHz, dark paths on every band; null where not held or too few to judge. */
  low: Part | null;
  high: Part | null;
  dark: Part | null;
}

export type FadeVerdict = 'fade' | 'held' | 'dark-fell' | 'part-held' | 'too-few' | 'not-held';

export interface FadeJudgement {
  verdict: FadeVerdict;
  /** Starts of the first and last slot looked at, and how many of them are held. */
  window: { from: string; to: string; slots: number; held: number };
  /** The median of the sunlit low-band shares in the half hour before; null when fewer than two of its slots can be judged. */
  before: { ratio: number; slots: number } | null;
  slots: SlotView[];
  /** The longest run of slots that fell, when the verdict is a fade. */
  run: SlotView[] | null;
  /** The slot with the lowest sunlit low-band share. */
  deepest: SlotView | null;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const floorSlot = (ms: number) => Math.floor(ms / SLOT_MS) * SLOT_MS;

/** The WSPR days held, by day, and how each slot compares with its usual level. */
export class WsprHistory {
  readonly days: string[];
  private readonly byDay = new Map<string, WsprDay>();

  constructor(days: readonly WsprDay[]) {
    for (const d of days) {
      const had = this.byDay.get(d.day);
      if (!had || d.slots > had.slots) this.byDay.set(d.day, d);
    }
    this.days = [...this.byDay.keys()].sort();
  }

  record(day: string): WsprDay | undefined {
    return this.byDay.get(day);
  }

  /** The end of the newest slot held. */
  newest(): string | null {
    const d = this.days.at(-1);
    if (!d) return null;
    return new Date(Date.parse(`${d}T00:00:00Z`) + this.byDay.get(d)!.slots * SLOT_MS).toISOString();
  }

  /** Reports in a slot on the bands given, or null where the slot is not held. */
  count(startMs: number, side: WsprSide, bands: readonly number[]): number | null {
    const day = new Date(startMs).toISOString().slice(0, 10);
    const d = this.byDay.get(day);
    const slot = Math.round((startMs - Date.parse(`${day}T00:00:00Z`)) / SLOT_MS);
    if (!d || slot < 0 || slot >= WSPR_SLOTS || slot >= d.slots) return null;
    return bands.reduce((s, b) => s + (d.counts[side][String(b)]?.[slot] ?? 0), 0);
  }

  /** The median of the same slot on the 7 days before, from at least 5 of them. */
  usual(startMs: number, side: WsprSide, bands: readonly number[]): { value: number; days: number } | null {
    const got: number[] = [];
    for (let k = 1; k <= FADE.usualDays; k++) {
      const n = this.count(startMs - k * DAY_MS, side, bands);
      if (n !== null) got.push(n);
    }
    return got.length >= FADE.minUsualDays ? { value: median(got), days: got.length } : null;
  }

  private part(startMs: number, side: WsprSide, bands: readonly number[], min: number): Part | null {
    const n = this.count(startMs, side, bands);
    const u = this.usual(startMs, side, bands);
    if (n === null || !u || u.value < min) return null;
    return { n, usual: u.value, days: u.days, ratio: n / u.value };
  }

  view(startMs: number): SlotView {
    return {
      start: new Date(startMs).toISOString(),
      low: this.part(startMs, 'sunlit', FADE.lowBands, FADE.minSunlit),
      high: this.part(startMs, 'sunlit', FADE.highBands, FADE.minSunlit),
      dark: this.part(startMs, 'dark', FADE.allBands, FADE.minDark),
    };
  }

  /** Did sunlit reports fall suddenly while dark ones held, during the flare? */
  judge(f: Flare): FadeJudgement {
    const from = floorSlot(Date.parse(f.start) - FADE.leadMinutes * 60_000);
    const to = floorSlot(Date.parse(f.end) + FADE.afterMinutes * 60_000);
    const window = { from: new Date(from).toISOString(), to: new Date(to).toISOString(), slots: Math.round((to - from) / SLOT_MS) + 1, held: 0 };
    const beforeViews: SlotView[] = [];
    for (let t = from - FADE.beforeMinutes * 60_000; t < from; t += SLOT_MS) beforeViews.push(this.view(t));
    const beforeRatios = beforeViews.flatMap((v) => (v.low ? [v.low.ratio] : []));
    const before = beforeRatios.length >= 2 ? { ratio: median(beforeRatios), slots: beforeRatios.length } : null;
    const slots: SlotView[] = [];
    for (let t = from; t <= to; t += SLOT_MS) if (this.count(t, 'sunlit', FADE.lowBands) !== null) slots.push(this.view(t));
    window.held = slots.length;
    const deepest = slots.reduce<SlotView | null>((m, v) => (v.low && (!m?.low || v.low.ratio < m.low.ratio) ? v : m), null);
    if (!slots.length) return { verdict: 'not-held', window, before, slots, run: null, deepest };
    const fell = (v: SlotView) => !!(v.low && before && v.low.ratio <= FADE.fall && v.low.ratio <= FADE.fallFromBefore * before.ratio);
    const fades = (v: SlotView) => fell(v) && !!v.dark && v.dark.ratio >= FADE.darkHolds;
    let best: SlotView[] = [];
    let run: SlotView[] = [];
    for (const v of slots) {
      // Slots must follow one another: a gap in what is held breaks a run.
      const prev = run.at(-1);
      if (fades(v) && (!prev || Date.parse(v.start) - Date.parse(prev.start) === SLOT_MS)) run.push(v);
      else run = fades(v) ? [v] : [];
      if (run.length > best.length) best = [...run];
    }
    if (best.length >= FADE.slotsRunning) return { verdict: 'fade', window, before, slots, run: best, deepest };
    let verdict: FadeVerdict;
    if (slots.some((v) => fell(v) && v.dark && v.dark.ratio < FADE.darkHolds)) verdict = 'dark-fell';
    // The newest slots are still being reported, or part of a day is missing: no fade yet is not no fade.
    else if (window.held < window.slots) verdict = 'part-held';
    else if (!before || slots.filter((v) => v.low && v.dark).length < FADE.slotsRunning) verdict = 'too-few';
    else verdict = 'held';
    return { verdict, window, before, slots, run: null, deepest };
  }
}
