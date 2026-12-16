/**
 * Geo: the countries view and one page per country. The rollup reads every
 * source once per change of stored data (and every 5 minutes, for windows
 * that move with the clock), so a country page is a lookup.
 */
import { attention, buildCountryRollup, countryPage, geoOverview, type CountryRollup, type IntelReader, type RuleContext } from '@tesserae/analysis';
import type { ApiCountry, ApiGeoOverview } from '@tesserae/core';
import type { FastifyInstance } from 'fastify';
import { COUNTRIES_AS_OF, countries, countryIsoAt, disputedAreas } from './countries';
import type { InfraCache, SanctionsCache } from './investigate';
import type { CountryRangeCache } from './map';
import type { Repos } from './repos';
import type { ThreatCache } from './threat';

export interface GeoDeps {
  repos: Repos;
  infra: InfraCache;
  sanctions: SanctionsCache;
  threats: ThreatCache;
  ranges: CountryRangeCache;
  ruleContext: (t: Date) => RuleContext;
  now: () => Date;
}

export class CountryRollupCache {
  private key = '';
  private roll: CountryRollup | null = null;

  constructor(private readonly deps: GeoDeps) {}

  get(r: IntelReader, t: Date): CountryRollup {
    const key = `${this.deps.repos.intel.dataVersion()}|${Math.floor(t.getTime() / 300_000)}`;
    if (!this.roll || key !== this.key) {
      this.roll = buildCountryRollup({
        r,
        countries: countries(),
        isoAt: countryIsoAt,
        disputed: disputedAreas(),
        basemapAsOf: COUNTRIES_AS_OF,
        infra: () => this.deps.infra.get(r, t),
        ipCountries: () => this.deps.ranges.get(r),
        threat: () => this.deps.threats.get(r, t),
        sanctions: () => this.deps.sanctions.get(r),
      });
      this.key = key;
    }
    return this.roll;
  }
}

export function geoRoutes(app: FastifyInstance, deps: GeoDeps): void {
  const cache = new CountryRollupCache(deps);

  app.get('/api/geo', async (): Promise<ApiGeoOverview> => {
    const t = deps.now();
    return geoOverview(cache.get(deps.ruleContext(t).r, t));
  });

  app.get<{ Params: { iso2: string } }>('/api/geo/countries/:iso2', async (req, reply): Promise<ApiCountry | void> => {
    const t = deps.now();
    const ctx = deps.ruleContext(t);
    const iso2 = req.params.iso2.toUpperCase();
    if (!/^[A-Z]{2}$/.test(iso2)) return reply.code(404).send({ error: 'unknown-country', iso2: req.params.iso2 });
    const roll = cache.get(ctx.r, t);
    if (!roll.names.has(iso2)) return reply.code(404).send({ error: 'unknown-country', iso2 });
    const raised = attention(ctx).items.filter((i) => i.domain === 'geo');
    return countryPage(roll, iso2, raised) ?? reply.code(404).send({ error: 'unknown-country', iso2 });
  });
}
