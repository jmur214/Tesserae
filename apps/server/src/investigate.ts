/**
 * Investigate: a dossier for one indicator from stored data, and one hop of
 * pivots. Opening an indicator puts its host under the gateway's guard, so
 * no source can contact it while the app runs, whatever it is asked to do.
 */
import { buildInfraIndex, dossier, hostsToGuard, idForQuery, infraSummary, type InfraIndex, type IntelReader, type PivotContext } from '@tesserae/analysis';
import type { ApiDossier, ApiInfraSummary, ApiLookupService } from '@tesserae/core';
import type { DefinedSource, EgressGateway } from '@tesserae/sources';
import type { FastifyInstance } from 'fastify';
import { countries } from './countries';
import { statementsFor } from './items';
import type { Repos } from './repos';
import type { ThreatCache } from './threat';
import type { VulnCache } from './vulns';

export class InfraCache {
  private key = '';
  private index: InfraIndex | null = null;

  constructor(private readonly repos: Repos) {}

  get(r: IntelReader, now: Date): InfraIndex {
    const key = `${this.repos.intel.dataVersion()}|${Math.floor(now.getTime() / 300_000)}`;
    if (!this.index || key !== this.key) {
      this.index = buildInfraIndex(r);
      this.key = key;
    }
    return this.index;
  }
}

/** Hosts guarded in this process. Offline there is no gateway, but the list is still kept and shown. */
export class Guard {
  private readonly hosts = new Set<string>();

  constructor(private readonly gateway: EgressGateway | null) {}

  add(host: string): void {
    const h = host.toLowerCase().replace(/\.$/, '');
    this.hosts.add(h);
    this.gateway?.guardInvestigatedHost(h);
  }

  list(): string[] {
    return [...this.hosts].sort();
  }
}

export interface InvestigateDeps {
  repos: Repos;
  sources: readonly DefinedSource[];
  gateway: EgressGateway | null;
  threats: ThreatCache;
  vulns: VulnCache;
  infra: InfraCache;
  guard: Guard;
  reader: (t?: Date) => IntelReader;
  now: () => Date;
}

export function lookupServices(deps: Pick<InvestigateDeps, 'sources' | 'gateway' | 'repos'>): ApiLookupService[] {
  const { sources, gateway, repos } = deps;
  return sources
    .filter((s) => s.manifest.lookup)
    .map((s) => ({
      sourceId: s.manifest.id,
      name: s.manifest.name,
      learns: s.manifest.lookup!.learns,
      state: repos.user.localOnly() ? 'local-only' : gateway ? 'available' : 'not-reachable',
    }));
}

export function pivotContext(deps: InvestigateDeps, r: IntelReader, t: Date): PivotContext {
  const names = new Map(countries().map((c) => [c.iso2, c.name]));
  return {
    r,
    threat: deps.threats.get(r, t),
    infra: deps.infra.get(r, t),
    vuln: (id) => {
      const a = deps.vulns.get(r, t).byId.get(id);
      return a ? { tier: a.summary.tier, title: a.summary.title } : null;
    },
    countryName: (iso2) => names.get(iso2.toUpperCase()) ?? null,
    statements: (id) => statementsFor(deps.repos, r, id),
  };
}

export function investigateRoutes(app: FastifyInstance, deps: InvestigateDeps): void {
  const { repos, gateway, guard, now } = deps;
  gateway?.setLocalOnly(repos.user.localOnly());

  app.get<{ Querystring: { q?: string; from?: string } }>('/api/investigate', async (req, reply): Promise<ApiDossier | void> => {
    const query = (req.query.q ?? '').slice(0, 2048);
    const id = idForQuery(query);
    if (!id) return reply.code(404).send({ error: 'unrecognised', query });
    // Guard first: the host is protected before anything else runs.
    for (const h of hostsToGuard(id)) guard.add(h);
    const t = now();
    const r = deps.reader(t);
    const d = dossier(pivotContext(deps, r, t), { query, from: req.query.from ?? null });
    if (!d) return reply.code(404).send({ error: 'unrecognised', query });
    return {
      ...d,
      guarded: guard.list(),
      localOnly: repos.user.localOnly(),
      liveDns: false,
      lookups: lookupServices(deps),
    };
  });

  app.get('/api/infrastructure', async (): Promise<ApiInfraSummary> => {
    const t = now();
    return infraSummary(pivotContext(deps, deps.reader(t), t));
  });

  app.get('/api/privacy', async () => ({
    localOnly: repos.user.localOnly(),
    liveDns: false as const,
    guarded: guard.list(),
    lookups: lookupServices(deps),
    offline: !gateway,
  }));

  app.put<{ Body: { localOnly?: unknown } }>('/api/privacy/local-only', async (req, reply) => {
    const on = req.body?.localOnly;
    if (typeof on !== 'boolean') return reply.code(400).send({ error: 'localOnly must be true or false' });
    repos.user.setSetting('local-only', on ? 'on' : 'off', now().toISOString());
    gateway?.setLocalOnly(on);
    return { localOnly: on };
  });
}
