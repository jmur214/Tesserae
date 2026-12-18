/**
 * Cloud at a finding's place: each pass of the thermal satellites in the
 * day before a fire finding's first hotspots, whether it saw hotspots
 * there, and what a geostationary infrared scan shows stood over the place
 * at that time. Where cold cloud stood over it, a pass that saw nothing is
 * not evidence that nothing burned.
 *
 * Words only: the server reads the stored pictures and the passes, and
 * this says what they show, with the limits stated.
 */
import type { ApiCloudPass, ApiCloudReading, PlaceReading } from '@tesserae/core';

/** Hotspots this close to the place count as seen there: the fire rule's own distance. */
export const CLOUD_WITHIN_KM = 3;
/** How far before the first hotspots passes are examined. */
export const CLOUD_HOURS_BEFORE = 24;
/** Context around a reading: the coldest and warmest pixel within this distance. */
export const CLOUD_AROUND_KM = 25;

const celsius = (k: number) => {
  const c = Math.round(k - 273.15);
  return `${c < 0 ? '−' : ''}${Math.abs(c)} °C`;
};

const hm = (iso: string) => iso.slice(11, 16);

/** What a reading says, in words. */
export function sayReading(r: Pick<PlaceReading, 'overK' | 'kind'>): string {
  if (r.overK === null || r.kind === 'no-data') return 'The scan holds no reading at the place.';
  const t = celsius(r.overK);
  switch (r.kind) {
    case 'very-cold':
      return `Cloud tops at ${t} stood over the place: thick high cloud, or the top of a dense, high plume. A thermal satellite sees no fire through that.`;
    case 'cold':
      return `Cloud at ${t} stood over the place. Thick cloud hides a fire from a thermal satellite; thin cloud may not.`;
    case 'cool':
      return `${t} over the place: cloud is likely, or the ground was this cold. This channel alone cannot tell which.`;
    default:
      return `${t} over the place: no cold cloud. Clear sky, or low or thin cloud: this channel cannot tell which.`;
  }
}

/** Is this cloud cold enough to say it hid the place? */
export const hidden = (r: ApiCloudReading | null) => r !== null && (r.kind === 'very-cold' || r.kind === 'cold');

export interface Detection {
  /** FIRMS's acquisition time: when the pixel was scanned, to the minute. */
  time: string;
  lat: number;
  lon: number;
  satellite: string;
}

const MINUTE = 60_000;

/** The detections a pass made: same satellite, acquired within its granule. FIRMS gives the time to the minute, cut, so a granule's start is cut too. */
export function detectionsIn<D extends Detection>(pass: { from: string; to: string }, satellite: string, ds: readonly D[]): D[] {
  const from = Math.floor(Date.parse(pass.from) / MINUTE) * MINUTE;
  const to = Date.parse(pass.to);
  return ds.filter((d) => d.satellite === satellite && Date.parse(d.time) >= from && Date.parse(d.time) <= to);
}

const distance = (km: number) => (km < 10 ? km.toFixed(1) : String(Math.round(km)));

/** The hotspots a pass saw farther out than withinKm, in words: "one 5.6 km away at 08:50 UTC". */
const fartherOut = (f: NonNullable<ApiCloudPass['farther']>) =>
  f.count === 1 ? `one ${distance(f.nearestKm)} km away at ${hm(f.time)} UTC` : `${f.count} within ${CLOUD_AROUND_KM} km, the nearest ${distance(f.nearestKm)} km away at ${hm(f.time)} UTC`;

/** What one pass says, in words. */
export function sayPass(p: Pick<ApiCloudPass, 'satellite' | 'from' | 'to' | 'saw' | 'hotspots' | 'finding' | 'farther' | 'reading'>, withinKm = CLOUD_WITHIN_KM): string {
  const when = `${p.satellite} passed from ${hm(p.from)} to ${hm(p.to)} UTC`;
  if (p.finding) return `${when} and saw the finding’s first hotspots: ${p.hotspots} within ${withinKm} km.`;
  if (p.saw === 'hotspots') return `${when} and saw ${p.hotspots} ${p.hotspots === 1 ? 'hotspot' : 'hotspots'} within ${withinKm} km.`;
  if (p.saw === 'between') return `${when}. Hotspots were seen here before and after it that day; whether this pass saw them is not kept.`;
  const base = `${when} and saw no hotspot within ${withinKm} km${p.farther ? `, but ${fartherOut(p.farther)}` : ''}.`;
  if (!p.reading) return `${base} No geostationary scan of that time is held, so whether cloud hid the place is not known.`;
  if (hidden(p.reading)) return `${base} Cold cloud stood over the place, so that is not evidence that nothing burned.`;
  if (p.reading.kind === 'cool') return `${base} Cloud may have stood over the place; the scan cannot settle it.`;
  return `${base} The scan shows no cold cloud over the place; low cloud or thick smoke cannot be ruled out.`;
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** 'a', 'a and b', 'a, b and c'. */
const list = (xs: readonly string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** A reading in two or three words, for the summary. */
const briefly = (r: ApiCloudReading | null) => (!r || r.kind === 'no-data' ? 'no scan held' : hidden(r) ? 'cold cloud' : r.kind === 'cool' ? 'possibly cloud' : 'no cold cloud');

/** One line for the finding's panel: the passes before the first hotspots, and what stood over the place at each that saw nothing. */
export function summarise(passes: readonly ApiCloudPass[], hoursBefore = CLOUD_HOURS_BEFORE): string {
  const before = passes.filter((p) => !p.finding);
  const sat = [...new Set(passes.map((p) => p.satellite))].join(' and ') || 'No thermal satellite';
  if (!before.length) return `${sat} made no other pass over the place in the ${hoursBefore} hours before the first hotspots.`;
  const none = before.filter((p) => p.saw === 'none');
  const head = `${sat} passed over the place ${times(before.length)} in the ${hoursBefore} hours before the first hotspots`;
  if (!none.length) return `${head}, and saw hotspots within ${CLOUD_WITHIN_KM} km each time.`;
  const farther = none.flatMap((p) => (p.farther ? [fartherOut(p.farther)] : []));
  const saw = `${none.length === before.length ? 'and saw none there' : `and saw none there ${times(none.length)}`}${farther.length ? `, but ${list(farther)}` : ''}`;
  const kinds = [...new Set(none.map((p) => briefly(p.reading)))];
  if (kinds.length === 1 && none.length > 1) return `${head} ${saw}. Over the place then: ${kinds[0]} each time.`;
  const each = kinds.map((k) => `${k} at ${list(none.filter((p) => briefly(p.reading) === k).map((p) => hm(p.from)))} UTC`);
  return `${head} ${saw}. Over the place then: ${each.join('; ')}.`;
}

