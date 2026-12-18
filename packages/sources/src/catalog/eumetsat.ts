/**
 * Clouds now, in infrared, from Meteosat: EUMETSAT's satellites over
 * Europe and Africa (0°) and over the Indian Ocean (45.5° E), which see
 * what GOES and Himawari cannot: Europe, Africa, the Middle East and
 * Central Asia.
 *
 * Only the hourly scan is read (the one that starts on the hour), which
 * EUMETSAT's data policy makes Core data, free to share under CC BY 4.0.
 * The other three scans each hour are held under a personal licence and
 * never fetched.
 *
 * A whole scan is twelve channels in 271 MB. EUMETSAT's Data Tailor cuts
 * it on their side to the one channel wanted, 10.8 µm, in 18 MB of the
 * same native format: one job per scan, deleted once fetched.
 *
 * Signing in: an access token lasts 8 hours and is renewed from a refresh
 * token, and each renewal replaces the refresh token, so the new one is
 * kept (in user.db) and used next time. When there is none, or it is
 * refused, the app signs in afresh with the EUMETSAT username and password
 * from the environment, through EUMETSAT's own login page, as their client
 * EUMDAC 4 does. A cloud session starts with no user.db, so this is what
 * lets every session sign in by itself. A refresh token saved in the
 * environment still works, once.
 */
import { createHash, randomBytes } from 'node:crypto';
import { defineSource } from '../framework/define';
import { CookieJar, EgressError } from '../framework/egress';
import type { AssembleContext, SecretKeeper } from '../framework/types';
import { type IrMeta, type IrRecord, imageOf, irEndpoint, parseIr } from './geo-ir';
import { readSeviriNative } from './seviri';

export const EUMETSAT_TOKEN_URL = 'https://user.eumetsat.int/cas/oauth2.0/accessToken';
/** Where a sign-in with username and password starts: EUMETSAT's own login. */
export const EUMETSAT_AUTHORIZE_URL = 'https://user.eumetsat.int/cas/oidc/oidcAuthorize';
/** Where EUMETSAT sends the one-time code. Never fetched: the code is read from the redirect itself. */
const REDIRECT_URI = 'https://api.eumetsat.int/cli';
/** Every step of the login stays on this host; the password is sent nowhere else. */
const SIGN_IN_HOST = 'user.eumetsat.int';
const SEARCH = 'https://api.eumetsat.int/data/search-products/2.0.0/os';
const DOWNLOAD = 'https://api.eumetsat.int/data/download/2.0.0';
const TAILOR = 'https://api.eumetsat.int/epcs/2.0.0';

/** The EUMETSAT account the account holder saves in the environment: what lets every session sign in. */
export const EUMETSAT_USER_ENV = 'EUMETSAT_USERNAME';
export const EUMETSAT_PASSWORD_ENV = 'EUMETSAT_PASSWORD';
/** A refresh token saved in the environment instead: spent by its first renewal. */
export const EUMETSAT_REFRESH_ENV = 'EUMETSAT_REFRESH_TOKEN';
/** Where the renewed refresh token is kept. */
export const EUMETSAT_REFRESH_KEPT = 'eumetsat-refresh-token';

/** EUMETSAT's public client, as their own tools use it. */
const CLIENT_ID = 'api-public-auth-code';

/** Renew this long before the access token runs out. */
const RENEW_MARGIN_MS = 10 * 60_000;

type Ctx = Pick<AssembleContext, 'request' | 'secret' | 'keeper' | 'now'>;

interface Access {
  token: string;
  expiresAt: number;
}

let access: Access | null = null;
let renewing: Promise<string> | null = null;
/**
 * A username and password EUMETSAT refused, as a hash held in memory only:
 * not sent again until they change, so a wrong password is not tried every
 * hour (EUMETSAT may lock an account after repeated failures).
 */
let refusedLogin: string | null = null;

/** Forget the access token held in memory, and any refused login (for tests, and after a refusal). */
export function forgetEumetsatAccess(): void {
  access = null;
  refusedLogin = null;
}

const decode = (b: Uint8Array) => new TextDecoder().decode(b);
const TOKEN = /^[A-Za-z0-9._~+/=-]{16,4096}$/;

/**
 * An access token for the Data Store and Data Tailor, renewed when it has
 * under ten minutes left. One renewal at a time: two at once would each
 * spend the same refresh token.
 */
export async function eumetsatAccess(ctx: Ctx): Promise<string> {
  if (access && access.expiresAt - RENEW_MARGIN_MS > Date.now()) return access.token;
  renewing ??= renew(ctx).finally(() => {
    renewing = null;
  });
  return renewing;
}

interface Tokens {
  access: string;
  refresh: string | null;
  expiresIn: number;
}

async function renew(ctx: Ctx): Promise<string> {
  const keeper: SecretKeeper | undefined = ctx.keeper;
  const user = ctx.secret(EUMETSAT_USER_ENV);
  const password = ctx.secret(EUMETSAT_PASSWORD_ENV);
  const refused: string[] = [];
  // A refresh token is spent by its renewal, so one is used only where the new one can be kept.
  if (keeper) {
    const kept = keeper.get(EUMETSAT_REFRESH_KEPT);
    const given = ctx.secret(EUMETSAT_REFRESH_ENV) ?? null;
    for (const refresh of [...new Set([kept, given].filter((t): t is string => !!t))]) {
      const which = refresh === kept ? 'the kept refresh token' : `the one in ${EUMETSAT_REFRESH_ENV}`;
      try {
        return use(keeper, await tokens(ctx, { grant_type: 'refresh_token', refresh_token: refresh, client_id: CLIENT_ID }));
      } catch (e) {
        // A refused token is answered 400 or 401; anything else is not the token's fault, so stop here.
        if (e instanceof EgressError && (e.status === 400 || e.status === 401)) {
          refused.push(`${which} was refused (HTTP ${e.status})`);
          continue;
        }
        throw e;
      }
    }
  }
  if (user && password) return use(keeper, await signInWithPassword(ctx, user, password));
  const set = `Save ${EUMETSAT_USER_ENV} and ${EUMETSAT_PASSWORD_ENV} in the environment settings, and the app signs in by itself.`;
  if (refused.length) throw new Error(`EUMETSAT refused the sign-in: ${refused.join('; ')}. ${set}`);
  if (!keeper && ctx.secret(EUMETSAT_REFRESH_ENV)) throw new Error(`Renewing the EUMETSAT sign-in replaces its refresh token, and nothing here can keep the new one. It is renewed only by the app and the capture command. ${set}`);
  throw new Error(`No EUMETSAT sign-in. ${set}`);
}

/** Hold the new access token, and keep the new refresh token first of all: the one just used may no longer work. */
function use(keeper: SecretKeeper | undefined, t: Tokens): string {
  if (t.refresh && keeper) keeper.set(EUMETSAT_REFRESH_KEPT, t.refresh);
  access = { token: t.access, expiresAt: Date.now() + t.expiresIn * 1000 };
  return t.access;
}

/** Ask EUMETSAT's token service; the answer carries an access token and a new refresh token. */
async function tokens(ctx: Ctx, form: Record<string, string>): Promise<Tokens> {
  const r = await ctx.request(EUMETSAT_TOKEN_URL, {
    method: 'POST',
    accept: 'application/json',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  let body: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
  try {
    body = JSON.parse(decode(r.body)) as typeof body;
  } catch {
    throw new Error('EUMETSAT’s sign-in answered with something other than JSON.');
  }
  const { access_token: token, refresh_token: next, expires_in: expiresIn } = body;
  if (typeof token !== 'string' || !TOKEN.test(token) || typeof expiresIn !== 'number' || !(expiresIn > 0)) throw new Error('EUMETSAT’s sign-in answered without a usable access token.');
  return { access: token, refresh: typeof next === 'string' && TOKEN.test(next) ? next : null, expiresIn };
}

/** A step of the login, only ever on EUMETSAT's sign-in site. */
function onSignInHost(u: URL): string {
  if (u.protocol !== 'https:' || u.hostname !== SIGN_IN_HOST) throw new Error(`EUMETSAT’s login led to ${u.hostname}, off its sign-in site: stopped there.`);
  return u.toString();
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'", '#x2F': '/', '#47': '/' };
const unescapeHtml = (s: string) => s.replace(/&(#?[A-Za-z0-9]+);/g, (m, e: string) => ENTITIES[e] ?? (/^#\d+$/.test(e) ? String.fromCodePoint(Number(e.slice(1))) : /^#x[0-9a-f]+$/i.test(e) ? String.fromCodePoint(parseInt(e.slice(2), 16)) : m));

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) out[m[1]!.toLowerCase()] = unescapeHtml(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

/**
 * The login page's first form: where it is sent, and its hidden fields
 * (the one-time "execution" value above all). The page holds a second
 * form, for signing in with Google, which is left alone.
 */
export function loginForm(html: string): { action: string; hidden: Record<string, string> } | null {
  const open = /<form\b[^>]*>/i.exec(html);
  if (!open) return null;
  const close = html.indexOf('</form>', open.index);
  const inner = html.slice(open.index + open[0].length, close < 0 ? undefined : close);
  const hidden: Record<string, string> = {};
  for (const m of inner.matchAll(/<input\b[^>]*>/gi)) {
    const a = attributes(m[0]);
    if ((a.type ?? '').toLowerCase() === 'hidden' && a.name) hidden[a.name] = a.value ?? '';
  }
  if (!hidden.execution) return null;
  return { action: attributes(open[0]).action ?? '', hidden };
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Sign in as a person does, through EUMETSAT's login page, as EUMDAC 4 does:
 * open the authorisation address (with a PKCE challenge), fill in the
 * login form, follow its redirects on the sign-in site until one carries
 * the one-time code, then exchange the code for tokens. The password goes
 * only to the login form on user.eumetsat.int, and appears in no error,
 * log or record.
 */
async function signInWithPassword(ctx: Ctx, user: string, password: string): Promise<Tokens> {
  const fingerprint = createHash('sha256').update(`${user}\n${password}`).digest('hex');
  const refusal = `EUMETSAT refused the username and password in ${EUMETSAT_USER_ENV} and ${EUMETSAT_PASSWORD_ENV}`;
  if (refusedLogin === fingerprint) throw new Error(`${refusal} earlier; they are not sent again until they change.`);
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(64).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, scope: 'openid profile email', state, code_challenge: challenge, code_challenge_method: 'S256', response_mode: 'fragment' });
  const cookies = new CookieJar();

  // The login page, through the redirects that lead to it.
  let at = `${EUMETSAT_AUTHORIZE_URL}?${query}`;
  let page = await ctx.request(at, { accept: 'text/html', redirect: 'manual', cookies });
  for (let hop = 0; REDIRECTS.has(page.status) && page.headers.location; hop++) {
    if (hop >= 5) throw new Error('EUMETSAT’s login page could not be reached: too many redirects.');
    at = onSignInHost(new URL(page.headers.location, at));
    page = await ctx.request(at, { accept: 'text/html', redirect: 'manual', cookies });
  }
  const form = loginForm(decode(page.body));
  if (!form) throw new Error('EUMETSAT’s login page has changed: its sign-in form was not found.');
  const fields = new URLSearchParams({ ...form.hidden, _eventId: 'submit', username: user, password }).toString();
  const post = (url: string) => ctx.request(url, { method: 'POST', accept: 'text/html', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: fields, redirect: 'manual', cookies });

  at = onSignInHost(new URL(form.action || 'login', at));
  let r;
  try {
    r = await post(at);
  } catch (e) {
    // A wrong username or password is answered 401 (or 403) with the login page again.
    if (e instanceof EgressError && (e.status === 401 || e.status === 403)) {
      refusedLogin = fingerprint;
      throw new Error(`${refusal} (HTTP ${e.status}). Check them in the environment settings.`, { cause: e });
    }
    throw e;
  }
  for (let hop = 0; REDIRECTS.has(r.status) && r.headers.location; hop++) {
    if (hop >= 10) throw new Error('EUMETSAT’s login went through too many redirects.');
    const to = new URL(r.headers.location, at);
    const fragment = new URLSearchParams(to.hash.slice(1));
    const code = fragment.get('code');
    if (code) {
      if (`${to.origin}${to.pathname}` !== REDIRECT_URI || fragment.get('state') !== state) throw new Error('EUMETSAT’s login returned its code to another address, or with another state, than was asked: not used.');
      return tokens(ctx, { grant_type: 'authorization_code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, code, code_verifier: verifier });
    }
    at = onSignInHost(to);
    // 307 and 308 repeat the form where they point, as a browser would; the others are fetched.
    r = r.status === 307 || r.status === 308 ? await post(at) : await ctx.request(at, { accept: 'text/html', redirect: 'manual', cookies });
  }
  const text = decode(r.body).toLowerCase();
  if (text.includes('not recognised') || text.includes('invalid credentials')) {
    refusedLogin = fingerprint;
    throw new Error(`${refusal}. Check them in the environment settings.`);
  }
  throw new Error(`EUMETSAT’s login ended without a sign-in code (HTTP ${r.status}). It may be asking for something only a person can answer, such as new terms: sign in once at user.eumetsat.int.`);
}

/** An authorised request; a 401 drops the access token so the next run renews it. */
async function authorised(ctx: Ctx, url: string, init: Parameters<Ctx['request']>[1] = {}): Promise<Uint8Array> {
  const token = await eumetsatAccess(ctx);
  try {
    return (await ctx.request(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } })).body;
  } catch (e) {
    if (e instanceof EgressError && e.status === 401) forgetEumetsatAccess();
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* The newest hourly scan                                              */
/* ------------------------------------------------------------------ */

export interface SeviriProduct {
  id: string;
  /** Repeat cycle start and end, as the search states them. */
  start: string;
  end: string;
  /** When it reached the Data Store. */
  updated: string;
  /** The nominal slot: the hour, for an hourly scan. */
  slot: string;
}

const HOUR = 3_600_000;
const SLOT = 900_000;

/** Products as the search lists them, with their slot. */
export function productsOf(json: unknown): SeviriProduct[] {
  const features = (json as { features?: unknown })?.features;
  if (!Array.isArray(features)) throw new Error('the Data Store’s search answered without a list of products');
  return features.flatMap((f: { id?: unknown; properties?: { date?: unknown; updated?: unknown } }) => {
    const id = f?.id;
    const date = f?.properties?.date;
    if (typeof id !== 'string' || !/^MSG\d-SEVI-MSG15-0100-NA-\d{14}\.\d+Z-NA$/.test(id) || typeof date !== 'string') return [];
    const [start, end] = date.split('/');
    const s = Date.parse(start ?? '');
    const e = Date.parse(end ?? '');
    if (!Number.isFinite(s) || !Number.isFinite(e)) return [];
    const updated = typeof f.properties?.updated === 'string' ? f.properties.updated : '';
    return [{ id, start: new Date(s).toISOString(), end: new Date(e).toISOString(), updated, slot: new Date(Math.floor(s / SLOT) * SLOT).toISOString() }];
  });
}

/** The hourly scans: those whose repeat cycle is the one referenced to the hour (its slot starts on the hour). */
export const isHourly = (p: SeviriProduct) => Date.parse(p.slot) % HOUR === 0;

/** May this scan be shared? An hourly one, once it is an hour old (counted from its end, the later of the times it could be measured from). */
export const mayShare = (p: Pick<SeviriProduct, 'slot' | 'end'>, now: Date) => Date.parse(p.slot) % HOUR === 0 && now.getTime() - Date.parse(p.end) >= HOUR;

/** The newest hourly scan in the last three hours; for the repository, the newest that may be shared. */
export async function newestHourly(ctx: Pick<AssembleContext, 'fetchText' | 'now' | 'forRepository'>, collection: string): Promise<SeviriProduct> {
  const q = new URLSearchParams({ format: 'json', pi: collection, dtstart: new Date(ctx.now.getTime() - 3 * HOUR).toISOString(), dtend: ctx.now.toISOString(), c: '20', si: '0' });
  const products = productsOf(JSON.parse(await ctx.fetchText(`${SEARCH}?${q.toString()}`)));
  const hourly = products.filter((p) => isHourly(p) && (!ctx.forRepository || mayShare(p, ctx.now))).sort((a, b) => a.start.localeCompare(b.start));
  const newest = hourly.at(-1);
  if (!newest) throw new Error(`no hourly scan${ctx.forRepository ? ' over an hour old' : ''} in ${collection} in the last three hours (${products.length} scans listed)`);
  return newest;
}

/* ------------------------------------------------------------------ */
/* One channel, cut by the Data Tailor                                 */
/* ------------------------------------------------------------------ */

/** SEVIRI's native format, channel 9 (10.8 µm) alone. */
export const TAILOR_CHAIN = { product: 'HRSEVIRI', format: 'msgnative', filter: { bands: ['channel_9'] } } as const;

const POLL_MS = 10_000;
const POLL_LIMIT_MS = 10 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Job {
  status?: string;
  output_products?: unknown;
}

/** A job the Data Tailor ran and reported failed: worth one more try. */
export class TailorFailed extends Error {}

/** The job log's last error line, without the account number, addresses or paths it also holds. */
async function whyFailed(ctx: Ctx, id: string): Promise<string> {
  try {
    const log = (JSON.parse(decode(await authorised(ctx, `${TAILOR}/customisations/${id}/log`, { accept: 'application/json' }))) as { log_content?: unknown }).log_content;
    if (typeof log !== 'string') return '';
    const line = log.split('\n').filter((l) => / - (ERROR|CRITICAL) - /.test(l)).at(-1);
    const message = line?.replace(/^.* - (ERROR|CRITICAL) - /, '').replace(/\/[^\s]*/g, '[path]').replace(/\d{6,}/g, '[number]').replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, '[address]').trim();
    return message ? `: ${message.slice(0, 200)}` : '';
  } catch {
    return '';
  }
}

/**
 * Ask the Data Tailor for one channel of a product, wait for it, fetch it,
 * and delete the job whatever happens: jobs count against a small quota.
 */
export async function tailorChannel(ctx: Ctx, productUrl: string, opts: { pollMs?: number; limitMs?: number } = {}): Promise<{ name: string; bytes: Uint8Array; seconds: number }> {
  const started = Date.now();
  const form = new URLSearchParams({ product_paths: productUrl, chain_config: JSON.stringify(TAILOR_CHAIN) });
  const posted = JSON.parse(decode(await authorised(ctx, `${TAILOR}/customisations`, { method: 'POST', accept: 'application/json', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() }))) as { data?: unknown };
  const id = Array.isArray(posted.data) && typeof posted.data[0] === 'string' ? posted.data[0] : null;
  if (!id || !/^[a-z0-9]{4,32}$/.test(id)) throw new Error('the Data Tailor accepted the job without naming it');
  try {
    for (;;) {
      const job = (JSON.parse(decode(await authorised(ctx, `${TAILOR}/customisations/${id}`, { accept: 'application/json' }))) as Record<string, Job>)[id];
      const status = job?.status;
      if (status === 'DONE') {
        const outputs = Array.isArray(job?.output_products) ? job.output_products.filter((p): p is string => typeof p === 'string') : [];
        const path = outputs.find((p) => p.endsWith('.nat'));
        if (!path) throw new Error(`the Data Tailor finished without a native file (${outputs.length} outputs)`);
        const bytes = await authorised(ctx, `${TAILOR}/download?path=${encodeURIComponent(path)}`, { accept: 'application/octet-stream' });
        return { name: path.split('/').at(-1)!, bytes, seconds: Math.round((Date.now() - started) / 1000) };
      }
      if (status === 'FAILED' || status === 'KILLED' || status === 'INACTIVE') throw new TailorFailed(`the Data Tailor's job ended ${status}${await whyFailed(ctx, id)}`);
      if (Date.now() - started > (opts.limitMs ?? POLL_LIMIT_MS)) throw new Error(`the Data Tailor's job was still ${status ?? 'unknown'} after ${Math.round((Date.now() - started) / 60_000)} minutes`);
      await sleep(opts.pollMs ?? POLL_MS);
    }
  } finally {
    try {
      await authorised(ctx, `${TAILOR}/customisations/delete`, { method: 'PATCH', accept: 'application/json', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uuids: [id] }) });
    } catch {
      // Left behind, it is removed by EUMETSAT after a while; the next job still runs.
    }
  }
}

/* ------------------------------------------------------------------ */
/* The two sources                                                     */
/* ------------------------------------------------------------------ */

/**
 * The hourly scans in the Data Store from `from` to `to` (an archive
 * search; no sign-in), oldest first. For the repository, only those that
 * may be shared.
 */
export async function hourlyScans(ctx: Pick<AssembleContext, 'fetchText' | 'now' | 'forRepository'>, collection: string, from: Date, to: Date): Promise<SeviriProduct[]> {
  const q = new URLSearchParams({ format: 'json', pi: collection, dtstart: from.toISOString(), dtend: to.toISOString(), c: '100', si: '0' });
  const products = productsOf(JSON.parse(await ctx.fetchText(`${SEARCH}?${q.toString()}`)));
  return products.filter((p) => isHourly(p) && (!ctx.forRepository || mayShare(p, ctx.now))).sort((a, b) => a.start.localeCompare(b.start));
}

/** One hourly scan, cut to channel 9 by the Data Tailor (asked twice if it fails once), decoded and stored at 3 km. */
export async function tailoredScan(ctx: Ctx, collection: string, p: SeviriProduct): Promise<{ body: Uint8Array; meta: IrMeta; url: string; grid: ReturnType<typeof readSeviriNative>; bytes: number; sha256: string; seconds: number }> {
  if (!isHourly(p)) throw new Error(`the scan of ${p.slot} is not an hourly one: it is not fetched`);
  const url = productUrl(collection, p.id);
  // A job now and then fails on EUMETSAT's side and runs on a second asking.
  const t = await tailorChannel(ctx, url).catch((e: unknown) => {
    if (e instanceof TailorFailed) return tailorChannel(ctx, url);
    throw e;
  });
  const grid = readSeviriNative(t.bytes, t.name);
  if (grid.header.slot !== p.slot) throw new Error(`asked for the scan of ${p.slot}, the Data Tailor returned ${grid.header.slot}`);
  return { ...imageOf(grid, 1), url, grid, bytes: t.bytes.length, sha256: createHash('sha256').update(t.bytes).digest('hex'), seconds: t.seconds };
}

const productUrl = (collection: string, id: string) => `${DOWNLOAD}/collections/${encodeURIComponent(collection)}/products/${encodeURIComponent(id)}`;

/** Only an hourly scan more than an hour old may go into the repository: younger, it is held under a personal licence. */
export function bundleGuard(m: IrRecord, now: Date = new Date()): void {
  const slot = Math.floor(Date.parse(m.scanStart) / SLOT) * SLOT;
  if (slot % HOUR !== 0) throw new Error(`the scan of ${new Date(slot).toISOString()} is not an hourly one: it may not be shared`);
  if (now.getTime() - Date.parse(m.scanEnd) < HOUR) throw new Error(`the scan ended ${m.scanEnd}, under an hour ago: until it is an hour old it is held under a personal licence and is not bundled. Capture again after ${new Date(Date.parse(m.scanEnd) + HOUR).toISOString()}.`);
}

const EUMETSAT_TRAPS = [
  'Only the hourly scan (the repeat cycle that starts on the hour) is Core data under CC BY 4.0. The scans at 15, 30 and 45 minutes past are held under a personal licence, and so is any scan under an hour old: none of those is ever bundled.',
  'Each renewal of the sign-in replaces the refresh token; the new one is kept in user.db. A cloud session starts without user.db, so a refresh token saved in the environment works for one session only. With the username and password saved instead, the app signs in afresh through EUMETSAT’s login page (as EUMDAC 4 does), about six requests to user.eumetsat.int, whenever it holds no working token.',
  'The login page holds two forms: the first is the sign-in; the second, for Google, is left alone. Its one-time “execution” value and two cookies (a session and a server route) must go back with the form. The code comes back in the fragment of a redirect to https://api.eumetsat.int/cli, which is never fetched.',
  'Lines run from south to north and columns from east to west: the image is turned to north up and west left.',
  'The grid is centred on the equator at 0° or 45.5° E, and the images are resampled to it; the satellites stray from it. Meteosat-9, at 45.5° E, is in an inclined orbit: on 17 December 2026 it stood 7.5° north of the equator. Its true position comes from the orbit polynomials in each file, and view angles are measured from there.',
  'Where Meteosat-9 stands north of the equator, the far south of its grid lies beyond its true view: those pixels read as cold as 138 K, colder than any cloud. Pixels seen more than 85° from straight down, from the true position, are cleared; the coldest left is about 185 K.',
  'Calibration to effective radiance is stated in each file; the conversion to brightness temperature uses EUMETSAT’s published coefficients for each satellite.',
  'The Data Tailor masks the milliseconds of the sensing times in its text header ("XXX"); the times of each line are exact.',
  'Lines marked missing or corrupted (validity 2 or 3, both qualities 4) are left out, as satpy leaves them out.',
  'Multi-range requests to the Data Store fail (whole file, HTTP 500 or 400): only single byte ranges work.',
  'A Data Tailor job now and then ends FAILED and runs on a second asking; each job is deleted once fetched, as jobs count against a small quota.',
];

/** EUMETSAT's required credit, with the year of the data shown. */
export const meteosatCredit = (year: number) => `Contains modified EUMETSAT Meteosat data ${year}. Modified by Tesserae (one channel, recoded): not the original data, and not endorsed by EUMETSAT.`;

const EUMETSAT_POLICY = { minIntervalMs: 1_000, maxPerHour: 300 };

function meteosatSource(o: { id: string; name: string; collection: string; where: string; satellite: string }) {
  return defineSource<IrRecord>({
    manifest: {
      id: o.id,
      name: o.name,
      provider: 'EUMETSAT, Data Store and Data Tailor',
      homepage: 'https://data.eumetsat.int/',
      description: `The newest hourly full-disk infrared image from ${o.satellite}, ${o.where}: SEVIRI channel 9 (10.8 µm). Brightness temperature, so cloud shows by night as by day, colder meaning higher. Kept at 3 km, its own resolution, coded in 0.67 K steps.`,
      domains: ['geo', 'space'],
      evidenceKind: 'imagery',
      milestone: 'M8',
      status: 'live',
      hosts: ['api.eumetsat.int', 'user.eumetsat.int'],
      auth: { kind: 'account', env: [EUMETSAT_USER_ENV, EUMETSAT_PASSWORD_ENV], alternatives: [[EUMETSAT_REFRESH_ENV]], note: 'Free EUMETSAT account with both data licences accepted. The app signs in with its username and password through EUMETSAT’s login page, and keeps the renewed sign-in in user.db. A refresh token saved instead works once.' },
      cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 3_600, staleAfterSeconds: 3 * 3_600 },
      licence: {
        name: 'EUMETSAT Core data, CC BY 4.0 (hourly scans only)',
        url: 'https://www.eumetsat.int/eumetsat-data-licensing',
        // The year is the data's: the Imagery screen states it from the scan shown.
        attribution: meteosatCredit(new Date().getUTCFullYear()),
        redistribution: 'bundled',
        note: 'Hourly scans only, and only once over an hour old. The other scans are under a personal licence and are never fetched.',
      },
      storageClass: 'stream',
      defaults: { order: 'Newest first by sensing start.', pagination: 'OpenSearch pages of up to 20, by start index.' },
      traps: EUMETSAT_TRAPS,
    },
    hostPolicies: { 'api.eumetsat.int': EUMETSAT_POLICY, 'user.eumetsat.int': { minIntervalMs: 2_000, maxPerHour: 30 } },
    endpoints: [
      irEndpoint(
        `${SEARCH}?pi=${encodeURIComponent(o.collection)}`,
        'The newest hourly full disk, cut by EUMETSAT’s Data Tailor to channel 9 alone (18 MB of 271), decoded and stored at 3 km as a greyscale PNG with its navigation.',
        async (ctx) => {
          const p = await newestHourly(ctx, o.collection);
          const { body, meta, url, grid: g, bytes, seconds } = await tailoredScan(ctx, o.collection, p);
          const extra = [
            `Hourly scan ${p.id}, in the Data Store at ${p.updated}; cut by the Data Tailor to ${(bytes / 1e6).toFixed(1)} MB in ${seconds} s.`,
            g.lines.badLines ? `${g.lines.badLines} lines marked missing or corrupted were left out.` : '',
            `Grid centred on ${g.header.projectionLongitude}°.`,
          ];
          return { body, meta, url, extra: extra.filter(Boolean).join(' ') };
        },
        { sourceKm: 3, runsForSeconds: 180, bundleGuard: (m) => bundleGuard(m) },
      ),
    ],
    parse: (_e, body) => parseIr(body),
  });
}

export const meteosatIr = meteosatSource({ id: 'meteosat-0-ir', name: 'Clouds now, infrared: Meteosat 0°', collection: 'EO:EUM:DAT:MSG:HRSEVIRI', where: 'over Europe, Africa and the Atlantic', satellite: 'Meteosat at 0°' });
export const meteosatIodcIr = meteosatSource({ id: 'meteosat-iodc-ir', name: 'Clouds now, infrared: Meteosat Indian Ocean', collection: 'EO:EUM:DAT:MSG:HRSEVIRI-IODC', where: 'over the Middle East, Central Asia and the Indian Ocean', satellite: 'Meteosat at 45.5° E' });
