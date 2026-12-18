/**
 * What the ship sources share: how a ship is identified, which ships are
 * kept by identity, and AIS's codes in words.
 *
 * A ship is identified by its IMO number, seven digits with a check digit,
 * which IMO gives a hull for life. Its name, call sign and MMSI (the radio
 * identity) are what it broadcasts, and can change: they are shown as
 * broadcast, never used to identify. The IMO number is broadcast too, by the
 * ship itself: a ship can send a false one, and in January 2026 the tanker
 * that called itself Tavian did. A number with no valid check digit is no
 * identity at all.
 *
 * Only merchant and state ships are kept by identity. Fishing vessels,
 * pleasure craft and sailing vessels are often owned by private people, so
 * they are counted and never kept by identity, even when they broadcast an
 * IMO number; the Danish data's terms also forbid combining it to identify
 * people. Small craft with class B transponders are counted only.
 */
import { isValidImo } from '@tesserae/core';

export const SHIP_RULE = {
  /** 1: kept by a valid IMO number, except fishing, pleasure and sailing; stops at sea. */
  version: 1,
  /**
   * A stop: positions at under maxKnots for minSeconds or more, with no gap
   * between them longer than maxGapSeconds. Anchored, waiting, drifting or
   * broken down: AIS does not say which, though a ship may.
   */
  stop: { maxKnots: 1, minSeconds: 7_200, maxGapSeconds: 1_800 },
  /** Shorter stops are kept too, as where ships stop: the base rate a stop is judged against. */
  stopKeptFromSeconds: 1_800,
  /**
   * A place where ships report being moored is a quay: a stop within about
   * a kilometre of one (0.02° cells and their neighbours) is in port.
   */
  mooredCellDeg: 0.02,
  /** Where a ship is placed in a day: H3 cells of resolution 4, about 45 km across. */
  resolution: 4,
  /** A kept ship's track keeps its first position in each span of this many seconds (each hour), and its last. */
  trackEverySeconds: 3600,
} as const;

/** The groups AIS ship types fall into, in words a reader knows. */
export type ShipGroup =
  | 'cargo'
  | 'tanker'
  | 'passenger'
  | 'fishing'
  | 'pleasure'
  | 'sailing'
  | 'tug'
  | 'dredging'
  | 'military'
  | 'law-enforcement'
  | 'search-and-rescue'
  | 'pilot'
  | 'high-speed'
  | 'service'
  | 'other'
  | 'unknown';

export const SHIP_GROUP_LABEL: Record<ShipGroup, string> = {
  cargo: 'Cargo ship',
  tanker: 'Tanker',
  passenger: 'Passenger ship',
  fishing: 'Fishing vessel',
  pleasure: 'Pleasure craft',
  sailing: 'Sailing vessel',
  tug: 'Tug or towing',
  dredging: 'Dredging or underwater work',
  military: 'Military',
  'law-enforcement': 'Law enforcement',
  'search-and-rescue': 'Search and rescue',
  pilot: 'Pilot vessel',
  'high-speed': 'High-speed craft',
  service: 'Port or service vessel',
  other: 'Other type',
  unknown: 'Type not given',
};

/** Never kept by identity: often owned by private people. */
export const NOT_KEPT_GROUPS: ReadonlySet<ShipGroup> = new Set<ShipGroup>(['fishing', 'pleasure', 'sailing']);

/** The ships whose stops at sea the rule examines: those that do not stop at sea by trade. */
export const TRADE_GROUPS: ReadonlySet<ShipGroup> = new Set<ShipGroup>(['cargo', 'tanker', 'passenger']);

/** AIS ship type (message 5, ITU-R M.1371), as the number broadcast. */
export function groupOfCode(code: number | null): ShipGroup {
  if (code === null || !Number.isInteger(code) || code <= 0) return 'unknown';
  if (code >= 70 && code <= 79) return 'cargo';
  if (code >= 80 && code <= 89) return 'tanker';
  if (code >= 60 && code <= 69) return 'passenger';
  if (code >= 40 && code <= 49) return 'high-speed';
  switch (code) {
    case 30:
      return 'fishing';
    case 31:
    case 32:
    case 52:
      return 'tug';
    case 33:
    case 34:
      return 'dredging';
    case 35:
      return 'military';
    case 36:
      return 'sailing';
    case 37:
      return 'pleasure';
    case 50:
      return 'pilot';
    case 51:
      return 'search-and-rescue';
    case 53:
    case 54:
    case 58:
      return 'service';
    case 55:
      return 'law-enforcement';
    default:
      return 'other';
  }
}

/** The Danish archive writes the type in words. */
const WORD_GROUP: Record<string, ShipGroup> = {
  cargo: 'cargo',
  tanker: 'tanker',
  passenger: 'passenger',
  fishing: 'fishing',
  pleasure: 'pleasure',
  sailing: 'sailing',
  tug: 'tug',
  towing: 'tug',
  'towing long/wide': 'tug',
  dredging: 'dredging',
  diving: 'dredging',
  military: 'military',
  'law enforcement': 'law-enforcement',
  sar: 'search-and-rescue',
  pilot: 'pilot',
  hsc: 'high-speed',
  'port tender': 'service',
  'anti-pollution': 'service',
  medical: 'service',
  'not party to conflict': 'service',
  other: 'other',
  wig: 'other',
};

export function groupOfWords(words: string): ShipGroup {
  const w = words.trim().toLowerCase();
  if (!w || w === 'undefined' || w.startsWith('reserved') || w.startsWith('spare')) return 'unknown';
  return WORD_GROUP[w] ?? 'other';
}

/** A ship is kept by identity when it states a valid IMO number and is not of a group often privately owned. */
export function keptByIdentity(imo: string | null, group: ShipGroup): imo is string {
  return imo !== null && isValidImo(imo) && !NOT_KEPT_GROUPS.has(group);
}

/** Navigational status as the ship sets it (0 to 15), in words. */
export const NAV_STATUS: Record<number, string> = {
  0: 'Under way using engine',
  1: 'At anchor',
  2: 'Not under command',
  3: 'Restricted manoeuvrability',
  4: 'Constrained by her draught',
  5: 'Moored',
  6: 'Aground',
  7: 'Engaged in fishing',
  8: 'Under way sailing',
  14: 'Search and rescue transmitter',
};

/** The Danish archive writes the status in words; these are the ones the rule reads. */
export function navOfWords(words: string): number | null {
  const w = words.trim().toLowerCase();
  if (w.startsWith('under way using')) return 0;
  if (w === 'at anchor') return 1;
  if (w === 'not under command') return 2;
  if (w.startsWith('restricted')) return 3;
  if (w.startsWith('constrained')) return 4;
  if (w === 'moored') return 5;
  if (w === 'aground') return 6;
  if (w.startsWith('engaged in fishing')) return 7;
  if (w.startsWith('under way sailing')) return 8;
  return null;
}

/** AIS sends 91° and 181° for "no position"; some receivers send 0, 0. */
export function placed(lat: number | null, lon: number | null): boolean {
  return lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
}

/** AIS sends 102.3 knots for "speed not available" and 102.2 for "102.2 knots or more", which no ship here does: both are read as no value. */
export function knots(v: number | null): number | null {
  return v === null || !Number.isFinite(v) || v < 0 || v >= 102.15 ? null : v;
}
