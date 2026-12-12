/**
 * IPv4 arithmetic for lookups in network ranges. Addresses are handled as
 * unsigned 32-bit numbers. IPv6 is not handled yet: the lists Tesserae
 * holds are IPv4, and a lookup of an IPv6 address says so.
 */

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export function isIpv4(s: string): boolean {
  return IPV4.test(s.trim());
}

/** 1.2.3.4 → 16909060. Null for anything that is not a dotted-quad IPv4 address. */
export function ipv4ToInt(s: string): number | null {
  const t = s.trim();
  if (!IPV4.test(t)) return null;
  const [a, b, c, d] = t.split('.').map(Number) as [number, number, number, number];
  return ((a << 24) >>> 0) + (b << 16) + (c << 8) + d;
}

export function intToIpv4(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

/** The first and last address of a CIDR block such as 192.0.2.0/24. */
export function cidrRange(cidr: string): { start: number; end: number } | null {
  const [ip, bits] = cidr.trim().split('/');
  const base = ipv4ToInt(ip ?? '');
  const n = Number(bits);
  if (base === null || !Number.isInteger(n) || n < 0 || n > 32) return null;
  const size = 2 ** (32 - n);
  const start = base - (base % size);
  return { start, end: start + size - 1 };
}

/** Addresses in a range, inclusive. */
export function rangeSize(start: number, end: number): number {
  return end - start + 1;
}

/**
 * Private, loopback, link-local, carrier-grade NAT, multicast and other
 * special-purpose blocks (RFC 6890). Such an address says nothing about
 * anyone on the internet, so a lookup stops there.
 */
const SPECIAL: [string, string][] = [
  ['0.0.0.0/8', 'This network'],
  ['10.0.0.0/8', 'Private network'],
  ['100.64.0.0/10', 'Carrier-grade NAT'],
  ['127.0.0.0/8', 'Loopback'],
  ['169.254.0.0/16', 'Link-local'],
  ['172.16.0.0/12', 'Private network'],
  ['192.0.0.0/24', 'IETF protocol assignments'],
  ['192.0.2.0/24', 'Documentation (TEST-NET-1)'],
  ['192.168.0.0/16', 'Private network'],
  ['198.18.0.0/15', 'Benchmarking'],
  ['198.51.100.0/24', 'Documentation (TEST-NET-2)'],
  ['203.0.113.0/24', 'Documentation (TEST-NET-3)'],
  ['224.0.0.0/4', 'Multicast'],
  ['240.0.0.0/4', 'Reserved'],
];
const SPECIAL_RANGES = SPECIAL.map(([c, label]) => ({ ...cidrRange(c)!, label }));

export function specialPurpose(ip: string): string | null {
  const n = ipv4ToInt(ip);
  if (n === null) return null;
  return SPECIAL_RANGES.find((r) => n >= r.start && n <= r.end)?.label ?? null;
}
