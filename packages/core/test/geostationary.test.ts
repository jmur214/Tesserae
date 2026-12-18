import { describe, expect, it } from 'vitest';
import {
  type GeoNavigation,
  CLOUD_READING,
  IR_STEP_K,
  along,
  bearing,
  bestView,
  cloudKind,
  codeOfKelvin,
  kelvinOfCode,
  latLonToPixel,
  latLonToScan,
  parallaxKm,
  pixelToLatLon,
  readPlace,
  scanToLatLon,
  subsatellitePoint,
  viewZenith,
} from '../src/geostationary';

// The GOES-East fixed grid at 2 km, as the band 13 file of 17 Dec 2026 17:50 UTC states it.
const GOES: GeoNavigation = {
  lon0: -75,
  h: 35_786_023 + 6_378_137,
  req: 6_378_137,
  rpol: 6_356_752.31414,
  sweep: 'x',
  x0: -0.151844,
  dx: 5.6e-5,
  y0: 0.151844,
  dy: -5.6e-5,
  width: 5424,
  height: 5424,
};

// Himawari-9's full disk at 2 km, from the header of the same time's file: CFAC 20466275, COFF 2750.5, columns counted from 1.
const STEP = ((2 ** 16 / 20_466_275) * Math.PI) / 180;
const HIMAWARI: GeoNavigation = {
  lon0: 140.7,
  h: 42_164_000,
  req: 6_378_137,
  rpol: 6_356_752.3,
  sweep: 'y',
  x0: (1 - 2750.5) * STEP,
  dx: STEP,
  y0: -(1 - 2750.5) * STEP,
  dy: -STEP,
  width: 5500,
  height: 5500,
};

// Reference points from pyproj 3.8 (PROJ 9.8.1), computed apart from this code.
const PYPROJ_GOES: [number, number, number, number][] = [
  [-0.024052, 0.09534, 33.8461623, -84.6909321],
  [0.1, -0.05, -17.1583458, -36.9982241],
  [-0.12, 0.08, 29.8196686, -134.2073407],
  [0, 0, 0, -75],
  [0.15, 0, 0, -2.5181445],
  [0.05, 0.14, 62.6325776, -31.5156094],
];
const PYPROJ_HIMAWARI: [number, number, number, number][] = [
  [1000, 1000, 37.0746884, 92.3729057],
  [4000, 2000, 14.0349293, 165.0819615],
  [2750, 300, 57.1071431, 140.6821575],
  [2000, 5300, -64.7330891, 102.7389329],
];

describe('geostationary navigation', () => {
  it('reproduces the GOES-R product guide example and pyproj, both ways', () => {
    for (const [x, y, lat, lon] of PYPROJ_GOES) {
      const p = scanToLatLon(GOES, x, y)!;
      expect(p.lat).toBeCloseTo(lat, 5);
      expect(p.lon).toBeCloseTo(lon, 5);
      const s = latLonToScan(GOES, lat, lon)!;
      expect(s.x).toBeCloseTo(x, 8);
      expect(s.y).toBeCloseTo(y, 8);
    }
  });

  it('places Himawari columns and lines as pyproj does, with the y sweep', () => {
    for (const [c, l, lat, lon] of PYPROJ_HIMAWARI) {
      const p = pixelToLatLon(HIMAWARI, c - 1, l - 1)!;
      expect(p.lat).toBeCloseTo(lat, 5);
      expect(p.lon).toBeCloseTo(lon, 5);
      const px = latLonToPixel(HIMAWARI, lat, lon)!;
      expect(px.col).toBeCloseTo(c - 1, 4);
      expect(px.row).toBeCloseTo(l - 1, 4);
    }
    // Column 5000, line 4800 looks past the Earth's edge: pyproj gives no point either.
    expect(pixelToLatLon(HIMAWARI, 4999, 4799)).toBeNull();
  });

  it('cannot see the far side', () => {
    expect(latLonToScan(GOES, 0, 105)).toBeNull();
    expect(latLonToPixel(HIMAWARI, 51.5, -0.1)).toBeNull();
  });

  it('measures the view angle as pyproj’s geometry does', () => {
    // Satellite at 75° W on the equator; ground points converted to Earth-centred coordinates by pyproj.
    const at = { ...GOES, h: 42_164_160 };
    for (const [lat, lon, z] of [
      [0, -75, 0],
      [33.8, -84.7, 40.63254],
      [-40, -20, 72.20123],
      [60, -75, 68.03462],
      [0, 5, 88.69822],
    ] as const) {
      expect(viewZenith(at, lat, lon)).toBeCloseTo(z, 3);
    }
    expect(viewZenith(at, 10, 40)).toBeNull();
  });

  it('picks the satellite that sees a place most directly, within 80°', () => {
    const both = [GOES, HIMAWARI];
    expect(bestView(both, 35, -100).index).toBe(0);
    expect(bestView(both, 35, 139.7).index).toBe(1);
    // London: too oblique for GOES-East (beyond 80°), out of Himawari's view.
    expect(bestView(both, 51.5, -0.1).index).toBe(-1);
  });

  it('states the parallax a cloud top carries', () => {
    expect(parallaxKm(60, 10)).toBeCloseTo(17.3, 1);
    expect(parallaxKm(0, 10)).toBe(0);
  });
});

describe('infrared coding', () => {
  it('codes 170 to 340 K in 0.67 K steps, keeping 0 for no data', () => {
    expect(IR_STEP_K).toBeCloseTo(0.669, 3);
    expect(kelvinOfCode(0)).toBeNull();
    expect(kelvinOfCode(1)).toBe(170);
    expect(kelvinOfCode(255)).toBeCloseTo(340, 9);
    expect(codeOfKelvin(186.857)).toBe(26);
    expect(Math.abs(kelvinOfCode(codeOfKelvin(250.3))! - 250.3)).toBeLessThanOrEqual(IR_STEP_K / 2);
    expect(codeOfKelvin(100)).toBe(1);
    expect(codeOfKelvin(400)).toBe(255);
  });
});

describe('cloud at a place', () => {
  // A piece of GOES-East's grid, 41 pixels square, centred on a place it sees about 45° from straight down.
  const place = { lat: 40, lon: -100 };
  const at = latLonToScan(GOES, place.lat, place.lon)!;
  const nav: GeoNavigation = { ...GOES, x0: at.x - 20 * GOES.dx, y0: at.y - 20 * GOES.dy, width: 41, height: 41 };
  const field = (k: number) => new Uint8Array(41 * 41).fill(codeOfKelvin(k));
  const set = (codes: Uint8Array, p: { lat: number; lon: number }, k: number) => {
    const q = latLonToPixel(nav, p.lat, p.lon)!;
    codes[Math.round(q.row) * 41 + Math.round(q.col)] = codeOfKelvin(k);
  };
  const away = bearing(subsatellitePoint(nav), place);

  it('reads the place’s own pixel, and says how far cloud over it is drawn', () => {
    const r = readPlace(nav, field(300), place.lat, place.lon)!;
    expect(r.pixel).toEqual({ col: 20, row: 20 });
    expect(r.placeK).toBeCloseTo(300, 0);
    expect(r.overK).toBeCloseTo(300, 0);
    expect(r.kind).toBe('warm');
    expect(r.zenith).toBeGreaterThan(40);
    expect(r.zenith).toBeLessThan(55);
    expect(r.shift10Km).toBeCloseTo(10 * Math.tan((r.zenith * Math.PI) / 180), 6);
    expect(r.overKm).toBeCloseTo(CLOUD_READING.topKm * Math.tan((r.zenith * Math.PI) / 180), 6);
  });

  it('finds cold cloud over the place where it is drawn, away from the satellite, and not on the near side', () => {
    const beyond = field(300);
    set(beyond, along(place.lat, place.lon, away, 8), 220);
    const r = readPlace(nav, beyond, place.lat, place.lon)!;
    expect(r.placeK).toBeCloseTo(300, 0);
    expect(r.overK).toBeCloseTo(220, 0);
    expect(r.kind).toBe('very-cold');
    const near = field(300);
    set(near, along(place.lat, place.lon, away + 180, 8), 220);
    expect(readPlace(nav, near, place.lat, place.lon)!.overK).toBeCloseTo(300, 0);
    // Further than a 12 km top would be drawn: not over the place.
    const far = field(300);
    set(far, along(place.lat, place.lon, away, 30), 220);
    expect(readPlace(nav, far, place.lat, place.lon)!.overK).toBeCloseTo(300, 0);
  });

  it('says nothing where the image holds no data or does not reach the place', () => {
    const r = readPlace(nav, new Uint8Array(41 * 41), place.lat, place.lon)!;
    expect(r.placeK).toBeNull();
    expect(r.kind).toBe('no-data');
    expect(readPlace(nav, field(300), 45, -100)).toBeNull();
    expect(readPlace(nav, field(300), 40, 100)).toBeNull();
  });

  it('puts readings into four bands, from cloud tops below −40 °C to above freezing', () => {
    expect([220, 240, 260, 280, null].map(cloudKind)).toEqual(['very-cold', 'cold', 'cool', 'warm', 'no-data']);
    expect(cloudKind(CLOUD_READING.coldK)).toBe('cool');
  });
});
