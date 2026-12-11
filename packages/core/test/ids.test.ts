import { describe, expect, it } from 'vitest';
import {
  alpha5ToNumber,
  compareCveIds,
  defang,
  entityId,
  extractCveIds,
  isValidImo,
  parseEntityId,
  recognise,
  refang,
} from '../src/ids';

describe('CVE identifiers', () => {
  it('accepts six-digit sequence numbers, which exist since 2026', () => {
    expect(extractCveIds('see CVE-2026-149694 and cve-2024-3400')).toEqual(['CVE-2026-149694', 'CVE-2024-3400']);
  });

  it('orders numerically, not as text', () => {
    const ids = ['CVE-2026-149694', 'CVE-2026-99999', 'CVE-2025-1', 'CVE-2025-10000'].filter((x) => x !== 'CVE-2025-1');
    expect([...ids].sort(compareCveIds)).toEqual(['CVE-2025-10000', 'CVE-2026-99999', 'CVE-2026-149694']);
  });

  it('normalises case in entity IDs', () => {
    expect(entityId('cve', 'cve-2026-79954')).toBe('cve:CVE-2026-79954');
  });
});

describe('satellite identifiers', () => {
  it('decodes Alpha-5 catalogue numbers', () => {
    expect(alpha5ToNumber('25544')).toBe(25544);
    expect(alpha5ToNumber('A0000')).toBe(100000);
    expect(alpha5ToNumber('A1643')).toBe(101643);
    expect(alpha5ToNumber('Z9999')).toBe(339999);
    expect(alpha5ToNumber('I0000')).toBeNull(); // I and O are not used
  });

  it('identifies by number, so leading zeros do not create a second entity', () => {
    expect(entityId('sat', '00900')).toBe(entityId('sat', '900'));
  });
});

describe('recognise', () => {
  it('finds exact identifiers first', () => {
    expect(recognise('CVE-2026-149694')[0]).toMatchObject({ kind: 'cve', confidence: 'exact' });
    expect(recognise('203.0.113.7')[0]).toMatchObject({ kind: 'ip', id: 'ip:203.0.113.7' });
    expect(recognise('203.0.113.0/24')[0]).toMatchObject({ kind: 'cidr' });
    expect(recognise('AS13335')[0]).toMatchObject({ id: 'asn:AS13335' });
    expect(recognise('G0016')[0]).toMatchObject({ kind: 'attack' });
    expect(recognise('1998-067A')[0]).toMatchObject({ kind: 'sat', id: 'sat:intl:1998-067A' });
  });

  it('offers a bare number as a likely catalogue number', () => {
    expect(recognise('25544')).toContainEqual(expect.objectContaining({ id: 'sat:25544', confidence: 'likely' }));
  });

  it('recognises pasted, defanged indicators', () => {
    expect(recognise('evil[.]example[.]com')[0]).toMatchObject({ kind: 'domain', id: 'domain:evil.example.com' });
    expect(recognise('hxxps[://]bad.example/x')[0]).toMatchObject({ kind: 'url' });
  });

  it('distinguishes hash lengths', () => {
    expect(recognise('d41d8cd98f00b204e9800998ecf8427e')[0]!.label).toMatch(/MD5/);
    expect(recognise('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')[0]!.label).toMatch(/SHA-256/);
  });

  it('returns nothing for free text', () => {
    expect(recognise('ransomware healthcare')).toEqual([]);
  });

  it('validates IMO check digits', () => {
    expect(isValidImo('9074729')).toBe(true);
    expect(isValidImo('9074728')).toBe(false);
  });
});

describe('defanging', () => {
  it('round-trips', () => {
    const url = 'https://bad.example.com/payload';
    expect(defang(url)).toBe('hxxps[://]bad[.]example[.]com/payload');
    expect(refang(defang(url))).toBe(url);
  });

  it('parses entity IDs', () => {
    expect(parseEntityId('sat:25544')).toEqual({ kind: 'sat', value: '25544' });
    expect(parseEntityId('nonsense')).toBeNull();
    expect(parseEntityId('planet:earth')).toBeNull();
  });
});

describe('satellite IDs', () => {
  it('normalise catalogue numbers and keep designators as lookup keys', async () => {
    const { entityId } = await import('../src/ids');
    expect(entityId('sat', '025544')).toBe('sat:25544');
    expect(entityId('sat', '101643')).toBe('sat:101643');
    expect(entityId('sat', 'intl:1998-067a')).toBe('sat:intl:1998-067A');
    expect(() => entityId('sat', 'ISS')).toThrow(/catalogue number/);
  });
});
