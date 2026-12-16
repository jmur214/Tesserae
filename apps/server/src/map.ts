/** Map layers: one request per layer, so one that fails leaves the rest drawn. */
import { MAP_LAYER_IDS, buildCountryIndex, mapLayer, mapLayers, type CountryIndex, type IntelReader, type RuleContext } from '@tesserae/analysis';
import type { ApiMapLayer, ApiMapLayerId, ApiMapLayers } from '@tesserae/core';
import type { FastifyInstance } from 'fastify';
import { COUNTRIES_AS_OF, countries, countryAt } from './countries';
import type { InfraCache } from './investigate';
import type { Repos } from './repos';

/** The IPv4 country ranges, sorted once per change of stored data. */
export class CountryRangeCache {
  private key = '';
  private index: CountryIndex | null = null;

  constructor(private readonly repos: Repos) {}

  get(r: IntelReader): CountryIndex {
    const key = String(this.repos.intel.dataVersion());
    if (!this.index || key !== this.key) {
      this.index = buildCountryIndex(r);
      this.key = key;
    }
    return this.index;
  }
}

export function mapRoutes(
  app: FastifyInstance,
  deps: { repos: Repos; infra: InfraCache; ranges: CountryRangeCache; ruleContext: (t: Date) => RuleContext; reader: (t?: Date) => IntelReader; now: () => Date },
): void {
  const ranges = deps.ranges;
  const names = () => new Map(countries().map((c) => [c.iso2, c.name]));

  app.get('/api/map/layers', async (): Promise<ApiMapLayers> => ({
    layers: mapLayers(deps.reader()),
    basemap: {
      asOf: COUNTRIES_AS_OF,
      notes: [
        'Borders are Natural Earth’s de facto lines, not an endorsement of any claim. Disputed and breakaway areas are hatched, each with Natural Earth’s note.',
      ],
    },
  }));

  app.get<{ Params: { id: string } }>('/api/map/layers/:id', async (req, reply): Promise<ApiMapLayer | void> => {
    const id = req.params.id as ApiMapLayerId;
    if (!MAP_LAYER_IDS.includes(id)) return reply.code(404).send({ error: 'unknown-layer', id: req.params.id });
    const t = deps.now();
    const ctx = deps.ruleContext(t);
    const byIso = names();
    return mapLayer(
      {
        ...ctx,
        countryName: (iso2) => byIso.get(iso2) ?? null,
        countryAt,
        infra: () => deps.infra.get(ctx.r, t),
        countries: () => ranges.get(ctx.r),
      },
      id,
    );
  });
}
