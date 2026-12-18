/** The brief, items, search and watches. Each panel has its own endpoint, so one failing panel leaves the rest. */
import { ALERT_METHOD, PROFILE_METHOD, KIND_LABEL, NEWS_METHOD, NEWS_SOURCES, RULES, attackKindLabel, internetHealth, launches, spaceWeather, TIER_LABEL, TIER_ORDER, TIER_RULE, VULN_METHOD, VULN_SOURCES, attention, changes, posture, runRules, trends, upcoming } from '@tesserae/analysis';
import type { ApiAttentionList, ApiChanges, ApiInternetHealth, ApiItem, ApiLaunches, ApiMethods, ApiPosture, ApiSearch, ApiSearchResult, ApiSpaceWeather, ApiTrends, ApiUpcoming, ApiWatches } from '@tesserae/core';
import { defang, recognise } from '@tesserae/core';
import type { DefinedSource, EgressGateway } from '@tesserae/sources';
import type { FastifyInstance } from 'fastify';
import type { Config } from './config';
import { INDICATOR_KINDS, buildItem } from './items';
import { StoreReader } from './reader';
import type { Repos } from './repos';
import { OrbitService, orbitRoutes } from './orbit';
import { caseRoutes } from './cases';
import { Guard, InfraCache, investigateRoutes, SanctionsCache } from './investigate';
import { ThreatCache, threatRoutes } from './threat';
import { VulnCache, vulnRoutes } from './vulns';
import { profileRoutes } from './profile';
import { CountryRangeCache, mapRoutes } from './map';
import { geoRoutes } from './geo';
import { GEO, findingDetail, fusionRoutes } from './fusion';
import { ImageryService, imageryRoutes } from './imagery';
import { cloudRoutes } from './cloud';
import { LookService, lookRoutes } from './look';
import { ReceiverService, receiverRoutes } from './receiver';
import { alertRoutes, type AlertService } from './alerts';
import { briefDocument, briefHtml, briefMarkdown } from './brief-export';
import { exportPolicy } from './security';

export function briefRoutes(
  app: FastifyInstance,
  deps: { repos: Repos; sources: readonly DefinedSource[]; gateway: EgressGateway | null; config: Config; now: () => Date; alerts: AlertService },
): void {
  const { repos, sources, gateway, config, now, alerts } = deps;
  const reader = (t = now()) => new StoreReader(repos, sources, gateway, t, config.offline);
  const ruleContext = (t: Date) => ({
    r: reader(t),
    watched: repos.user.watchedIds(),
    since: repos.user.lastLooked(t),
    geo: GEO,
    software: repos.user.softwareMatcher(),
    interests: repos.user.interestMatcher(),
  });
  const vulns = new VulnCache(repos);
  vulnRoutes(app, { repos, cache: vulns, reader, now });
  profileRoutes(app, { repos, cache: vulns, reader, ruleContext, now });
  const orbits = new OrbitService(repos);
  orbitRoutes(app, { service: orbits, reader });
  const threats = new ThreatCache(repos);
  threatRoutes(app, { cache: threats, reader, now });
  const guard = new Guard(gateway);
  const investigate = { repos, sources, gateway, threats, vulns, infra: new InfraCache(repos), sanctions: new SanctionsCache(repos), guard, reader, now };
  investigateRoutes(app, investigate);
  const ranges = new CountryRangeCache(repos);
  const imagery = new ImageryService(repos, sources);
  mapRoutes(app, { repos, infra: investigate.infra, ranges, ruleContext, reader, now, offline: config.offline, clouds: (r) => imagery.mapLayer(r) });
  geoRoutes(app, { repos, infra: investigate.infra, sanctions: investigate.sanctions, threats, ranges, ruleContext, now });
  fusionRoutes(app, { ruleContext, now });
  imageryRoutes(app, { service: imagery, reader: () => reader() });
  const looks = new LookService({ gateway, localOnly: () => repos.user.localOnly(), now });
  lookRoutes(app, { service: looks, learns: sources.find((s) => s.manifest.id === 'sentinel2-look')?.manifest.lookup?.learns ?? '' });
  cloudRoutes(app);
  receiverRoutes(app, { service: new ReceiverService(config.receiverDir) });
  alertRoutes(app, { alerts });
  const itemOf = (r: StoreReader, t: Date, id: string) =>
    id.startsWith('finding:') || id.startsWith('replay:')
      ? findingDetail({ r, watched: repos.user.watchedIds(), since: repos.user.lastLooked(t), geo: GEO }, id)
      : buildItem(
      repos,
      r,
      id,
      (x) => vulns.detail(r, t, x),
      (x) => orbits.detail(r, x),
      (x) => threats.detail(r, t, x, () => vulns.get(r, t)),
    );
  caseRoutes(app, { ...investigate, item: (r, t, id) => itemOf(r as StoreReader, t, id) });

  app.post('/api/visit', async () => {
    const t = now();
    return repos.user.visit(t);
  });

  app.get('/api/brief/posture', async (): Promise<ApiPosture> => {
    const ctx = ruleContext(now());
    return posture(ctx.r, runRules(ctx));
  });

  app.get('/api/brief/attention', async (): Promise<ApiAttentionList> => attention(ruleContext(now())));

  app.get('/api/internet-health', async (): Promise<ApiInternetHealth> => internetHealth(ruleContext(now())));

  app.get<{ Querystring: { all?: string } }>('/api/brief/changes', async (req): Promise<ApiChanges> => {
    const t = now();
    const since = req.query.all === '1' ? null : repos.user.lastLooked(t);
    return changes(reader(t), { since, watched: repos.user.watchedIds() });
  });

  app.get('/api/brief/upcoming', async (): Promise<ApiUpcoming> => upcoming(reader()));

  // The brief as a file: a self-contained web page (which prints to PDF) or Markdown. Reading it records no visit.
  app.get<{ Querystring: { format?: string; download?: string } }>('/api/brief/export', async (req, reply) => {
    const format = req.query.format ?? 'html';
    if (format !== 'html' && format !== 'md') return reply.code(400).send({ error: 'unknown-format', formats: ['html', 'md'] });
    const t = now();
    // The profile stays on this machine: the file is ranked without it.
    const ctx = ruleContext(t);
    const doc = briefDocument({ ctx: { ...ctx, software: undefined, interests: undefined }, profileLeftOut: !ctx.software.empty || !ctx.interests.empty, alerts: alerts.list(), sources, now: t });
    const name = `tesserae-brief-${t.toISOString().slice(0, 16).replace(':', '')}Z.${format}`;
    if (format === 'md') return reply.type('text/markdown; charset=utf-8').header('content-disposition', `attachment; filename="${name}"`).send(briefMarkdown(doc));
    const nonce = exportPolicy(req);
    if (req.query.download === '1') reply.header('content-disposition', `attachment; filename="${name}"`);
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(briefHtml(doc, nonce));
  });

  app.get('/api/brief/trends', async (): Promise<ApiTrends> => trends(reader()));

  app.get('/api/space/weather', async (): Promise<ApiSpaceWeather> => spaceWeather(reader()));
  app.get('/api/space/launches', async (): Promise<ApiLaunches> => launches(reader()));

  app.get<{ Params: { id: string } }>('/api/items/:id', async (req, reply): Promise<ApiItem | void> => {
    const t = now();
    const item = itemOf(reader(t), t, req.params.id);
    if (!item) return reply.code(404).send({ error: 'unknown-item', id: req.params.id });
    return item;
  });

  const attackType = (id: string): unknown => {
    const c = repos.fused.claimsFor(id).find((x) => x.source_id === 'mitre-attack');
    return c ? (JSON.parse(c.body) as { type?: unknown }).type : null;
  };

  app.get<{ Querystring: { q?: string } }>('/api/search', async (req): Promise<ApiSearch> => {
    const query = (req.query.q ?? '').slice(0, 200);
    const recognised = recognise(query);
    const results: ApiSearchResult[] = [];
    const seen = new Set<string>();
    const add = (id: string, kind: string, label: string, claims: number, match: ApiSearchResult['match']) => {
      if (seen.has(id)) return;
      seen.add(id);
      const kindLabel = kind === 'attack' ? attackKindLabel(attackType(id)) : (KIND_LABEL[kind] ?? kind);
      results.push({ id, kind, kindLabel, label: INDICATOR_KINDS.has(kind) ? defang(label) : label, sources: claims, match });
    };
    for (const rec of recognised) {
      const e = repos.fused.entity(rec.id);
      if (e) add(e.id, e.kind, e.label, repos.fused.claimsFor(e.id).length, 'id');
    }
    for (const hit of repos.fused.search(query, 20)) add(hit.id, hit.kind, hit.label, hit.claims, 'name');
    const exact = recognised.filter((r) => r.confidence === 'exact');
    return { query, recognised, results, unknownId: exact.length > 0 && !exact.some((r) => seen.has(r.id)) && results.length === 0 };
  });

  app.get('/api/methods', async (): Promise<ApiMethods> => ({
    rules: RULES.map((r) => ({
      id: r.id,
      domain: r.domain,
      title: r.title,
      method: r.method,
      sources: r.sources.map((id) => ({ id, name: sources.find((x) => x.manifest.id === id)?.manifest.name ?? id })),
    })),
    tiers: TIER_ORDER.map((t) => ({ tier: t, label: TIER_LABEL[t], rule: TIER_RULE[t] })),
    vulnMethod: VULN_METHOD,
    vulnSources: VULN_SOURCES.map((id) => ({ id, name: sources.find((x) => x.manifest.id === id)?.manifest.name ?? id })),
    newsMethod: NEWS_METHOD,
    newsSources: NEWS_SOURCES.map((id) => ({ id, name: sources.find((x) => x.manifest.id === id)?.manifest.name ?? id })),
    alertRules: alerts.rules(),
    alertMethod: [...ALERT_METHOD],
    profileMethod: PROFILE_METHOD,
  }));

  app.get('/api/watches', async (): Promise<ApiWatches> => {
    const r = reader();
    const all = changes(r, { since: null, watched: repos.user.watchedIds() });
    return {
      watches: repos.user.watches().map((w) => ({
        subjectId: w.subject_id,
        kind: w.kind,
        label: w.label,
        addedAt: w.added_at,
        latest: all.notable.find((c) => c.subjectId === w.subject_id) ?? null,
      })),
    };
  });

  app.put<{ Params: { id: string } }>('/api/watches/:id', async (req, reply) => {
    const id = req.params.id;
    const known = id.startsWith('event:') ? repos.fused.event(id) : id.startsWith('source:') ? null : repos.fused.entity(id);
    if (!known) return reply.code(404).send({ error: 'unknown-item', id });
    const label = 'title' in known ? known.title : known.label;
    const kind = 'type' in known ? known.type : known.kind;
    repos.user.watch(id, kind, label, now().toISOString());
    return { watched: true };
  });

  app.delete<{ Params: { id: string } }>('/api/watches/:id', async (req) => ({ watched: false, removed: repos.user.unwatch(req.params.id) }));
}
