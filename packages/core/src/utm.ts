/**
 * UTM on WGS 84, and the military grid's 100 km squares (MGRS), as used to
 * name Sentinel-2 tiles.
 *
 * The projection is Krüger's series to sixth order in n, as set out by
 * Karney (2011, "Transverse Mercator with an accuracy of a few
 * nanometers"): within a zone, positions are good to well under a
 * millimetre. Tested against pyproj and the `mgrs` library.
 */

const A_AXIS = 6_378_137;
const FLATTENING = 1 / 298.257223563;
const K0 = 0.9996;
const FALSE_EASTING = 500_000;
const FALSE_NORTHING_SOUTH = 10_000_000;

const N = FLATTENING / (2 - FLATTENING);
const E = Math.sqrt(FLATTENING * (2 - FLATTENING));
const N2 = N * N;
const N3 = N2 * N;
const N4 = N3 * N;
const N5 = N4 * N;
const N6 = N5 * N;
/** The rectifying radius. */
const A_RECT = (A_AXIS / (1 + N)) * (1 + N2 / 4 + N4 / 64 + N6 / 256);

const ALPHA = [
  N / 2 - (2 * N2) / 3 + (5 * N3) / 16 + (41 * N4) / 180 - (127 * N5) / 288 + (7891 * N6) / 37800,
  (13 * N2) / 48 - (3 * N3) / 5 + (557 * N4) / 1440 + (281 * N5) / 630 - (1983433 * N6) / 1935360,
  (61 * N3) / 240 - (103 * N4) / 140 + (15061 * N5) / 26880 + (167603 * N6) / 181440,
  (49561 * N4) / 161280 - (179 * N5) / 168 + (6601661 * N6) / 7257600,
  (34729 * N5) / 80640 - (3418889 * N6) / 1995840,
  (212378941 * N6) / 319334400,
];
const BETA = [
  N / 2 - (2 * N2) / 3 + (37 * N3) / 96 - N4 / 360 - (81 * N5) / 512 + (96199 * N6) / 604800,
  N2 / 48 + N3 / 15 - (437 * N4) / 1440 + (46 * N5) / 105 - (1118711 * N6) / 3870720,
  (17 * N3) / 480 - (37 * N4) / 840 - (209 * N5) / 4480 + (5569 * N6) / 90720,
  (4397 * N4) / 161280 - (11 * N5) / 504 - (830251 * N6) / 7257600,
  (4583 * N5) / 161280 - (108847 * N6) / 3991680,
  (20648693 * N6) / 638668800,
];

const RAD = Math.PI / 180;

export interface UtmZone {
  zone: number;
  /** Northern hemisphere: northings from the equator; southern: from 10,000 km south of it. */
  north: boolean;
}

export interface UtmPoint extends UtmZone {
  easting: number;
  northing: number;
}

/** The EPSG code of a WGS 84 UTM zone: 326zz north, 327zz south. */
export function utmEpsg(z: UtmZone): number {
  return (z.north ? 32600 : 32700) + z.zone;
}

/** The zone and hemisphere an EPSG code names, or null if it is not a WGS 84 UTM zone. */
export function utmOfEpsg(epsg: number): UtmZone | null {
  const zone = epsg % 100;
  if (zone < 1 || zone > 60) return null;
  if (epsg - zone === 32600) return { zone, north: true };
  if (epsg - zone === 32700) return { zone, north: false };
  return null;
}

/** The central meridian of a zone, in degrees. */
export function centralMeridian(zone: number): number {
  return (zone - 1) * 6 - 180 + 3;
}

/**
 * The zone a place falls in, with the grid's two exceptions: south-west
 * Norway (32V reaches west to 3° E) and Svalbard (31X, 33X, 35X and 37X
 * only).
 */
export function utmZoneOf(lat: number, lon: number): number {
  const l = ((((lon + 180) % 360) + 360) % 360) - 180;
  let zone = Math.floor((l + 180) / 6) + 1;
  if (zone > 60) zone = 60;
  if (lat >= 56 && lat < 64 && l >= 3 && l < 12) zone = 32;
  if (lat >= 72 && lat < 84) {
    if (l >= 0 && l < 9) zone = 31;
    else if (l >= 9 && l < 21) zone = 33;
    else if (l >= 21 && l < 33) zone = 35;
    else if (l >= 33 && l < 42) zone = 37;
  }
  return zone;
}

/** The grid's latitude band letter, C to X, or null outside 80° S to 84° N. */
export function latitudeBand(lat: number): string | null {
  if (!(lat >= -80 && lat <= 84)) return null;
  return 'CDEFGHJKLMNPQRSTUVWXX'[Math.min(20, Math.floor((lat + 80) / 8))]!;
}

/**
 * A place in a given zone (it may lie outside the zone's own six degrees,
 * as places at a tile's edge do). Also the grid convergence, in degrees:
 * the angle from true north to grid north, positive when grid north lies
 * clockwise (east) of true north, so that true north points that many
 * degrees anticlockwise of straight up on the grid; and the point scale
 * factor.
 */
export function toUtm(lat: number, lon: number, z: UtmZone): UtmPoint & { convergence: number; scale: number } {
  const phi = lat * RAD;
  let dl = lon - centralMeridian(z.zone);
  dl = ((((dl + 180) % 360) + 360) % 360) - 180;
  const lambda = dl * RAD;
  const cosL = Math.cos(lambda);
  const sinL = Math.sin(lambda);
  const tau = Math.tan(phi);
  const sigma = Math.sinh(E * Math.atanh((E * tau) / Math.sqrt(1 + tau * tau)));
  const tauP = tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
  const xiP = Math.atan2(tauP, cosL);
  const etaP = Math.asinh(sinL / Math.sqrt(tauP * tauP + cosL * cosL));
  let xi = xiP;
  let eta = etaP;
  let p = 1;
  let q = 0;
  for (let j = 1; j <= 6; j++) {
    const a = ALPHA[j - 1]!;
    xi += a * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += a * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
    p += 2 * j * a * Math.cos(2 * j * xiP) * Math.cosh(2 * j * etaP);
    q += 2 * j * a * Math.sin(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  const x = K0 * A_RECT * eta;
  const y = K0 * A_RECT * xi;
  const gammaP = Math.atan((tauP / Math.sqrt(1 + tauP * tauP)) * Math.tan(lambda));
  const gammaPP = Math.atan2(q, p);
  const sinPhi = Math.sin(phi);
  const kP = (Math.sqrt(1 - E * E * sinPhi * sinPhi) * Math.sqrt(1 + tau * tau)) / Math.sqrt(tauP * tauP + cosL * cosL);
  const kPP = (A_RECT / A_AXIS) * Math.sqrt(p * p + q * q);
  return {
    ...z,
    easting: x + FALSE_EASTING,
    northing: z.north ? y : y + FALSE_NORTHING_SOUTH,
    convergence: (gammaP + gammaPP) / RAD,
    scale: K0 * kP * kPP,
  };
}

/** Latitude and longitude of a UTM position. */
export function fromUtm(pt: UtmPoint): { lat: number; lon: number } {
  const x = pt.easting - FALSE_EASTING;
  const y = pt.north ? pt.northing : pt.northing - FALSE_NORTHING_SOUTH;
  const eta = x / (K0 * A_RECT);
  const xi = y / (K0 * A_RECT);
  let xiP = xi;
  let etaP = eta;
  for (let j = 1; j <= 6; j++) {
    const b = BETA[j - 1]!;
    xiP -= b * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= b * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const sinhEtaP = Math.sinh(etaP);
  const sinXiP = Math.sin(xiP);
  const cosXiP = Math.cos(xiP);
  const tauP = sinXiP / Math.sqrt(sinhEtaP * sinhEtaP + cosXiP * cosXiP);
  let tau = tauP;
  for (let i = 0; i < 20; i++) {
    const s = Math.sinh(E * Math.atanh((E * tau) / Math.sqrt(1 + tau * tau)));
    const ti = tau * Math.sqrt(1 + s * s) - s * Math.sqrt(1 + tau * tau);
    const d = ((tauP - ti) / Math.sqrt(1 + ti * ti)) * ((1 + (1 - E * E) * tau * tau) / ((1 - E * E) * Math.sqrt(1 + tau * tau)));
    tau += d;
    if (Math.abs(d) < 1e-14) break;
  }
  const lat = Math.atan(tau) / RAD;
  let lon = Math.atan2(sinhEtaP, cosXiP) / RAD + centralMeridian(pt.zone);
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return { lat, lon };
}

const COLUMN_SETS = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'] as const;
const ROW_LETTERS = 'ABCDEFGHJKLMNPQRSTUV';

/**
 * The two letters of the 100 km square holding a UTM position (the current
 * lettering, AA scheme, used for WGS 84). Null where the easting is outside
 * the grid's columns.
 */
export function squareLetters(zone: number, easting: number, northing: number): string | null {
  const col = Math.floor(easting / 100_000);
  if (col < 1 || col > 8) return null;
  const set = COLUMN_SETS[(zone - 1) % 3]!;
  const row = (((Math.floor(northing / 100_000) + (zone % 2 === 0 ? 5 : 0)) % 20) + 20) % 20;
  return set[col - 1]! + ROW_LETTERS[row]!;
}

/** The military grid reference of a place to the 100 km square, as the Sentinel-2 archive writes it (`40RDR`, `5QKB`: zones unpadded); null outside 80° S to 84° N. */
export function mgrsSquare(lat: number, lon: number): string | null {
  const band = latitudeBand(lat);
  if (!band) return null;
  const zone = utmZoneOf(lat, lon);
  const p = toUtm(lat, lon, { zone, north: lat >= 0 });
  const sq = squareLetters(zone, p.easting, p.northing);
  return sq ? `${zone}${band}${sq}` : null;
}

/** A Sentinel-2 tile name split into the parts its archive folders use: `40RDR` is 40/R/DR. */
export function tileParts(tile: string): { zone: number; band: string; square: string } | null {
  const m = /^(\d{1,2})([C-HJ-NP-X])([A-HJ-NP-Z][A-HJ-NP-V])$/.exec(tile);
  if (!m) return null;
  const zone = Number(m[1]);
  if (zone < 1 || zone > 60) return null;
  return { zone, band: m[2]!, square: m[3]! };
}

/** Sentinel-2 tiles are 100 km squares grown to 109.8 km: 40 m to the west and 9.8 km to the south and east. */
export const S2_TILE_METRES = 109_800;

/**
 * The Sentinel-2 tiles that may hold a place, best first: those of its own
 * zone whose 109.8 km square contains it, ranked by how far the place is
 * from the tile's nearest edge. A square that straddles a latitude band
 * boundary is named by either band, so both names are given; which exists
 * is found by listing the archive. The corners are nominal: the tile's own
 * file gives its exact corner.
 */
export function sentinel2Tiles(lat: number, lon: number): { tile: string; margin: number; zone: UtmZone }[] {
  if (!(lat >= -80 && lat <= 84)) return [];
  const zone: UtmZone = { zone: utmZoneOf(lat, lon), north: lat >= 0 };
  const p = toUtm(lat, lon, zone);
  const out: { tile: string; margin: number; zone: UtmZone }[] = [];
  const ie = Math.floor(p.easting / 100_000);
  const inn = Math.floor(p.northing / 100_000);
  for (const ce of [ie, ie - 1]) {
    for (const cn of [inn, inn + 1]) {
      const west = ce * 100_000 - 40;
      const east = west + S2_TILE_METRES;
      const top = (cn + 1) * 100_000;
      const bottom = top - S2_TILE_METRES;
      if (p.easting < west || p.easting > east || p.northing < bottom || p.northing > top) continue;
      const sq = squareLetters(zone.zone, ce * 100_000 + 50_000, cn * 100_000 + 50_000);
      if (!sq) continue;
      const margin = Math.min(p.easting - west, east - p.easting, p.northing - bottom, top - p.northing);
      // The bands the square's own 100 km reaches into, at this place's easting.
      const bands = new Set<string>();
      for (const n of [cn * 100_000 + 1, cn * 100_000 + 50_000, (cn + 1) * 100_000 - 1]) {
        const ll = fromUtm({ ...zone, easting: Math.min(Math.max(p.easting, ce * 100_000), (ce + 1) * 100_000 - 1), northing: n });
        const b = latitudeBand(ll.lat);
        if (b) bands.add(b);
      }
      const own = latitudeBand(lat);
      const ordered = [...bands].sort((a, b) => (a === own ? -1 : b === own ? 1 : 0));
      for (const b of ordered) out.push({ tile: `${zone.zone}${b}${sq}`, margin, zone });
    }
  }
  return out.sort((a, b) => b.margin - a.margin);
}
