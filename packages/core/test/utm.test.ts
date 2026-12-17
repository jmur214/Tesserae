import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromUtm, latitudeBand, mgrsSquare, sentinel2Tiles, squareLetters, tileParts, toUtm, utmEpsg, utmOfEpsg, utmZoneOf } from '../src/utm';

interface Ref {
  lat: number;
  lon: number;
  zone: number;
  north: boolean;
  easting: number;
  northing: number;
  convergence: number;
  scale: number;
  mgrs: string | null;
}
const REF = JSON.parse(readFileSync(join(__dirname, 'fixtures/utm-reference.json'), 'utf8')) as { tool: string; forward: Ref[] };

describe('UTM, against pyproj', () => {
  it('projects 400 places, a quarter of them into a neighbouring zone, to within a micrometre', () => {
    let worst = 0;
    let worstGamma = 0;
    let worstK = 0;
    for (const r of REF.forward) {
      const p = toUtm(r.lat, r.lon, { zone: r.zone, north: r.north });
      worst = Math.max(worst, Math.abs(p.easting - r.easting), Math.abs(p.northing - r.northing));
      worstGamma = Math.max(worstGamma, Math.abs(p.convergence - r.convergence));
      worstK = Math.max(worstK, Math.abs(p.scale - r.scale));
    }
    expect(REF.forward).toHaveLength(400);
    expect(worst).toBeLessThan(1e-6);
    expect(worstGamma).toBeLessThan(1e-9);
    expect(worstK).toBeLessThan(1e-9);
  });

  it('inverts them to within a nanodegree', () => {
    let worst = 0;
    for (const r of REF.forward) {
      const ll = fromUtm({ zone: r.zone, north: r.north, easting: r.easting, northing: r.northing });
      worst = Math.max(worst, Math.abs(ll.lat - r.lat), Math.abs(((ll.lon - r.lon + 540) % 360) - 180));
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('names grid north’s angle the way a map reader needs it', () => {
    // East of the central meridian in the north, a step due north drifts left on the grid: true north is anticlockwise of up.
    const z = { zone: 36, north: true };
    const a = toUtm(56.51, 31.7, z);
    const b = toUtm(56.52, 31.7, z);
    const drift = (Math.atan2(b.easting - a.easting, b.northing - a.northing) * 180) / Math.PI;
    expect(a.convergence).toBeLessThan(0);
    expect(drift).toBeCloseTo(-a.convergence, 2);
    expect(toUtm(27.1242, 56.0675, { zone: 40, north: true }).convergence).toBeLessThan(0);
  });

  it('knows the zones, their exceptions and the EPSG codes', () => {
    expect(utmZoneOf(27.1242, 56.0675)).toBe(40);
    expect(utmZoneOf(60, 5)).toBe(32);
    expect(utmZoneOf(78, 15)).toBe(33);
    expect(utmZoneOf(78, 8.9)).toBe(31);
    expect(utmZoneOf(10, 180)).toBe(1);
    expect(utmEpsg({ zone: 40, north: true })).toBe(32640);
    expect(utmEpsg({ zone: 19, north: false })).toBe(32719);
    expect(utmOfEpsg(32636)).toEqual({ zone: 36, north: true });
    expect(utmOfEpsg(4326)).toBeNull();
    expect(latitudeBand(84)).toBe('X');
    expect(latitudeBand(-80)).toBe('C');
    expect(latitudeBand(85)).toBeNull();
  });
});

describe('the military grid’s 100 km squares, against the mgrs library', () => {
  it('names the square of every reference place in its own zone (the archive writes zones 1 to 9 unpadded)', () => {
    const own = REF.forward.filter((r) => r.mgrs);
    expect(own.length).toBeGreaterThan(250);
    const name = (r: Ref) => r.mgrs!.replace(/^0/, '');
    const wrong = own.filter((r) => mgrsSquare(r.lat, r.lon) !== name(r)).map((r) => `${r.lat},${r.lon}: ${mgrsSquare(r.lat, r.lon)} not ${name(r)}`);
    expect(wrong).toEqual([]);
  });

  it('gives the replays’ tiles as the archive names them', () => {
    expect(mgrsSquare(27.1242, 56.0675)).toBe('40RDR');
    expect(mgrsSquare(56.51, 31.7)).toBe('36VVH');
    expect(mgrsSquare(33.901, 35.519)).toBe('36SYC');
    expect(squareLetters(40, 407_581, 3_000_534)).toBe('DR');
    expect(tileParts('40RDR')).toEqual({ zone: 40, band: 'R', square: 'DR' });
    expect(tileParts('36IYC')).toBeNull();
  });
});

describe('Sentinel-2 tiles at a place', () => {
  it('puts a place well inside one tile first', () => {
    const t = sentinel2Tiles(56.51, 31.7);
    expect(t[0]!.tile).toBe('36VVH');
    expect(t[0]!.margin).toBeGreaterThan(5_000);
  });

  it('offers the overlapping tile too where the place is in the overlap', () => {
    // Shahid Rajaee is 7.6 km east of its square's west edge, so also inside the tile to the west (40RCR), which reaches 9.76 km past its square.
    const t = sentinel2Tiles(27.1242, 56.0675);
    expect(t.map((x) => x.tile)).toEqual(['40RDR', '40RCR']);
    expect(Math.round(t[0]!.margin)).toBe(7621);
    // A place 5 km below its square's top edge is also inside the tile of the square above, which reaches 9.8 km south.
    const q = toUtm(27, 56.5, { zone: 40, north: true });
    const near = fromUtm({ zone: 40, north: true, easting: q.easting, northing: Math.ceil(q.northing / 100_000) * 100_000 - 5_000 });
    expect(sentinel2Tiles(near.lat, near.lon).map((x) => x.tile)).toEqual(['40RDQ', '40RDR']);
  });

  it('returns nothing outside the grid', () => {
    expect(sentinel2Tiles(85, 0)).toEqual([]);
  });
});
