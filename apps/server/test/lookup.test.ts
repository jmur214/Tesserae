/**
 * RIPEstat lookups: asked only at a person's request, never while local-only
 * is on, never about a domain or a private address, and never stored.
 *
 * RIPEstat's terms do not allow its data to be redistributed, so the
 * "network" here serves the committed shape fixtures: real responses with
 * their prose removed and their structure, numbers, prefixes, codes and
 * timestamps kept (packages/sources/test/fixtures/ripestat). They were
 * written from a capture on 16 Dec 2026 about 1.117.74.144, an address on
 * the bundled C2 list, and AS45090, which announces it.
 */
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiLookupResult } from '@tesserae/core';
import { SHAPE_FIXTURES_DIR, SOURCES } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { createGateway } from '../src/gateway';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
const fixture = (name: string) => readFileSync(join(SHAPE_FIXTURES_DIR, 'ripestat', `${name}.json.shape`));

let app: Awaited<ReturnType<typeof buildApp>>;
let stores: ReturnType<typeof memoryStores>;
const asked: string[] = [];

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  const gateway = createGateway({
    fetchImpl: (async (url: string | URL) => {
      const u = new URL(String(url));
      asked.push(String(url));
      const call = u.pathname.split('/')[2];
      const asn = u.searchParams.get('resource')?.startsWith('AS');
      const name = call === 'routing-status' ? (asn ? 'as-routing-status' : 'routing-status') : call!;
      return new Response(fixture(name), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as never,
  });
  app = await buildApp({ config: readConfig({ TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway, now: () => new Date('2026-12-16T17:30:00Z') });
}, 60_000);

afterAll(async () => {
  await app.close();
  stores.close();
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

const lookup = (q: string) => app.inject({ method: 'POST', url: '/api/lookups/ripestat', payload: { q } });
const localOnly = (on: boolean) => app.inject({ method: 'PUT', url: '/api/privacy/local-only', payload: { localOnly: on } });

describe('RIPEstat lookups', () => {
  it('asks nothing while local-only is on, which it is from the start', async () => {
    const res = await lookup('1.117.74.144');
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'local-only' });
    expect(asked).toEqual([]);
  });

  it('answers for an address with the covering prefix, who announces it and since when, and compares the stored table', async () => {
    await localOnly(false);
    try {
      const res = await lookup('1.117.74.144');
      expect(res.statusCode, res.body).toBe(200);
      const a = res.json<ApiLookupResult>();
      expect(a).toMatchObject({ sourceId: 'ripestat', asked: '1.117.74.144', dataTime: '2026-12-16T08:00:00.000Z', stored: false });
      expect(a.summary).toBe(
        '1.117.74.144 lies in 1.117.64.0/18, which is announced by AS45090 and seen by 323 of 324 routing-collector peers. It was first seen announced on 25 Mar 2021.',
      );
      expect(a.notes.filter((n) => n.startsWith('RIPEstat says: '))).toHaveLength(3);
      const fact = (label: string) => a.facts.find((f) => f.label === label);
      expect(fact('Announced prefix')!.node!.id).toBe('cidr:1.117.64.0/18');
      expect(fact('Announced by')!.node!.id).toBe('asn:AS45090');
      expect(fact('Route objects')!.value).toBe('In APNIC and RADB');
      expect(a.notes).toContain('The stored network table agrees: it places the address in AS45090.');
      expect(a.refs[0]!.url).toBe('https://stat.ripe.net/resource/1.117.74.144');
      // Two requests, to RIPEstat only, naming the address and nothing about this app.
      expect(asked).toEqual([
        'https://stat.ripe.net/data/prefix-overview/data.json?resource=1.117.74.144',
        'https://stat.ripe.net/data/routing-status/data.json?resource=1.117.74.144',
      ]);
    } finally {
      await localOnly(true);
      asked.length = 0;
    }
  });

  it('answers for a network with what it announces', async () => {
    await localOnly(false);
    try {
      const res = await lookup('AS45090');
      expect(res.statusCode, res.body).toBe(200);
      const a = res.json<ApiLookupResult>();
      expect(a.asked).toBe('AS45090');
      expect(a.facts.find((f) => f.label === 'Announces')!.value).toBe('2,222 IPv4 prefixes (6.2 million addresses) and 47 IPv6 prefixes');
      expect(a.facts.find((f) => f.label === 'Seen by (IPv4)')!.value).toBe('324 of 324 routing-collector peers');
      expect(asked.every((u) => u.startsWith('https://stat.ripe.net/data/') && u.endsWith('?resource=AS45090'))).toBe(true);
    } finally {
      await localOnly(true);
      asked.length = 0;
    }
  });

  it('never asks about a domain, a URL or a private address, whatever the switch', async () => {
    await localOnly(false);
    try {
      for (const q of ['example.com', 'https://example.com/x', '10.1.2.3', '192.168.0.0/16']) {
        const res = await lookup(q);
        expect(res.statusCode, q).toBe(400);
      }
      expect((await lookup('10.1.2.3')).json()).toMatchObject({ error: 'not-public' });
      expect(asked).toEqual([]);
    } finally {
      await localOnly(true);
    }
  });

  it('stores nothing it was told', () => {
    const rows = stores.intel.prepare("SELECT COUNT(*) AS n FROM claims WHERE source_id = 'ripestat'").get() as { n: number };
    expect(rows.n).toBe(0);
  });
});
