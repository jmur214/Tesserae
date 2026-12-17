/** Fusion: findings from stored data, and replays of documented events from captured data. */
import { findingItem, findings, placeInSlices, type GeoLookup, type RuleContext } from '@tesserae/analysis';
import type { RfiDay } from '@tesserae/sources';
import type { ApiFindings, ApiItem, ApiReplays } from '@tesserae/core';
import type { FastifyInstance } from 'fastify';
import { countries, countryIsoAt } from './countries';
import { allReplays } from './replays';

let names: Map<string, string> | null = null;

/** Countries from the bundled basemap. */
export const GEO: GeoLookup = {
  countryIsoAt,
  countryName: (iso2) => {
    names ??= new Map(countries().map((c) => [c.iso2, c.name]));
    return names.get(iso2) ?? null;
  },
};

/** A finding, current or replayed, as an item for the detail panel; null when there is none by that ID. */
export function findingDetail(ctx: RuleContext, id: string): ApiItem | null {
  if (id.startsWith('replay:')) {
    const f = allReplays(GEO)
      .replays.flatMap((r) => r.findings)
      .find((x) => x.id === id);
    return f ? findingItem(f) : null;
  }
  if (!id.startsWith('finding:')) return null;
  const f = findings(ctx).findings.find((x) => x.id === id);
  return f ? findingItem(f, [{ rule: 'fusion', severity: f.corroboration === 'well-corroborated' ? 'high' : 'elevated', headline: f.headline }]) : null;
}

export function fusionRoutes(app: FastifyInstance, deps: { ruleContext: (t: Date) => RuleContext; now: () => Date }): void {
  app.get('/api/findings', async (): Promise<ApiFindings> => findings(deps.ruleContext(deps.now())));
  app.get('/api/replays', async (): Promise<ApiReplays> => allReplays(GEO));

  // The radar rule reads a month of radar interference, placed on the ground: a few seconds of work, done
  // from start a day at a time between requests, so the first brief does not wait for it.
  let closed = false;
  app.addHook('onClose', async () => {
    closed = true;
  });
  setImmediate(() => {
    if (closed) return;
    const days = deps.ruleContext(deps.now()).r.days?.<RfiDay>('sentinel1-rfi', 'reports') ?? [];
    placeInSlices(days, () => closed).catch(() => {});
  });
}
