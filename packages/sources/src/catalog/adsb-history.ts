/**
 * adsb.lol's daily flight archive, reduced by Tesserae to GNSS interference
 * per H3 cell: how many aircraft flew through each cell that day, and how
 * many of them reported a poor position accuracy there after reporting a
 * good one earlier in the day. Also reduced to the places where several
 * aircraft at cruise height reported a position they could not have flown,
 * the clearest sign of GNSS spoofing in what aircraft broadcast.
 *
 * A day's archive is 3 to 4 GB, so it is read as it arrives and only the
 * reduction is kept, with the size and SHA-256 of every part read, so
 * anyone can fetch the same files and check the result. The method follows
 * GPSJam's published one (one UTC day, H3 resolution 4, its banding), with
 * its choices stated where GPSJam's are unpublished; see INTERFERENCE_RULE.
 *
 * Receive-only data from volunteers' receivers: nothing here contacts an
 * aircraft or anything near one.
 */
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { cellToLatLng, latLngToCell } from 'h3-js';
import { defineSource } from '../framework/define';
import { TarReader } from '../framework/tar';
import { text } from '../formats';

/** Tesserae's rule, versioned so a stored day says which rule made it. */
export const INTERFERENCE_RULE = {
  /** 1: interference per cell. 2: the same, plus spoofing places. */
  version: 2,
  /** H3 resolution 4: cells of about 1,770 km², as GPSJam uses. */
  resolution: 4,
  /** NACp 8 or more: estimated position error under 93 m, what ADS-B mandates require. */
  goodFromNacp: 8,
  /** NACp 6 or less: estimated position error of 185 m (0.1 NM) or more. */
  poorUpToNacp: 6,
  /** Positions from the aircraft's own ADS-B transmissions. */
  positionTypes: ['adsb_icao', 'adsb_icao_nt', 'adsb_other'] as const,
  /**
   * Spoofing, from movement. A stretch: an aircraft at or above minHeightFt
   * whose reported positions, for minSeconds or longer, moved slower than
   * maxSpeed. Barometric altitude does not come from GNSS, so the height is
   * the aircraft's own; no aircraft flies that slowly up there. A place:
   * stretch centres within joinKm of each other, kept when minAircraft or
   * more different aircraft reported it: unrelated aircraft standing at one
   * point is what spoofing to a fixed position looks like (ZHAW and SkAI's
   * method). A jump: consecutive positions more than jumpMinKm apart and at
   * most jumpMaxSeconds apart, implying more than jumpSpeed (Stanford's
   * threshold, about Mach 2).
   */
  spoofing: {
    minHeightFt: 20_000,
    /** Metres per second: about 78 knots. */
    maxSpeed: 40,
    minSeconds: 300,
    /** A longer gap between positions ends a stretch. */
    maxGapSeconds: 120,
    joinKm: 10,
    minAircraft: 2,
    /** Metres per second. */
    jumpSpeed: 650,
    jumpMinKm: 10,
    jumpMaxSeconds: 1800,
  },
} as const;

export interface InterferenceCounts {
  /** Aircraft trace files read. */
  aircraft: number;
  /** Aircraft with at least one accuracy report used. */
  aircraftUsed: number;
  positions: number;
  /** Positions that carry an accuracy report (NACp), about one in four. */
  accuracyReports: number;
  used: number;
  excluded: {
    /** Rebroadcast by ground stations from another data link (adsr_*): their accuracy is not the aircraft's own. */
    relayed: number;
    /** Radar-derived traffic information (tisb_*). */
    radar: number;
    /** Placed by multilateration between receivers. */
    multilateration: number;
    /** Any other position type. */
    other: number;
    /** On the ground, where buildings and other traffic degrade reception. */
    ground: number;
    /** A position not refreshed for 20 seconds. */
    stale: number;
    /** An accuracy report without NACp. */
    noNacp: number;
    /** A report time outside the day. */
    outsideDay: number;
  };
}

/**
 * Military-flagged aircraft, from the same day's traces: which aircraft the
 * archive's database flags as military, and where each flew, at about
 * 120 km. Versioned apart from the interference rule.
 */
export const MILITARY_RULE = {
  version: 2,
  /** H3 resolution 3: cells of about 12,400 km², about 120 km across. */
  resolution: 3,
  /** At most one position a minute is placed: at 900 km/h an aircraft moves 15 km. */
  everySeconds: 60,
  /**
   * A visit ends on the ground, or after this long unheard, so an aircraft is
   * never counted where it was not heard airborne: an aircraft that lands and
   * flies again from the same cell makes two visits. Airborne trace points
   * are at most about 35 s apart in 99 of 100 (the four fixture traces).
   */
  gapSeconds: 600,
  /** Aircraft are counted in each cell per block of six hours of the UTC day. */
  blockHours: 6,
  /** The database's flag bits: 1 military; 4 PIA and 8 LADD, set by owners who asked not to be tracked. */
  militaryFlag: 1,
  privacyFlags: 4 | 8,
} as const;

/** One military-flagged aircraft over the day, known by its transponder address. */
export interface MilitaryAircraft {
  /** The 24-bit ICAO address, six hex digits. */
  hex: string;
  /** As the archive's database gives them; null when it has none. */
  reg: string | null;
  /** ICAO type designator. */
  type: string | null;
  desc: string | null;
  /** [H3 cell, first and last second after 00:00 UTC there], in order of time. */
  visits: [string, number, number][];
}

export interface MilitaryDay {
  rule: typeof MILITARY_RULE;
  counts: {
    /** Traces with an ICAO address and an airborne position in the day. */
    airborne: number;
    /** Traces with no ICAO address (TIS-B and others): never flagged, counted in cells only. */
    anonymous: number;
    /** Airborne aircraft the database flags as military. */
    flagged: number;
    /** Of those, flagged also by their owners as not to be tracked (LADD or PIA): left out. */
    privacy: number;
  };
  /** [H3 cell, aircraft of any kind there in each six-hour block], for cells with any, sorted by cell. */
  cells: [string, number, number, number, number][];
  /** Military-flagged aircraft with an airborne position, by address. */
  aircraft: MilitaryAircraft[];
  /**
   * Set when only the cells whose centre lies within `km` of a place are
   * kept (a replay): cells and visits outside are dropped, so the counts are
   * the whole day's and the aircraft only those heard near the place.
   */
  region?: { lat: number; lon: number; km: number };
}

/** A day reduced, as a replay keeps it: the military aircraft near one place, and where the archive came from. */
export interface MilitaryRegionDay {
  day: string;
  release: string;
  parts: InterferenceDay['parts'];
  military: MilitaryDay;
}

const R_EARTH = 6_371.0088;
function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A day's military aircraft near one place: the cells whose centre lies within `km`, and each flagged aircraft's visits to them. */
export function militaryNear(d: InterferenceDay, place: { lat: number; lon: number; km: number }): MilitaryRegionDay {
  const m = d.military;
  if (!m) throw new Error(`${d.day}: the reduction holds no military aircraft`);
  const near = (cell: string) => {
    const [lat, lon] = cellToLatLng(cell);
    return kmBetween(place, { lat, lon }) <= place.km;
  };
  const cells = m.cells.filter((c) => near(c[0]));
  const keep = new Set(cells.map((c) => c[0]));
  const aircraft = m.aircraft.map((a) => ({ ...a, visits: a.visits.filter((v) => keep.has(v[0])) })).filter((a) => a.visits.length);
  return { day: d.day, release: d.release, parts: d.parts, military: { ...m, cells, aircraft, region: { lat: place.lat, lon: place.lon, km: place.km } } };
}

/** A position several aircraft at cruise height reported while barely moving. Counts only: no aircraft is named. */
export interface SpoofPlace {
  /** The median of its stretches' centres, to 3 decimals. */
  lat: number;
  lon: number;
  /** Different aircraft. */
  aircraft: number;
  stretches: number;
  /** The first stretch's start and the last one's end. */
  from: string;
  to: string;
  /** Barometric altitude, in feet. */
  lowestFt: number;
  highestFt: number;
  /** The slowest and fastest of its stretches' average speeds, in m/s, to 1 decimal. */
  slowest: number;
  fastest: number;
  /** How far the furthest stretch centre lies from the place, in km, to 1 decimal. */
  spreadKm: number;
  /** Aircraft that arrived here, or left, by a move no aircraft can fly. */
  jumpedIn: number;
  jumpedOut: number;
  /** Where each aircraft that jumped in was just before, to 0.1°, sorted. */
  cameFrom: [number, number][];
}

export interface SpoofingDay {
  /** Moves between consecutive positions that no aircraft can fly, and the aircraft that made one or more. */
  jumps: number;
  aircraftJumped: number;
  /** Stretches at cruise height barely moving, and how many of them fell in a place. */
  stretches: number;
  stretchesInPlaces: number;
  /** Most aircraft first. */
  places: SpoofPlace[];
}

export interface InterferenceDay {
  /** YYYY-MM-DD, UTC. */
  day: string;
  /** The archive's release name, e.g. v2026.12.15-planes-readsb-prod-0. */
  release: string;
  parts: { url: string; bytes: number; sha256: string }[];
  rule: typeof INTERFERENCE_RULE;
  counts: InterferenceCounts;
  /** [H3 index, aircraft, affected], sorted by index. Only cells with at least one aircraft. */
  cells: [string, number, number][];
  spoofing: SpoofingDay;
  /** Absent from days reduced before military aircraft were. */
  military?: MilitaryDay;
}

/** One aircraft's trace file, as readsb writes it. */
export interface TraceFile {
  icao: string;
  timestamp: number;
  trace: unknown[][];
  /** From the archive's aircraft database, when it knows the address. */
  r?: string;
  t?: string;
  desc?: string;
  dbFlags?: number;
}

const POSITION_TYPES = new Set<string>(INTERFERENCE_RULE.positionTypes);
const SPOOF = INTERFERENCE_RULE.spoofing;

/** An airborne position from the aircraft's own ADS-B, for the movement checks. */
interface Fix {
  t: number;
  lat: number;
  lon: number;
  /** Barometric altitude in feet, when given. */
  alt: number | null;
}

interface Stretch {
  icao: string;
  lat: number;
  lon: number;
  from: number;
  to: number;
  low: number;
  high: number;
  speed: number;
  cameFrom: [number, number] | null;
  jumpedOut: boolean;
}

const RAD = Math.PI / 180;

/** Great-circle distance in metres, on a sphere of radius 6,371 km. */
function metres(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const la1 = aLat * RAD;
  const la2 = bLat * RAD;
  const s1 = Math.sin((la2 - la1) / 2);
  const s2 = Math.sin((bLon * RAD - aLon * RAD) / 2);
  const h = s1 * s1 + Math.cos(la1) * Math.cos(la2) * s2 * s2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** A move between consecutive positions that no aircraft can fly. */
function isJump(a: Fix, b: Fix): boolean {
  const dt = b.t - a.t;
  if (!(dt > 0 && dt <= SPOOF.jumpMaxSeconds)) return false;
  const d = metres(a.lat, a.lon, b.lat, b.lon);
  return d > SPOOF.jumpMinKm * 1000 && d / dt > SPOOF.jumpSpeed;
}

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const iso = (t: number) => new Date(Math.floor(t) * 1000).toISOString();

/**
 * Reduces one UTC day, an aircraft at a time. An aircraft is counted in a
 * cell if it made at least one usable accuracy report there, and as
 * affected there if it reported poor accuracy in that cell after it had
 * reported good accuracy somewhere earlier the same day. Requiring the
 * good report first leaves out aircraft whose equipment never reports good
 * accuracy, which would otherwise colour every cell they cross.
 */
export class DayReducer {
  readonly counts: InterferenceCounts = {
    aircraft: 0,
    aircraftUsed: 0,
    positions: 0,
    accuracyReports: 0,
    used: 0,
    excluded: { relayed: 0, radar: 0, multilateration: 0, other: 0, ground: 0, stale: 0, noNacp: 0, outsideDay: 0 },
  };
  private readonly cells = new Map<string, [number, number]>();
  private readonly stretches: Stretch[] = [];
  private jumps = 0;
  private aircraftJumped = 0;
  private readonly from: number;
  private readonly to: number;
  private readonly mil: MilitaryDay['counts'] = { airborne: 0, anonymous: 0, flagged: 0, privacy: 0 };
  private readonly presenceCells = new Map<string, [number, number, number, number]>();
  private readonly milAircraft: MilitaryAircraft[] = [];

  constructor(readonly day: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`not a day: ${day}`);
    this.from = Date.parse(`${day}T00:00:00Z`) / 1000;
    this.to = this.from + 86_400;
  }

  add(file: TraceFile): void {
    const c = this.counts;
    const x = c.excluded;
    c.aircraft++;
    let goodSeen = false;
    const here = new Map<string, boolean>();
    for (const p of file.trace) {
      c.positions++;
      const details = p[8];
      if (!details || typeof details !== 'object') continue;
      c.accuracyReports++;
      const nacp = (details as { nac_p?: unknown }).nac_p;
      if (typeof nacp !== 'number') {
        x.noNacp++;
        continue;
      }
      const t = file.timestamp + (p[0] as number);
      if (!(t >= this.from && t < this.to)) {
        x.outsideDay++;
        continue;
      }
      const type = typeof p[9] === 'string' ? p[9] : '';
      if (!POSITION_TYPES.has(type)) {
        if (type.startsWith('adsr')) x.relayed++;
        else if (type.startsWith('tisb')) x.radar++;
        else if (type === 'mlat') x.multilateration++;
        else x.other++;
        continue;
      }
      if (p[3] === 'ground') {
        x.ground++;
        continue;
      }
      if (((p[6] as number) & 1) === 1) {
        x.stale++;
        continue;
      }
      const lat = p[1] as number;
      const lon = p[2] as number;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        x.other++;
        continue;
      }
      c.used++;
      const cell = latLngToCell(lat, lon, INTERFERENCE_RULE.resolution);
      const affected = goodSeen && nacp <= INTERFERENCE_RULE.poorUpToNacp;
      here.set(cell, (here.get(cell) ?? false) || affected);
      if (nacp >= INTERFERENCE_RULE.goodFromNacp) goodSeen = true;
    }
    if (here.size) c.aircraftUsed++;
    for (const [cell, affected] of here) {
      const v = this.cells.get(cell) ?? [0, 0];
      v[0]++;
      if (affected) v[1]++;
      this.cells.set(cell, v);
    }
    this.movement(file);
    this.presence(file);
  }

  /**
   * Where the aircraft flew, at H3 resolution 3: counted in each cell and
   * six-hour block it was airborne in, by any position type (multilateration
   * and radar-derived positions place an aircraft as well as its own), and,
   * when the database flags it as military, kept by address with its visits.
   */
  private presence(file: TraceFile): void {
    const M = MILITARY_RULE;
    const anonymous = file.icao.startsWith('~');
    const flags = anonymous ? 0 : (file.dbFlags ?? 0);
    const military = (flags & M.militaryFlag) !== 0;
    const keep = military && (flags & M.privacyFlags) === 0;
    const block = M.blockHours * 3_600;
    const seen = new Map<string, number>();
    const visits: [string, number, number][] = [];
    let placed = -Infinity;
    // Set by a position on the ground: the next airborne position starts a new visit.
    let landed = false;
    for (const p of file.trace) {
      const t = file.timestamp + (p[0] as number);
      if (!(t >= this.from && t < this.to)) continue;
      if (p[3] === 'ground') {
        landed = true;
        continue;
      }
      if (((p[6] as number) & 1) === 1) continue;
      const lat = p[1];
      const lon = p[2];
      if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      const s = Math.floor(t - this.from);
      const last = visits[visits.length - 1];
      // Still flying the same stretch: heard since the visit's last second without landing or a long silence.
      const going = !!last && !landed && s - last[2] <= M.gapSeconds;
      // A position within a minute of the last placed is not placed, but stretches the visit; one out of order never shortens it.
      if (t - placed < M.everySeconds && (going || !last || s <= last[2])) {
        if (going && s > last[2]) last[2] = s;
        continue;
      }
      placed = t;
      landed = false;
      const cell = latLngToCell(lat, lon, M.resolution);
      const b = Math.min(3, Math.floor(s / block));
      seen.set(cell, (seen.get(cell) ?? 0) | (1 << b));
      if (going && last[0] === cell) last[2] = Math.max(last[2], s);
      else visits.push([cell, s, s]);
    }
    if (!seen.size) return;
    for (const [cell, bits] of seen) {
      const v = this.presenceCells.get(cell) ?? [0, 0, 0, 0];
      for (let b = 0; b < 4; b++) if (bits & (1 << b)) v[b]!++;
      this.presenceCells.set(cell, v);
    }
    const c = this.mil;
    if (anonymous) {
      c.anonymous++;
      return;
    }
    c.airborne++;
    if (!military) return;
    c.flagged++;
    if (!keep) {
      c.privacy++;
      return;
    }
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    this.milAircraft.push({ hex: file.icao, reg: text(file.r), type: text(file.t), desc: text(file.desc), visits });
  }

  /**
   * The movement checks, on every airborne ADS-B position in the day, with
   * or without an accuracy report: jumps no aircraft can fly, and stretches
   * at cruise height where the reported position barely moved.
   */
  private movement(file: TraceFile): void {
    const fixes: Fix[] = [];
    for (const p of file.trace) {
      const t = file.timestamp + (p[0] as number);
      if (!(t >= this.from && t < this.to)) continue;
      const type = typeof p[9] === 'string' ? p[9] : '';
      if (!POSITION_TYPES.has(type) || p[3] === 'ground' || ((p[6] as number) & 1) === 1) continue;
      const lat = p[1];
      const lon = p[2];
      if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      fixes.push({ t, lat, lon, alt: typeof p[3] === 'number' && Number.isFinite(p[3]) ? p[3] : null });
    }
    let jumped = false;
    // Path length from the first fix, so a window's path is a difference.
    const cum = new Float64Array(fixes.length);
    for (let i = 1; i < fixes.length; i++) {
      const a = fixes[i - 1]!;
      const b = fixes[i]!;
      cum[i] = cum[i - 1]! + metres(a.lat, a.lon, b.lat, b.lon);
      if (isJump(a, b)) {
        this.jumps++;
        jumped = true;
      }
    }
    if (jumped) this.aircraftJumped++;
    const high = (f: Fix) => f.alt !== null && f.alt >= SPOOF.minHeightFt;
    let i = 0;
    while (i < fixes.length) {
      if (!high(fixes[i]!)) {
        i++;
        continue;
      }
      // A run of high fixes with no long gap: i to k.
      let k = i;
      while (k + 1 < fixes.length && high(fixes[k + 1]!) && fixes[k + 1]!.t - fixes[k]!.t <= SPOOF.maxGapSeconds) k++;
      // Every window from a fix to the first fix minSeconds later; slow ones are merged into stretches.
      const slow: [number, number][] = [];
      let e = i;
      for (let s = i; s <= k; s++) {
        if (e < s) e = s;
        while (e <= k && fixes[e]!.t - fixes[s]!.t < SPOOF.minSeconds) e++;
        if (e > k) break;
        if ((cum[e]! - cum[s]!) / (fixes[e]!.t - fixes[s]!.t) < SPOOF.maxSpeed) {
          const last = slow[slow.length - 1];
          if (last && s <= last[1]) last[1] = Math.max(last[1], e);
          else slow.push([s, e]);
        }
      }
      for (const [a, b] of slow) {
        const seg = fixes.slice(a, b + 1);
        let low = Infinity;
        let top = -Infinity;
        for (const f of seg) {
          low = Math.min(low, f.alt!);
          top = Math.max(top, f.alt!);
        }
        const before = a > 0 && isJump(fixes[a - 1]!, fixes[a]!) ? fixes[a - 1]! : null;
        this.stretches.push({
          icao: file.icao,
          lat: median(seg.map((f) => f.lat)),
          lon: median(seg.map((f) => f.lon)),
          from: fixes[a]!.t,
          to: fixes[b]!.t,
          low,
          high: top,
          speed: (cum[b]! - cum[a]!) / (fixes[b]!.t - fixes[a]!.t),
          cameFrom: before ? [before.lat, before.lon] : null,
          jumpedOut: b + 1 < fixes.length && isJump(fixes[b]!, fixes[b + 1]!),
        });
      }
      i = k + 1;
    }
  }

  /** Stretch centres joined when within joinKm of each other; a place where enough different aircraft stood. */
  private places(): SpoofingDay {
    const st = this.stretches;
    const parent = st.map((_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]!]!;
        x = parent[x]!;
      }
      return x;
    };
    for (let a = 0; a < st.length; a++) {
      for (let b = a + 1; b < st.length; b++) {
        if (metres(st[a]!.lat, st[a]!.lon, st[b]!.lat, st[b]!.lon) <= SPOOF.joinKm * 1000) {
          const ra = find(a);
          const rb = find(b);
          if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
        }
      }
    }
    const groups = new Map<number, Stretch[]>();
    st.forEach((s, i) => {
      const g = groups.get(find(i)) ?? [];
      g.push(s);
      groups.set(find(i), g);
    });
    const places: SpoofPlace[] = [];
    let inPlaces = 0;
    for (const members of groups.values()) {
      const aircraft = new Set(members.map((s) => s.icao));
      if (aircraft.size < SPOOF.minAircraft) continue;
      inPlaces += members.length;
      const lat = median(members.map((s) => s.lat));
      const lon = median(members.map((s) => s.lon));
      const came = new Map<string, [number, number]>();
      for (const s of [...members].sort((x, y) => x.from - y.from)) if (s.cameFrom && !came.has(s.icao)) came.set(s.icao, s.cameFrom);
      places.push({
        lat: round(lat, 3),
        lon: round(lon, 3),
        aircraft: aircraft.size,
        stretches: members.length,
        from: iso(Math.min(...members.map((s) => s.from))),
        to: iso(Math.max(...members.map((s) => s.to))),
        lowestFt: Math.min(...members.map((s) => s.low)),
        highestFt: Math.max(...members.map((s) => s.high)),
        slowest: round(Math.min(...members.map((s) => s.speed)), 1),
        fastest: round(Math.max(...members.map((s) => s.speed)), 1),
        spreadKm: round(Math.max(...members.map((s) => metres(s.lat, s.lon, lat, lon))) / 1000, 1),
        jumpedIn: new Set(members.filter((s) => s.cameFrom).map((s) => s.icao)).size,
        jumpedOut: new Set(members.filter((s) => s.jumpedOut).map((s) => s.icao)).size,
        cameFrom: [...came.values()].map(([a, b]) => [round(a, 1), round(b, 1)] as [number, number]).sort((x, y) => x[0] - y[0] || x[1] - y[1]),
      });
    }
    places.sort((a, b) => b.aircraft - a.aircraft || b.stretches - a.stretches || a.from.localeCompare(b.from) || a.lat - b.lat || a.lon - b.lon);
    return { jumps: this.jumps, aircraftJumped: this.aircraftJumped, stretches: st.length, stretchesInPlaces: inPlaces, places };
  }

  result(release: string, parts: InterferenceDay['parts']): InterferenceDay {
    return {
      day: this.day,
      release,
      parts,
      rule: INTERFERENCE_RULE,
      counts: this.counts,
      cells: [...this.cells].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([cell, [n, bad]]) => [cell, n, bad]),
      spoofing: this.places(),
      military: {
        rule: MILITARY_RULE,
        counts: this.mil,
        cells: [...this.presenceCells].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([cell, v]) => [cell, ...v]),
        aircraft: [...this.milAircraft].sort((a, b) => (a.hex < b.hex ? -1 : a.hex > b.hex ? 1 : 0)),
      },
    };
  }
}

/** A day's military reduction must add up: every aircraft kept is flagged, in cells that hold it, in order of time. */
export function checkMilitary(m: MilitaryDay): void {
  if (m.rule?.version !== MILITARY_RULE.version) throw new Error(`military aircraft made by rule ${String(m.rule?.version)}, this reader is rule ${MILITARY_RULE.version}`);
  const c = m.counts;
  // A replay keeps the aircraft near one place only: fewer than the day's.
  const kept = m.region ? m.aircraft.length <= c.flagged - c.privacy : m.aircraft.length === c.flagged - c.privacy;
  if (!(c.privacy <= c.flagged && c.flagged <= c.airborne) || !kept) throw new Error('the military aircraft do not add up');
  const cells = new Set<string>();
  for (const row of m.cells) {
    if (row.length !== 5 || typeof row[0] !== 'string' || !row.slice(1).every((v) => Number.isInteger(v) && (v as number) >= 0)) throw new Error(`a cell does not add up: ${JSON.stringify(row)}`);
    cells.add(row[0]);
  }
  for (const a of m.aircraft) {
    if (!/^[0-9a-f]{6}$/.test(a.hex) || !a.visits.length) throw new Error(`not an aircraft: ${JSON.stringify(a).slice(0, 80)}`);
    let t = 0;
    for (const [cell, from, to] of a.visits) {
      if (!cells.has(cell) || !(from >= t && from <= to && to < 86_400)) throw new Error(`${a.hex}: a visit does not add up: ${JSON.stringify([cell, from, to])} after ${t}`);
      t = from;
    }
  }
}

/** A trace file's bytes: gzip despite the .json name, though plain JSON is read too. */
export function readTrace(bytes: Uint8Array): TraceFile {
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  const j = JSON.parse(text(raw)) as Partial<TraceFile>;
  if (typeof j.icao !== 'string' || typeof j.timestamp !== 'number' || !Array.isArray(j.trace)) throw new Error('not a readsb trace file');
  return j as TraceFile;
}

const TRACE = /(^|\/)traces\/[0-9a-f]{2}\/trace_full_~?[0-9a-f]{6}\.json$/;

/** The archive's repositories are per year. */
const listOf = (year: number) => `https://raw.githubusercontent.com/adsblol/globe_history_${year}/main/PREFERRED_RELEASES.txt`;

/**
 * The newest day in the archive's own list of preferred releases (it picks
 * prod or staging for each day), with its parts in order; or the given day.
 */
export function newestDay(list: string, only?: string): { day: string; release: string; parts: string[] } | null {
  let best: { day: string; release: string; parts: string[] } | null = null;
  for (const line of list.split(/\r?\n/)) {
    const parts = line.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) continue;
    const m = /^https:\/\/github\.com\/adsblol\/globe_history_\d{4}\/releases\/download\/(v(\d{4})\.(\d{2})\.(\d{2})-planes-readsb-[a-z]+-\d+)\//.exec(parts[0]!);
    if (!m) continue;
    // A day held only as a multilateration-only release has no ADS-B accuracy to read.
    if (/mlatonly/.test(m[1]!)) continue;
    if (!parts.every((p) => p.startsWith(`https://github.com/adsblol/globe_history_${m[2]}/releases/download/${m[1]}/`))) continue;
    const day = `${m[2]}-${m[3]}-${m[4]}`;
    if (only !== undefined && day !== only) continue;
    if (!best || day > best.day) best = { day, release: m[1]!, parts };
  }
  return best;
}

export const adsbHistory = defineSource<InterferenceDay>({
  manifest: {
    id: 'adsb-history',
    name: 'Aircraft navigation accuracy',
    provider: 'adsb.lol daily archive (globe_history), reduced by Tesserae',
    homepage: 'https://github.com/adsblol/globe_history_2026',
    description:
      'A whole UTC day of aircraft positions from adsb.lol’s volunteer receivers, reduced by Tesserae to H3 cells: how many aircraft flew through each, and how many reported poor position accuracy there after good accuracy earlier that day. Poor accuracy in many aircraft at once is the usual sign of GNSS jamming, but not proof of it. The same reading keeps the aircraft adsb.lol’s database flags as military, by address, with the cells each crossed.',
    domains: ['geo', 'space'],
    evidenceKind: 'signals',
    milestone: 'M5',
    status: 'live',
    hosts: ['raw.githubusercontent.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 3 * 86_400 },
    licence: {
      name: 'ODbL 1.0 (adsb.lol’s archive; Tesserae’s reduction is shared under the same licence)',
      url: 'https://opendatacommons.org/licenses/odbl/1-0/',
      attribution: 'Contains data from adsb.lol’s globe_history archive, made available under the Open Database License (ODbL 1.0).',
      redistribution: 'bundled',
    },
    storageClass: 'derived',
    dataTimeIsDay: true,
    defaults: {
      order: 'Cells by H3 index.',
      pagination: 'One release per UTC day, split into parts that make one tar archive. The archive lists its preferred release for each day.',
    },
    traps: [
      'A day is 3 to 4 GB (15 December 2026: two parts, 3.42 GB, 64,426 aircraft). It is read as it arrives and only the reduction is kept, so it is captured on request, not on a schedule.',
      'Trace files are gzip despite their .json names.',
      'Accuracy (NACp) is carried by about one position in four, inside a details object; positions between carry none.',
      'Positions rebroadcast by ground stations (ADS-R) and radar-derived traffic (TIS-B) carry accuracy values that are not the aircraft’s own, and positions on the ground are degraded by buildings and traffic; all are left out.',
      'Some fleets routinely report NACp 7: on 15 December 2026, counting NACp 7 as poor coloured 306 extra cells over Japan, almost all from Japanese-registered aircraft. Poor is therefore NACp 6 or less.',
      'An aircraft that never reports good accuracy would colour every cell it crosses: it counts as affected only after a good report the same day.',
      'Coverage is adsb.lol’s volunteer receivers: cells far from receivers, over oceans and in much of Africa and Asia, see few aircraft or none.',
      'Some days are held only as a multilateration-only release, with no ADS-B accuracy at all: those are skipped.',
      'The military flag (dbFlags bit 1) is the database’s, set from its own lists of addresses and registrations: a flag, not a verdict. Aircraft whose owners joined the FAA’s LADD or PIA programmes (bits 8 and 4) are left out even when flagged. Traffic known only by a non-ICAO address (the archive’s ~ prefix, as radar-derived traffic often is) cannot be flagged at all.',
      'Military aircraft are kept by any kind of position, multilateration included, since many carry no ADS-B accuracy at all; a count is still a floor, as many fly with their transponders silent or unheard.',
    ],
  },
  endpoints: [
    {
      name: 'day',
      description: 'The newest day in the archive, reduced to aircraft and affected aircraft per H3 cell.',
      url: listOf(2026),
      format: 'json',
      sample: 'day.json',
      captureOnly: true,
      mayBeEmpty: false,
      newestWithinSeconds: 4 * 86_400,
      // The days a base rate of military aircraft reads (the 7 before), the day judged, and a margin.
      byDay: { keepDays: 15, size: (r) => (r as InterferenceDay).counts.aircraft },
      async assemble(ctx) {
        const lists: string[] = [];
        if (ctx.pastDay !== undefined) {
          lists.push(await ctx.fetchText(listOf(Number(ctx.pastDay.slice(0, 4)))));
        } else {
          const year = ctx.now.getUTCFullYear();
          for (const y of ctx.now.getUTCMonth() === 0 ? [year, year - 1] : [year]) {
            try {
              lists.push(await ctx.fetchText(listOf(y)));
            } catch (err) {
              if (y === year && ctx.now.getUTCMonth() !== 0) throw err;
            }
          }
        }
        const pick = newestDay(lists.join('\n'), ctx.pastDay);
        if (!pick) throw new Error(ctx.pastDay ? `The archive’s list of preferred releases names no release with ADS-B data for ${ctx.pastDay}` : 'The archive’s list of preferred releases names no day with ADS-B data');
        const reducer = new DayReducer(pick.day);
        let failed: Error | null = null;
        const tar = new TarReader(
          (e) => TRACE.test(e.name),
          (_e, body) => {
            try {
              reducer.add(readTrace(body));
            } catch (err) {
              failed ??= err as Error;
            }
          },
        );
        const parts: InterferenceDay['parts'] = [];
        for (const url of pick.parts) {
          const s = await ctx.streamBytes(url);
          const hash = createHash('sha256');
          let bytes = 0;
          for await (const chunk of s.body) {
            hash.update(chunk);
            bytes += chunk.length;
            tar.push(chunk);
          }
          if (s.bytes !== null && s.bytes !== bytes) throw new Error(`${url} stopped at ${bytes} of ${s.bytes} bytes`);
          parts.push({ url, bytes, sha256: hash.digest('hex') });
        }
        tar.finish();
        if (failed) throw new Error(`A trace file could not be read: ${(failed as Error).message}`);
        const day = reducer.result(pick.release, parts);
        const total = parts.reduce((n, p) => n + p.bytes, 0);
        return {
          body: new TextEncoder().encode(JSON.stringify(day)),
          contentType: 'application/json',
          url: pick.parts[0]!.replace(/[^/]+$/, ''),
          notes: `Computed by Tesserae (rule ${INTERFERENCE_RULE.version}, military aircraft rule ${MILITARY_RULE.version}) from ${pick.release}: ${parts.length} parts, ${(total / 1e9).toFixed(2)} GB, ${day.counts.aircraft.toLocaleString('en-GB')} aircraft, ${day.military!.aircraft.length.toLocaleString('en-GB')} flagged as military and kept by address. The archive itself is not stored; its parts' SHA-256 are in the file.${ctx.pastDay ? ' Read on a later date, for history.' : ''}`,
        };
      },
    },
  ],
  parse(_endpoint, body) {
    const d = JSON.parse(text(body)) as InterferenceDay;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day ?? '')) throw new Error('no day in the reduction');
    if (d.rule?.version !== INTERFERENCE_RULE.version) throw new Error(`made by rule ${String(d.rule?.version)}, this reader is rule ${INTERFERENCE_RULE.version}`);
    if (!Array.isArray(d.cells) || !Array.isArray(d.parts) || !d.parts.length) throw new Error('not a reduction of the archive');
    for (const c of d.cells) {
      if (!Array.isArray(c) || typeof c[0] !== 'string' || !Number.isInteger(c[1]) || !Number.isInteger(c[2]) || c[1] < 1 || c[2] < 0 || c[2] > c[1]) {
        throw new Error(`a cell does not add up: ${JSON.stringify(c)}`);
      }
    }
    // A day that reduces to a few hundred cells is a broken or partial archive, not a quiet day.
    if (d.cells.length < 5_000) throw new Error(`only ${d.cells.length} cells: the archive looks partial`);
    const sp = d.spoofing;
    if (!sp || !Array.isArray(sp.places) || !Number.isInteger(sp.stretches) || !Number.isInteger(sp.jumps)) throw new Error('no spoofing reduction');
    for (const p of sp.places) {
      const fine = Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
      if (!fine || !(p.aircraft >= d.rule.spoofing.minAircraft) || p.stretches < p.aircraft || p.jumpedIn > p.aircraft || p.cameFrom.length !== p.jumpedIn || !(p.from <= p.to)) {
        throw new Error(`a spoofing place does not add up: ${JSON.stringify(p).slice(0, 120)}`);
      }
    }
    if (sp.stretchesInPlaces > sp.stretches) throw new Error('more stretches in places than stretches');
    if (d.military) checkMilitary(d.military);
    const t = `${d.day}T00:00:00.000Z`;
    return { records: [d], rejected: [], dataTime: t, newest: t };
  },
});
