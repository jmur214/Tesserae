/**
 * Meteosat's SEVIRI native format, read from real bytes of two hourly scans
 * (test/fixtures/seviri): the headers and a few whole line records as
 * received, put back at their places with empty lines around them. Every
 * value expected comes from satpy, read from the whole files.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { pixelToLatLon, viewZenith } from '@tesserae/core';
import { clearBeyondLimb, clearOffEarth, imageOf, readIrMeta } from '../src/catalog/geo-ir';
import { readSeviriHeader, readSeviriNative, seviriKelvin, SEVIRI_IR108_CONVERSION, unpack10 } from '../src/catalog/seviri';

const DIR = join(__dirname, 'fixtures/seviri');
const DATA = 450_400;
const RECORD = 4705;
const LINES = 3712;

interface Reference {
  file: string;
  lines: number[];
  columnsFromEast: number[];
  kelvin: Record<string, (number | null)[]>;
  satpy: { finite: number; min: number; max: number; mean: number; position: { lon: number; lat: number; altitude: number } };
  /** satpy's row and column (from the south and the east, from 0), longitude, latitude and temperature. */
  points: [number, number, number, number, number][];
}

/** The file as received where it was kept; empty lines (line number set, no counts) and an empty trailer elsewhere. */
function rebuild(name: string): { bytes: Uint8Array; ref: Reference } {
  const head = gunzipSync(readFileSync(join(DIR, `${name}.header.gz`)));
  const kept = gunzipSync(readFileSync(join(DIR, `${name}.lines.gz`)));
  const ref = JSON.parse(readFileSync(join(DIR, `${name}.satpy.json`), 'utf8')) as Reference;
  const total = Number(new TextDecoder('latin1').decode(head.subarray(2184, 2234)).split('\n')[0]);
  const bytes = new Uint8Array(total);
  bytes.set(head, 0);
  const dv = new DataView(bytes.buffer);
  const template = kept.subarray(0, 65);
  for (let line = 1; line <= LINES; line++) {
    const o = DATA + (line - 1) * RECORD;
    const at = ref.lines.indexOf(line);
    if (at >= 0) {
      bytes.set(kept.subarray(at * RECORD, (at + 1) * RECORD), o);
      continue;
    }
    bytes.set(template, o);
    dv.setUint32(o + 51, line);
    // No acquisition time: an empty line says nothing of when it was sensed.
    dv.setUint16(o + 56, 0);
  }
  return { bytes, ref };
}

const msg3 = rebuild('msg3-20261217-2200');
const iodc = rebuild('msg2-iodc-20261217-2200');

/** satpy's row and column (south and east first) as Tesserae's (north and west first). */
const flip = (row: number, col: number) => ({ row: LINES - 1 - row, col: LINES - 1 - col });

/** ECEF to geodetic on the file's Earth model, to compare with satpy's position. */
function geodetic(p: { x: number; y: number; z: number }, a: number, b: number) {
  const e2 = 1 - (b * b) / (a * a);
  const r = Math.hypot(p.x, p.y);
  let lat = Math.atan2(p.z, r * (1 - e2));
  let alt = 0;
  for (let i = 0; i < 10; i++) {
    const N = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
    alt = r / Math.cos(lat) - N;
    lat = Math.atan2(p.z, r * (1 - (e2 * N) / (N + alt)));
  }
  return { lon: (Math.atan2(p.y, p.x) * 180) / Math.PI, lat: (lat * 180) / Math.PI, alt };
}

describe('SEVIRI native format', () => {
  it('reads the headers of a real one-channel file', () => {
    const h = readSeviriHeader(msg3.bytes);
    expect(h).toMatchObject({
      satelliteId: 323,
      satellite: 'Meteosat-10',
      msg: 'MSG3',
      projectionLongitude: 0,
      channels: [9],
      south: 1,
      north: 3712,
      east: 1,
      west: 3712,
      sensingStart: '2026-12-17T22:00:10.000Z',
      cycleStart: '2026-12-17T22:00:10.264Z',
      slot: '2026-12-17T22:00:00.000Z',
      earth: { model: 2, reqKm: 6378.169, rpolKm: 6356.5838 },
      calibration: { slope: 0.2050356762076601, offset: -10.456819486590666 },
      processing: 2,
      dataOffset: DATA,
      dataBytes: LINES * RECORD,
      totalBytes: 18_295_723,
    });
    expect(h.gridStepKm.column).toBeCloseTo(3.0004032, 6);
    expect(readSeviriHeader(iodc.bytes)).toMatchObject({ satelliteId: 322, satellite: 'Meteosat-9', msg: 'MSG2', projectionLongitude: 45.5, slot: '2026-12-17T22:00:00.000Z' });
  });

  it('decodes the kept lines to the temperatures satpy reads, turned north up and west left', () => {
    for (const { bytes, ref } of [msg3, iodc]) {
      const g = readSeviriNative(bytes, ref.file);
      let compared = 0;
      for (const line of ref.lines) {
        ref.columnsFromEast.forEach((c, i) => {
          const want = ref.kelvin[String(line)]![i];
          const { row, col } = flip(line - 1, c);
          const got = g.kelvin[row * LINES + col]!;
          if (want === undefined) throw new Error(`no reference value for line ${line}, column ${c}`);
          if (want === null) expect(got).toBeNaN();
          else {
            expect(Math.abs(got - want)).toBeLessThan(2e-4);
            compared++;
          }
        });
      }
      expect(compared).toBeGreaterThan(100);
      // satpy's eight points: the place under each pixel, and its temperature where its line was kept.
      for (const [r, c, lon, lat, k] of ref.points) {
        const { row, col } = flip(r, c);
        const at = pixelToLatLon(g.nav, col, row)!;
        expect(Math.abs(at.lon - lon)).toBeLessThan(1e-5);
        expect(Math.abs(at.lat - lat)).toBeLessThan(1e-5);
        if (ref.lines.includes(r + 1)) expect(Math.abs(g.kelvin[row * LINES + col]! - k)).toBeLessThan(2e-4);
      }
    }
  });

  it('times the scan by its lines and puts the satellite where satpy does', () => {
    const g = readSeviriNative(iodc.bytes, iodc.ref.file);
    expect(g.scanStart >= '2026-12-17T22:00:09' && g.scanEnd <= '2026-12-17T22:12:40').toBe(true);
    const p = geodetic(g.nav.sat!, g.nav.req, g.nav.rpol);
    const want = iodc.ref.satpy.position;
    expect(Math.abs(p.lon - want.lon)).toBeLessThan(1e-5);
    expect(Math.abs(p.lat - want.lat)).toBeLessThan(1e-4);
    expect(Math.abs(p.alt - want.altitude)).toBeLessThan(50);
    expect(g.subsatelliteLat).toBeCloseTo(7.49, 1);
    const m3 = readSeviriNative(msg3.bytes, msg3.ref.file);
    const q = geodetic(m3.nav.sat!, m3.nav.req, m3.nav.rpol);
    expect(Math.abs(q.lon - msg3.ref.satpy.position.lon)).toBeLessThan(1e-5);
    expect(Math.abs(q.lat - msg3.ref.satpy.position.lat)).toBeLessThan(1e-4);
    expect(m3.subsatelliteLon).toBe(0.28);
  });

  it('keeps when each line was sensed, from south to north, and nothing for a line that states no time', () => {
    const g = readSeviriNative(iodc.bytes, iodc.ref.file);
    const times = iodc.ref.lines.map((line) => g.lines.rowTimes[LINES - line]!);
    expect(times.every((t) => Number.isFinite(t) && t >= Date.parse(g.scanStart) && t <= Date.parse(g.scanEnd))).toBe(true);
    // Lines further north were sensed later.
    const order = iodc.ref.lines.map((line, i) => [line, times[i]!] as const).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < order.length; i++) expect(order[i]![1]).toBeGreaterThan(order[i - 1]![1]);
    const empty = Array.from({ length: LINES }, (_, i) => i + 1).find((line) => !iodc.ref.lines.includes(line))!;
    expect(g.lines.rowTimes[LINES - empty]).toBeNaN();
  });

  it('clears what Meteosat-9 saw beyond 85° from where it stood, which reads colder than any cloud', () => {
    const g = readSeviriNative(iodc.bytes, iodc.ref.file);
    // Line 79, 1,670 columns from the east: satpy reads 138.4 K, the coldest pixel of the scan.
    const cold = flip(78, 1670);
    const k = g.kelvin[cold.row * LINES + cold.col]!;
    expect(Math.abs(k - iodc.ref.satpy.min)).toBeLessThan(2e-4);
    const at = pixelToLatLon(g.nav, cold.col, cold.row)!;
    // Taken to stand on the equator, it would see the place within 85°; from 7.5° north, it does not.
    const { sat: _sat, ...onEquator } = g.nav;
    expect(viewZenith(onEquator, at.lat, at.lon)!).toBeLessThan(85);
    expect(viewZenith(g.nav, at.lat, at.lon)!).toBeGreaterThan(85);
    expect(clearOffEarth(g)).toBe(0);
    const cleared = clearBeyondLimb(g);
    expect(cleared).toBeGreaterThan(0);
    expect(g.kelvin[cold.row * LINES + cold.col]).toBeNaN();
    // Below the satellite, nothing is cleared.
    const centre = flip(1856, 1856);
    expect(g.kelvin[centre.row * LINES + centre.col]).not.toBeNaN();
    let min = Infinity;
    for (const t of g.kelvin) if (t < min) min = t;
    expect(min).toBeGreaterThan(180);
  });

  it('stores the scan at 3 km with its true position, the limb clearing counted', () => {
    const g = readSeviriNative(iodc.bytes, iodc.ref.file);
    const { body, meta } = imageOf(g, 1);
    expect(meta.km).toBe(3);
    expect(meta.limbCleared).toBeGreaterThan(0);
    expect(meta.subsatelliteLat).toBeCloseTo(7.49, 1);
    const back = readIrMeta(body);
    expect(back.nav.sat).toEqual(g.nav.sat);
    expect([back.width, back.height]).toEqual([LINES, LINES]);
  });

  it('refuses what it cannot read correctly', () => {
    expect(() => readSeviriHeader(msg3.bytes, 5)).toThrow(/channel 5 is not in this file/);
    expect(() => readSeviriNative(msg3.bytes.subarray(0, msg3.bytes.length - 1), 'x')).toThrow(/bytes, the file says/);
    const model1 = msg3.bytes.slice();
    model1[413_297] = 1;
    expect(() => readSeviriNative(model1, 'x')).toThrow(/Earth model 1/);
    const spectral = msg3.bytes.slice();
    spectral[392_134 + 8] = 1;
    expect(() => readSeviriNative(spectral, 'x')).toThrow(/only effective radiance/);
    const misplaced = msg3.bytes.slice();
    new DataView(misplaced.buffer).setUint32(DATA + 10 * RECORD + 51, 99);
    expect(() => readSeviriNative(misplaced, 'x')).toThrow(/record 10 holds line 99/);
  });
});

describe('SEVIRI counts and calibration', () => {
  it('unpacks four 10-bit counts from every five bytes, most significant bit first', () => {
    const out = new Uint16Array(4);
    // 1023, 0, 512, 1: 11111111 11|000000 0000|1000 000000|00 00000001
    unpack10(new Uint8Array([0xff, 0xc0, 0x08, 0x00, 0x01]), out);
    expect([...out]).toEqual([1023, 0, 512, 1]);
    expect(() => unpack10(new Uint8Array(4), out)).toThrow(/cannot unpack/);
  });

  it('turns effective radiance into brightness temperature, colder for less, nothing for none', () => {
    const c = SEVIRI_IR108_CONVERSION[323]!;
    expect(seviriKelvin(0, c)).toBeNaN();
    expect(seviriKelvin(-1, c)).toBeNaN();
    expect(seviriKelvin(50, c)).toBeLessThan(seviriKelvin(100, c));
    // Planck's law inverted, by hand: about 290 K for 100 mW m⁻² sr⁻¹ (cm⁻¹)⁻¹ at 929.842 cm⁻¹.
    const t = (1.43877523 * c.vc) / Math.log((1.19104273e-5 * c.vc ** 3) / 100 + 1);
    expect(seviriKelvin(100, c)).toBeCloseTo((t - c.b) / c.a, 9);
  });
});
