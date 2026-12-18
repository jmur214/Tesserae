/**
 * Rule logic on small, hand-made inputs. These are test fixtures, not data:
 * the brief itself is tested against real samples in apps/server/test.
 * Here the inputs are shaped after patterns seen in real captures, so each
 * rule's edge can be pinned down exactly.
 */
import { describe, expect, it } from 'vitest';
import type { ApiAttention } from '@tesserae/core';
import { RULES, changes, outages, posture, rank, runRules, type IntelReader, type JournalEntry, type Rule, type SourceInfo, type StoredEvent } from '../src';

const OBTAINED = '2026-12-11T18:56:59.000Z';
const IODA: SourceInfo = {
  id: 'ioda',
  name: 'Internet outages',
  provider: 'IODA',
  domains: ['geo', 'cyber'],
  evidenceKind: 'network',
  licence: 'test',
  mode: 'sample',
  dataTime: OBTAINED,
  obtainedAt: OBTAINED,
  stale: false,
};

const SIGNAL: Record<string, string> = { bgp: 'routing data (BGP)', 'ping-slash24': 'active probing' };

function outage(code: string, datasource: string, start: string, hours: number, ongoing = true): StoredEvent<Record<string, unknown>> {
  const lastSeen = new Date(Date.parse(start) + hours * 3_600_000).toISOString();
  return {
    id: `event:ioda:country/${code}:${datasource}:${Date.parse(start) / 1000}`,
    sourceId: 'ioda',
    type: 'outage',
    domain: 'geo',
    evidenceKind: 'network',
    time: start,
    endTime: ongoing ? null : lastSeen,
    title: `Internet outage in ${code}`,
    location: null,
    entities: [`country:${code}`],
    body: { entityType: 'country', entityCode: code, place: code, datasource, signal: SIGNAL[datasource], durationSeconds: hours * 3600, lastSeen, ongoing },
    firstSeen: null,
    mode: 'sample',
  };
}

function reader(events: StoredEvent<Record<string, unknown>>[], sources: SourceInfo[] = [IODA]): IntelReader {
  return {
    sources: () => sources,
    source: (id) => sources.find((s) => s.id === id) ?? null,
    endpoint: () => null,
    claims: () => [],
    claim: () => null,
    events: <T,>(sourceId: string) => events.filter((e) => e.sourceId === sourceId) as unknown as StoredEvent<T>[],
    linksTo: () => [],
    journalStart: () => null,
    journal: () => [],
    firstNoted: () => null,
  };
}

const ctx = (r: IntelReader, notes: string[] = []) => ({ r, watched: new Set<string>(), since: null, note: (t: string) => notes.push(t) });

describe('internet outages', () => {
  // In the 11 Dec capture, the routing signal began outages in 62 countries in one 5-minute interval.
  const clusterStart = '2026-12-10T04:50:00.000Z';
  const cluster = ['ML', 'NE', 'TL', 'GQ', 'BN', 'TM', 'TV', 'SZ', 'HT', 'SS'].map((c) => outage(c, 'bgp', clusterStart, 38));

  it('leaves out outages one signal starts in step across many countries, and says so', () => {
    const notes: string[] = [];
    const items = outages.run(ctx(reader(cluster), notes));
    expect(items).toEqual([]);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/same 5-minute interval .* in 10 countries, with no second signal agreeing/);
  });

  it('still raises a country in such a cluster when a second signal agrees', () => {
    const corroborated = [...cluster, outage('HT', 'ping-slash24', '2026-12-10T05:10:00.000Z', 20)];
    const notes: string[] = [];
    const items = outages.run(ctx(reader(corroborated), notes));
    expect(items.map((i) => i.key)).toEqual(['internet-outages:HT']);
    expect(items[0]!.severity).toBe('high');
    expect(notes[0]).toMatch(/1 country with a second signal agreeing is still listed/);
  });

  it('raises a lone outage as elevated, and high only when another signal overlaps it by an hour', () => {
    const lone = outage('PY', 'ping-slash24', '2026-12-09T00:30:00.000Z', 42);
    const brief = outage('PY', 'bgp', '2026-12-09T00:00:00.000Z', 0.5, false); // ends before the lead begins
    expect(outages.run(ctx(reader([lone, brief])))[0]!.severity).toBe('elevated');
    const overlapping = outage('PY', 'bgp', '2026-12-09T01:00:00.000Z', 8, false);
    expect(outages.run(ctx(reader([lone, overlapping])))[0]!.severity).toBe('high');
  });

  it('ignores outages shorter than two hours', () => {
    expect(outages.run(ctx(reader([outage('UA', 'bgp', '2026-12-11T17:30:00.000Z', 1.5)])))).toEqual([]);
  });
});

describe('rule failures', () => {
  it('stay inside their domain: the other domains and the posture stand', () => {
    const boom: Rule = { id: 'boom', domain: 'space', title: 'Broken rule', method: [], sources: [], run: () => { throw new Error('bad record'); } };
    const r = reader([outage('PY', 'ping-slash24', '2026-12-09T00:30:00.000Z', 42)]);
    const runs = runRules(ctx(r), [...RULES, boom]);
    expect(runs.find((x) => x.domain === 'space')!.error).toMatch(/Broken rule: bad record/);
    expect(runs.find((x) => x.domain === 'geo')!.items).toHaveLength(1);
    const p = posture(r, runs);
    expect(p.domains.find((d) => d.domain === 'geo')!.level).toBe('elevated');
    expect(p.domains.find((d) => d.domain === 'space')!.gaps[0]).toMatch(/could not run/);
  });

  it('a domain with no data is not assessed, never routine', () => {
    const p = posture(reader([]), runRules(ctx(reader([]))));
    expect(p.domains.find((d) => d.domain === 'cyber')!.level).toBeNull();
    expect(p.domains.find((d) => d.domain === 'cyber')!.sentence).toMatch(/not assessed/);
  });
});

describe('ranking', () => {
  const item = (key: string, domain: ApiAttention['domain'], severity: ApiAttention['severity'], extra: Partial<ApiAttention> = {}): ApiAttention => ({
    key,
    subjectId: key,
    domain,
    severity,
    headline: key,
    reasons: [],
    evidenceKinds: [],
    time: '2026-12-10T00:00:00.000Z',
    firstSeen: null,
    isNew: false,
    watched: false,
    rule: 'test',
    children: [],
    yours: [],
    ...extra,
  });

  it('orders by severity, puts watched items first in their level, and lets domains take turns', () => {
    const ranked = rank([
      item('c1', 'cyber', 'high'),
      item('c2', 'cyber', 'high'),
      item('c3', 'cyber', 'high'),
      item('g1', 'geo', 'high'),
      item('s1', 'space', 'severe'),
      item('g2', 'geo', 'elevated', { watched: true }),
      item('c4', 'cyber', 'elevated'),
      item('c5', 'cyber', 'high', { watched: true }),
    ]).map((i) => i.key);
    expect(ranked).toEqual(['s1', 'c5', 'c1', 'g1', 'c2', 'c3', 'g2', 'c4']);
  });

  it('puts yours after watched and before the rest of their level, without changing any level', () => {
    const mine = [{ kind: 'software' as const, entry: 'JetBrains TeamCity', entryId: 'x', why: ['The CVE record names vendor “JetBrains” and product “TeamCity”.'] }];
    const ranked = rank([
      item('c1', 'cyber', 'high', { isNew: true }),
      item('g1', 'geo', 'high'),
      item('c2', 'cyber', 'high', { yours: mine }),
      item('c3', 'cyber', 'high', { watched: true }),
      item('c4', 'cyber', 'elevated', { yours: mine }),
      item('s1', 'space', 'severe'),
    ]);
    expect(ranked.map((i) => i.key)).toEqual(['s1', 'c3', 'c2', 'c1', 'g1', 'c4']);
    expect(ranked.map((i) => i.severity)).toEqual(['severe', 'high', 'high', 'high', 'high', 'elevated']);
  });
});

describe('since you last looked', () => {
  // Shaped after the 16 Dec RansomLook capture: 2027 dataleaks posted farrer.co.uk at 16:14:39 UTC.
  const claim: JournalEntry = {
    id: 1,
    at: '2026-12-16T16:48:09.365Z',
    subjectId: 'event:ransomlook:00489eee-743b-5919-a6a0-5151549a204c',
    subjectKind: 'claim',
    subjectLabel: '2027 dataleaks claims farrer[.]co[.]uk',
    domain: 'cyber',
    sourceId: 'ransomlook',
    mode: 'sample',
    field: 'added',
    summary: '2027 dataleaks claims farrer[.]co[.]uk on its leak site.',
    significance: 'routine',
  };
  const r: IntelReader = {
    ...reader([]),
    journal: () => [claim],
    linksTo: (id, relation) => (id === 'domain:farrer.co.uk' && relation === 'names-victim' ? [{ fromId: claim.subjectId, sourceId: 'ransomlook' }] : []),
  };

  it('puts a routine claim first when it names a domain you watch, and says which', () => {
    const c = changes(r, { since: null, watched: new Set(['domain:farrer.co.uk']) });
    expect(c.notable).toHaveLength(1);
    expect(c.notable[0]).toMatchObject({ watched: true, via: 'domain:farrer.co.uk' });
    expect(c.routine).toEqual([]);
  });

  it('leaves it among the routine changes when nothing it names is watched', () => {
    const c = changes(r, { since: null, watched: new Set(['domain:example.org']) });
    expect(c.notable).toEqual([]);
    expect(c.routine[0]!.examples[0]).toMatchObject({ watched: false, via: null });
  });
});
