/**
 * The GNSS spoofing layer: places where two or more aircraft at cruise
 * height reported barely moving over one UTC day, which no aircraft can
 * fly. Counts per place only, as the archive's reduction keeps them: no
 * aircraft is named and no track is kept.
 */
import type { ApiMapPoint } from '@tesserae/core';
import type { InterferenceDay, SpoofPlace } from '@tesserae/sources';
import type { BuiltLayer } from './map-built';
import { basisOf, type IntelReader } from './reader';
import { date, plural } from './text';

type Built = BuiltLayer;

const n = (v: number) => v.toLocaleString('en-GB');
const deg = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;
const hm = (iso: string) => iso.slice(11, 16);
/** Under 1 m/s to a decimal, so a crawl is not shown as standing still. */
const speed = (v: number) => (v > 0 && v < 1 ? v.toFixed(1) : `${Math.round(v)}`);

const empty = (bases: Built['bases'], summary: string, notes: string[] = [], state: Built['state'] = 'empty'): Built => ({
  id: 'spoofing',
  state,
  bases,
  summary,
  points: [],
  countries: [],
  steps: null,
  notes,
});

/** Where the aircraft that jumped here were reported just before, by country: "Over water 3, Saudi Arabia 2". */
function cameFrom(p: SpoofPlace, countryAt: (lat: number, lon: number) => string | null): string {
  const by = new Map<string, number>();
  for (const [lat, lon] of p.cameFrom) {
    const c = countryAt(lat, lon) ?? 'over water';
    by.set(c, (by.get(c) ?? 0) + 1);
  }
  return [...by]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([c, k]) => `${c} ${k}`)
    .join(', ')
    .replace(/^./, (ch) => ch.toUpperCase());
}

export function spoofing(r: IntelReader, countryAt: (lat: number, lon: number) => string | null): Built {
  const src = r.source('adsb-history');
  const st = r.endpoint<InterferenceDay>('adsb-history', 'day');
  if (!src || !st?.records[0]) {
    return empty(
      [],
      'No aircraft position data is held.',
      ['Collect a day with “pnpm capture adsb-history”. It reads one day of adsb.lol’s open archive, about 3.4 GB, in a few minutes, and keeps only counts.'],
      'not-held',
    );
  }
  const bases = [basisOf(src, { dataTime: st.dataTime, obtainedAt: st.obtainedAt, stale: st.stale })];
  const d = st.records[0];
  const sp = d.spoofing;
  const rule = d.rule.spoofing;
  const dayText = date(`${d.day}T00:00:00Z`);
  const most = Math.max(2, ...sp.places.map((p) => p.aircraft));
  const points: ApiMapPoint[] = sp.places.map((p) => {
    const country = countryAt(p.lat, p.lon);
    const where = country ? `in ${country}` : 'over water';
    const height = p.lowestFt === p.highestFt ? `${n(p.lowestFt)} ft` : `${n(p.lowestFt)} to ${n(p.highestFt)} ft`;
    const moved = p.slowest === p.fastest ? `${speed(p.slowest)} m/s` : `${speed(p.slowest)} to ${speed(p.fastest)} m/s`;
    const when = p.from === p.to ? `${hm(p.from)} UTC` : `${hm(p.from)} to ${hm(p.to)} UTC`;
    const facts = [
      { label: 'Aircraft', value: p.stretches > p.aircraft ? `${n(p.aircraft)} different aircraft, in ${n(p.stretches)} stretches` : `${n(p.aircraft)} different aircraft` },
      { label: 'Height', value: `${height}, barometric: not from GNSS` },
      { label: 'Movement', value: `${moved}, averaged over each stretch of ${rule.minSeconds / 60} minutes or more` },
      { label: 'When', value: `${when}, ${dayText}` },
      {
        label: 'Jumped here',
        value: p.jumpedIn
          ? `${n(p.jumpedIn)} of ${n(p.aircraft)}, moving more than ${rule.jumpSpeed} m/s between two positions${p.jumpedOut ? `; ${n(p.jumpedOut)} left the same way` : ''}`
          : `None seen${p.jumpedOut ? `; ${n(p.jumpedOut)} left by a jump` : ''}`,
      },
    ];
    if (p.cameFrom.length) facts.push({ label: 'Before the jump', value: `${cameFrom(p, countryAt)}: where each was reported just before, to 0.1°` });
    facts.push(
      { label: 'Spread', value: p.spreadKm ? `All within ${p.spreadKm} km of this point` : 'All within 50 m of this point' },
      { label: 'Place', value: `${deg(p.lat, 'N', 'S')}, ${deg(p.lon, 'E', 'W')}, ${where}` },
    );
    return {
      id: `spoof-${p.lat}-${p.lon}`,
      lat: p.lat,
      lon: p.lon,
      label: `${plural(p.aircraft, 'aircraft', 'aircraft')} at cruise height reported barely moving here`,
      detail: `${when}, at ${height}${p.jumpedIn ? ` · ${n(p.jumpedIn)} jumped here faster than any aircraft can fly` : ''}`,
      time: p.from,
      // Two aircraft is the least drawn.
      size: most > 2 ? (p.aircraft - 2) / (most - 2) : 0,
      placed: 'point',
      severity: null,
      open: null,
      members: [],
      facts,
    };
  });
  const notes = [
    `No aircraft flies slower than ${rule.maxSpeed} m/s at ${n(rule.minHeightFt)} ft or above: positions like these were not flown. GNSS spoofing is the likeliest cause; it moves where an aircraft thinks it is, not its barometric altitude or the receivers that hear it.`,
    `Only the clearest kind is found. Spoofing that moves aircraft along a plausible path, reaches only aircraft below ${n(rule.minHeightFt)} ft, or reaches one aircraft alone is missed, and so is anywhere adsb.lol’s receivers hear no aircraft.`,
    `${plural(sp.stretches, 'stretch', 'stretches')} at cruise height barely moving were found; ${n(sp.stretchesInPlaces)} fell in these places. The rest came from one aircraft each and are not drawn: a balloon or one faulty transponder can do that alone.`,
    `${plural(sp.aircraftJumped, 'aircraft', 'aircraft')} made ${plural(sp.jumps, 'move')} between two positions faster than ${rule.jumpSpeed} m/s. Spoofing causes many; receivers decoding a degraded position wrongly cause others. They are counted, and shown only where they lead here.`,
    `Computed by Tesserae from adsb.lol’s archive release ${d.release} with rule ${d.rule.version}. No aircraft is named and no track is kept: only counts per place.`,
  ];
  if (!points.length) return empty(bases, `${dayText}, UTC day: no place where two or more aircraft at cruise height reported barely moving.`, notes);
  const top = sp.places[0]!;
  const topWhere = countryAt(top.lat, top.lon);
  const largest = sp.places.filter((p) => p.aircraft === top.aircraft).length;
  return {
    id: 'spoofing',
    state: 'shown',
    bases,
    summary: `${dayText}, UTC day: ${plural(points.length, 'place')} where two or more aircraft at cruise height reported barely moving, a sign of GNSS spoofing. ${largest > 1 ? `The largest: ${plural(largest, 'place')} of ${top.aircraft} aircraft each.` : `The largest: ${top.aircraft} aircraft, ${topWhere ? `in ${topWhere}` : 'over water'}.`}`,
    points,
    countries: [],
    steps: null,
    notes,
  };
}
