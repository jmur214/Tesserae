/**
 * SEVIRI, the imager on Meteosat Second Generation: one infrared channel
 * read from EUMETSAT's level 1.5 native format, as its Data Store serves a
 * whole scan (all twelve channels, 271 MB) and as its Data Tailor serves
 * one channel of it (18 MB).
 *
 * The file is a text header, a binary header (calibration, grid, Earth
 * model), then one record per scan line and channel, then a trailer. Lines
 * run from south to north and columns from east to west; the image is
 * turned to north up here. Navigation follows CGMS: the point below the
 * satellite lies at column and line 1856 of 3712.
 *
 * Checked against satpy (an independent reader) on the same file.
 */
import type { GeoNavigation } from '@tesserae/core';
import type { IrGrid } from './geo-ir';

/** The 10.8 µm channel: SEVIRI's clean infrared window, the nearest to GOES's and Himawari's band 13. */
export const SEVIRI_IR108 = 9;

/**
 * Effective radiance to brightness temperature for channel 9, by
 * satellite: central wavenumber (cm⁻¹) and the straight-line fit A, B.
 * EUMETSAT, "The Conversion from Effective Radiances to Equivalent
 * Brightness Temperatures", EUM/MET/TEN/11/0569; the same values satpy
 * uses.
 */
export const SEVIRI_IR108_CONVERSION: Record<number, { satellite: string; msg: string; vc: number; a: number; b: number }> = {
  321: { satellite: 'Meteosat-8', msg: 'MSG1', vc: 930.647, a: 0.9983, b: 0.625 },
  322: { satellite: 'Meteosat-9', msg: 'MSG2', vc: 931.7, a: 0.9983, b: 0.64 },
  323: { satellite: 'Meteosat-10', msg: 'MSG3', vc: 929.842, a: 0.9983, b: 0.6084 },
  324: { satellite: 'Meteosat-11', msg: 'MSG4', vc: 931.122, a: 0.9983, b: 0.6256 },
};

/** Planck's constants as EUMETSAT states them: mW m⁻² sr⁻¹ (cm⁻¹)⁻⁴ and K cm. */
const C1 = 1.19104273e-5;
const C2 = 1.43877523;

/** Satellite height above the equator and the reference grid's centre, as CGMS defines them for SEVIRI. */
const SEVIRI_ALTITUDE_M = 35_785_831;
const GRID_CENTRE = 1856;

/** Byte offsets in the binary header, from the format's specification (EUM/MSG/ICD/105), as satpy lays them out. */
const AT = {
  satelliteId: 5153,
  repeatCycleStart: 65_287,
  repeatCycleEnd: 65_307,
  projectionLongitude: 392_046,
  gridLines: 392_050,
  gridColumns: 392_054,
  lineStep: 392_058,
  columnStep: 392_062,
  chanProcessing: 392_134,
  calibration: 392_218,
  earthModel: 413_297,
} as const;

/** The binary header begins after the two text headers and two packet headers. */
const TEXT_HEADERS = 3674 + 1440;
/** Each line record: packet header (22), packet subheader (16), then 27 bytes about the line, then the 10-bit counts. */
const LINE_HEADER = 65;

export interface SeviriHeader {
  /** The satellite's own number, 321 to 324. */
  satelliteId: number;
  satellite: string;
  /** MSG1 to MSG4, as the file names it. */
  msg: string;
  /** Where its grid is centred: 0° or 45.5° E. The satellite itself drifts a little around it. */
  projectionLongitude: number;
  /** Which channels the file holds, 1 to 12, as its text header lists them. */
  channels: number[];
  /** The rectangle held, in the reference grid's numbering (lines from the south, columns from the east, both from 1). */
  south: number;
  north: number;
  east: number;
  west: number;
  /** Sensing start and end as the text header gives them, to the second (the Data Tailor masks the milliseconds). */
  sensingStart: string;
  sensingEnd: string;
  /** The repeat cycle's start and end from the binary header, to the millisecond. */
  cycleStart: string;
  cycleEnd: string;
  /** The nominal 15-minute slot the scan belongs to: the hour's slot is EUMETSAT's hourly image. */
  slot: string;
  gridStepKm: { line: number; column: number };
  earth: { model: number; reqKm: number; rpolKm: number };
  /** Count to radiance for the channel read: radiance = slope × count + offset. */
  calibration: { slope: number; offset: number };
  /** 2: effective radiance. Anything else is refused. */
  processing: number;
  dataOffset: number;
  dataBytes: number;
  totalBytes: number;
}

const latin = (b: Uint8Array, o: number, n: number) => new TextDecoder('latin1').decode(b.subarray(o, o + n));

/** One 80-byte text record: a 30-byte name, then the value up to its newline. */
function textField(b: Uint8Array, o: number, name: string): string {
  const key = latin(b, o, 30).replace(/:\s*$/, '').trim();
  if (key !== name) throw new Error(`seviri: expected the text field ${name} at byte ${o}, read "${key}"`);
  return latin(b, o + 30, 50).replace(/\n[\s\S]*$/, '').trim();
}

/** A sensing time in the text header: 20261217220010.XXX000000Z, the milliseconds masked by the Data Tailor. */
function textTime(v: string): string {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(?:\.(\d{3}))?/.exec(v);
  if (!m) throw new Error(`seviri: cannot read the time "${v}"`);
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, m[7] ? +m[7] : 0)).toISOString();
}

/** CCSDS day-segmented time: days since 1 January 1958 and milliseconds of the day. */
const CDS_EPOCH = Date.UTC(1958, 0, 1);
const cdsMs = (dv: DataView, o: number) => CDS_EPOCH + dv.getUint16(o) * 86_400_000 + dv.getUint32(o + 2);
const cdsTime = (dv: DataView, o: number) => new Date(cdsMs(dv, o)).toISOString();

/** The orbit in the binary header: 100 records, each a time span then eight Chebyshev coefficients for X, Y and Z (km) and for their rates. */
const ORBIT = { at: 5200, record: 396, count: 100 } as const;

/**
 * Where the satellite was at a time, Earth-centred and Earth-fixed, in
 * metres, from the orbit polynomials in the file's header (EUM/MSG/ICD/105,
 * appendix A, evaluated as satpy evaluates them). The span holding the time
 * is used, the newest if several do; failing that, the nearest within 6
 * hours (spans stop around manoeuvres). Null when none is that near.
 */
export function seviriSatellitePosition(b: Uint8Array, at: number): { x: number; y: number; z: number } | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pick = -1;
  let pickStart = -Infinity;
  let near = -1;
  let nearGap = Infinity;
  for (let i = 0; i < ORBIT.count; i++) {
    const o = ORBIT.at + i * ORBIT.record;
    if (!dv.getUint16(o)) continue;
    const start = cdsMs(dv, o);
    const end = cdsMs(dv, o + 6);
    if (!(end > start)) continue;
    if (at >= start && at < end && start > pickStart) {
      pick = i;
      pickStart = start;
    }
    const gap = Math.abs(at - (start + end) / 2);
    if (gap < nearGap) {
      nearGap = gap;
      near = i;
    }
  }
  if (pick < 0) {
    if (near < 0 || nearGap > 6 * 3_600_000) return null;
    pick = near;
  }
  const o = ORBIT.at + pick * ORBIT.record;
  const start = cdsMs(dv, o);
  const end = cdsMs(dv, o + 6);
  const t = (2 * at - start - end) / (end - start);
  // Σ cₖ Tₖ(t) − c₀/2, by the recurrence Tₖ₊₁ = 2t Tₖ − Tₖ₋₁.
  const axis = (k: number) => {
    const c = (i: number) => dv.getFloat64(o + 12 + k * 64 + i * 8);
    let tPrev = 1;
    let tNow = t;
    let sum = c(0) / 2 + c(1) * t;
    for (let i = 2; i < 8; i++) {
      const tNext = 2 * t * tNow - tPrev;
      sum += c(i) * tNext;
      tPrev = tNow;
      tNow = tNext;
    }
    return sum * 1000;
  };
  const x = axis(0);
  const y = axis(1);
  const z = axis(2);
  // A geostationary satellite stands about 42,164 km from the Earth's centre.
  const r = Math.hypot(x, y, z);
  if (!(r > 41_000_000 && r < 43_500_000)) return null;
  return { x, y, z };
}

/** The data set table in the text header: 30-byte name, then size and address as 16-character numbers. */
function dataSet(b: Uint8Array, name: string): { size: number; address: number } {
  for (let o = 480; o < 480 + 1674; o += 62) {
    if (latin(b, o, 30).replace(/:\s*$/, '').trim() === name) {
      const size = Number(latin(b, o + 30, 16).replace(/\0/g, '').trim());
      const address = Number(latin(b, o + 46, 16).replace(/\0/g, '').trim());
      if (Number.isFinite(size) && Number.isFinite(address)) return { size, address };
    }
  }
  throw new Error(`seviri: the text header lists no "${name}"`);
}

export function readSeviriHeader(b: Uint8Array, channel: number = SEVIRI_IR108): SeviriHeader {
  if (b.length < TEXT_HEADERS + 445_286) throw new Error(`seviri: ${b.length} bytes, shorter than the headers`);
  if (textField(b, 0, 'FormatName') !== 'NATIVE') throw new Error('seviri: not a native format file');
  if (textField(b, 2554, 'AIID') !== 'SEVI') throw new Error('seviri: not a SEVIRI file');
  if (textField(b, 3194, 'GPLV') !== '15') throw new Error('seviri: not level 1.5');
  const header = dataSet(b, '15Header');
  const data = dataSet(b, '15Data');
  const totalBytes = Number(textField(b, 2154, 'TotalFileSize'));
  if (header.address !== TEXT_HEADERS || header.size !== 445_286) throw new Error(`seviri: binary header of ${header.size} bytes at ${header.address}, not where the format puts it`);
  const bands = textField(b, 4394, 'SelectedBandIDs');
  if (!/^[X-]{12}$/.test(bands)) throw new Error(`seviri: cannot read the channels held, "${bands}"`);
  const channels = [...bands].flatMap((c, i) => (c === 'X' ? [i + 1] : []));
  if (!channels.includes(channel)) throw new Error(`seviri: channel ${channel} is not in this file (it holds ${channels.join(', ')})`);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const satelliteId = dv.getUint16(AT.satelliteId);
  const conv = SEVIRI_IR108_CONVERSION[satelliteId];
  if (!conv) throw new Error(`seviri: satellite ${satelliteId} is not one of MSG1 to MSG4`);
  const msg = textField(b, 2314, 'ASTI');
  if (msg !== conv.msg) throw new Error(`seviri: the text header says ${msg}, the binary header ${conv.msg}`);
  const cycleStart = cdsTime(dv, AT.repeatCycleStart);
  const slotMs = Math.floor(Date.parse(cycleStart) / 900_000) * 900_000;
  const num = (name: string, o: number) => Number(textField(b, o, name));
  return {
    satelliteId,
    satellite: conv.satellite,
    msg,
    projectionLongitude: Math.round(dv.getFloat32(AT.projectionLongitude) * 1e4) / 1e4,
    channels,
    south: num('SouthLineSelectedRectangle', 4474),
    north: num('NorthLineSelectedRectangle', 4554),
    east: num('EastColumnSelectedRectangle', 4634),
    west: num('WestColumnSelectedRectangle', 4714),
    sensingStart: textTime(textField(b, 2634, 'SSBT')),
    sensingEnd: textTime(textField(b, 2714, 'SSST')),
    cycleStart,
    cycleEnd: cdsTime(dv, AT.repeatCycleEnd),
    slot: new Date(slotMs).toISOString(),
    gridStepKm: { line: dv.getFloat32(AT.lineStep), column: dv.getFloat32(AT.columnStep) },
    earth: { model: dv.getUint8(AT.earthModel), reqKm: dv.getFloat64(AT.earthModel + 1), rpolKm: dv.getFloat64(AT.earthModel + 9) },
    calibration: { slope: dv.getFloat64(AT.calibration + (channel - 1) * 16), offset: dv.getFloat64(AT.calibration + (channel - 1) * 16 + 8) },
    processing: dv.getUint8(AT.chanProcessing + channel - 1),
    dataOffset: data.address,
    dataBytes: data.size,
    totalBytes,
  };
}

/** Four 10-bit counts in every five bytes, most significant bit first. The column count is a multiple of four. */
export function unpack10(src: Uint8Array, out: Uint16Array): void {
  if (out.length % 4 !== 0 || src.length < (out.length * 10) / 8) throw new Error(`seviri: cannot unpack ${out.length} counts from ${src.length} bytes`);
  for (let i = 0, o = 0; o < out.length; i += 5, o += 4) {
    const b1 = src[i + 1]!;
    const b2 = src[i + 2]!;
    const b3 = src[i + 3]!;
    out[o] = (src[i]! << 2) | (b1 >> 6);
    out[o + 1] = ((b1 & 0x3f) << 4) | (b2 >> 4);
    out[o + 2] = ((b2 & 0x0f) << 6) | (b3 >> 2);
    out[o + 3] = ((b3 & 0x03) << 8) | src[i + 4]!;
  }
}

/** Brightness temperature of an effective radiance, by EUMETSAT's conversion; NaN where the radiance is not positive. */
export function seviriKelvin(radiance: number, conv: { vc: number; a: number; b: number }): number {
  if (!(radiance > 0)) return NaN;
  const t = (C2 * conv.vc) / Math.log((C1 * conv.vc ** 3) / radiance + 1);
  return (t - conv.b) / conv.a;
}

export interface SeviriLines {
  /** Lines whose record says their data is missing or corrupted and not to be used, as satpy masks them. */
  badLines: number;
  /** Pixels in those lines that held a count. */
  flagged: number;
  /** When each row (north up) was sensed, ms since 1970, as its line record states it; NaN where it states none. */
  rowTimes: Float64Array;
}

/**
 * One SEVIRI infrared channel as a full disk, north up, temperature in
 * kelvin and NaN for no data. Count 0 means no data (off the Earth or
 * lost). A line is set aside when its record says it is missing or
 * corrupted and of a quality not to be used, the rule satpy applies.
 */
export function readSeviriNative(b: Uint8Array, name: string, channel: number = SEVIRI_IR108): IrGrid & { header: SeviriHeader; lines: SeviriLines } {
  const h = readSeviriHeader(b, channel);
  if (h.processing !== 2) throw new Error(`seviri: channel ${channel} is calibrated as type ${h.processing}; only effective radiance (2) is read`);
  if (h.earth.model !== 2) throw new Error(`seviri: Earth model ${h.earth.model}; only model 2 (files from December 2017 on) is read, whose grid is not shifted`);
  if (h.channels.includes(12)) throw new Error('seviri: files holding the high-resolution channel are not read; ask for the infrared channel alone');
  if (b.length !== h.totalBytes) throw new Error(`seviri: ${b.length} bytes, the file says ${h.totalBytes}`);
  const lines = h.north - h.south + 1;
  const columns = h.west - h.east + 1;
  const packed = (columns * 10) / 8;
  const record = LINE_HEADER + packed;
  const perLine = h.channels.length * record;
  if (h.dataBytes !== lines * perLine) throw new Error(`seviri: ${h.dataBytes} bytes of lines, expected ${lines} lines of ${h.channels.length} channels (${lines * perLine})`);
  const conv = SEVIRI_IR108_CONVERSION[h.satelliteId]!;
  const kelvinOf = new Float32Array(1024);
  for (let c = 0; c < 1024; c++) kelvinOf[c] = c === 0 ? NaN : seviriKelvin(h.calibration.slope * c + h.calibration.offset, conv);
  const kelvin = new Float32Array(lines * columns).fill(NaN);
  const counts = new Uint16Array(columns);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const slot = h.channels.indexOf(channel);
  let badLines = 0;
  let flagged = 0;
  // When the first and last lines were sensed: SEVIRI scans from south to north, so the northern lines come last.
  let first = Infinity;
  let last = -Infinity;
  const rowTimes = new Float64Array(lines).fill(NaN);
  for (let i = 0; i < lines; i++) {
    const o = h.dataOffset + i * perLine + slot * record;
    const lineNo = dv.getUint32(o + 51);
    const chan = dv.getUint8(o + 55);
    if (chan !== channel || lineNo !== h.south + i) throw new Error(`seviri: record ${i} holds line ${lineNo} of channel ${chan}, expected line ${h.south + i} of channel ${channel}`);
    unpack10(b.subarray(o + LINE_HEADER, o + record), counts);
    const validity = dv.getUint8(o + 62);
    const bad = validity >= 2 && validity <= 3 && dv.getUint8(o + 63) === 4 && dv.getUint8(o + 64) === 4;
    const days = dv.getUint16(o + 56);
    if (!bad && days) {
      const t = CDS_EPOCH + days * 86_400_000 + dv.getUint32(o + 58);
      if (t < first) first = t;
      if (t > last) last = t;
      rowTimes[lines - 1 - i] = t;
    }
    // North up and west left: the file's line i (from the south) is row lines-1-i, its column j (from the east) is column columns-1-j.
    const row = (lines - 1 - i) * columns + columns - 1;
    if (bad) {
      badLines++;
      for (let j = 0; j < columns; j++) if (counts[j]) flagged++;
      continue;
    }
    for (let j = 0; j < columns; j++) kelvin[row - j] = kelvinOf[counts[j]!]!;
  }
  if (!Number.isFinite(first)) throw new Error('seviri: no line states when it was sensed');
  const cycle = Date.parse(h.cycleStart);
  if (first < cycle - 60_000 || last > Date.parse(h.cycleEnd) + 60_000) throw new Error(`seviri: lines sensed from ${new Date(first).toISOString()} to ${new Date(last).toISOString()}, outside the repeat cycle ${h.cycleStart} to ${h.cycleEnd}`);
  const sx = (h.gridStepKm.column * 1000) / SEVIRI_ALTITUDE_M;
  const sy = (h.gridStepKm.line * 1000) / SEVIRI_ALTITUDE_M;
  const req = h.earth.reqKm * 1000;
  // Where the satellite stood at the start of the scan: view angles are measured from there.
  const sat = seviriSatellitePosition(b, Date.parse(h.cycleStart));
  const nav: GeoNavigation = {
    lon0: h.projectionLongitude,
    h: SEVIRI_ALTITUDE_M + req,
    req,
    rpol: h.earth.rpolKm * 1000,
    sweep: 'y',
    // Column c (from the east, from 1) looks (1856 - c) steps east; line l (from the south) looks (l - 1856) steps north.
    x0: (GRID_CENTRE - h.west) * sx,
    dx: sx,
    y0: (h.north - GRID_CENTRE) * sy,
    dy: -sy,
    width: columns,
    height: lines,
    ...(sat ? { sat } : {}),
  };
  const below = sat ? { lat: Math.atan2(sat.z, Math.hypot(sat.x, sat.y)) / (Math.PI / 180), lon: Math.atan2(sat.y, sat.x) / (Math.PI / 180) } : null;
  return {
    kelvin,
    nav,
    satellite: h.satellite,
    position: h.projectionLongitude === 0 ? 'Meteosat 0°' : `Meteosat ${h.projectionLongitude}° E`,
    band: channel,
    wavelengthUm: 10.8,
    scanStart: new Date(first).toISOString(),
    scanEnd: new Date(last).toISOString(),
    files: [name],
    subsatelliteLon: below ? Math.round(below.lon * 100) / 100 : h.projectionLongitude,
    ...(below ? { subsatelliteLat: Math.round(below.lat * 100) / 100 } : {}),
    km: 3,
    stated: null,
    flagged,
    header: h,
    lines: { badLines, flagged, rowTimes },
  };
}
