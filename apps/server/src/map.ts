/** Map layers: one request per layer, so one that fails leaves the rest drawn. */
import { MAP_LAYER_IDS, attention, buildCountryIndex, mapLayer, mapLayers, mapOverview, prepareRfi, type CountryIndex, type IntelReader, type MapContext, type RuleContext } from '@tesserae/analysis';
import type { ApiGnssAreas, ApiMapLayer, ApiMapLayerId, ApiMapLayers, ApiMapOverview } from '@tesserae/core';
import { ADSB_LIVE_DAILY_REQUESTS, DEFAULT_GNSS_AREAS, RUN_EVERY_SECONDS, SAMPLING_RULE, checkGnssAreas, requestsPerDay } from '@tesserae/sources';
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
  deps: {
    repos: Repos;
    infra: InfraCache;
    ranges: CountryRangeCache;
    ruleContext: (t: Date) => RuleContext;
    reader: (t?: Date) => IntelReader;
    now: () => Date;
    offline: boolean;
    /** The cloud picture, from the images the server holds. */
    clouds?: (r: IntelReader) => ApiMapLayer;
  },
): void {
  const ranges = deps.ranges;
  const names = () => new Map(countries().map((c) => [c.iso2, c.name]));

  // The radar layer takes a few seconds to make for each new window of days: made in slices, between requests, once the Map screen opens.
  let preparing = false;
  const prepare = () => {
    if (preparing) return;
    preparing = true;
    prepareRfi(deps.reader(), countryAt)
      .catch(() => {})
      .finally(() => (preparing = false));
  };

  app.get('/api/map/layers', async (): Promise<ApiMapLayers> => {
    prepare();
    return {
      layers: mapLayers(deps.reader()),
      basemap: {
        asOf: COUNTRIES_AS_OF,
        notes: [
          'Borders are Natural Earth’s de facto lines, not an endorsement of any claim. Disputed and breakaway areas are hatched, each with Natural Earth’s note.',
        ],
      },
    };
  });

  const gnssAreas = (): ApiGnssAreas => {
    const { areas, chosen } = deps.repos.user.gnssAreas();
    return {
      areas,
      chosen,
      defaults: [...DEFAULT_GNSS_AREAS],
      maxAreas: SAMPLING_RULE.maxAreas,
      minRadiusNm: SAMPLING_RULE.minRadiusNm,
      maxRadiusNm: SAMPLING_RULE.maxRadiusNm,
      requestsPerDay: requestsPerDay(areas.length),
      dailyAllowance: ADSB_LIVE_DAILY_REQUESTS,
      runEverySeconds: RUN_EVERY_SECONDS,
      snapshots: SAMPLING_RULE.snapshots,
      snapshotIntervalSeconds: SAMPLING_RULE.intervalSeconds,
      offline: deps.offline,
    };
  };

  /** The areas the live GNSS layer samples. Changes apply from the next run; nothing is fetched now. */
  app.get('/api/gnss-areas', async () => gnssAreas());

  app.put<{ Body: { areas?: unknown } }>('/api/gnss-areas', async (req, reply) => {
    const areas = checkGnssAreas(req.body?.areas);
    if (typeof areas === 'string') return reply.code(400).send({ error: 'bad-areas', message: areas });
    deps.repos.user.setSetting('gnss-areas', JSON.stringify(areas), deps.now().toISOString());
    return gnssAreas();
  });

  /** Back to the built-in hot spots. */
  app.delete('/api/gnss-areas', async () => {
    deps.repos.user.clearSetting('gnss-areas');
    return gnssAreas();
  });

  const mapContext = (t: Date): MapContext => {
    const ctx = deps.ruleContext(t);
    const byIso = names();
    return {
      ...ctx,
      countryName: (iso2) => byIso.get(iso2) ?? null,
      countryAt,
      infra: () => deps.infra.get(ctx.r, t),
      countries: () => ranges.get(ctx.r),
    };
  };

  app.get<{ Params: { id: string } }>('/api/map/layers/:id', async (req, reply): Promise<ApiMapLayer | void> => {
    const id = req.params.id as ApiMapLayerId;
    if (!MAP_LAYER_IDS.includes(id)) return reply.code(404).send({ error: 'unknown-layer', id: req.params.id });
    if (id === 'clouds' && deps.clouds) return deps.clouds(deps.reader());
    return mapLayer(mapContext(deps.now()), id);
  });

  /** What the brief raises that has a place, numbered in the brief's order: the map draws these first, whichever layers are on. */
  app.get('/api/map/overview', async (): Promise<ApiMapOverview> => {
    const ctx = mapContext(deps.now());
    return mapOverview(ctx, attention(ctx).items);
  });
}
