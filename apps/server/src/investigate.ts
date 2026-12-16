/**
 * Investigate: a dossier for one indicator from stored data, and one hop of
 * pivots. Opening an indicator puts its host under the gateway's guard, so
 * no source can contact it while the app runs, whatever it is asked to do.
 */
import {
  buildInfraIndex,
  buildSanctionsIndex,
  dossier,
  hostsToGuard,
  idForQuery,
  infraSummary,
  ripestatAddressAnswer,
  ripestatNetworkAnswer,
  specialAddress,
  type InfraIndex,
  type IntelReader,
  type PivotContext,
  type SanctionsIndex,
} from '@tesserae/analysis';
import type { ApiDossier, ApiInfraSummary, ApiLookupResult, ApiLookupService } from '@tesserae/core';
import { parseEntityId } from '@tesserae/core';
import { EgressError, ripestatRequests, type DefinedSource, type EgressGateway, type RipeRecord } from '@tesserae/sources';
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

export class SanctionsCache {
  private key = '';
  private index: SanctionsIndex | null = null;

  constructor(private readonly repos: Repos) {}

  get(r: IntelReader): SanctionsIndex {
    const key = String(this.repos.intel.dataVersion());
    if (!this.index || key !== this.key) {
      this.index = buildSanctionsIndex(r);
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
  sanctions: SanctionsCache;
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
      // Offline outranks the switch: with no way out, the switch does not matter.
      state: !gateway ? 'not-reachable' : repos.user.localOnly() ? 'local-only' : 'available',
    }));
}

export function pivotContext(deps: InvestigateDeps, r: IntelReader, t: Date): PivotContext {
  const names = new Map(countries().map((c) => [c.iso2, c.name]));
  return {
    r,
    threat: deps.threats.get(r, t),
    infra: deps.infra.get(r, t),
    sanctions: deps.sanctions.get(r),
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

  /**
   * Ask RIPEstat about one address, range or network, at a person's request.
   * Refused while local-only is on or offline. The answer is shown, never stored.
   */
  app.post<{ Body: { q?: unknown } }>('/api/lookups/ripestat', async (req, reply): Promise<ApiLookupResult | void> => {
    const q = typeof req.body?.q === 'string' ? req.body.q.slice(0, 256) : '';
    const id = idForQuery(q);
    const subject = id ? parseEntityId(id) : null;
    if (!subject || (subject.kind !== 'ip' && subject.kind !== 'cidr' && subject.kind !== 'asn')) {
      return reply.code(400).send({ error: 'unsupported', message: 'RIPEstat is asked only about an address, a range or a network, never a domain or a URL.' });
    }
    // A private or reserved address has no public routing, and asking would tell RIPE about your own network.
    const special = subject.kind === 'asn' ? null : specialAddress(subject.value.split('/')[0]!);
    if (special) return reply.code(400).send({ error: 'not-public', message: `${special}: no public routing data exists for it, so it is not sent anywhere.` });
    const source = deps.sources.find((x) => x.manifest.id === 'ripestat');
    if (!gateway || !source) return reply.code(503).send({ error: 'offline', message: 'The app is running offline, so no lookup service can be asked.' });
    if (repos.user.localOnly()) {
      return reply.code(409).send({ error: 'local-only', message: 'Local only is on, so no lookup service is asked. Turn it off to ask RIPEstat.' });
    }
    const records: RipeRecord[] = [];
    let obtainedAt = now().toISOString();
    try {
      // One after the other: RIPEstat allows 8 at once from an address, and a person's lookup needs no more.
      for (const r of ripestatRequests(subject.kind, subject.value)) {
        const res = await gateway.fetch('ripestat', r.url, { accept: 'application/json' });
        const parsed = source.parse(r.endpoint, res.body, { obtainedAt: new Date(res.obtainedAt), lastModified: null });
        records.push(...(parsed.records as RipeRecord[]));
        obtainedAt = res.obtainedAt;
      }
    } catch (e) {
      const err = e instanceof EgressError ? e : null;
      const status = err?.code === 'local-only' || err?.code === 'investigated-host' ? 409 : err?.code === 'rate-limited' ? 429 : 502;
      return reply.code(status).send({ error: err?.code ?? 'failed', message: err ? err.message : `RIPEstat's answer could not be read: ${(e as Error).message}` });
    }
    if (!records.length) return reply.code(502).send({ error: 'unreadable', message: 'RIPEstat answered, but with nothing Tesserae could read.' });
    const t = now();
    const ctx = pivotContext(deps, deps.reader(t), t);
    return subject.kind === 'asn'
      ? ripestatNetworkAnswer(ctx, Number(subject.value.replace(/^AS/i, '')), records, obtainedAt)
      : ripestatAddressAnswer(ctx, subject.kind, subject.value, records, obtainedAt);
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
