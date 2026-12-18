/**
 * Entity identity.
 *
 * Every durable thing is identified by an official ID, never by its name.
 * IDs are written `kind:value`, for example `cve:CVE-2026-149694`,
 * `sat:25544`, `attack:G0016`, `country:UA`.
 *
 * Names are for search and display only. Merging two records is only ever
 * done on a shared ID (see PLAN.md, section 3.2).
 */

export const ENTITY_KINDS = [
  'cve',
  'sat',
  'attack',
  'country',
  'asn',
  'ip',
  'cidr',
  'domain',
  'url',
  'hash',
  'aircraft',
  'vessel',
  'launch',
  'event',
  'advisory',
  'product',
  'actor',
  /** A NOAA space-weather scale: spacewx:G, spacewx:S, spacewx:R. */
  'spacewx',
  /** A SPARTA technique or threat against space systems: sparta:IA-0001, sparta:DE-0002.01. */
  'sparta',
  /** A breach as one source records it, keyed by that source's own name for it: breach:hibp:Adobe. */
  'breach',
  /**
   * An entry on a sanctions list, keyed by the list and the list's own ID:
   * listing:ofac:36, listing:uk:RUS3811, listing:eu:EU.21976, listing:un:TAe.010.
   * Entries on different lists are never merged.
   */
  'listing',
  /** A digital-currency address, as written: wallet:TLyRLCNwBhaXkYak1bTFUYTj72crbgN5Vy. Hex addresses are lower-cased. */
  'wallet',
  /** A company, by its Legal Entity Identifier (ISO 17442): company:253400V1H6ART1UQ0N98. */
  'company',
] as const;

export type EntityKind = (typeof ENTITY_KINDS)[number];

export type EntityId = `${EntityKind}:${string}`;

export function entityId(kind: EntityKind, value: string): EntityId {
  return `${kind}:${normaliseValue(kind, value)}`;
}

export function parseEntityId(id: string): { kind: EntityKind; value: string } | null {
  const i = id.indexOf(':');
  if (i <= 0) return null;
  const kind = id.slice(0, i) as EntityKind;
  if (!ENTITY_KINDS.includes(kind)) return null;
  const value = id.slice(i + 1);
  return value ? { kind, value } : null;
}

function normaliseValue(kind: EntityKind, value: string): string {
  const v = value.trim();
  switch (kind) {
    case 'cve':
    case 'attack':
    case 'country':
    case 'company':
    case 'advisory':
    case 'spacewx':
    case 'sparta':
      return v.toUpperCase();
    case 'sat': {
      // The catalogue number is the identity. An international designator
      // (`intl:1998-067A`) is a lookup key until the catalogue resolves it.
      if (/^intl:/i.test(v)) return 'intl:' + v.slice(5).toUpperCase();
      // Leading zeros carry no meaning.
      if (/^\d+$/.test(v)) return String(Number.parseInt(v, 10));
      throw new Error(`Not a satellite catalogue number or designator: "${value}"`);
    }
    case 'asn':
      return 'AS' + v.replace(/^AS/i, '');
    case 'domain':
    case 'hash':
      return v.toLowerCase();
    case 'vessel':
      // By the identifier's kind: vessel:imo:9321304, vessel:mmsi:273123456.
      return v.toLowerCase().replace(/\s+/g, '');
    case 'wallet':
      return /^0x[0-9a-f]{40}$/i.test(v) ? v.toLowerCase() : v;
    default:
      return v;
  }
}

/* ------------------------------------------------------------------ */
/* CVE identifiers                                                     */
/* ------------------------------------------------------------------ */

/**
 * CVE IDs have a four-digit year and a sequence of four or more digits.
 * Six-digit sequences exist since 2026 (CVE-2026-149694 is real), so the
 * sequence must never be treated as fixed-width.
 */
export const CVE_PATTERN = /\bCVE-(\d{4})-(\d{4,})\b/gi;
const CVE_EXACT = /^CVE-(\d{4})-(\d{4,})$/i;

export function isCveId(s: string): boolean {
  return CVE_EXACT.test(s.trim());
}

export function extractCveIds(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(CVE_PATTERN)) out.add(`CVE-${m[1]}-${m[2]}`);
  return [...out];
}

/** Numeric ordering. Text ordering puts CVE-2026-99999 after CVE-2026-149694. */
/**
 * CVE IDs in prose, including the "CVE 2020-0688" spelling some reports use.
 * For free text only: structured fields use the strict form.
 */
export function extractCveMentions(text: string): string[] {
  return extractCveIds(text.replace(/\bCVE[\s\u00a0]+(\d{4})-(\d{4,})\b/gi, 'CVE-$1-$2'));
}

export function compareCveIds(a: string, b: string): number {
  const ma = CVE_EXACT.exec(a.trim());
  const mb = CVE_EXACT.exec(b.trim());
  if (!ma || !mb) return a.localeCompare(b);
  const dy = Number(ma[1]) - Number(mb[1]);
  return dy !== 0 ? dy : Number(ma[2]) - Number(mb[2]);
}

/* ------------------------------------------------------------------ */
/* Satellite identifiers                                               */
/* ------------------------------------------------------------------ */

/**
 * Catalogue numbers ran past 99999 on 2026-07-11. The two-line element
 * format can only carry them through "Alpha-5" encoding (A0000 = 100000),
 * and most sources simply omit such objects from that format.
 */
export function alpha5ToNumber(s: string): number | null {
  const t = s.trim();
  if (/^\d{1,5}$/.test(t)) return Number(t);
  const m = /^([A-HJ-NP-Z])(\d{4})$/.exec(t.toUpperCase());
  if (!m) return null;
  // Letters I and O are skipped to avoid confusion with 1 and 0.
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const idx = letters.indexOf(m[1]!);
  return (idx + 10) * 10000 + Number(m[2]);
}

/** International designator, e.g. 1998-067A. */
export const INTL_DESIGNATOR = /^(\d{4})-(\d{3})([A-Z]{1,3})$/;

/* ------------------------------------------------------------------ */
/* Recognising identifiers typed into search                           */
/* ------------------------------------------------------------------ */

export interface Recognised {
  kind: EntityKind;
  id: EntityId;
  label: string;
  /** 'exact' jumps straight to the entity; 'likely' is offered first. */
  confidence: 'exact' | 'likely';
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV4_CIDR = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}\/(3[0-2]|[12]?\d)$/;
const IPV6 = /^(?=.*:)[0-9a-f:.]{2,45}$/i;
const ATTACK = /^(T\d{4}(\.\d{3})?|TA\d{4}|G\d{4}|S\d{4}|M\d{4}|C\d{4}|DS\d{4})$/i;
const ASN = /^AS\d{1,10}$/i;
const MD5 = /^[a-f0-9]{32}$/i;
const SHA1 = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;
const ICAO24 = /^[0-9a-f]{6}$/i;
const IMO = /^IMO\s?(\d{7})$/i;
const MMSI = /^\d{9}$/;
/** Digital-currency address forms: hex (Ethereum and its kin), Bitcoin bech32 and base58, Tron. */
const WALLET_HEX = /^0x[0-9a-f]{40}$/i;
const WALLET_BECH32 = /^(bc|ltc)1[02-9ac-hj-np-z]{25,87}$/;
const WALLET_BASE58 = /^([13LMT][1-9A-HJ-NP-Za-km-z]{25,34})$/;

/** IMO numbers carry a check digit: weights 7..2 on the first six digits. */
export function isValidImo(n: string): boolean {
  if (!/^\d{7}$/.test(n)) return false;
  let sum = 0;
  for (let i = 0; i < 6; i++) sum += Number(n[i]) * (7 - i);
  return sum % 10 === Number(n[6]);
}

/**
 * Recognise identifiers in a search query. Returns every plausible reading,
 * exact matches first. Free text that matches nothing returns [].
 *
 * Indicators are refanged here ("hxxp", "[.]") so pasted, defanged values
 * are recognised. Display always defangs them again.
 */
export function recognise(query: string): Recognised[] {
  const raw = refang(query.trim());
  if (!raw) return [];
  const out: Recognised[] = [];
  const push = (kind: EntityKind, value: string, label: string, confidence: Recognised['confidence']) =>
    out.push({ kind, id: entityId(kind, value), label, confidence });

  if (isCveId(raw)) push('cve', raw, 'Vulnerability', 'exact');
  if (IPV4_CIDR.test(raw)) push('cidr', raw, 'Network', 'exact');
  else if (IPV4.test(raw)) push('ip', raw, 'IP address', 'exact');
  else if (IPV6.test(raw) && raw.split(':').length > 2) push('ip', raw.toLowerCase(), 'IP address', 'likely');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) push('url', raw, 'URL', 'exact');
  if (SHA256.test(raw)) push('hash', 'sha256:' + raw, 'File hash (SHA-256)', 'exact');
  else if (SHA1.test(raw)) push('hash', 'sha1:' + raw, 'File hash (SHA-1)', 'exact');
  else if (MD5.test(raw)) push('hash', 'md5:' + raw, 'File hash (MD5)', 'exact');
  if (ATTACK.test(raw)) push('attack', raw, 'ATT&CK object', 'exact');
  if (ASN.test(raw)) push('asn', raw, 'Autonomous system', 'exact');
  if (INTL_DESIGNATOR.test(raw.toUpperCase())) push('sat', 'intl:' + raw.toUpperCase(), 'Satellite (designator)', 'exact');
  const imo = IMO.exec(raw);
  if (imo && isValidImo(imo[1]!)) push('vessel', 'imo:' + imo[1], 'Vessel (IMO)', 'exact');
  if (/^\d{1,6}$/.test(raw)) push('sat', raw, 'Satellite (catalogue number)', 'likely');
  if (MMSI.test(raw)) push('vessel', 'mmsi:' + raw, 'Vessel (MMSI)', 'likely');
  if (WALLET_HEX.test(raw) || WALLET_BECH32.test(raw)) push('wallet', raw, 'Digital-currency address', 'exact');
  else if (WALLET_BASE58.test(raw) && !DOMAIN.test(raw)) push('wallet', raw, 'Digital-currency address', 'likely');
  if (isValidLei(raw.toUpperCase())) push('company', raw, 'Company (LEI)', 'exact');
  if (ICAO24.test(raw) && !MD5.test(raw)) push('aircraft', 'icao24:' + raw.toLowerCase(), 'Aircraft (ICAO address)', 'likely');
  if (DOMAIN.test(raw) && !IPV4.test(raw)) push('domain', raw, 'Domain', 'likely');

  return out.sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'exact' ? -1 : 1));
}

/* ------------------------------------------------------------------ */
/* Legal Entity Identifiers                                            */
/* ------------------------------------------------------------------ */

/** ISO 17442: 18 letters or digits, then two check digits (ISO 7064 mod 97-10). */
export function isValidLei(v: string): boolean {
  if (!/^[0-9A-Z]{18}[0-9]{2}$/.test(v)) return false;
  let r = 0;
  for (const ch of v) {
    const d = ch <= '9' ? ch : String(ch.charCodeAt(0) - 55);
    for (const c of d) r = (r * 10 + Number(c)) % 97;
  }
  return r === 1;
}

/* ------------------------------------------------------------------ */
/* Defanging                                                           */
/* ------------------------------------------------------------------ */

/** Display form of an indicator. Never a live link. */
export function defang(s: string): string {
  return s
    .replace(/^http/i, (m) => (m[0] === 'H' ? 'Hxxp' : 'hxxp'))
    .replace(/\./g, '[.]')
    .replace(/:\/\//, '[://]');
}

export function refang(s: string): string {
  return s
    .replace(/^hxxp/i, (m) => (m[0] === 'H' ? 'Http' : 'http'))
    .replace(/\[\.\]|\(\.\)|\{\.\}/g, '.')
    .replace(/\[:\/\/\]/g, '://')
    .replace(/\[at\]/gi, '@');
}
