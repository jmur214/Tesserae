/**
 * The rule "Shortwave fade" on made-up days: WSPR's counts flat for a week,
 * then changed in a few slots round a made-up flare, each test changing one
 * thing (a sudden fall, one slot only, the dark side falling too, a slow
 * fall like sunrise, too few days, the flare's day not held, its newest
 * slots not yet reported, midnight),
 * then the rule run through fusion.
 */
import { describe, expect, it } from 'vitest';
import { WSPR_COUNTING, WSPR_SLOTS, type WsprDay, type WsprSide } from '@tesserae/sources';
import { correlate, FADE, FADE_RULE, flareClass, flareItem, flaresIn, fluxText, subsolar, WsprHistory, type Flare, type FusionData } from '../src';

const BANDS = [3, 5, 7, 10, 14, 18, 21, 24, 28];
/** Reports per slot and band on a flat day: 800 sunlit on 3.5 to 10 MHz, 900 dark across the bands. */
const FLAT: Record<WsprSide, number> = { sunlit: 200, dark: 100, mixed: 50 };

const days = (n: number, last: string) => Array.from({ length: n }, (_, k) => new Date(Date.parse(`${last}T00:00:00Z`) - (n - 1 - k) * 86_400_000).toISOString().slice(0, 10));
const slotOf = (hhmm: string) => (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))) / WSPR_COUNTING.slotMinutes;

/** A side's reports times a factor in some slots: { sunlit: { '12:10': 0.1 } }. */
type Change = Partial<Record<WsprSide, Record<string, number>>>;

function wday(day: string, change: Change = {}, slots = WSPR_SLOTS): WsprDay {
  const counts = {} as WsprDay['counts'];
  let reports = 0;
  for (const side of ['sunlit', 'dark', 'mixed'] as const) {
    counts[side] = {};
    for (const b of BANDS) {
      const row = Array.from({ length: WSPR_SLOTS }, () => 0);
      for (let i = 0; i < slots; i++) row[i] = FLAT[side];
      for (const [hhmm, f] of Object.entries(change[side] ?? {})) row[slotOf(hhmm)] = Math.round(FLAT[side] * f);
      counts[side][String(b)] = row;
      reports += row.reduce((s, v) => s + v, 0);
    }
  }
  return { day, counting: WSPR_COUNTING, slots, counts, totals: { reports, rows: 1 }, file: { url: `https://example.invalid/${day}`, bytes: 1, sha256: 'a'.repeat(64) } };
}

const D = '2026-12-15';
const WEEK = days(8, D);
const history = (on: Change = {}, ds = WEEK, last = D) => new WsprHistory(ds.map((d) => wday(d, d === last ? on : {})));

/** A flare at M5 or more from 12:00 to 12:10 UTC: slots looked at 11:50 to 12:40, the half hour before from 11:20. */
const minute = (iso: string, flux: number) => ({ time: iso, flux });
const FLUX = [minute(`${D}T11:58:00.000Z`, 2e-5), minute(`${D}T12:00:00.000Z`, 6e-5), minute(`${D}T12:05:00.000Z`, 3.2e-4), minute(`${D}T12:10:00.000Z`, 7e-5), minute(`${D}T12:12:00.000Z`, 3e-5)];
const FLARE: Flare = flaresIn(FLUX, 18)[0]!;

describe('flares in the X-ray flux', () => {
  it('cuts the class to one decimal, as NOAA does', () => {
    expect(flareClass(9.05e-4)).toBe('X9.0');
    expect(flareClass(5e-5)).toBe('M5.0');
    expect(flareClass(4.99e-5)).toBe('M4.9');
    expect(flareClass(1.2e-6)).toBe('C1.2');
    expect(flareClass(3e-8)).toBe('A3.0');
    expect(fluxText(9.05e-4)).toBe('9.0 × 10⁻⁴ W/m²');
  });

  it('keeps minutes at M5 or more, joins those up to 10 minutes apart, and finds the peak', () => {
    expect(FLARE).toEqual({ start: `${D}T12:00:00.000Z`, end: `${D}T12:10:00.000Z`, peak: `${D}T12:05:00.000Z`, peakFlux: 3.2e-4, cls: 'X3.2', minutes: 3, satellite: 18 });
    const two = flaresIn([...FLUX, minute(`${D}T12:21:00.000Z`, 5e-5)], null);
    expect(two.map((f) => [f.start, f.cls])).toEqual([
      [`${D}T12:00:00.000Z`, 'X3.2'],
      [`${D}T12:21:00.000Z`, 'M5.0'],
    ]);
    expect(flaresIn([minute(`${D}T12:20:00.000Z`, 5e-5), minute(`${D}T12:30:00.000Z`, 5e-5)], null)).toHaveLength(1);
    expect(flaresIn([minute(`${D}T12:00:00.000Z`, 4.9e-5)], null)).toEqual([]);
  });

  it('places a flare under the Sun at its peak', () => {
    const p = subsolar('2024-10-03T12:18:00.000Z');
    expect(p.lon).toBe(-4.5);
    // The Sun's declination on 3 October 2024 was about 4° south.
    expect(Math.abs(p.lat - -4.0)).toBeLessThan(1.5);
    expect(subsolar('2026-06-21T00:00:00.000Z')).toEqual({ lat: 23.4, lon: 180 });
    expect(subsolar('2026-12-21T18:00:00.000Z').lon).toBe(-90);
  });
});

describe('judging a flare by WSPR’s counts', () => {
  it('finds a fade: sunlit reports fall suddenly for two slots while dark ones hold', () => {
    const j = history({ sunlit: { '12:10': 0.1, '12:20': 0.3 } }).judge(FLARE);
    expect(j.verdict).toBe('fade');
    expect(j.window).toEqual({ from: `${D}T11:50:00.000Z`, to: `${D}T12:40:00.000Z`, slots: 6, held: 6 });
    expect(j.before).toEqual({ ratio: 1, slots: 3 });
    expect(j.run!.map((v) => [v.start.slice(11, 16), v.low!.ratio, v.dark!.ratio])).toEqual([
      ['12:10', 0.1, 1],
      ['12:20', 0.3, 1],
    ]);
    expect(j.deepest!.start).toBe(`${D}T12:10:00.000Z`);
    expect(j.slots).toHaveLength(6);
  });

  it('holds when nothing fell, or only one slot did', () => {
    expect(history().judge(FLARE).verdict).toBe('held');
    expect(history({ sunlit: { '12:10': 0.1 } }).judge(FLARE).verdict).toBe('held');
    // Two slots apart are not two running.
    expect(history({ sunlit: { '12:00': 0.1, '12:20': 0.1 } }).judge(FLARE).verdict).toBe('held');
    // At the threshold, half of usual, it counts.
    expect(history({ sunlit: { '12:10': FADE.fall, '12:20': FADE.fall } }).judge(FLARE).verdict).toBe('fade');
  });

  it('tells no fade when the dark side fell too', () => {
    const j = history({ sunlit: { '12:10': 0.1, '12:20': 0.1 }, dark: { '12:10': 0.3, '12:20': 0.3 } }).judge(FLARE);
    expect(j.verdict).toBe('dark-fell');
    expect(j.run).toBeNull();
  });

  it('takes a slow fall, as at sunrise, for no fade: it is judged against the half hour before', () => {
    const slow: Record<string, number> = { '11:20': 0.45, '11:30': 0.4, '11:40': 0.4, '11:50': 0.35, '12:00': 0.35, '12:10': 0.3, '12:20': 0.3, '12:30': 0.3, '12:40': 0.3 };
    const j = history({ sunlit: slow }).judge(FLARE);
    expect(j.before!.ratio).toBe(0.4);
    expect(j.verdict).toBe('held');
    // From a low start, a sudden fall still counts.
    const sudden = history({ sunlit: { ...slow, '12:10': 0.1, '12:20': 0.15 } }).judge(FLARE);
    expect(sudden.verdict).toBe('fade');
  });

  it('judges nothing with fewer than 5 of the 7 days before', () => {
    const j = history({ sunlit: { '12:10': 0.1, '12:20': 0.1 } }, days(5, D)).judge(FLARE);
    expect(j.verdict).toBe('too-few');
    expect(j.before).toBeNull();
    expect(history({ sunlit: { '12:10': 0.1, '12:20': 0.1 } }, days(6, D)).judge(FLARE).verdict).toBe('fade');
  });

  it('judges nothing where the usual level is too low to mean much', () => {
    const quiet = new WsprHistory(WEEK.map((d) => {
      const w = wday(d, d === D ? { sunlit: { '12:10': 0.1, '12:20': 0.1 } } : {});
      // 4 bands of 120 sunlit reports a slot: 480 usual, under the 500 needed.
      for (const b of FADE.lowBands) w.counts.sunlit[String(b)] = w.counts.sunlit[String(b)]!.map((v) => Math.round(v * 0.6));
      return w;
    }));
    expect(quiet.judge(FLARE).verdict).toBe('too-few');
  });

  it('says when the flare’s slots are not held', () => {
    expect(new WsprHistory(days(7, '2026-12-14').map((d) => wday(d))).judge(FLARE).verdict).toBe('not-held');
    // The day still being reported, held to 11:40 only.
    const part = new WsprHistory(WEEK.map((d) => wday(d, {}, d === D ? slotOf('11:50') : WSPR_SLOTS)));
    expect(part.newest()).toBe(`${D}T11:50:00.000Z`);
    expect(part.judge(FLARE).verdict).toBe('not-held');
  });

  it('waits while the flare’s newest slots are still being reported', () => {
    // Held to 12:20: the slots from 12:20 to 12:40 are not counted yet.
    const part = (on: Change) => new WsprHistory(WEEK.map((d) => wday(d, d === D ? on : {}, d === D ? slotOf('12:20') : WSPR_SLOTS)));
    const j = part({}).judge(FLARE);
    expect([j.verdict, j.window.held, j.window.slots]).toEqual(['part-held', 3, 6]);
    // A fade already held is found without waiting.
    expect(part({ sunlit: { '12:00': 0.1, '12:10': 0.1 } }).judge(FLARE).verdict).toBe('fade');
    // So is a fall of the dark side.
    expect(part({ sunlit: { '12:00': 0.1, '12:10': 0.1 }, dark: { '12:00': 0.3, '12:10': 0.3 } }).judge(FLARE).verdict).toBe('dark-fell');
  });

  it('reads slots across midnight from both days', () => {
    const next = '2026-12-16';
    const late = flaresIn([minute(`${D}T23:55:00.000Z`, 1e-4), minute(`${next}T00:02:00.000Z`, 1e-4)], 18)[0]!;
    const h = new WsprHistory([...days(8, D).map((d) => wday(d)), wday(next, { sunlit: { '00:00': 0.1, '00:10': 0.1 } })]);
    const j = h.judge(late);
    expect(j.window).toEqual({ from: `${D}T23:40:00.000Z`, to: `${next}T00:30:00.000Z`, slots: 6, held: 6 });
    expect(j.verdict).toBe('fade');
    expect(j.run!.map((v) => v.start)).toEqual([`${next}T00:00:00.000Z`, `${next}T00:10:00.000Z`]);
  });

  it('keeps the fuller copy of a day held twice', () => {
    const h = new WsprHistory([wday(D, {}, 10), wday(D), wday(D, {}, 20)]);
    expect(h.days).toEqual([D]);
    expect(h.record(D)!.slots).toBe(WSPR_SLOTS);
  });
});

/* ------------------------------------------------------------------ */

function data(h: WsprHistory | null, flux = FLUX): FusionData {
  const flares = flaresIn(flux, 18);
  const times = flux.map((p) => p.time).sort();
  return {
    items: flares.map((f) => flareItem(f, 'swpc')),
    news: () => [],
    newsHeld: () => 0,
    newsSpan: null,
    explosionSpan: null,
    outageSpan: null,
    propagation: { wspr: h, flux: { sourceId: 'swpc', from: times[0]!, to: times.at(-1)!, satellite: 18, minutes: flux.length, highest: flux.reduce((m, p) => (p.flux > m.flux ? p : m)) }, flares: flares.length },
    measuredDays: [],
    liveRuns: [],
    countriesNear: () => [],
    countryName: () => null,
    bases: new Map(),
  };
}

const run = (d: FusionData) => correlate(d, { rules: ['shortwave-fade'] });

describe('the rule through fusion', () => {
  it('makes a finding of a physical signature and signals from a fade', () => {
    const out = run(data(history({ sunlit: { '12:10': 0.1, '12:20': 0.3 } })));
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f.kinds).toEqual(['signatures', 'signals']);
    expect(f.headline).toBe('Shortwave fade on the sunlit side, X3.2 flare');
    const anchor = f.pieces.find((p) => p.role === 'anchor')!;
    expect(anchor.label).toBe('X-ray flare X3.2 measured by GOES-18, peaking at 12:05 UTC (3.2 × 10⁻⁴ W/m²), at M5 or more for 3 minutes');
    const support = f.pieces.find((p) => p.role === 'support')!;
    expect(support.label).toBe('Short-wave reports on sunlit paths fell to 10% of their usual level on 3.5 to 10 MHz (12:10 UTC), while reports on dark paths held at 100%');
    expect(support.counted).toBe(true);
  });

  it('says why a flare made no finding', () => {
    const reasons = (h: WsprHistory | null) => run(data(h)).examined[0]!.without[0]!.reasons;
    expect(reasons(history())[0]).toMatch(/^Sunlit reports did not fall suddenly: the lowest on 3.5 to 10 MHz in 11:50 to 12:50 UTC was 100% of usual/);
    expect(reasons(history({ sunlit: { '12:10': 0.1, '12:20': 0.1 }, dark: { '12:10': 0.3, '12:20': 0.3 } }))[0]).toMatch(/^Sunlit reports fell, but dark ones fell too \(30% of usual at 12:10 UTC\)/);
    expect(reasons(history({}, days(5, D)))[0]).toMatch(/^Too few WSPR reports to judge 11:50 to 12:50 UTC/);
    expect(reasons(new WsprHistory(days(7, '2026-12-14').map((d) => wday(d))))[0]).toBe('WSPR’s counts are not held for 11:50 to 12:50 UTC on 15 Dec 2026.');
    expect(reasons(null)[0]).toBe('No short-wave radio reports (WSPR) are held, so no fade can be measured.');
    const part = new WsprHistory(WEEK.map((d) => wday(d, {}, d === D ? slotOf('12:20') : WSPR_SLOTS)));
    expect(reasons(part)[0]).toBe('WSPR’s counts for 11:50 to 12:50 UTC are held only in part (3 of 6 ten-minute slots, to 15 Dec 2026 12:20 UTC), and no fade shows in them: judged again as more are held.');
  });

  it('says what the flux reached when no flare did', () => {
    const quiet = [minute(`${D}T10:00:00.000Z`, 2e-6), minute(`${D}T11:00:00.000Z`, 9.7e-6)];
    const ex = run(data(history(), quiet)).examined[0]!;
    expect([ex.anchors, ex.findings]).toEqual([0, 0]);
    expect(ex.idle).toBe('No flare reached M5 (NOAA’s R2) in the X-ray flux held, 15 Dec 2026 10:00 UTC to 15 Dec 2026 11:00 UTC from GOES-18. The highest minute was C9.7 (9.7 × 10⁻⁶ W/m²) at 15 Dec 2026 11:00 UTC.');
    const none = run({ ...data(null, quiet), propagation: null }).examined[0]!;
    expect(none.idle).toBe('No X-ray flux from GOES is held, so no flare can be found. No short-wave radio reports (WSPR) are held either.');
  });

  it('states its thresholds as the rule states them', () => {
    const rule = run(data(history())).rules.find((r) => r.id === 'shortwave-fade')!;
    expect(rule.anchor).toContain('5 × 10⁻⁵ W/m² or more, class M5');
    expect(rule.method.join(' ')).toContain(`the same slot on the ${FADE.usualDays} days before (the median, from at least ${FADE.minUsualDays} of them`);
    expect(FADE_RULE.fade).toBe(FADE);
    // What it says never guesses at more than the fade.
    expect(JSON.stringify(run(data(history({ sunlit: { '12:10': 0.1, '12:20': 0.3 } }))).findings)).not.toMatch(/blackout caused|attack|jamming/i);
  });
});
