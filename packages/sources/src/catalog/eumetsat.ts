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
 * The sign-in is a refresh token, renewed for an access token that lasts
 * 8 hours. Each renewal replaces the refresh token, so the new one is kept
 * (in user.db) and used next time; the one in the environment is the
 * first, and the fallback.
 */
import { defineSource } from '../framework/define';
import { EgressError } from '../framework/egress';
import type { AssembleContext, SecretKeeper } from '../framework/types';
import { type IrRecord, imageOf, irEndpoint, parseIr } from './geo-ir';
import { readSeviriNative } from './seviri';

export const EUMETSAT_TOKEN_URL = 'https://user.eumetsat.int/cas/oauth2.0/accessToken';
const SEARCH = 'https://api.eumetsat.int/data/search-products/2.0.0/os';
const DOWNLOAD = 'https://api.eumetsat.int/data/download/2.0.0';
const TAILOR = 'https://api.eumetsat.int/epcs/2.0.0';

/** The refresh token the account holder saves in the environment. */
export const EUMETSAT_REFRESH_ENV = 'EUMETSAT_REFRESH_TOKEN';
/** Where the renewed refresh token is kept. */
export const EUMETSAT_REFRESH_KEPT = 'eumetsat-refresh-token';

/** EUMETSAT's public client for refresh tokens, as their own tools use it. */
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

/** Forget the access token held in memory (for tests, and after a refusal). */
export function forgetEumetsatAccess(): void {
  access = null;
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

async function renew(ctx: Ctx): Promise<string> {
  const keeper: SecretKeeper | undefined = ctx.keeper;
  // Renewing replaces the refresh token: with nowhere to keep the new one, the sign-in would be spent.
  if (!keeper) throw new Error('Renewing the EUMETSAT sign-in replaces its refresh token, and nothing here can keep the new one. It is renewed only by the app and the capture command.');
  const kept = keeper.get(EUMETSAT_REFRESH_KEPT);
  const given = ctx.secret(EUMETSAT_REFRESH_ENV) ?? null;
  const tries = [...new Set([kept, given].filter((t): t is string => !!t))];
  if (!tries.length) throw new Error(`No EUMETSAT sign-in: ${EUMETSAT_REFRESH_ENV} is not set.`);
  const refused: string[] = [];
  for (const refresh of tries) {
    const which = refresh === kept ? 'the kept refresh token' : `the one in ${EUMETSAT_REFRESH_ENV}`;
    let r;
    try {
      r = await ctx.request(EUMETSAT_TOKEN_URL, {
        method: 'POST',
        accept: 'application/json',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: CLIENT_ID }).toString(),
      });
    } catch (e) {
      // A refused token is answered 400 or 401; anything else is not the token's fault, so stop here.
      if (e instanceof EgressError && (e.status === 400 || e.status === 401)) {
        refused.push(`${which} was refused (HTTP ${e.status})`);
        continue;
      }
      throw e;
    }
    let body: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
    try {
      body = JSON.parse(decode(r.body)) as typeof body;
    } catch {
      throw new Error('EUMETSAT’s sign-in answered with something other than JSON.');
    }
    const { access_token: token, refresh_token: next, expires_in: expiresIn } = body;
    if (typeof token !== 'string' || !TOKEN.test(token) || typeof expiresIn !== 'number' || !(expiresIn > 0)) throw new Error('EUMETSAT’s sign-in answered without a usable access token.');
    // Keep the new refresh token before anything else: the one just used may no longer work.
    if (typeof next === 'string' && TOKEN.test(next)) keeper.set(EUMETSAT_REFRESH_KEPT, next);
    access = { token, expiresAt: Date.now() + expiresIn * 1000 };
    return token;
  }
  throw new Error(`EUMETSAT refused the sign-in: ${refused.join('; ')}. Renew it on EUMETSAT’s site and save the new refresh token as ${EUMETSAT_REFRESH_ENV}.`);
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

const productUrl = (collection: string, id: string) => `${DOWNLOAD}/collections/${encodeURIComponent(collection)}/products/${encodeURIComponent(id)}`;

/** Only an hourly scan more than an hour old may go into the repository: younger, it is held under a personal licence. */
export function bundleGuard(m: IrRecord, now: Date = new Date()): void {
  const slot = Math.floor(Date.parse(m.scanStart) / SLOT) * SLOT;
  if (slot % HOUR !== 0) throw new Error(`the scan of ${new Date(slot).toISOString()} is not an hourly one: it may not be shared`);
  if (now.getTime() - Date.parse(m.scanEnd) < HOUR) throw new Error(`the scan ended ${m.scanEnd}, under an hour ago: until it is an hour old it is held under a personal licence and is not bundled. Capture again after ${new Date(Date.parse(m.scanEnd) + HOUR).toISOString()}.`);
}

const EUMETSAT_TRAPS = [
  'Only the hourly scan (the repeat cycle that starts on the hour) is Core data under CC BY 4.0. The scans at 15, 30 and 45 minutes past are held under a personal licence, and so is any scan under an hour old: none of those is ever bundled.',
  'Each renewal of the sign-in replaces the refresh token; the new one is kept in user.db. The one saved in the environment is used only while none is kept, or if the kept one is refused.',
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
      auth: { kind: 'account', env: [EUMETSAT_REFRESH_ENV], note: 'Free EUMETSAT account with both data licences accepted. A refresh token, renewed by the app; the renewed one is kept in user.db.' },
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
    hostPolicies: { 'api.eumetsat.int': EUMETSAT_POLICY, 'user.eumetsat.int': { minIntervalMs: 5_000, maxPerHour: 12 } },
    endpoints: [
      irEndpoint(
        `${SEARCH}?pi=${encodeURIComponent(o.collection)}`,
        'The newest hourly full disk, cut by EUMETSAT’s Data Tailor to channel 9 alone (18 MB of 271), decoded and stored at 3 km as a greyscale PNG with its navigation.',
        async (ctx) => {
          const p = await newestHourly(ctx, o.collection);
          const url = productUrl(o.collection, p.id);
          // A job now and then fails on EUMETSAT's side and runs on a second asking.
          const t = await tailorChannel(ctx, url).catch((e: unknown) => {
            if (e instanceof TailorFailed) return tailorChannel(ctx, url);
            throw e;
          });
          const g = readSeviriNative(t.bytes, t.name);
          if (g.header.slot !== p.slot) throw new Error(`asked for the scan of ${p.slot}, the Data Tailor returned ${g.header.slot}`);
          const r = imageOf(g, 1);
          const extra = [
            `Hourly scan ${p.id}, in the Data Store at ${p.updated}; cut by the Data Tailor to ${(t.bytes.length / 1e6).toFixed(1)} MB in ${t.seconds} s.`,
            g.lines.badLines ? `${g.lines.badLines} lines marked missing or corrupted were left out.` : '',
            `Grid centred on ${g.header.projectionLongitude}°.`,
          ];
          return { ...r, url, extra: extra.filter(Boolean).join(' ') };
        },
        { sourceKm: 3, runsForSeconds: 180, bundleGuard: (m) => bundleGuard(m) },
      ),
    ],
    parse: (_e, body) => parseIr(body),
  });
}

export const meteosatIr = meteosatSource({ id: 'meteosat-0-ir', name: 'Clouds now, infrared: Meteosat 0°', collection: 'EO:EUM:DAT:MSG:HRSEVIRI', where: 'over Europe, Africa and the Atlantic', satellite: 'Meteosat at 0°' });
export const meteosatIodcIr = meteosatSource({ id: 'meteosat-iodc-ir', name: 'Clouds now, infrared: Meteosat Indian Ocean', collection: 'EO:EUM:DAT:MSG:HRSEVIRI-IODC', where: 'over the Middle East, Central Asia and the Indian Ocean', satellite: 'Meteosat at 45.5° E' });
