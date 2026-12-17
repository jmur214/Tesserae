/** Where an imager looks: turning rays, meeting the ellipsoid, and a scan's swath from a real orbit. */
import { describe, expect, it } from 'vitest';
import { WGS84_A_KM, WGS84_B_KM, ecfToGeodetic, fromTle, gmst, groundAt, hitEllipsoid, rotateAbout, stateAt, temeToEcf, type Vec3 } from '../src';

const close = (a: Vec3, b: Vec3, digits = 9) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));

describe('rotateAbout', () => {
  it('turns by the right hand and keeps the part along the axis', () => {
    close(rotateAbout([1, 0, 0], [0, 0, 1], Math.PI / 2), [0, 1, 0]);
    close(rotateAbout([1, 0, 5], [0, 0, 2], Math.PI), [-1, 0, 5]);
    close(rotateAbout([0, 0, 3], [0, 0, 1], 1), [0, 0, 3]);
  });
});

describe('hitEllipsoid', () => {
  it('meets the ellipsoid at the near side', () => {
    close(hitEllipsoid([10_000, 0, 0], [-1, 0, 0])!, [WGS84_A_KM, 0, 0]);
    close(hitEllipsoid([0, 0, 10_000], [0, 0, -1])!, [0, 0, WGS84_B_KM]);
  });
  it('misses beside the Earth and behind the ray', () => {
    expect(hitEllipsoid([10_000, 0, 0], [0, 1, 0])).toBeNull();
    expect(hitEllipsoid([10_000, 0, 0], [1, 0, 0])).toBeNull();
  });
});

describe('a scan from Meteor-M N2-3', () => {
  // The elements SatDump stored with a real pass on 16 November 2023.
  const o = fromTle('1 57166U 23091A   23319.08740745  .00000033  00000+0  33630-4 0  9997', '2 57166  98.7461  10.3406 0004647  45.5030 314.6527 14.23854761 20016');
  const t = 1_700_107_700_000;

  it('looks straight down to the geodetic point below', () => {
    const s = stateAt(o, t)!;
    const below = ecfToGeodetic(temeToEcf(s.r, gmst(t)));
    const g = groundAt(o, t, { rollDeg: 0, pitchDeg: 0, yawDeg: 0 })!;
    expect(g.latDeg).toBeCloseTo(below.latDeg, 6);
    expect(g.lonDeg).toBeCloseTo(below.lonDeg, 6);
    expect(Math.abs(g.heightKm)).toBeLessThan(1e-6);
  });

  it('reaches about 1,400 km to each side at 55° across the track, and further ahead with pitch', () => {
    const km = (a: { latDeg: number; lonDeg: number }, b: { latDeg: number; lonDeg: number }) => {
      const r = Math.PI / 180;
      const h = Math.sin(((b.latDeg - a.latDeg) * r) / 2) ** 2 + Math.cos(a.latDeg * r) * Math.cos(b.latDeg * r) * Math.sin(((b.lonDeg - a.lonDeg) * r) / 2) ** 2;
      return 2 * 6371 * Math.asin(Math.sqrt(h));
    };
    const nadir = groundAt(o, t, { rollDeg: 0, pitchDeg: 0, yawDeg: 0 })!;
    const left = groundAt(o, t, { rollDeg: 55, pitchDeg: 0, yawDeg: 0 })!;
    const right = groundAt(o, t, { rollDeg: -55, pitchDeg: 0, yawDeg: 0 })!;
    for (const side of [left, right]) {
      expect(km(nadir, side)).toBeGreaterThan(1300);
      expect(km(nadir, side)).toBeLessThan(1500);
    }
    // Opposite sides of the track.
    expect(Math.sign(left.lonDeg - nadir.lonDeg)).toBe(-Math.sign(right.lonDeg - nadir.lonDeg));
    // One degree of pitch moves the point about 14 km (820 km up) along the track.
    const ahead = groundAt(o, t, { rollDeg: 0, pitchDeg: 1, yawDeg: 0 })!;
    expect(km(nadir, ahead)).toBeGreaterThan(12);
    expect(km(nadir, ahead)).toBeLessThan(16);
    // Past the horizon (about 63° from 820 km up), the ray misses.
    expect(groundAt(o, t, { rollDeg: 70, pitchDeg: 0, yawDeg: 0 })).toBeNull();
  });
});
