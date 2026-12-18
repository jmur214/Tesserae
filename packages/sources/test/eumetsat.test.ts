/**
 * Meteosat's way in: the sign-in that replaces its refresh token on each
 * renewal, the search for the newest hourly scan (a real answer of the
 * Data Store's open search, test/fixtures/seviri), and the Data Tailor job
 * that cuts a scan to one channel. The network is faked: what EUMETSAT
 * answers is modelled on what it answered on 17 December 2026.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SourceManifest } from '@tesserae/core';
import { bundleGuard, EUMETSAT_REFRESH_KEPT, EUMETSAT_TOKEN_URL, eumetsatAccess, forgetEumetsatAccess, isHourly, mayShare, newestHourly, productsOf, tailorChannel, TailorFailed, TAILOR_CHAIN } from '../src/catalog/eumetsat';
import type { IrRecord } from '../src/catalog/geo-ir';
import { fetchContext } from '../src/framework/capture';
import { EgressGateway } from '../src/framework/egress';
import type { AssembleContext, SecretKeeper } from '../src/framework/types';

const SEARCH = readFileSync(join(__dirname, 'fixtures/seviri/search-hrseviri-20261217.json'), 'utf8');
const TAILOR = 'https://api.eumetsat.int/epcs/2.0.0';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
}
type Route = (call: Call) => Response;

function setup(routes: Record<string, Route>, env: Record<string, string> = {}, kept: string | null = null) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: { method?: string; headers: Record<string, string>; body?: string }) => {
    const call = { method: init.method ?? 'GET', url, headers: init.headers, body: init.body };
    calls.push(call);
    const route = routes[`${call.method} ${url.split('?')[0]}`];
    if (!route) throw new TypeError(`fetch failed: no route for ${call.method} ${url}`);
    return route(call);
  }) as never;
  const g = new EgressGateway({ fetchImpl, env });
  const manifest = { id: 'meteosat-0-ir', hosts: ['api.eumetsat.int', 'user.eumetsat.int'] } as unknown as SourceManifest;
  g.register(manifest, { 'api.eumetsat.int': { minIntervalMs: 0 }, 'user.eumetsat.int': { minIntervalMs: 0 } });
  const store = new Map<string, string>(kept ? [[EUMETSAT_REFRESH_KEPT, kept]] : []);
  const keeper: SecretKeeper = { get: (n) => store.get(n) ?? null, set: (n, v) => void store.set(n, v) };
  const base = fetchContext(g, { manifest } as never, new Date('2026-12-17T23:20:00Z'));
  const ctx: AssembleContext = { ...base, secret: (n) => env[n], keeper };
  return { ctx, calls, store };
}

const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const renewed = (n: number) => json({ access_token: `access-token-number-${n}`, refresh_token: `refresh-token-number-${n}`, expires_in: 28_800, token_type: 'Bearer' });

beforeEach(() => forgetEumetsatAccess());

describe('the EUMETSAT sign-in', () => {
  it('renews with the kept refresh token, keeps the one that replaces it, and holds the access token', async () => {
    const { ctx, calls, store } = setup({ [`POST ${EUMETSAT_TOKEN_URL}`]: renewed(2) }, { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' }, 'refresh-token-number-1');
    expect(await eumetsatAccess(ctx)).toBe('access-token-number-2');
    expect(store.get(EUMETSAT_REFRESH_KEPT)).toBe('refresh-token-number-2');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-token-number-1', client_id: 'api-public-auth-code' });
    // Held for 8 hours: the next ask makes no request.
    expect(await eumetsatAccess(ctx)).toBe('access-token-number-2');
    expect(calls).toHaveLength(1);
  });

  it('renews once when asked twice at the same time, since each renewal spends the token it uses', async () => {
    const { ctx, calls } = setup({ [`POST ${EUMETSAT_TOKEN_URL}`]: renewed(3) }, { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' });
    const [a, b] = await Promise.all([eumetsatAccess(ctx), eumetsatAccess(ctx)]);
    expect([a, b]).toEqual(['access-token-number-3', 'access-token-number-3']);
    expect(calls).toHaveLength(1);
  });

  it('falls back to the token in the environment when the kept one is refused', async () => {
    const { ctx, calls, store } = setup(
      { [`POST ${EUMETSAT_TOKEN_URL}`]: (c) => (c.body!.includes('number-1') ? new Response('{"error":"invalid_grant"}', { status: 400 }) : renewed(4)()) },
      { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' },
      'refresh-token-number-1',
    );
    expect(await eumetsatAccess(ctx)).toBe('access-token-number-4');
    expect(calls).toHaveLength(2);
    expect(store.get(EUMETSAT_REFRESH_KEPT)).toBe('refresh-token-number-4');
  });

  it('says plainly when every token is refused, naming none of them', async () => {
    const { ctx } = setup({ [`POST ${EUMETSAT_TOKEN_URL}`]: () => new Response('{"error":"invalid_grant"}', { status: 400 }) }, { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' }, 'refresh-token-number-1');
    const err = await eumetsatAccess(ctx).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toMatch(/EUMETSAT refused the sign-in: the kept refresh token was refused \(HTTP 400\); the one in EUMETSAT_REFRESH_TOKEN was refused \(HTTP 400\)/);
    expect(err?.message).not.toMatch(/number-/);
  });

  it('never renews where the new token could not be kept', async () => {
    const { ctx, calls } = setup({ [`POST ${EUMETSAT_TOKEN_URL}`]: renewed(5) }, { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' });
    const { keeper: _k, ...without } = ctx;
    await expect(eumetsatAccess(without)).rejects.toThrow(/nothing here can keep the new one/);
    expect(calls).toHaveLength(0);
  });
});

describe('the newest hourly scan', () => {
  it('reads the search and knows the hourly scan by its slot', () => {
    const products = productsOf(JSON.parse(SEARCH));
    expect(products.map((p) => p.slot.slice(11, 16))).toEqual(['22:15', '22:00', '21:45', '21:30', '21:15']);
    expect(products.filter(isHourly).map((p) => p.id)).toEqual(['MSG3-SEVI-MSG15-0100-NA-20261217221243.019000000Z-NA']);
    expect(products[1]).toMatchObject({ start: '2026-12-17T22:00:10.264Z', end: '2026-12-17T22:12:43.019Z', updated: '2026-12-17T22:13:26.333Z' });
  });

  it('asks for the last three hours and takes the newest hourly scan, or for the repository the newest over an hour old', async () => {
    const asked: string[] = [];
    const ctx = { now: new Date('2026-12-17T22:40:00Z'), fetchText: async (u: string) => (asked.push(u), SEARCH) };
    expect((await newestHourly(ctx, 'EO:EUM:DAT:MSG:HRSEVIRI')).slot).toBe('2026-12-17T22:00:00.000Z');
    const q = new URL(asked[0]!).searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ format: 'json', pi: 'EO:EUM:DAT:MSG:HRSEVIRI', dtstart: '2026-12-17T19:40:00.000Z', dtend: '2026-12-17T22:40:00.000Z' });
    // At 22:40 the 22:00 scan is under an hour old: not for the repository.
    await expect(newestHourly({ ...ctx, forRepository: true }, 'EO:EUM:DAT:MSG:HRSEVIRI')).rejects.toThrow(/no hourly scan over an hour old/);
    expect((await newestHourly({ ...ctx, now: new Date('2026-12-17T23:13:00Z'), forRepository: true }, 'EO:EUM:DAT:MSG:HRSEVIRI')).slot).toBe('2026-12-17T22:00:00.000Z');
  });

  it('shares only an hourly scan an hour after it ended', () => {
    const p = productsOf(JSON.parse(SEARCH))[1]!;
    expect(mayShare(p, new Date('2026-12-17T23:12:00Z'))).toBe(false);
    expect(mayShare(p, new Date('2026-12-17T23:13:00Z'))).toBe(true);
    expect(mayShare(productsOf(JSON.parse(SEARCH))[0]!, new Date('2026-12-18T12:00:00Z'))).toBe(false);
    const m = { scanStart: '2026-12-17T22:00:26.234Z', scanEnd: '2026-12-17T22:12:27.348Z' } as IrRecord;
    expect(() => bundleGuard(m, new Date('2026-12-17T23:00:00Z'))).toThrow(/under an hour ago/);
    expect(() => bundleGuard(m, new Date('2026-12-17T23:13:00Z'))).not.toThrow();
    expect(() => bundleGuard({ ...m, scanStart: '2026-12-17T22:15:10.000Z' }, new Date('2026-12-18T12:00:00Z'))).toThrow(/not an hourly one/);
  });
});

describe('the Data Tailor', () => {
  const product = 'https://api.eumetsat.int/data/download/2.0.0/collections/EO%3AEUM%3ADAT%3AMSG%3AHRSEVIRI/products/MSG3-SEVI-MSG15-0100-NA-20261217221243.019000000Z-NA';
  const out = 'HRSEVIRI-F-9bbed15b/MSG3-SEVI-MSG15-0100-NA-20261217221243.019000000Z-NA.subset.nat';
  const signIn = { [`POST ${EUMETSAT_TOKEN_URL}`]: renewed(6) };

  it('asks for one channel, waits, fetches it and deletes the job', async () => {
    let polls = 0;
    const { ctx, calls } = setup(
      {
        ...signIn,
        [`POST ${TAILOR}/customisations`]: json({ total: 1, data: ['9bbed15b'] }),
        [`GET ${TAILOR}/customisations/9bbed15b`]: () => json({ '9bbed15b': polls++ < 2 ? { status: 'RUNNING', progress: 50 } : { status: 'DONE', progress: 100, output_products: [out] } })(),
        [`GET ${TAILOR}/download`]: () => new Response(new Uint8Array([1, 2, 3])),
        [`PATCH ${TAILOR}/customisations/delete`]: json({ total: 1 }),
      },
      { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' },
    );
    const t = await tailorChannel(ctx, product, { pollMs: 1 });
    expect(t.name).toBe('MSG3-SEVI-MSG15-0100-NA-20261217221243.019000000Z-NA.subset.nat');
    expect([...t.bytes]).toEqual([1, 2, 3]);
    expect(calls.map((c) => `${c.method} ${c.url.replace(TAILOR, '')}`)).toEqual([
      `POST ${EUMETSAT_TOKEN_URL}`,
      'POST /customisations',
      'GET /customisations/9bbed15b',
      'GET /customisations/9bbed15b',
      'GET /customisations/9bbed15b',
      `GET /download?path=${encodeURIComponent(out)}`,
      'PATCH /customisations/delete',
    ]);
    const posted = Object.fromEntries(new URLSearchParams(calls[1]!.body));
    expect(posted).toEqual({ product_paths: product, chain_config: JSON.stringify(TAILOR_CHAIN) });
    expect(JSON.parse(posted.chain_config!)).toEqual({ product: 'HRSEVIRI', format: 'msgnative', filter: { bands: ['channel_9'] } });
    expect(calls.slice(1).every((c) => c.headers.authorization === 'Bearer access-token-number-6')).toBe(true);
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual({ uuids: ['9bbed15b'] });
  });

  it('says why a job failed, without the account number or addresses its log holds, and still deletes it', async () => {
    const log = [
      '2026-12-17 23:18:50 - PROCESSING.chain_runner[244] - INFO - user: 108029183220598852858',
      '2026-12-17 23:18:50 - PROCESSING.chain_runner[241] - INFO - WORKER: tcp://10.0.1.106:38333',
      '2026-12-17 23:19:03 - PROCESSING.chain_runner[600] - ERROR - Step FORMAT failed for /var/dtws/users/108029183220598852858/x.nat on 10.0.1.106:38333',
    ].join('\n\n');
    const { ctx, calls } = setup(
      {
        ...signIn,
        [`POST ${TAILOR}/customisations`]: json({ total: 1, data: ['15ca61c9'] }),
        [`GET ${TAILOR}/customisations/15ca61c9`]: json({ '15ca61c9': { status: 'FAILED' } }),
        [`GET ${TAILOR}/customisations/15ca61c9/log`]: json({ log_content: log }),
        [`PATCH ${TAILOR}/customisations/delete`]: json({ total: 1 }),
      },
      { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' },
    );
    const err = await tailorChannel(ctx, product, { pollMs: 1 }).then(
      () => null,
      (e: Error) => e,
    );
    expect(err).toBeInstanceOf(TailorFailed);
    expect(err!.message).toBe("the Data Tailor's job ended FAILED: Step FORMAT failed for [path] on [address]");
    expect(calls.at(-1)!.method).toBe('PATCH');
  });
});

describe('requests that carry a body', () => {
  it('are sent as asked and never follow a redirect', async () => {
    const { ctx, calls } = setup({
      'POST https://api.eumetsat.int/a': json({ ok: true }),
      'POST https://api.eumetsat.int/moved': () => new Response(null, { status: 307, headers: { location: 'https://api.eumetsat.int/a' } }),
    });
    const r = await ctx.request('https://api.eumetsat.int/a', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'hello' });
    expect(r.status).toBe(200);
    expect(calls[0]).toMatchObject({ method: 'POST', body: 'hello' });
    await expect(ctx.request('https://api.eumetsat.int/moved', { method: 'POST', body: 'hello' })).rejects.toThrow(/redirected a POST request, which is never followed/);
    expect(calls).toHaveLength(2);
  });
});
