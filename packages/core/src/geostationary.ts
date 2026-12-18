/**
 * Where a geostationary image's pixels fall on the Earth, and back.
 *
 * Both conventions in use are here: GOES sweeps the x angle (its outer
 * gimbal turns east and west), Meteosat and Himawari sweep y. The formulas
 * are those of the GOES-R product guide (volume 3, section 4.2.8) and the
 * CGMS LRIT/HRIT specification (section 4.4), on the WGS84 ellipsoid each
 * file states. Scan angles are radians, x growing east and y north.
 * Shared by the readers, the server's mosaic and the browser.
 */

export interface GeoNavigation {
  /** Longitude the projection is centred on, degrees east. */
  lon0: number;
  /** Distance from the Earth's centre to the satellite, metres. */
  h: number;
  /** Equatorial and polar radii of the Earth model, metres. */
  req: number;
  rpol: number;
  /** The outer scan angle: 'x' for GOES, 'y' for Meteosat and Himawari. */
  sweep: 'x' | 'y';
  /** Scan angle at the first column's centre, and the step from one column to the next. */
  x0: number;
  dx: number;
  /** Scan angle at the first row's centre, and the step per row: negative, since rows run south. */
  y0: number;
  dy: number;
  width: number;
  height: number;
  /**
   * Where the satellite actually stood during the scan, Earth-centred and
   * Earth-fixed, metres, where it strays far from its grid's centre:
   * Meteosat-9, in an inclined orbit, swings about 7.5° north and south of
   * the equator each day. View angles are measured from here. The grid,
   * to which the images are resampled, stays as it is. Absent: the
   * satellite is taken to stand at the grid's centre.
   */
  sat?: { x: number; y: number; z: number };
}

/** Where the satellite stands, Earth-centred, metres: as stated, else above the grid's centre on the equator. */
export function satellitePosition(nav: Pick<GeoNavigation, 'lon0' | 'h' | 'sat'>): { x: number; y: number; z: number } {
  return nav.sat ?? { x: nav.h * Math.cos(nav.lon0 * DEG), y: nav.h * Math.sin(nav.lon0 * DEG), z: 0 };
}

/** The point below the satellite (geocentric latitude, which differs from the geodetic by under 0.01° at its height). */
export function subsatellitePoint(nav: Pick<GeoNavigation, 'lon0' | 'h' | 'sat'>): { lat: number; lon: number } {
  const p = satellitePosition(nav);
  return { lat: Math.atan2(p.z, Math.hypot(p.x, p.y)) / DEG, lon: wrapLon(Math.atan2(p.y, p.x) / DEG) };
}

const DEG = Math.PI / 180;

/** Normalise a longitude to [-180, 180). */
export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** The point a line of sight at scan angles (x, y) meets, or null where it misses the Earth. */
export function scanToLatLon(nav: GeoNavigation, x: number, y: number): { lat: number; lon: number } | null {
  const k = (nav.req * nav.req) / (nav.rpol * nav.rpol);
  const cx = Math.cos(x);
  const sx = Math.sin(x);
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  // The ray's direction: toward the Earth's centre, east, north.
  const f = cx * cy;
  const e = nav.sweep === 'x' ? sx : sx * cy;
  const n = nav.sweep === 'x' ? cx * sy : sy;
  const a = f * f + e * e + k * n * n;
  const b = -2 * nav.h * f;
  const c = nav.h * nav.h - nav.req * nav.req;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  const X = nav.h - t * f;
  const Y = t * e;
  const Z = t * n;
  return { lat: Math.atan((k * Z) / Math.hypot(X, Y)) / DEG, lon: wrapLon(nav.lon0 + Math.atan2(Y, X) / DEG) };
}

/** The scan angles that see a place, or null where it is on the far side of the Earth. */
export function latLonToScan(nav: GeoNavigation, lat: number, lon: number): { x: number; y: number } | null {
  const phi = lat * DEG;
  const lam = (lon - nav.lon0) * DEG;
  const e2 = 1 - (nav.rpol * nav.rpol) / (nav.req * nav.req);
  const phic = Math.atan(((nav.rpol * nav.rpol) / (nav.req * nav.req)) * Math.tan(phi));
  const rc = nav.rpol / Math.sqrt(1 - e2 * Math.cos(phic) ** 2);
  const X = rc * Math.cos(phic) * Math.cos(lam);
  const Y = rc * Math.cos(phic) * Math.sin(lam);
  const Z = rc * Math.sin(phic);
  const k = (nav.req * nav.req) / (nav.rpol * nav.rpol);
  if ((nav.h - X) * X - Y * Y - k * Z * Z < 0) return null;
  const tmp = nav.h - X;
  return nav.sweep === 'x'
    ? { x: Math.atan(Y / Math.hypot(Z, tmp)), y: Math.atan(Z / tmp) }
    : { x: Math.atan(Y / tmp), y: Math.atan(Z / Math.hypot(Y, tmp)) };
}

/** The place at a pixel. Whole numbers are pixel centres; null off the Earth. */
export function pixelToLatLon(nav: GeoNavigation, col: number, row: number): { lat: number; lon: number } | null {
  return scanToLatLon(nav, nav.x0 + col * nav.dx, nav.y0 + row * nav.dy);
}

/** The pixel (fractional) that sees a place, or null where the satellite cannot see it. */
export function latLonToPixel(nav: GeoNavigation, lat: number, lon: number): { col: number; row: number } | null {
  const s = latLonToScan(nav, lat, lon);
  return s ? { col: (s.x - nav.x0) / nav.dx, row: (s.y - nav.y0) / nav.dy } : null;
}

/**
 * How far from straight overhead the satellite stands, seen from a place on
 * the ground, in degrees: 0 below the satellite, 90 at the edge of its view.
 * Null where it cannot see the place.
 */
export function viewZenith(nav: Pick<GeoNavigation, 'lon0' | 'h' | 'req' | 'rpol' | 'sat'>, lat: number, lon: number): number | null {
  const phi = lat * DEG;
  const lam = lon * DEG;
  const e2 = 1 - (nav.rpol * nav.rpol) / (nav.req * nav.req);
  const N = nav.req / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const px = N * Math.cos(phi) * Math.cos(lam);
  const py = N * Math.cos(phi) * Math.sin(lam);
  const pz = N * (1 - e2) * Math.sin(phi);
  const at = satellitePosition(nav);
  const sx = at.x - px;
  const sy = at.y - py;
  const sz = at.z - pz;
  const up = sx * Math.cos(phi) * Math.cos(lam) + sy * Math.cos(phi) * Math.sin(lam) + sz * Math.sin(phi);
  const cosz = up / Math.hypot(sx, sy, sz);
  if (cosz <= 0) return null;
  return Math.acos(Math.min(1, cosz)) / DEG;
}

/**
 * How far a cloud top at this height is drawn from where it is, in km:
 * shifted away from the satellite by height times the tangent of the
 * viewing angle. 10 km seen at 60 degrees: about 17 km.
 */
export function parallaxKm(zenithDeg: number, heightKm: number): number {
  return heightKm * Math.tan(zenithDeg * DEG);
}

/**
 * Brightness temperature in 8 bits, as stored: 0 means no data, 1 to 255
 * run from 170 K to 340 K in equal steps of about 0.67 K. Colder than any
 * cloud top to warmer than any desert by night or day.
 */
export const IR_CODING = { minK: 170, maxK: 340, codes: 255 } as const;
export const IR_STEP_K = (IR_CODING.maxK - IR_CODING.minK) / (IR_CODING.codes - 1);

export function kelvinOfCode(code: number): number | null {
  return code === 0 ? null : IR_CODING.minK + (code - 1) * IR_STEP_K;
}

/** The nearest code, clamped to 1 and 255: say how many were clamped where it matters. */
export function codeOfKelvin(k: number): number {
  const c = Math.round((k - IR_CODING.minK) / IR_STEP_K) + 1;
  return c < 1 ? 1 : c > IR_CODING.codes ? IR_CODING.codes : c;
}

/** The widest view a mosaic uses: beyond it cloud is drawn far from where it is and pixels are long smears. */
export const MOSAIC_MAX_ZENITH = 80;

/**
 * Of several satellites, the one that sees a place most directly, within
 * the mosaic's limit: its index, or -1. The server's mosaic and the
 * browser's labels both use this, so they agree on every point.
 */
export function bestView(navs: readonly Pick<GeoNavigation, 'lon0' | 'h' | 'req' | 'rpol' | 'sat'>[], lat: number, lon: number, maxZenith = MOSAIC_MAX_ZENITH): { index: number; zenith: number } {
  let index = -1;
  let zenith = maxZenith;
  navs.forEach((n, i) => {
    const z = viewZenith(n, lat, lon);
    if (z !== null && z < zenith) {
      zenith = z;
      index = i;
    }
  });
  return { index, zenith };
}
