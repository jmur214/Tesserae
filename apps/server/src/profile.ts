/**
 * What's yours (M9): the software you run, and the places, countries and
 * satellites you follow. Kept in user.db; no request to a source is ever
 * shaped by it, and it is never exported.
 */
import { alsoSpelled, attention, PLACE_RADII, PROFILE_METHOD, softwareSpellings, tierCounts, withYours, type IntelReader, type RuleContext, type Spelling, type VulnIndex } from '@tesserae/analysis';
import type { ApiAttention, ApiProfile, ApiProfileInterest, ApiSoftwareSpelling } from '@tesserae/core';
import { githubRepo } from '@tesserae/sources';
import type { FastifyInstance } from 'fastify';
import { countries } from './countries';
import type { Repos } from './repos';
import type { VulnCache } from './vulns';

/** Spellings are read from every held vulnerability, so they are worked out once per index. */
const SPELLINGS = new WeakMap<VulnIndex, { list: Spelling[]; byId: Map<string, Spelling> }>();

export function spellingsOf(idx: VulnIndex): { list: Spelling[]; byId: Map<string, Spelling> } {
  let s = SPELLINGS.get(idx);
  if (!s) {
    const list = softwareSpellings(idx.list);
    s = { list, byId: new Map(list.map((x) => [x.id, x])) };
    SPELLINGS.set(idx, s);
  }
  return s;
}

const MAX_TEXT = 200;
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim().length > 0 && v.trim().length <= MAX_TEXT && ![...v].some((c) => c.charCodeAt(0) < 0x20) ? v.trim() : null);

/** `owner/repo`, from that or from a github.com address. */
export function repoOf(v: unknown): string | null {
  const t = text(v);
  if (!t) return null;
  return githubRepo(t) ?? (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(t) ? t.toLowerCase() : null);
}

/** A spelling as the source wrote it: that is what gets added, and the label keeps it. */
const spellingOut = (s: Spelling, records: number, added: ReadonlySet<string>): ApiSoftwareSpelling => ({
  kind: s.kind,
  vendor: s.written?.vendor ?? s.vendor,
  product: s.written?.product ?? s.product,
  repo: s.repo,
  label: s.label,
  sources: s.sources,
  records,
  added: added.has(s.id),
});

/** The basemap's countries, to choose from: the same list and codes as the Geo screen. */
export function countryChoices(): { iso2: string; iso3: string | null; name: string }[] {
  return countries()
    .map((c) => ({ iso2: c.iso2, iso3: /^[A-Z]{3}$/.test(c.iso3) ? c.iso3 : null, name: c.name }))
    .filter((c) => /^[A-Z]{2}$/.test(c.iso2))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

function interestsView(repos: Repos, brief: readonly ApiAttention[]): ApiProfileInterest[] {
  return repos.user.interests().map((e) => ({
    id: e.id,
    kind: e.kind,
    label: e.label,
    lat: e.kind === 'place' ? e.lat : null,
    lon: e.kind === 'place' ? e.lon : null,
    radiusKm: e.kind === 'place' ? e.radiusKm : null,
    iso2: e.kind === 'country' ? e.iso2 : null,
    norad: e.kind === 'satellite' ? e.norad : null,
    addedAt: e.addedAt,
    brief: brief.filter((i) => i.yours.some((y) => y.entryId === e.id)).map((i) => ({ subjectId: i.subjectId, headline: i.headline, severity: i.severity })),
  }));
}

export function profileView(repos: Repos, idx: VulnIndex, brief: readonly ApiAttention[] = []): ApiProfile {
  const entries = repos.user.software();
  const sp = spellingsOf(idx);
  const added = new Set(entries.map((e) => e.id));
  const toSpelling = (s: Spelling, records: number): ApiSoftwareSpelling => spellingOut(s, records, added);
  const matcher = repos.user.softwareMatcher();
  const mine = withYours(idx.list, matcher).filter((a) => a.summary.yours.length);
  return {
    software: entries.map((e) => {
      const items = mine.filter((a) => a.summary.yours.some((y) => y.entryId === e.id));
      return { ...e, total: items.length, counts: tierCounts(items), alsoSpelled: alsoSpelled(e.id, sp.byId, idx.list).map((x) => toSpelling(x.spelling, x.records)) };
    }),
    counts: tierCounts(mine),
    total: mine.length,
    interests: interestsView(repos, brief),
    radii: [...PLACE_RADII],
    method: PROFILE_METHOD,
  };
}

const MAX_PLACE_NAME = 60;
const isNum = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

export function profileRoutes(
  app: FastifyInstance,
  deps: { repos: Repos; cache: VulnCache; reader: (t?: Date) => IntelReader; ruleContext: (t: Date) => RuleContext; now: () => Date },
): void {
  const { repos, cache, reader, now } = deps;
  const index = () => {
    const t = now();
    return cache.get(reader(t), t);
  };
  /** The whole profile, with the brief's items for each place, country and satellite (the brief is read only when one is followed). */
  const view = (): ApiProfile => {
    const t = now();
    const brief = repos.user.interests().length ? attention(deps.ruleContext(t)).items : [];
    return profileView(repos, index(), brief);
  };

  app.get('/api/profile', async (): Promise<ApiProfile> => view());

  app.get('/api/profile/countries', async (): Promise<{ countries: { iso2: string; name: string }[] }> => ({ countries: countryChoices().map(({ iso2, name }) => ({ iso2, name })) }));

  app.post<{ Body: { label?: unknown; lat?: unknown; lon?: unknown; radiusKm?: unknown } }>('/api/profile/places', async (req, reply) => {
    const b = req.body ?? {};
    const label = text(b.label);
    if (!label || label.length > MAX_PLACE_NAME) return reply.code(400).send({ error: 'bad-name', note: `A name of 1 to ${MAX_PLACE_NAME} characters.` });
    if (!isNum(b.lat, -90, 90) || !isNum(b.lon, -180, 180)) return reply.code(400).send({ error: 'bad-position', note: 'A latitude from -90 to 90 and a longitude from -180 to 180, in decimal degrees.' });
    if (!PLACE_RADII.includes(b.radiusKm as (typeof PLACE_RADII)[number])) return reply.code(400).send({ error: 'bad-radius', note: `A radius of ${PLACE_RADII.join(', ')} km.` });
    repos.user.addInterest({ kind: 'place', label, lat: b.lat, lon: b.lon, radiusKm: b.radiusKm as number }, now().toISOString());
    return view();
  });

  app.post<{ Body: { iso2?: unknown } }>('/api/profile/countries', async (req, reply) => {
    const iso2 = typeof req.body?.iso2 === 'string' ? req.body.iso2.toUpperCase() : '';
    const c = countryChoices().find((x) => x.iso2 === iso2);
    if (!c) return reply.code(400).send({ error: 'unknown-country', note: 'A two-letter code from the basemap’s list of countries.' });
    repos.user.addInterest({ kind: 'country', label: c.name, iso2: c.iso2, iso3: c.iso3 }, now().toISOString());
    return view();
  });

  app.post<{ Body: { norad?: unknown } }>('/api/profile/satellites', async (req, reply) => {
    const n = req.body?.norad;
    const e = typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1_000_000_000 ? repos.fused.entity(`sat:${n}`) : null;
    if (!e || typeof n !== 'number') return reply.code(400).send({ error: 'unknown-satellite', note: 'A catalogue number Tesserae holds: search for it by name or number.' });
    repos.user.addInterest({ kind: 'satellite', label: e.label, norad: n }, now().toISOString());
    return view();
  });

  app.delete<{ Querystring: { id?: string } }>('/api/profile/interests', async (req, reply) => {
    if (!req.query.id || !repos.user.removeInterest(req.query.id)) return reply.code(404).send({ error: 'unknown-entry' });
    return view();
  });

  /** The spellings the stored records use, to choose from. Searching this list never searches the records' text. */
  app.get<{ Querystring: { q?: string } }>('/api/profile/spellings', async (req): Promise<{ spellings: ApiSoftwareSpelling[]; total: number }> => {
    const sp = spellingsOf(index()).list;
    const q = (req.query.q ?? '').trim().toLowerCase().slice(0, 100);
    const added = new Set(repos.user.software().map((e) => e.id));
    const hits = q ? sp.filter((s) => s.label.toLowerCase().includes(q) || (s.kind === 'product' && `${s.vendor} ${s.product}`.includes(q)) || (s.repo ?? '').includes(q)) : sp;
    return {
      total: hits.length,
      spellings: hits.slice(0, 30).map((s) => spellingOut(s, s.items.length, added)),
    };
  });

  app.post<{ Body: { kind?: unknown; vendor?: unknown; product?: unknown; repo?: unknown } }>('/api/profile/software', async (req, reply) => {
    const b = req.body ?? {};
    const at = now().toISOString();
    if (b.kind === 'product') {
      const vendor = text(b.vendor);
      const product = text(b.product);
      if (!vendor || !product) return reply.code(400).send({ error: 'bad-product', note: 'A vendor and a product, each 1 to 200 characters, as a source spells them.' });
      repos.user.addSoftware({ kind: 'product', vendor, product }, at);
    } else if (b.kind === 'repo') {
      const repo = repoOf(b.repo);
      if (!repo) return reply.code(400).send({ error: 'bad-repo', note: 'A GitHub repository: owner/name, or its github.com address.' });
      repos.user.addSoftware({ kind: 'repo', repo }, at);
    } else return reply.code(400).send({ error: 'bad-kind', note: 'kind is product or repo.' });
    return view();
  });

  app.delete<{ Querystring: { id?: string } }>('/api/profile/software', async (req, reply) => {
    if (!req.query.id || !repos.user.removeSoftware(req.query.id)) return reply.code(404).send({ error: 'unknown-entry' });
    return view();
  });
}
