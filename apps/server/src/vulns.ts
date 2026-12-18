/**
 * Vulnerability intelligence: the urgency tiers, vendors and the
 * space-software watchlist. The index reads every vulnerability claim, so it
 * is built once per data version and reused until something new is stored.
 */
import { buildVulnIndex, filterVulns, tierCounts, trending, vendors, vulnDetail, withYours, type IntelReader, type VulnIndex } from '@tesserae/analysis';
import type { ApiSpaceSoftware, ApiTier, ApiVendor, ApiVulnDetail, ApiVulnList, ApiVulnTrend } from '@tesserae/core';
import { SEGMENT_LABEL, SPACE_SOFTWARE } from '@tesserae/sources';
import type { FastifyInstance } from 'fastify';
import type { Repos } from './repos';

const TIERS = new Set<ApiTier>(['exploited', 'weaponised', 'likely', 'watch', 'routine', 'not-assessed']);
const PAGE_MAX = 200;

export class VulnCache {
  private key = '';
  private index: VulnIndex | null = null;

  constructor(private readonly repos: Repos) {}

  /** Stale flags in the basis move with the clock, so the key does too, in five-minute steps. */
  get(r: IntelReader, now: Date): VulnIndex {
    const key = `${this.repos.intel.dataVersion()}|${Math.floor(now.getTime() / 300_000)}`;
    if (!this.index || key !== this.key) {
      this.index = buildVulnIndex(r);
      this.key = key;
    }
    return this.index;
  }

  detail(r: IntelReader, now: Date, id: string): ApiVulnDetail | null {
    return id.startsWith('cve:') ? vulnDetail(this.get(r, now), id, this.repos.user.softwareMatcher()) : null;
  }
}

interface ListQuery {
  tier?: string;
  vendor?: string;
  product?: string;
  q?: string;
  space?: string;
  /** 1: only vulnerabilities in software you run. */
  mine?: string;
  days?: string;
  offset?: string;
  limit?: string;
}

const int = (v: string | undefined, d: number, max: number) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d;
};

export function vulnRoutes(app: FastifyInstance, deps: { repos: Repos; cache: VulnCache; reader: (t?: Date) => IntelReader; now: () => Date }): void {
  const { cache, reader, now } = deps;
  const index = () => {
    const t = now();
    return { idx: cache.get(reader(t), t), t };
  };

  app.get<{ Querystring: ListQuery }>('/api/vulns', async (req, reply): Promise<ApiVulnList | void> => {
    const q = req.query;
    if (q.tier && !TIERS.has(q.tier as ApiTier)) return reply.code(400).send({ error: 'unknown-tier', tier: q.tier });
    const { idx, t } = index();
    const filtered = filterVulns(idx, { vendor: q.vendor?.toLowerCase(), product: q.product?.toLowerCase(), q: q.q?.slice(0, 200), space: q.space === '1', days: q.days ? int(q.days, 0, 3650) : undefined }, t);
    const marked = withYours(filtered, deps.repos.user.softwareMatcher());
    const scope = q.mine === '1' ? marked.filter((a) => a.summary.yours.length) : marked;
    const counts = tierCounts(scope);
    const items = q.tier ? scope.filter((a) => a.summary.tier === q.tier) : scope;
    const offset = int(q.offset, 0, 1_000_000);
    const limit = int(q.limit, 50, PAGE_MAX) || 50;
    return {
      tiers: idx.tiers.map((x) => ({ ...x, count: counts[x.tier] ?? 0 })),
      total: items.length,
      items: items.slice(offset, offset + limit).map((a) => a.summary),
      sources: idx.sources,
    };
  });

  app.get<{ Querystring: { days?: string } }>('/api/vulns/trending', async (req): Promise<{ items: ApiVulnTrend[]; days: number }> => {
    const { idx, t } = index();
    const days = int(req.query.days, 7, 30) || 7;
    const mine = deps.repos.user.softwareMatcher();
    return { days, items: trending(idx, t, days).slice(0, 40).map((x) => ({ vuln: { ...x.a.summary, yours: mine.match(x.a.software) }, moved: x.moved, at: x.at, basis: x.basis })) };
  });

  app.get<{ Querystring: { limit?: string } }>('/api/vulns/vendors', async (req): Promise<{ vendors: ApiVendor[]; note: string }> => {
    const { idx } = index();
    const limit = int(req.query.limit, 40, 500) || 40;
    return {
      note: 'Grouped by the vendor name as the sources write it, ignoring case. Different spellings of one vendor are not merged.',
      vendors: vendors(idx)
        .map((v) => toVendor(v.key, v.name, v.items))
        .sort((a, b) => byUrgency(a, b) || b.total - a.total)
        .slice(0, limit),
    };
  });

  app.get<{ Params: { key: string } }>('/api/vulns/vendors/:key', async (req, reply): Promise<ApiVendor | void> => {
    const { idx } = index();
    const key = req.params.key.toLowerCase();
    const v = vendors(idx).find((x) => x.key === key);
    if (!v) return reply.code(404).send({ error: 'unknown-vendor', key });
    return toVendor(v.key, v.name, v.items);
  });

  app.get('/api/vulns/space', async (): Promise<ApiSpaceSoftware> => {
    const { idx } = index();
    const products = SPACE_SOFTWARE.map((p) => {
      const items = idx.list.filter((a) => a.summary.space.some((s) => s.productId === p.id));
      return {
        id: p.id,
        name: p.name,
        owner: p.owner,
        segment: p.segment,
        segmentLabel: SEGMENT_LABEL[p.segment],
        role: p.role,
        repos: p.repos,
        total: items.length,
        counts: tierCounts(items),
        newest: items.map((a) => a.summary.facts.published).filter((x): x is string => !!x).sort().at(-1) ?? null,
      };
    }).sort((a, b) => (b.newest ?? '').localeCompare(a.newest ?? '') || b.total - a.total);
    const review = idx.list
      .filter((a) => a.review.length)
      .map((a) => ({ cveId: a.summary.cveId, products: a.review.map((x) => x.product) }));
    return { products, review };
  });
}

/** Most exploited first, then most weaponised, then most likely. */
const URGENT: ApiTier[] = ['exploited', 'weaponised', 'likely'];
function byUrgency(a: ApiVendor, b: ApiVendor): number {
  for (const t of URGENT) {
    const d = (b.counts[t] ?? 0) - (a.counts[t] ?? 0);
    if (d) return d;
  }
  return 0;
}

function toVendor(key: string, name: string, items: VulnIndex['list']): ApiVendor {
  const products = new Map<string, number>();
  for (const a of items) if (a.summary.product) products.set(a.summary.product, (products.get(a.summary.product) ?? 0) + 1);
  return {
    key,
    name,
    total: items.length,
    counts: tierCounts(items),
    products: [...products].map(([n, count]) => ({ name: n, count })).sort((a, b) => b.count - a.count).slice(0, 12),
  };
}
