import { describe, expect, it } from 'vitest';
import { fetchContext } from '../src/framework/capture';
import { EgressError, EgressGateway } from '../src/framework/egress';
import type { SourceManifest } from '@tesserae/core';

const manifest = (id: string, hosts: string[]) => ({ id, hosts }) as unknown as SourceManifest;

type Call = { url: string; headers: Record<string, string> };

function fakeFetch(routes: Record<string, () => Response>, calls: Call[] = []) {
  return (async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, headers: init.headers });
    const route = routes[url];
    if (!route) throw new TypeError(`fetch failed: no route for ${url}`);
    return route();
  }) as never;
}

const ok = (body = '{}', headers: Record<string, string> = {}) => () =>
  new Response(body, { status: 200, headers: { date: 'Fri, 11 Dec 2026 18:00:00 GMT', ...headers } });

function gateway(routes: Record<string, () => Response>, calls?: Call[], env: Record<string, string> = {}) {
  const g = new EgressGateway({ fetchImpl: fakeFetch(routes, calls), env });
  g.register(manifest('a', ['data.example.org']), { 'data.example.org': { minIntervalMs: 0 } });
  g.register(manifest('b', ['other.example.org']), { 'other.example.org': { minIntervalMs: 0, haltOnHttpError: true } });
  return g;
}

describe('egress gateway', () => {
  it('lets a source reach only the hosts its own manifest lists', async () => {
    const g = gateway({ 'https://data.example.org/x': ok(), 'https://other.example.org/x': ok() });
    await expect(g.fetch('a', 'https://data.example.org/x')).resolves.toMatchObject({ status: 200 });
    await expect(g.fetch('a', 'https://other.example.org/x')).rejects.toMatchObject({ code: 'host-not-allowed' });
    await expect(g.fetch('a', 'https://evil.example.net/x')).rejects.toMatchObject({ code: 'host-not-allowed' });
    expect(g.allowedHosts()).toEqual(['data.example.org', 'other.example.org']);
  });

  it('checks every redirect hop against the allowlist', async () => {
    const calls: Call[] = [];
    const g = gateway(
      {
        'https://data.example.org/r': () => new Response(null, { status: 302, headers: { location: 'https://evil.example.net/steal' } }),
      },
      calls,
    );
    await expect(g.fetch('a', 'https://data.example.org/r')).rejects.toMatchObject({ code: 'host-not-allowed' });
    expect(calls.map((c) => c.url)).toEqual(['https://data.example.org/r']);
  });

  it('streams a large body through the same checks, showing a signed redirect without its signature', async () => {
    const calls: Call[] = [];
    const g = new EgressGateway({
      fetchImpl: fakeFetch(
        {
          'https://data.example.org/big': () => new Response(null, { status: 302, headers: { location: 'https://cdn.example.org/blob?X-Amz-Signature=abc' } }),
          'https://cdn.example.org/blob?X-Amz-Signature=abc': () => new Response('a'.repeat(100_000), { status: 200, headers: { 'content-length': '100000' } }),
          'https://data.example.org/evil': () => new Response(null, { status: 302, headers: { location: 'https://evil.example.net/x' } }),
          'https://data.example.org/gone': () => new Response('no', { status: 404 }),
        },
        calls,
      ),
      env: {},
    });
    g.register(manifest('a', ['data.example.org', 'cdn.example.org']), { 'data.example.org': { minIntervalMs: 0 }, 'cdn.example.org': { minIntervalMs: 0 } });
    const s = await g.stream('a', 'https://data.example.org/big');
    let n = 0;
    for await (const chunk of s.body) n += chunk.length;
    expect([n, s.bytes, s.url]).toEqual([100_000, 100_000, 'https://cdn.example.org/blob?[signed]']);
    await expect(g.stream('a', 'https://data.example.org/evil')).rejects.toMatchObject({ code: 'host-not-allowed' });
    await expect(g.stream('a', 'https://data.example.org/gone')).rejects.toMatchObject({ code: 'http', status: 404 });
    g.guardInvestigatedHost('cdn.example.org');
    await expect(g.stream('a', 'https://data.example.org/big')).rejects.toMatchObject({ code: 'investigated-host' });
  });

  it('takes a long transfer up again from the byte reached when the connection drops, and only with the exact range', async () => {
    const whole = new Uint8Array(100_000).map((_, i) => i % 251);
    /** A body that sends the first `upTo` bytes, then breaks as a reset connection does. */
    const breaking = (upTo: number) => {
      let sent = false;
      return new ReadableStream<Uint8Array>({
        pull(c) {
          // Erroring discards anything still queued, so the bytes go out on one pull and the break comes on the next.
          if (sent || !upTo) c.error(new TypeError('terminated'));
          else c.enqueue(whole.slice(0, upTo));
          sent = true;
        },
      });
    };
    const routes = (rangeAnswer: () => Response) => {
      let n = 0;
      return (async (url: string, init: { headers: Record<string, string> }) => {
        calls.push(init.headers.range ?? 'whole');
        if (url !== 'https://data.example.org/big') throw new TypeError('no route');
        if (!init.headers.range) return new Response(breaking(60_000), { status: 200, headers: { 'content-length': '100000' } });
        return n++ ? new Response(whole.slice(60_000), { status: 206, headers: { 'content-range': 'bytes 60000-99999/100000' } }) : rangeAnswer();
      }) as never;
    };
    let calls: string[] = [];
    const read = async (rangeAnswer: () => Response) => {
      calls = [];
      const g = new EgressGateway({ fetchImpl: routes(rangeAnswer), env: {} });
      g.register(manifest('a', ['data.example.org']), { 'data.example.org': { minIntervalMs: 0 } });
      const s = await fetchContext(g, { manifest: { id: 'a' } } as never, new Date()).streamBytes('https://data.example.org/big');
      const parts: Uint8Array[] = [];
      for await (const chunk of s.body) parts.push(chunk);
      return Buffer.concat(parts);
    };
    // Dropped twice: at 60,000 bytes, then again at 60,000 (the range breaks too), then served whole.
    const got = await read(() => new Response(breaking(0), { status: 206, headers: { 'content-range': 'bytes 60000-99999/100000' } }));
    expect(Buffer.compare(got, Buffer.from(whole))).toBe(0);
    expect(calls).toEqual(['whole', 'bytes=60000-', 'bytes=60000-']);
    // A server that ignores the range and starts again from byte 0 is refused, not appended.
    await expect(read(() => new Response(whole, { status: 200 }))).rejects.toThrow(/cut off at 60000 of 100000 bytes .*HTTP 200/);
  });

  it('never contacts a host under investigation, or any of its subdomains', async () => {
    const calls: Call[] = [];
    const g = gateway({ 'https://data.example.org/x': ok() }, calls);
    g.guardInvestigatedHost('example.org');
    await expect(g.fetch('a', 'https://data.example.org/x')).rejects.toMatchObject({ code: 'investigated-host' });
    expect(calls).toHaveLength(0);
    g.releaseInvestigatedHost('example.org');
    await expect(g.fetch('a', 'https://data.example.org/x')).resolves.toMatchObject({ status: 200 });
  });

  it('stops every lookup service while local-only is on, which it is from the start', async () => {
    const calls: Call[] = [];
    const g = gateway({ 'https://data.example.org/x': ok(), 'https://other.example.org/x': ok() }, calls);
    g.markLookup('a');
    expect(g.isLocalOnly()).toBe(true);
    await expect(g.fetch('a', 'https://data.example.org/x')).rejects.toMatchObject({ code: 'local-only' });
    // A source that is not a lookup service is unaffected.
    await expect(g.fetch('b', 'https://other.example.org/x')).resolves.toMatchObject({ status: 200 });
    g.setLocalOnly(false);
    await expect(g.fetch('a', 'https://data.example.org/x')).resolves.toMatchObject({ status: 200 });
    expect(calls.map((c) => c.url)).toEqual(['https://other.example.org/x', 'https://data.example.org/x']);
  });

  it('halts a strict host after an HTTP error until a person resets it', async () => {
    const calls: Call[] = [];
    const g = gateway({ 'https://other.example.org/x': () => new Response('no', { status: 403 }) }, calls);
    await expect(g.fetch('b', 'https://other.example.org/x')).rejects.toMatchObject({ code: 'http', status: 403 });
    await expect(g.fetch('b', 'https://other.example.org/x')).rejects.toMatchObject({ code: 'halted' });
    expect(calls).toHaveLength(1);
    expect(g.isHalted('other.example.org')).toMatch(/HTTP 403/);
    g.resetHalt('other.example.org');
    expect(g.isHalted('other.example.org')).toBeNull();
  });

  it('does not halt on a dropped connection', async () => {
    const g = gateway({});
    await expect(g.fetch('b', 'https://other.example.org/x')).rejects.toMatchObject({ code: 'network' });
    expect(g.isHalted('other.example.org')).toBeNull();
  });

  it('fills keys for the request but never stores them', async () => {
    const calls: Call[] = [];
    const g = gateway({ 'https://data.example.org/x?key=s3cr%2Bt': ok() }, calls, { API_KEY: 's3cr+t' });
    const res = await g.fetch('a', 'https://data.example.org/x?key={API_KEY}');
    expect(calls[0]!.url).toBe('https://data.example.org/x?key=s3cr%2Bt');
    expect(res.url).toBe('https://data.example.org/x?key={API_KEY}');
    expect(JSON.stringify(res)).not.toContain('s3cr');
  });

  it('refuses a request whose key is not set', async () => {
    const g = gateway({});
    await expect(g.fetch('a', 'https://data.example.org/x?key={API_KEY}')).rejects.toBeInstanceOf(EgressError);
    await expect(g.fetch('a', 'https://data.example.org/x?key={API_KEY}')).rejects.toMatchObject({ code: 'missing-secret' });
  });

  it('stores signed redirect targets without their signature', async () => {
    const g = gateway({
      'https://data.example.org/asset': () =>
        new Response(null, { status: 302, headers: { location: 'https://data.example.org/blob?X-Amz-Signature=abc&X-Amz-Expires=300' } }),
      'https://data.example.org/blob?X-Amz-Signature=abc&X-Amz-Expires=300': ok('zip'),
    });
    const res = await g.fetch('a', 'https://data.example.org/asset');
    expect(res.url).toBe('https://data.example.org/blob?[signed]');
  });

  it('drops cookies and credentials from returned headers, keeps the server date', async () => {
    const g = gateway({ 'https://data.example.org/x': ok('{}', { 'set-cookie': 'id=1', 'last-modified': 'Fri, 11 Dec 2026 07:33:39 GMT' }) });
    const res = await g.fetch('a', 'https://data.example.org/x');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.headers['last-modified']).toBeDefined();
    expect(res.serverDate).toBe('2026-12-11T18:00:00.000Z');
  });

  it('enforces an hourly budget', async () => {
    const g = new EgressGateway({ fetchImpl: fakeFetch({ 'https://data.example.org/x': ok() }), env: {} });
    g.register(manifest('a', ['data.example.org']), { 'data.example.org': { minIntervalMs: 0, maxPerHour: 2 } });
    await g.fetch('a', 'https://data.example.org/x');
    await g.fetch('a', 'https://data.example.org/x');
    await expect(g.fetch('a', 'https://data.example.org/x')).rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('keeps requests made at the same time one interval apart', async () => {
    const sent: number[] = [];
    const g = new EgressGateway({
      fetchImpl: (async () => {
        sent.push(Date.now());
        return new Response('{}', { status: 200 });
      }) as never,
      env: {},
    });
    g.register(manifest('a', ['data.example.org']), { 'data.example.org': { minIntervalMs: 40 } });
    await Promise.all([1, 2, 3, 4].map(() => g.fetch('a', 'https://data.example.org/x')));
    sent.sort((x, y) => x - y);
    for (let i = 1; i < sent.length; i++) expect(sent[i]! - sent[i - 1]!).toBeGreaterThanOrEqual(35);
  });
});
