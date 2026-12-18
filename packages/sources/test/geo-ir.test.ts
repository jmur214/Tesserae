/**
 * The infrared readers and the stored image. Himawari is read from a real
 * segment (test/fixtures/himawari), checked against an independent Python
 * decode. A whole GOES file is 24 MB, so its reader is checked on a small
 * HDF5 file written here with GOES's layout: constructed, not received.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, gunzipSync } from 'node:zlib';
import h5wasm from 'h5wasm/node';
import { describe, expect, it } from 'vitest';
import { type GeoNavigation, IR_STEP_K, kelvinOfCode, latLonToPixel, pixelToLatLon, readPlace } from '@tesserae/core';
import { checkAgainstStated, clearOffEarth, cropImage, halveImage, imageOf, readGoesFile, readHimawari, readHsdSegment, readIrImage, readIrMeta, reduceGrid } from '../src/catalog/geo-ir';
import { decodePng, encodeGreyPng } from '../src/formats/png';

const FIXTURE = join(__dirname, 'fixtures/himawari/HS_H09_20261217_1750_B13_FLDK_R20_S0110.DAT.bz2');

describe('Himawari Standard Data', () => {
  const seg = readHsdSegment(readFileSync(FIXTURE));

  it('reads the header blocks of a real segment', () => {
    expect(seg.satellite).toBe('Himawari-9');
    expect(seg.area).toBe('FLDK');
    expect(seg.band).toBe(13);
    expect(seg.wavelengthUm).toBe(10.41);
    expect([seg.columns, seg.lines, seg.firstLine, seg.segment, seg.segments]).toEqual([5500, 550, 1, 1, 10]);
    expect(seg.nav).toEqual({ subLon: 140.7, cfac: 20_466_275, lfac: 20_466_275, coff: 2750.5, loff: 2750.5, rs: 42_164, req: 6378.137, rpol: 6356.7523 });
    expect(seg.start).toBe('2026-12-17T17:50:21.281Z');
    expect(seg.end).toBe('2026-12-17T17:50:54.638Z');
    expect(seg.correction).toEqual({ rotation: 0, shift: 0 });
  });

  it('calibrates counts as an independent Python decoder does', () => {
    let n = 0;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const c of seg.counts) {
      const t = seg.kelvinOfCount[c]!;
      if (Number.isNaN(t)) continue;
      n++;
      sum += t;
      if (t < min) min = t;
      if (t > max) max = t;
    }
    expect(n).toBe(1_625_803);
    expect(min).toBeCloseTo(69.998337, 4);
    expect(max).toBeCloseTo(274.00541, 4);
    expect(sum / n).toBeCloseTo(199.461629, 3);
    expect(seg.kelvinOfCount[seg.counts[300 * 5500 + 2750]!]).toBeCloseTo(246.8502, 4);
  });

  it('refuses an incomplete disk', () => {
    expect(() => readHimawari([{ name: 'S0110', bytes: readFileSync(FIXTURE) }])).toThrow('1 of 10 segments');
  });
});

describe('GOES reader', () => {
  /** A 4 by 4 image with GOES's variables and attributes; values chosen to exercise each rule. */
  async function goesFile(over: { sweep?: string } = {}): Promise<Uint8Array> {
    await h5wasm.ready;
    const dir = mkdtempSync(join(tmpdir(), 'tesserae-goes-test-'));
    const path = join(dir, 'g.nc');
    try {
      const f = new h5wasm.File(path, 'w');
      // Counts as GOES stores them: signed 16-bit, -1 the fill, 4095 the largest.
      f.create_dataset({ name: 'CMI', data: Int16Array.from([-1, 0, 1582, 3946, 100, 4095, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008, -1]), shape: [4, 4] });
      const cmi = f.get('CMI') as InstanceType<typeof h5wasm.Dataset>;
      cmi.create_attribute('scale_factor', Float32Array.from([0.06145332]));
      cmi.create_attribute('add_offset', Float32Array.from([89.62]));
      cmi.create_attribute('_FillValue', Int16Array.from([-1]));
      // Quality: 2 (out of range) on the pixel with count 100.
      f.create_dataset({ name: 'DQF', data: Int8Array.from([-1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1]), shape: [4, 4] });
      for (const [name, scale, offset] of [
        ['x', 5.6e-5, -0.151844],
        ['y', -5.6e-5, 0.151844],
      ] as const) {
        f.create_dataset({ name, data: Int16Array.from([0, 1, 2, 3]) });
        const d = f.get(name) as InstanceType<typeof h5wasm.Dataset>;
        d.create_attribute('scale_factor', Float32Array.from([scale]));
        d.create_attribute('add_offset', Float32Array.from([offset]));
      }
      f.create_dataset({ name: 'goes_imager_projection', data: Int32Array.from([0]) });
      const p = f.get('goes_imager_projection') as InstanceType<typeof h5wasm.Dataset>;
      p.create_attribute('perspective_point_height', Float64Array.from([35_786_023]));
      p.create_attribute('semi_major_axis', Float64Array.from([6_378_137]));
      p.create_attribute('semi_minor_axis', Float64Array.from([6_356_752.31414]));
      p.create_attribute('longitude_of_projection_origin', Float64Array.from([-75]));
      p.create_attribute('sweep_angle_axis', over.sweep ?? 'x');
      for (const [name, v] of [
        ['band_id', 13],
        ['band_wavelength', 10.33],
        ['nominal_satellite_subpoint_lon', -75.2],
        ['min_brightness_temperature', 89.62],
        ['max_brightness_temperature', 341.27],
        ['mean_brightness_temperature', 214.6],
        ['valid_pixel_count', 13],
      ] as const) {
        f.create_dataset({ name, data: Float64Array.from([v]) });
      }
      f.create_attribute('platform_ID', 'G19');
      f.create_attribute('orbital_slot', 'GOES-East');
      f.create_attribute('time_coverage_start', '2026-12-17T17:50:21.3Z');
      f.create_attribute('time_coverage_end', '2026-12-17T17:59:53.2Z');
      f.close();
      return readFileSync(path);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('reads counts as unsigned, leaves out fill and flagged pixels, and states the file’s own statistics', async () => {
    const g = await readGoesFile(await goesFile(), 'constructed.nc');
    const k = Array.from(g.kelvin);
    expect(Number.isNaN(k[0])).toBe(true);
    expect(Number.isNaN(k[15])).toBe(true);
    expect(Number.isNaN(k[4]), 'quality flag 2').toBe(true);
    expect(g.flagged).toBe(1);
    expect(k[1]).toBeCloseTo(89.62, 4);
    expect(k[2]).toBeCloseTo(89.62 + 1582 * 0.06145332, 3);
    expect(k[5]).toBeCloseTo(89.62 + 4095 * 0.06145332, 3);
    expect(g.satellite).toBe('GOES-19');
    expect(g.position).toBe('GOES-East');
    expect([g.band, g.wavelengthUm, g.subsatelliteLon]).toEqual([13, 10.33, -75.2]);
    expect([g.scanStart, g.scanEnd]).toEqual(['2026-12-17T17:50:21.300Z', '2026-12-17T17:59:53.200Z']);
    expect(g.nav).toMatchObject({ lon0: -75, h: 42_164_160, sweep: 'x', width: 4, height: 4 });
    expect(g.nav.dx).toBeCloseTo(5.6e-5, 9);
    expect(g.stated).toMatchObject({ pixels: 13 });
    expect(g.stated!.countK).toBeCloseTo(0.06145332, 7);
  });

  it('refuses a grid that sweeps the other way', async () => {
    await expect(readGoesFile(await goesFile({ sweep: 'y' }), 'constructed.nc')).rejects.toThrow('sweeps y');
  });
});

/** A small disk in the GOES-East grid, each pixel 20 times the real step, so the whole Earth fits in 271 by 271. */
function smallDisk(fill: (lat: number, lon: number) => number): { kelvin: Float32Array; nav: GeoNavigation } {
  const n = 272;
  const step = 5.6e-5 * 20;
  const nav: GeoNavigation = { lon0: -75, h: 42_164_160, req: 6_378_137, rpol: 6_356_752.31414, sweep: 'x', x0: -0.151844, dx: step, y0: 0.151844, dy: -step, width: n, height: n };
  const kelvin = new Float32Array(n * n);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const p = pixelToLatLon(nav, c, r);
      // Off the Earth reads as cold space, as Himawari's scan does.
      kelvin[r * n + c] = p ? fill(p.lat, p.lon) : 80;
    }
  return { kelvin, nav };
}

describe('the stored image', () => {
  it('clears what looks past the Earth’s edge', () => {
    const d = smallDisk(() => 290);
    const cleared = clearOffEarth(d);
    expect(cleared).toBeGreaterThan(0);
    const left = Array.from(d.kelvin).filter((t) => !Number.isNaN(t));
    expect(left.every((t) => t === 290)).toBe(true);
  });

  it('averages blocks and keeps the grid’s navigation true at each new pixel centre', () => {
    const d = smallDisk((lat) => 250 + lat / 2);
    clearOffEarth(d);
    const r = reduceGrid(d, 2);
    expect([r.nav.width, r.nav.height]).toEqual([136, 136]);
    // The new pixel (40, 60) is the mean of old pixels 80-81 by 120-121: its centre lies between them.
    const a = pixelToLatLon(d.nav, 80.5, 120.5)!;
    const b = pixelToLatLon(r.nav, 40, 60)!;
    expect(b.lat).toBeCloseTo(a.lat, 9);
    expect(b.lon).toBeCloseTo(a.lon, 9);
    // A latitude gradient survives coding within half a step.
    const t = kelvinOfCode(r.pixels[60 * 136 + 40]!)!;
    const mean = (d.kelvin[121 * 272 + 80]! + d.kelvin[121 * 272 + 81]! + d.kelvin[120 * 272 + 80]! + d.kelvin[120 * 272 + 81]!) / 4;
    expect(Math.abs(t - mean)).toBeLessThanOrEqual(IR_STEP_K / 2 + 1e-6);
  });

  it('writes a PNG that is its own record, and halves it for the repository', () => {
    const d = smallDisk((lat) => (Math.abs(lat) < 10 ? 200 : 285));
    const img = imageOf({ ...d, satellite: 'GOES-19', position: 'GOES-East', band: 13, wavelengthUm: 10.33, scanStart: '2026-12-17T17:50:21.300Z', scanEnd: '2026-12-17T17:59:53.200Z', files: ['constructed'], subsatelliteLon: -75.2, km: 40, stated: null, flagged: 0 });
    const meta = readIrMeta(img.body);
    expect(meta).toMatchObject({ satellite: 'GOES-19', km: 80, width: 136, height: 136, cleared: img.meta.cleared });
    expect(meta.decoded.minK).toBe(80);
    expect(meta.earth.minK).toBe(200);
    const half = halveImage(img.body, 'Reduced again for a test.');
    const h = readIrImage(half.body);
    expect(h.meta).toMatchObject({ km: 160, width: 68, height: 68, bundled: 'Reduced again for a test.' });
    expect(h.codes.some((c) => c > 0)).toBe(true);
  });

  it('holds the decoder to the file’s own statistics, within one count', () => {
    const base = { decoded: { minK: 186.839, maxK: 330.333, meanK: 276.5219, pixels: 23_045_790 }, stated: { minK: 186.857, maxK: 330.362, meanK: 276.5215, pixels: 23_045_790, countK: 0.0615 } };
    expect(checkAgainstStated(base as never)).toBeNull();
    expect(checkAgainstStated({ ...base, decoded: { ...base.decoded, pixels: 23_045_789 } } as never)).toContain('pixels decoded');
    expect(checkAgainstStated({ ...base, decoded: { ...base.decoded, maxK: 330.2 } } as never)).toContain('more than one count');
  });
});

describe('PNG', () => {
  it('reads back what it writes, text included', () => {
    const px = Uint8Array.from({ length: 35 }, (_, i) => (i * 37) % 256);
    const png = decodePng(encodeGreyPng(7, 5, px, { note: 'brightness temperature, 0.67 K steps' }));
    expect([png.width, png.height, png.channels]).toEqual([7, 5, 1]);
    expect(Array.from(png.pixels)).toEqual(Array.from(px));
    expect(png.text.note).toBe('brightness temperature, 0.67 K steps');
  });

  it('undoes all five row filters, in grey and in colour', () => {
    const paeth = (a: number, b: number, c: number) => {
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    };
    for (const channels of [1, 3]) {
      const w = 6;
      const h = 5;
      const stride = w * channels;
      const px = Uint8Array.from({ length: stride * h }, (_, i) => (i * 53 + 11) % 256);
      const rows: number[] = [];
      for (let y = 0; y < h; y++) {
        const f = y % 5;
        rows.push(f);
        for (let x = 0; x < stride; x++) {
          const a = x >= channels ? px[y * stride + x - channels]! : 0;
          const b = y ? px[(y - 1) * stride + x]! : 0;
          const c = x >= channels && y ? px[(y - 1) * stride + x - channels]! : 0;
          const pred = [0, a, b, (a + b) >> 1, paeth(a, b, c)][f]!;
          rows.push((px[y * stride + x]! - pred) & 255);
        }
      }
      const chunk = (type: string, data: Uint8Array) => {
        const b = Buffer.alloc(12 + data.length);
        b.writeUInt32BE(data.length, 0);
        b.write(type, 4, 'latin1');
        b.set(data, 8);
        // CRC-32 of type and data.
        let crc = 0xffffffff;
        for (const byte of b.subarray(4, 8 + data.length)) {
          crc ^= byte;
          for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
        }
        b.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
        return b;
      };
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8;
      ihdr[9] = channels === 1 ? 0 : 2;
      const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
      expect(Array.from(decodePng(file).pixels)).toEqual(Array.from(px));
    }
  });

  it('refuses a damaged file', () => {
    const good = encodeGreyPng(2, 2, Uint8Array.of(1, 2, 3, 4));
    const bad = Uint8Array.from(good);
    bad[40] = bad[40]! ^ 0xff;
    expect(() => decodePng(bad)).toThrow('checksum');
  });
});

const latLonPixelRow = (nav: GeoNavigation, p: { lat: number; lon: number }) => latLonToPixel(nav, p.lat, p.lon)!.row;

describe('a piece cut around a place', () => {
  // The bundled Meteosat-9 scan of 17 December 2026 22:00 UTC, and Shahid Rajaee port.
  const body = gunzipSync(readFileSync(join(__dirname, '../samples/meteosat-iodc-ir/latest.png.gz')));
  const port = { lat: 27.12, lon: 56.07 };

  it('is an image of the same kind, read at the place exactly as the whole', () => {
    const cut = cropImage(body, port.lat, port.lon, 20, '2026-12-17T22:09:30.000Z')!;
    const whole = readIrImage(body);
    const piece = readIrImage(cut.body);
    expect(piece.meta.width).toBe(41);
    expect(piece.meta.height).toBe(41);
    expect(piece.meta.crop).toEqual({ centre: port, of: { width: whole.meta.width, height: whole.meta.height, col: expect.any(Number), row: expect.any(Number) }, sensedAt: '2026-12-17T22:09:30.000Z' });
    expect(piece.meta.satellite).toBe('Meteosat-9');
    expect(piece.meta.nav.sat).toEqual(whole.meta.nav.sat);
    const a = readPlace(whole.meta.nav, whole.codes, port.lat, port.lon)!;
    const b = readPlace(piece.meta.nav, piece.codes, port.lat, port.lon)!;
    expect(b.pixel).toEqual({ col: 20, row: 20 });
    expect(b.placeK).toBe(a.placeK);
    expect(b.overK).toBe(a.overK);
    expect(b.zenith).toBeCloseTo(a.zenith, 9);
    // Every pixel of the piece is the whole image's pixel at the same place.
    const { col, row } = piece.meta.crop!.of;
    for (let i = 0; i < 41; i++) for (let j = 0; j < 41; j++) expect(piece.codes[i * 41 + j]).toBe(whole.codes[(row + i) * whole.meta.width + col + j]);
    for (const [c, r] of [[0, 0], [40, 40], [7, 31]] as const) {
      const p = pixelToLatLon(piece.meta.nav, c, r)!;
      const q = pixelToLatLon(whole.meta.nav, col + c, row + r)!;
      expect(p.lat).toBeCloseTo(q.lat, 9);
      expect(p.lon).toBeCloseTo(q.lon, 9);
    }
  });

  it('is cut short at the image’s edge, and not made where the satellite cannot see', () => {
    const { meta } = readIrImage(body);
    // The first row with a place on the Earth, in the middle column: near the north of the disk.
    const mid = Math.round(meta.width / 2);
    const r0 = Array.from({ length: 40 }, (_, r) => r).find((r) => pixelToLatLon(meta.nav, mid, r) !== null)!;
    expect(r0).toBeLessThan(40);
    const edge = pixelToLatLon(meta.nav, mid, r0)!;
    const cut = cropImage(body, edge.lat, edge.lon, 40)!;
    expect(cut.meta.nav.width).toBe(81);
    expect(cut.meta.crop!.of.row).toBe(0);
    expect(cut.meta.nav.height).toBe(Math.round(latLonPixelRow(meta.nav, edge)) + 41);
    expect(cut.meta.crop!.sensedAt).toBeNull();
    expect(cropImage(body, 40, -100, 20)).toBeNull();
  });
});
