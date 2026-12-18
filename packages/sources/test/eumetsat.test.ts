/**
 * Meteosat's way in: the sign-in that replaces its refresh token on each
 * renewal, the sign-in with username and password through EUMETSAT's real
 * login page (test/fixtures/eumetsat), the search for the newest hourly
 * scan (a real answer of the Data Store's open search, test/fixtures/seviri),
 * and the Data Tailor job that cuts a scan to one channel. The network is
 * faked: what EUMETSAT answers is modelled on what it answered on 17 and
 * 18 December 2026.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SourceManifest } from '@tesserae/core';
import { bundleGuard, EUMETSAT_AUTHORIZE_URL, EUMETSAT_REFRESH_KEPT, EUMETSAT_TOKEN_URL, eumetsatAccess, forgetEumetsatAccess, isHourly, loginForm, mayShare, meteosatIr, newestHourly, productsOf, tailorChannel, TailorFailed, TAILOR_CHAIN } from '../src/catalog/eumetsat';
import type { IrRecord } from '../src/catalog/geo-ir';
import { fetchContext } from '../src/framework/capture';
import { credentialsPresent } from '../src/framework/define';
import { EgressGateway } from '../src/framework/egress';
import type { AssembleContext, SecretKeeper } from '../src/framework/types';

const SEARCH = readFileSync(join(__dirname, 'fixtures/seviri/search-hrseviri-20261217.json'), 'utf8');
const LOGIN_PAGE = readFileSync(join(__dirname, 'fixtures/eumetsat/login-page-20261218.html'), 'utf8');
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

describe('signing in with the username and password', () => {
  const LOGIN = 'https://user.eumetsat.int/cas/login';
  const CALLBACK = 'https://user.eumetsat.int/cas/oauth2.0/callbackAuthorize';
  const PASSWORD = 'correct horse battery staple';
  const ACCOUNT = { EUMETSAT_USERNAME: 'someone', EUMETSAT_PASSWORD: PASSWORD };

  /** EUMETSAT's sign-in site as it behaved on 18 December 2026: authorise, log in, call back, authorise again with the code. */
  function cas(opts: { offSite?: string; state?: string } = {}) {
    let asked: URLSearchParams | null = null;
    const redirect = (location: string, cookies: string[] = []) => new Response(null, { status: 302, headers: [['location', location], ...cookies.map((c): [string, string] => ['set-cookie', c])] });
    const routes: Record<string, Route> = {
      [`GET ${EUMETSAT_AUTHORIZE_URL}`]: (c) => {
        const q = new URL(c.url).searchParams;
        asked ??= q;
        if (c.headers.cookie?.includes('TGC=granted')) return redirect(`https://api.eumetsat.int/cli#code=OC-1-one-time&state=${encodeURIComponent(opts.state ?? asked.get('state')!)}`);
        return redirect(`${LOGIN}?service=${encodeURIComponent(`${CALLBACK}?client_id=api-public-auth-code`)}`, ['sticky-session-route=r1; Path=/cas; Secure; HttpOnly', 'DISSESSIONOauthOidcServerSupport=s1; Path=/cas; SameSite=None; Secure']);
      },
      [`GET ${LOGIN}`]: () => new Response(LOGIN_PAGE, { status: 200, headers: [['content-type', 'text/html;charset=UTF-8'], ['set-cookie', 'TGC=""; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:10 GMT; Path=/cas']] }),
      [`POST ${LOGIN}`]: (c) => {
        const f = new URLSearchParams(c.body);
        if (f.get('password') !== PASSWORD) return new Response(LOGIN_PAGE, { status: 401 });
        if (opts.offSite) return redirect(opts.offSite);
        return redirect(`${CALLBACK}?client_id=api-public-auth-code&ticket=ST-1`, ['TGC=granted; Path=/cas; Secure; HttpOnly']);
      },
      [`GET ${CALLBACK}`]: () => redirect(`${EUMETSAT_AUTHORIZE_URL}?${asked}`),
      [`POST ${EUMETSAT_TOKEN_URL}`]: (c) => {
        const f = new URLSearchParams(c.body);
        if (f.get('grant_type') === 'refresh_token') return new Response('{"error":"invalid_grant"}', { status: 400 });
        const challenge = createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
        if (f.get('code') !== 'OC-1-one-time' || challenge !== asked?.get('code_challenge') || f.get('redirect_uri') !== 'https://api.eumetsat.int/cli') return new Response('{"error":"invalid_grant"}', { status: 400 });
        return renewed(7)();
      },
    };
    return routes;
  }

  it('reads the sign-in form from EUMETSAT’s real login page, and not the Google one beside it', () => {
    expect(loginForm(LOGIN_PAGE)).toEqual({ action: 'login', hidden: { execution: 'one-time-value-removed', _eventId: 'submit', geolocation: '' } });
    expect(loginForm('<html><body>Service unavailable</body></html>')).toBeNull();
  });

  it('logs in as EUMDAC does, carrying the cookies, and keeps the refresh token it is given', async () => {
    const { ctx, calls, store } = setup(cas(), ACCOUNT);
    expect(await eumetsatAccess(ctx)).toBe('access-token-number-7');
    expect(store.get(EUMETSAT_REFRESH_KEPT)).toBe('refresh-token-number-7');
    expect(calls.map((c) => `${c.method} ${c.url.split('?')[0]}`)).toEqual([`GET ${EUMETSAT_AUTHORIZE_URL}`, `GET ${LOGIN}`, `POST ${LOGIN}`, `GET ${CALLBACK}`, `GET ${EUMETSAT_AUTHORIZE_URL}`, `POST ${EUMETSAT_TOKEN_URL}`]);
    const q = new URL(calls[0]!.url).searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ response_type: 'code', client_id: 'api-public-auth-code', redirect_uri: 'https://api.eumetsat.int/cli', scope: 'openid profile email', code_challenge_method: 'S256', response_mode: 'fragment' });
    // The form goes back with its one-time value and the cookies the site set; the cleared one is not sent.
    const login = calls[2]!;
    expect(Object.fromEntries(new URLSearchParams(login.body))).toEqual({ execution: 'one-time-value-removed', _eventId: 'submit', geolocation: '', username: 'someone', password: PASSWORD });
    expect(login.headers.cookie).toBe('sticky-session-route=r1; DISSESSIONOauthOidcServerSupport=s1');
    expect(calls[3]!.headers.cookie).toContain('TGC=granted');
    // The password goes to the login form alone, and only on the sign-in site; the code's address is never fetched.
    expect(calls.filter((c) => c.body?.includes(encodeURIComponent(PASSWORD).replace(/%20/g, '+'))).map((c) => c.url)).toEqual([LOGIN]);
    expect(calls.every((c) => new URL(c.url).hostname === 'user.eumetsat.int')).toBe(true);
    // Held for 8 hours.
    await eumetsatAccess(ctx);
    expect(calls).toHaveLength(6);
  });

  it('tries the kept refresh token first, and logs in only when it is refused', async () => {
    const works = setup({ [`POST ${EUMETSAT_TOKEN_URL}`]: renewed(8) }, ACCOUNT, 'refresh-token-number-1');
    expect(await eumetsatAccess(works.ctx)).toBe('access-token-number-8');
    expect(works.calls).toHaveLength(1);
    forgetEumetsatAccess();
    const refused = setup(cas(), ACCOUNT, 'refresh-token-number-1');
    expect(await eumetsatAccess(refused.ctx)).toBe('access-token-number-7');
    expect(refused.calls[0]!.body).toContain('grant_type=refresh_token');
    expect(refused.calls).toHaveLength(7);
  });

  it('signs in even where nothing can keep a refresh token, since the password needs none spent', async () => {
    const { ctx, calls } = setup(cas(), { ...ACCOUNT, EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' });
    const { keeper: _k, ...without } = ctx;
    expect(await eumetsatAccess(without)).toBe('access-token-number-7');
    expect(calls.some((c) => c.body?.includes('refresh-token-number-0'))).toBe(false);
  });

  it('says a wrong password is refused, without saying it, and does not send it again', async () => {
    const { ctx, calls } = setup(cas(), { ...ACCOUNT, EUMETSAT_PASSWORD: 'wrong password' });
    const err = await eumetsatAccess(ctx).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toMatch(/EUMETSAT refused the username and password in EUMETSAT_USERNAME and EUMETSAT_PASSWORD \(HTTP 401\)/);
    expect(err?.message).not.toMatch(/wrong|someone/);
    const sent = calls.length;
    await expect(eumetsatAccess(ctx)).rejects.toThrow(/not sent again until they change/);
    expect(calls).toHaveLength(sent);
  });

  it('stops where the login leads off EUMETSAT’s sign-in site, or comes back with another state', async () => {
    const off = setup(cas({ offSite: 'https://elsewhere.example/collect' }), ACCOUNT);
    await expect(eumetsatAccess(off.ctx)).rejects.toThrow(/led to elsewhere\.example, off its sign-in site/);
    expect(off.calls.some((c) => c.url.includes('elsewhere'))).toBe(false);
    forgetEumetsatAccess();
    const state = setup(cas({ state: 'not-the-one-sent' }), ACCOUNT);
    await expect(eumetsatAccess(state.ctx)).rejects.toThrow(/another state/);
    expect(state.calls.some((c) => c.url === EUMETSAT_TOKEN_URL)).toBe(false);
  });

  it('counts the source as signed in with the username and password, or with a saved token', () => {
    const m = meteosatIr.manifest;
    expect(credentialsPresent(m, ACCOUNT)).toBe(true);
    expect(credentialsPresent(m, { EUMETSAT_REFRESH_TOKEN: 'refresh-token-number-0' })).toBe(true);
    expect(credentialsPresent(m, { EUMETSAT_USERNAME: 'someone' })).toBe(false);
    expect(credentialsPresent(m, {})).toBe(false);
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
