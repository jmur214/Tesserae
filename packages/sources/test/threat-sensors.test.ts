/**
 * DShield's sensor summaries and Radware's map stream. The DShield cases
 * are lines in the form of its feeds, with documentation addresses; the
 * real files are checked by the contract tests. Radware's cases are
 * invented, as its terms forbid copying its content.
 */
import { describe, expect, it } from 'vitest';
import { dailySourcesSubset, dshield, headerUpdated, unpadIpv4, utcDay } from '../src/catalog/dshield';
import { radwareThreatMap, radwareTime, type RadwareAttack } from '../src/catalog/radware';
import type { DshieldDay, DshieldNetwork, DshieldPort, DshieldSource } from '../src/catalog/dshield';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const at = new Date('2026-12-21T19:00:00Z');

describe('DShield', () => {
  it('names UTC days for its dated calls', () => {
    expect(utcDay(at, -1)).toBe('2026-12-20');
    expect(utcDay(at, -30)).toBe('2026-11-21');
    expect(utcDay(new Date('2026-12-21T00:30:00+02:00'), -1)).toBe('2026-12-19');
  });

  it('unpads zero-padded addresses and refuses what is not one', () => {
    expect(unpadIpv4('061.012.003.004')).toBe('61.12.3.4');
    expect(unpadIpv4('192.0.2.1')).toBe('192.0.2.1');
    expect(unpadIpv4('192.0.2')).toBeNull();
    expect(unpadIpv4('192.0.2.256')).toBeNull();
    expect(unpadIpv4('host.example')).toBeNull();
  });

  it('reads both header forms of the update time as UTC', () => {
    expect(headerUpdated('# daily_sources\n# updated 2026-12-21 04:22:41 UTC\n')).toBe('2026-12-21T04:22:41.000Z');
    expect(headerUpdated('#\n#    updated: 2026-12-21T17:45:45.614220\n')).toBe('2026-12-21T17:45:45.000Z');
    expect(headerUpdated('# no date here')).toBeNull();
  });

  it('marks the last two days of the summary as still filling', () => {
    const body = enc(
      JSON.stringify([
        { date: '2026-12-18', records: 19103582, sources: 177038, targets: 1077 },
        { date: '2026-12-19', records: 16841281, sources: 172511, targets: 772 },
        { date: '2026-12-20', records: 3372087, sources: 96124, targets: 425 },
      ]),
    );
    const r = dshield.parse('daily-summary', body, { obtainedAt: at, lastModified: null });
    const days = r.records as DshieldDay[];
    expect(days.map((d) => [d.date, d.filling])).toEqual([
      ['2026-12-18', false],
      ['2026-12-19', true],
      ['2026-12-20', true],
    ]);
    expect(days[0]!.sensors).toBe(1077);
    expect(r.dataTime).toBe('2026-12-20T00:00:00.000Z');
  });

  it('reads top ports from an object of numbered rows, in rank order', () => {
    const body = enc('{"1":{"rank":2,"targetport":22,"records":150798,"targets":279,"sources":5364},"0":{"rank":1,"targetport":23,"records":200675,"targets":271,"sources":4612},"date":"2026-12-19","limit":2}');
    const r = dshield.parse('top-ports', body, { obtainedAt: at, lastModified: null });
    expect((r.records as DshieldPort[]).map((p) => [p.rank, p.port, p.sensors])).toEqual([
      [1, 23, 271],
      [2, 22, 279],
    ]);
    expect(r.dataTime).toBe('2026-12-19T00:00:00.000Z');
  });

  it('reads the block list, keeps no contact address and leaves "-" and "None" empty', () => {
    const body = enc(
      [
        '#    updated: 2026-12-21T17:45:45.614220',
        '#    (7) contact email address',
        '198.51.100.0\t198.51.100.255\t24\t345\tEXAMPLE-NET\tUS\tNone',
        '203.0.113.0\t203.0.113.255\t24\t342\t-\t-\t-',
        '192.0.2.0\t192.0.2.255\t24\t341\tDOC-NET\tGB\tabuse@example.net',
      ].join('\n'),
    );
    const r = dshield.parse('block', body, { obtainedAt: at, lastModified: null });
    const nets = r.records as DshieldNetwork[];
    expect(nets).toEqual([
      { kind: 'network', cidr: '198.51.100.0/24', sensors: 345, network: 'EXAMPLE-NET', country: 'US' },
      { kind: 'network', cidr: '203.0.113.0/24', sensors: 342, network: null, country: null },
      { kind: 'network', cidr: '192.0.2.0/24', sensors: 341, network: 'DOC-NET', country: 'GB' },
    ]);
    expect(JSON.stringify(nets)).not.toContain('@');
    expect(r.dataTime).toBe('2026-12-21T17:45:45.000Z');
  });

  const daily = [
    '# daily_sources',
    '# updated 2026-12-21 04:22:41 UTC',
    '# source IP\ttargetport\tprotocol\treports\ttargets\tfirstseen\tlastseen',
    '192.0.2.10\t23\t6\t222\t196\t02:20:40\t03:26:59',
    '192.0.2.10\t2323\t6\t40\t12\t01:00:00\t05:00:00',
    '192.0.2.10\t53\t17\t5\t3\t00:10:00\t00:20:00',
    '198.051.100.007\t22\t6\t30\t2\t10:00:00\t11:00:00',
    '203.0.113.9\t3389\t0\t43\t29\t00:13:58\t05:17:22',
    'not-an-address\t22\t6\t1\t1\t00:00:00\t00:00:01',
    '# (c) SANS Inst. / DShield. some rights reserved.',
  ].join('\n');

  it('groups daily rows by address and dates them the day before the update', () => {
    const r = dshield.parse('daily-sources', enc(daily), { obtainedAt: at, lastModified: null });
    const bySource = new Map((r.records as DshieldSource[]).map((s) => [s.ip, s]));
    expect(bySource.size).toBe(3);
    expect(r.rejected.map((x) => x.index)).toEqual([5]);
    expect(bySource.get('192.0.2.10')).toEqual({
      kind: 'source',
      date: '2026-12-20',
      ip: '192.0.2.10',
      reports: 267,
      sensors: 196,
      ports: 3,
      topPorts: [
        [23, 6, 222],
        [2323, 6, 40],
        [53, 17, 5],
      ],
      firstSeen: '00:10:00',
      lastSeen: '05:00:00',
    });
    expect(bySource.get('198.51.100.7')?.topPorts).toEqual([[22, 6, 30]]);
    expect(r.dataTime).toBe('2026-12-21T04:22:41.000Z');
  });

  it('bundles every row of a source some port of which 20 sensors reported, and of addresses other samples list', () => {
    const sub = dailySourcesSubset(enc(daily), { keepCves: new Set(), keepIps: new Set(['198.51.100.7']) })!;
    const rows = dec(sub.body)
      .split('\n')
      .filter((l) => l && !l.startsWith('#'));
    // All three rows of 192.0.2.10 (one has 196 sensors), 203.0.113.9 (29) and the listed address; not the bad line.
    expect(rows).toHaveLength(5);
    expect(dec(sub.body)).toContain('# (c) SANS Inst. / DShield.');
    expect(sub.kept).toMatch(/^5 of 6 rows \(3 addresses\)/);
  });
});

describe('Radware', () => {
  it('reads its zone-less, seven-decimal times as UTC milliseconds', () => {
    expect(radwareTime('2026-12-17T18:21:58.5666667')).toBe('2026-12-17T18:21:58.566Z');
    expect(radwareTime('2026-12-17T18:21:58')).toBe('2026-12-17T18:21:58.000Z');
    expect(radwareTime('2026-12-17 18:21:58')).toBeNull();
    expect(radwareTime(null)).toBeNull();
  });

  it('keeps an event with a blank destination, with none, and rejects a bad country or type', () => {
    const body = enc(
      JSON.stringify([
        [
          { sourceCountry: 'FR', destinationCountry: '  ', type: 'scanners', weight: 'Light', attackTime: '2000-01-01T00:00:00.5' },
          { sourceCountry: 'FR', destinationCountry: 'DE', type: 'scanners', weight: 'Heavy', attackTime: '2000-01-01T00:00:01' },
          { sourceCountry: 'France', destinationCountry: 'DE', type: 'scanners', weight: 'Light', attackTime: '2000-01-01T00:00:01' },
          { sourceCountry: 'FR', destinationCountry: 'DE', type: 'aliens', weight: 'Light', attackTime: '2000-01-01T00:00:01' },
        ],
      ]),
    );
    const r = radwareThreatMap.parse('attacks', body, { obtainedAt: new Date('2000-01-01T00:00:02Z'), lastModified: null });
    expect((r.records as RadwareAttack[]).map((a) => [a.source, a.destination, a.weight])).toEqual([
      ['FR', null, 'Light'],
      ['FR', 'DE', 'Heavy'],
    ]);
    expect(r.rejected.map((x) => x.index)).toEqual([2, 3]);
    expect(r.dataTime).toBe('2000-01-01T00:00:01.000Z');
  });

  it('reads a 204 with no body as no records, which the checks flag', () => {
    const r = radwareThreatMap.parse('attacks', new Uint8Array(), { obtainedAt: at, lastModified: null });
    expect(r.records).toEqual([]);
    expect(r.dataTime).toBeNull();
  });

  it('is never bundled', () => {
    expect(radwareThreatMap.manifest.licence.redistribution).toBe('local-only');
  });
});
