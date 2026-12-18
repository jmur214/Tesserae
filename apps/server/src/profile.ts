/**
 * What's yours (M9): the software you run. Kept in user.db; no request to a
 * source is ever shaped by it, and it is never exported.
 */
import { alsoSpelled, PROFILE_METHOD, softwareSpellings, tierCounts, withYours, type IntelReader, type Spelling, type VulnIndex } from '@tesserae/analysis';
import type { ApiProfile, ApiSoftwareSpelling } from '@tesserae/core';
import { githubRepo } from '@tesserae/sources';
import type { FastifyInstance } from 'fastify';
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

export function profileView(repos: Repos, idx: VulnIndex): ApiProfile {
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
    method: PROFILE_METHOD,
  };
}

export function profileRoutes(app: FastifyInstance, deps: { repos: Repos; cache: VulnCache; reader: (t?: Date) => IntelReader; now: () => Date }): void {
  const { repos, cache, reader, now } = deps;
  const index = () => {
    const t = now();
    return cache.get(reader(t), t);
  };

  app.get('/api/profile', async (): Promise<ApiProfile> => profileView(repos, index()));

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
    return profileView(repos, index());
  });

  app.delete<{ Querystring: { id?: string } }>('/api/profile/software', async (req, reply) => {
    if (!req.query.id || !repos.user.removeSoftware(req.query.id)) return reply.code(404).send({ error: 'unknown-entry' });
    return profileView(repos, index());
  });
}
