/**
 * Propagation: WSPR's counts reduced from lines in wspr.live's own answer
 * (each isolating one rule), the request checked for asking counts only, and
 * the captured samples read through their checks: 16 days of counts, NOAA's
 * week of X-rays, and an hour and a file of GOES's instrument readings.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { swpc } from '../src/catalog/swpc';
import { checkXrsHour, minuteMeans, readXrsFile, xrsFileName, xrsPrefix, type XrsHour } from '../src/catalog/goes-xrs';
import { WSPR_BANDS, WSPR_COUNTING, WSPR_SIDES, WSPR_SLOTS, checkWsprDay, liveWsprDays, newestWsprSlot, reduceWsprTsv, wsprDayQuery, wsprDayUrl, type WsprDay } from '../src/catalog/wspr';

const SAMPLES = resolve(__dirname, '../samples');
const FILE = { url: 'https://example.invalid/?query=x', bytes: 1, sha256: 'a'.repeat(64) };

describe('a day of WSPR counts', () => {
  it('asks for counts by slot, band and side within one UTC day, and never for a callsign', () => {
    const q = wsprDayQuery('2024-10-03');
    expect(q).toContain("time >= '2024-10-03 00:00:00' AND time < '2024-10-04 00:00:00'");
    expect(q).toContain('band IN (3, 5, 7, 10, 14, 18, 21, 24, 28)');
    expect(q).toContain('count() AS n');
    expect(q).not.toMatch(/sign|_loc\b|power|snr|frequency/);
    expect(q).toMatch(/FORMAT TSV$/);
    expect(wsprDayUrl('2024-10-03')).toBe(`https://db1.wspr.live/?query=${encodeURIComponent(q)}`);
    expect(() => wsprDayQuery('2024-10-03 00:00')).toThrow('not a day');
  });

  it('puts each count in its slot, band and side, and adds them up', () => {
    const d = reduceWsprTsv('2024-10-03', ['0\t7\tsunlit\t12', '73\t14\tdark\t5', '143\t28\tmixed\t1', ''].join('\n'), WSPR_SLOTS, FILE);
    checkWsprDay(d);
    expect(d.counts.sunlit['7']![0]).toBe(12);
    expect(d.counts.dark['14']![73]).toBe(5);
    expect(d.counts.mixed['28']![143]).toBe(1);
    expect(d.totals).toEqual({ reports: 18, rows: 3 });
    expect(newestWsprSlot(d)).toBe('2024-10-04T00:00:00.000Z');
  });

  it('keeps only the slots a day holds so far', () => {
    const d = reduceWsprTsv('2026-12-18', ['10\t7\tsunlit\t12', '11\t7\tsunlit\t9'].join('\n'), 11, FILE);
    checkWsprDay(d);
    expect(d.totals).toEqual({ reports: 12, rows: 1 });
    expect(newestWsprSlot(d)).toBe('2026-12-18T01:50:00.000Z');
  });

  it('refuses anything it did not ask for', () => {
    const one = (line: string) => () => reduceWsprTsv('2024-10-03', line, WSPR_SLOTS, FILE);
    expect(one('0\t50\tsunlit\t1')).toThrow('band 50');
    expect(one('0\t7\tdusk\t1')).toThrow('side dusk');
    expect(one('144\t7\tdark\t1')).toThrow('slot 144');
    expect(one('0\t7\tdark\t0')).toThrow('count 0');
    expect(one('0\t7\tdark\t1\tK1ABC')).toThrow('5 fields');
    expect(one('0\t7\tdark\t1\n0\t7\tdark\t2')).toThrow('given twice');
  });

  it('refuses a day whose totals do not add up, or that was counted another way', () => {
    const d = reduceWsprTsv('2024-10-03', '5\t10\tdark\t4', WSPR_SLOTS, FILE);
    expect(() => checkWsprDay({ ...d, totals: { reports: 5, rows: 1 } })).toThrow('do not add up');
    expect(() => checkWsprDay({ ...d, counting: { ...WSPR_COUNTING, version: 2 } as never })).toThrow('another way');
    expect(() => checkWsprDay({ ...d, slots: 5 })).toThrow('does not hold');
  });

  it('reads yesterday too in the first two hours, and leaves out the newest 20 minutes', () => {
    expect(liveWsprDays(new Date('2026-12-18T01:30:00Z'))).toEqual([
      { day: '2026-12-17', slots: 144 },
      { day: '2026-12-18', slots: 7 },
    ]);
    expect(liveWsprDays(new Date('2026-12-18T12:05:00Z'))).toEqual([{ day: '2026-12-18', slots: 70 }]);
    expect(liveWsprDays(new Date('2026-12-18T00:10:00Z'))).toEqual([{ day: '2026-12-17', slots: 143 }]);
  });
});

describe('the bundled WSPR samples', () => {
  const dir = resolve(SAMPLES, 'wspr');
  const files = [...readdirSync(resolve(dir, 'history')).filter((f) => !f.endsWith('.capture.json')).map((f) => resolve(dir, 'history', f)), resolve(dir, 'day.json')];
  const days = files.flatMap((f) => (JSON.parse(readFileSync(f, 'utf8')) as { days: WsprDay[] }).days).sort((a, b) => a.day.localeCompare(b.day));

  it('hold 16 days in a row, the newest still filling, each adding up', () => {
    expect(days.map((d) => d.day)).toEqual(Array.from({ length: 16 }, (_, i) => `2026-12-${String(3 + i).padStart(2, '0')}`));
    for (const d of days) checkWsprDay(d);
    expect(days.slice(0, -1).every((d) => d.slots === WSPR_SLOTS)).toBe(true);
    expect(days.at(-1)!.slots).toBeLessThan(WSPR_SLOTS);
  });

  it('count millions of reports a day, on every band and on every side', () => {
    for (const d of days.slice(0, -1)) {
      expect(d.totals.reports).toBeGreaterThan(5_000_000);
      expect(d.totals.reports).toBeLessThan(10_000_000);
      for (const side of WSPR_SIDES) for (const b of WSPR_BANDS) expect(d.counts[side][String(b)]!.some((n) => n > 0), `${d.day} ${side} ${b}`).toBe(true);
    }
  });

  it('say what they asked for, and what came back', () => {
    for (const d of days) {
      expect(d.file.url).toBe(wsprDayUrl(d.day));
      expect(d.file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(d.file.bytes).toBeGreaterThan(10_000);
    }
  });

  it('show the Sun moving: at 12:00 UTC sunlit paths span Europe and Africa, at 00:00 the Americas and the Pacific are sunlit and Europe dark', () => {
    const d = days[10]!;
    const sum = (side: (typeof WSPR_SIDES)[number], slot: number) => WSPR_BANDS.reduce((s, b) => s + d.counts[side][String(b)]![slot]!, 0);
    // Most of the receivers are in Europe and North America: at noon UTC the sunlit side is Europe's.
    expect(sum('sunlit', 72)).toBeGreaterThan(sum('dark', 72));
    expect(sum('dark', 0)).toBeGreaterThan(sum('sunlit', 0));
  });
});

describe('NOAA’s week of X-rays', () => {
  it('parses the bundled week: both channels, every minute, one satellite', () => {
    const body = gunzipSync(readFileSync(resolve(SAMPLES, 'swpc/xrays-7-day.json.gz')));
    const r = swpc.parse('xray-week', body, { obtainedAt: new Date('2026-12-18T17:28:00Z'), lastModified: null });
    const long = (r.records as { energy: string; time: string; satellite: number | null; flux: number }[]).filter((x) => x.energy === '0.1-0.8nm');
    expect(long.length).toBeGreaterThan(9_000);
    expect(new Set(long.map((x) => x.satellite))).toEqual(new Set([18]));
    const span = (Date.parse(long.at(-1)!.time) - Date.parse(long[0]!.time)) / 86_400_000;
    expect(span).toBeGreaterThan(6.9);
    // A quiet week: nothing reached class M (10⁻⁵ W/m²).
    expect(Math.max(...long.map((x) => x.flux))).toBeLessThan(1e-5);
  });
});

describe('GOES’s X-ray instrument files', () => {
  it('reads a file’s satellite and start from its name, and names an hour’s folder', () => {
    expect(xrsFileName('OR_EXIS-L1b-SFXR_G16_s20242771200087_e20242771200382_c20242771200385.nc')).toEqual({ satellite: 16, start: '2024-10-03T12:00:08.000Z' });
    expect(() => xrsFileName('OR_ABI-L2-CMIPF-M6C13_G19_s20263521200.nc')).toThrow('not an XRS file');
    expect(xrsPrefix(new Date('2024-10-03T12:00:00Z'))).toBe('EXIS-L1b-SFXR/2024/277/12/');
    expect(xrsPrefix(new Date('2026-01-01T00:00:00Z'))).toBe('EXIS-L1b-SFXR/2026/001/00/');
  });

  it('means each minute only from 30 good readings or more', () => {
    const hour = '2024-10-03T12:00:00.000Z';
    const at = (s: number, flux: number | null) => ({ time: new Date(Date.parse(hour) + s * 1_000).toISOString(), flux, primary: 0 });
    const full = Array.from({ length: 60 }, (_, s) => at(s, s < 30 ? 1e-6 : 3e-6));
    const thin = Array.from({ length: 29 }, (_, s) => at(60 + s, 1e-6));
    const m = minuteMeans(hour, [...full, ...thin, at(130, null), at(3_700, 1e-6)]);
    expect(m[0]).toBeCloseTo(2e-6, 12);
    expect(m[1]).toBeNull();
    expect(m.length).toBe(60);
  });

  const zipped = unzipSync(readFileSync(resolve(SAMPLES, 'goes-xrs/file.zip')));
  const [name, nc] = Object.entries(zipped)[0]!;
  const hour = JSON.parse(readFileSync(resolve(SAMPLES, 'goes-xrs/hour.json'), 'utf8')) as XrsHour;

  it('reads a real file whole: 30 readings a second apart, from the detector each marks as primary', async () => {
    const f = await readXrsFile(nc, name);
    expect(f.satellite).toBe(18);
    expect(f.readings.length).toBe(30);
    expect(f.readings[0]!.time.slice(0, 19) >= f.start.slice(0, 19)).toBe(true);
    for (let i = 1; i < f.readings.length; i++) expect(Date.parse(f.readings[i]!.time) - Date.parse(f.readings[i - 1]!.time)).toBeGreaterThan(900);
    // A quiet Sun: class A to C (10⁻⁸ to 10⁻⁵ W/m²), on the sensitive detector.
    for (const r of f.readings) {
      expect(r.flux).toBeGreaterThan(1e-9);
      expect(r.flux).toBeLessThan(1e-5);
      expect(r.primary).toBe(0);
    }
  });

  it('holds an hour of 60 minutes from every file of it and the one running into it, that file among them', async () => {
    checkXrsHour(hour);
    expect(hour.satellite).toBe(18);
    expect(hour.counts).toEqual({ files: 121, readings: 3_600, flagged: hour.counts.flagged, minutes: 60 });
    expect(hour.files.map((f) => f.name)).toContain(name);
    const held = hour.files.find((f) => f.name === name)!;
    expect(createHash('sha256').update(nc).digest('hex')).toBe(held.sha256);
    expect(held.bytes).toBe(nc.length);
    // The file's 30 readings fall in one minute of the hour, which they help make.
    const f = await readXrsFile(nc, name);
    const minute = Math.floor((Date.parse(f.readings[0]!.time) - Date.parse(hour.hour)) / 60_000);
    const mean = f.readings.reduce((s, r) => s + r.flux!, 0) / f.readings.length;
    expect(hour.minutes[minute]! / mean).toBeGreaterThan(0.8);
    expect(hour.minutes[minute]! / mean).toBeLessThan(1.25);
  });

  it('refuses an hour that does not add up', () => {
    expect(() => checkXrsHour({ ...hour, counts: { ...hour.counts, minutes: 59 } })).toThrow('do not add up');
    expect(() => checkXrsHour({ ...hour, minutes: [...hour.minutes.slice(1), 2] })).toThrow('impossible');
    expect(() => checkXrsHour({ ...hour, satellite: 17 })).toThrow('not read');
  });
});
