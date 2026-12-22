/** Map layers: one request per layer, so one that fails leaves the rest drawn. */
import { DEFAULT_MAP_WINDOW, MAP_LAYER_IDS, attention, buildCountryIndex, isMapWindow, mapLayer, mapLayers, mapOverview, mapWindow, nearHere, nearIndex, prepareRfi, windowLayer, type CountryIndex, type IntelReader, type MapContext, type NearIndex, type RuleContext } from '@tesserae/analysis';
import type { ApiGnssAreas, ApiMapLayer, ApiMapLayerId, ApiMapLayers, ApiMapNear, ApiMapOverview } from '@tesserae/core';
import { ADSB_LIVE_DAILY_REQUESTS, DEFAULT_GNSS_AREAS, RUN_EVERY_SECONDS, SAMPLING_RULE, checkGnssAreas, requestsPerDay } from '@tesserae/sources';
import type { FastifyInstance } from 'fastify';
import { COUNTRIES_AS_OF, countries, countryAt, countryIsoAt } from './countries';
import { placeAt, townNear } from './places';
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
          'Names of countries, seas and towns are Natural Earth’s, bundled, and shown where they fit. Its sea outlines are drawn for labels and are approximate.',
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
      placeAt,
      townNear,
      infra: () => deps.infra.get(ctx.r, t),
      countries: () => ranges.get(ctx.r),
    };
  };

  /** A layer, and with ?window= (24h, 7d, 30d or all) as that time window shows it. */
  app.get<{ Params: { id: string }; Querystring: { window?: string } }>('/api/map/layers/:id', async (req, reply): Promise<ApiMapLayer | void> => {
    const id = req.params.id as ApiMapLayerId;
    if (!MAP_LAYER_IDS.includes(id)) return reply.code(404).send({ error: 'unknown-layer', id: req.params.id });
    const w = req.query.window;
    if (w !== undefined && !isMapWindow(w)) return reply.code(400).send({ error: 'bad-window', window: w });
    const t = deps.now();
    const layer = id === 'clouds' && deps.clouds ? deps.clouds(deps.reader()) : mapLayer(mapContext(t), id);
    if (w === undefined) return layer;
    const timing = mapLayers(deps.reader()).find((l) => l.id === id)!.timing;
    return windowLayer(layer, timing, mapWindow(deps.reader(t), w, t));
  });

  /** What the brief raises that has a place, numbered in the brief's order: the map draws these first, whichever layers are on and whatever the window. */
  app.get<{ Querystring: { window?: string } }>('/api/map/overview', async (req, reply): Promise<ApiMapOverview | void> => {
    const w = req.query.window ?? DEFAULT_MAP_WINDOW;
    if (!isMapWindow(w)) return reply.code(400).send({ error: 'bad-window', window: w });
    const t = deps.now();
    const ctx = mapContext(t);
    return mapOverview(ctx, attention(ctx).items, mapWindow(ctx.r, w, t), t);
  });

  // Every layer, read once into a small index: kept until the stored data changes, or for ten minutes, as some layers count back from now.
  let near: { key: string; index: NearIndex } | null = null;
  const nearIndexFor = (t: Date): NearIndex => {
    const key = `${deps.repos.intel.dataVersion()}:${Math.floor(t.getTime() / 600_000)}`;
    if (near?.key !== key) near = { key, index: nearIndex(mapContext(t), t) };
    return near.index;
  };

  /** What is held within 100 km of a spot, from every layer and all held time. A spot clicked on the map: nothing is asked of any outside service. */
  app.get<{ Querystring: { lat?: string; lon?: string } }>('/api/map/near', async (req, reply): Promise<ApiMapNear | void> => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!req.query.lat || !req.query.lon || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return reply.code(400).send({ error: 'bad-position', lat: req.query.lat ?? null, lon: req.query.lon ?? null });
    return nearHere(nearIndexFor(deps.now()), { lat, lon }, countryIsoAt(lat, lon), placeAt(lat, lon));
  });
}
