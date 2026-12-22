/**
 * The map's picture of a latitude and longitude grid, checked against d3's
 * own Equal Earth inverse with the frame the map uses, and the shading
 * tables against the coding they read.
 */
import { geoEqualEarth } from 'd3-geo';
import { describe, expect, it } from 'vitest';
import { IR_CODING, codeOfKelvin } from '@tesserae/core';
import { cloudLut, codeAt, greyLut, invert, pack, project, renderOnMap, widestGap, type LatLonGrid, type ProjectionFrame } from '../src/imagery/raster';

const W = 960;
const H = 470;
const projection = geoEqualEarth().fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' });
const frame: ProjectionFrame = { k: projection.scale(), tx: projection.translate()[0], ty: projection.translate()[1] };

/** A whole-world 1° grid whose code says where it is: unmistakable if a row or column slips. */
function labelledGrid(): LatLonGrid {
  const width = 360;
  const height = 150;
  const codes = new Uint8Array(width * height);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) codes[j * width + i] = ((i * 7 + j * 13) % 255) + 1;
  // A hole, as the satellites leave over Africa.
  for (let j = 60; j < 90; j++) for (let i = 180; i < 250; i++) codes[j * width + i] = 0;
  return { lon0: -179.5, lat0: 74.5, step: 1, width, height, codes };
}

describe('the Equal Earth inverse', () => {
  it('agrees with d3 everywhere on the map, and finds nothing off it', () => {
    let worst = 0;
    let on = 0;
    for (let y = 0; y <= H; y += 3.7) {
      for (let x = 0; x <= W; x += 4.3) {
        const ours = invert(frame, x, y);
        const d3 = projection.invert!([x, y]);
        // d3 inverts points off the map too: back through the forward projection they land elsewhere.
        const back = d3 ? projection(d3) : null;
        const onMap = !!back && Math.hypot(back[0] - x, back[1] - y) < 1e-6 && Math.abs(d3![0]) <= 180;
        if (!onMap) {
          expect(ours).toBeNull();
          continue;
        }
        on++;
        expect(ours).not.toBeNull();
        worst = Math.max(worst, Math.abs(ours!.lat - d3![1]), Math.abs(ours!.lon - d3![0]));
      }
    }
    expect(on).toBeGreaterThan(20_000);
    expect(worst).toBeLessThan(1e-9);
  });
});

describe('the Equal Earth forward projection', () => {
  it('places points where d3 does', () => {
    let worst = 0;
    for (let lat = -90; lat <= 90; lat += 7.5) {
      for (let lon = -180; lon <= 180; lon += 11.25) {
        const ours = project(frame, lat, lon);
        const d3 = projection([lon, lat])!;
        worst = Math.max(worst, Math.abs(ours.x - d3[0]), Math.abs(ours.y - d3[1]));
      }
    }
    expect(worst).toBeLessThan(1e-9);
  });
});

describe('the map turned to centre on the Pacific', () => {
  const pacific = geoEqualEarth().rotate([-150, 0]).fitExtent([[4, 4], [W - 4, H - 4]], { type: 'Sphere' });
  const turned: ProjectionFrame = { k: pacific.scale(), tx: pacific.translate()[0], ty: pacific.translate()[1], c: 150 };

  it('places points where d3 does, and finds them again', () => {
    let worst = 0;
    for (let lat = -88; lat <= 88; lat += 8) {
      // Not on the edge itself, 30° W, where d3 and we may pick different sides.
      for (let lon = -179; lon <= 179; lon += 11) {
        if (Math.abs(lon + 30) < 0.5) continue;
        const ours = project(turned, lat, lon);
        const d3 = pacific([lon, lat])!;
        worst = Math.max(worst, Math.abs(ours.x - d3[0]), Math.abs(ours.y - d3[1]));
        const back = invert(turned, ours.x, ours.y)!;
        worst = Math.max(worst, Math.abs(back.lat - lat), Math.abs(back.lon - lon));
      }
    }
    expect(worst).toBeLessThan(1e-6);
    // The middle is 150° E; the date line is right of it, Europe at the left.
    expect(invert(turned, W / 2, H / 2)!.lon).toBeCloseTo(150, 6);
    expect(project(turned, 0, -170).x).toBeGreaterThan(W / 2);
    expect(project(turned, 50, 10).x).toBeLessThan(W / 2);
  });

  it('draws each pixel from the grid point under it, across the date line', () => {
    const grid = labelledGrid();
    const rect = { x: 0, y: 0, w: W, h: H };
    const px = renderOnMap(grid, turned, rect, 96, 47, (() => {
      const lut = new Uint32Array(256);
      for (let i = 0; i < 256; i++) lut[i] = i;
      return lut;
    })(), () => 0);
    let checked = 0;
    for (let j = 0; j < 47; j++)
      for (let i = 0; i < 96; i++) {
        const at = invert(turned, (i + 0.5) * 10, (j + 0.5) * 10);
        if (!at) continue;
        expect(px[j * 96 + i]).toBe(codeAt(grid, at.lat, at.lon));
        checked++;
      }
    expect(checked).toBeGreaterThan(3000);
  });
});

describe('the map picture', () => {
  it('takes, for every pixel, the grid point nearest d3’s place for it', () => {
    const grid = labelledGrid();
    const lut = new Uint32Array(256);
    for (let c = 0; c < 256; c++) lut[c] = c;
    const blank = 1000;
    const rect = { x: 120, y: 40, w: 600, h: 300 };
    const pxW = 300;
    const pxH = 150;
    const out = renderOnMap(grid, frame, rect, pxW, pxH, lut, () => blank);
    let checked = 0;
    let blanks = 0;
    for (let j = 0; j < pxH; j++) {
      for (let i = 0; i < pxW; i++) {
        const x = rect.x + (i + 0.5) * (rect.w / pxW);
        const y = rect.y + (j + 0.5) * (rect.h / pxH);
        const p = invert(frame, x, y);
        const want = p ? codeAt(grid, p.lat, p.lon) || blank : 0;
        expect(out[j * pxW + i]).toBe(want);
        if (want === blank) blanks++;
        checked++;
      }
    }
    expect(checked).toBe(pxW * pxH);
    // The hole, and the poles beyond the grid, are blank, not clear.
    expect(blanks).toBeGreaterThan(1000);
  });

  it('joins a whole-world grid across the antimeridian', () => {
    const grid = labelledGrid();
    expect(codeAt(grid, 0.2, 180)).toBe(codeAt(grid, 0.2, -180));
    expect(codeAt(grid, 0.2, 179.9)).toBe(grid.codes[74 * 360 + 359]);
    expect(codeAt(grid, 80, 0)).toBe(0);
  });

  it('finds the middle of the widest gap along a latitude, across the antimeridian too', () => {
    const grid = labelledGrid();
    // Row 74 is 0.5° N; the hole spans columns 180 to 249: 0.5° E to 69.5° E.
    expect(widestGap(grid, 0.5)).toEqual({ lon: 35, widthDeg: 70 });
    const wrapped = { ...grid, codes: grid.codes.slice() };
    for (let i = 0; i < 360; i++) wrapped.codes[74 * 360 + i] = i < 10 || i >= 340 ? 0 : 5;
    // 160° E to 170° W: the middle is 175° E.
    expect(widestGap(wrapped, 0.5)).toEqual({ lon: 175, widthDeg: 30 });
  });
});

describe('the shading tables', () => {
  it('draws cold white and warm black in grey, and no data clear', () => {
    const lut = greyLut(190, 310);
    expect(lut[0]).toBe(0);
    expect(lut[codeOfKelvin(185)]).toBe(pack(255, 255, 255));
    expect(lut[codeOfKelvin(320)]).toBe(pack(0, 0, 0));
    const mid = lut[codeOfKelvin(250)]! & 0xff;
    expect(mid).toBeGreaterThan(120);
    expect(mid).toBeLessThan(135);
    expect(lut[IR_CODING.codes]).toBe(pack(0, 0, 0));
  });

  it('leaves warm ground clear on the map and inks cold tops at full strength', () => {
    const lut = cloudLut([40, 50, 60], 0.6);
    expect(lut[codeOfKelvin(295)]).toBe(0);
    expect(lut[codeOfKelvin(200)]).toBe(pack(40, 50, 60, Math.round(0.6 * 255)));
    const a = (k: number) => lut[codeOfKelvin(k)]! >>> 24;
    expect(a(220)).toBeGreaterThan(a(260));
    expect(a(260)).toBeGreaterThan(0);
  });
});
