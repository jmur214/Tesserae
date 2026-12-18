/** Findings from stored data, for the brief, the map and the detail panel. */
import type { ApiAttention, ApiFinding, ApiFindings, ApiItem, Severity } from '@tesserae/core';
import { EVIDENCE_KIND_LABEL } from '@tesserae/core';
import type { RuleContext } from '../rules/types';
import { finish, type Rule } from '../rules/types';
import { correlate, FUSION_RULES } from './correlate';
import { fusionData, type GeoLookup } from './evidence';

/** Without the basemap no country is near anything: the strong-earthquake rule then finds no outage to compare. */
const NO_GEO: GeoLookup = { countryIsoAt: () => null, countryName: () => null };

/** The last result, kept while the data it was made from is unchanged: hotspots make tens of thousands of anchors. */
let last: { key: string; geo: GeoLookup | undefined; out: ApiFindings } | null = null;

export function findings(ctx: Pick<RuleContext, 'r' | 'geo'>): ApiFindings {
  const key = ctx.r.cacheKey?.();
  if (key && last && last.key === key && last.geo === ctx.geo) return last.out;
  const out = correlate(fusionData(ctx.r, ctx.geo ?? NO_GEO));
  if (key) last = { key, geo: ctx.geo, out };
  return out;
}

/** Two kinds raise a finding as elevated; three or more as high. */
export const findingSeverity = (f: ApiFinding): Severity => (f.corroboration === 'well-corroborated' ? 'high' : 'elevated');

export const fusionRule: Rule = {
  id: 'fusion',
  domain: 'geo',
  title: 'Corroborated findings',
  method: [
    'Raises each finding the fusion rules make: two independent kinds of evidence as elevated, three or more as high. One kind alone is never raised.',
    ...FUSION_RULES.map((r) => `${r.title} (version ${r.version}): ${r.anchor} ${r.says}`),
    'The Fusion page lists each rule with its distances, windows and base rates, what every item examined made or why it made nothing, and the replays of past events and controls that test the rules.',
  ],
  sources: ['nga-warnings', 'adsb-history', 'adsb-live', 'usgs-earthquakes', 'gdelt-events', 'gdacs', 'ioda', 'cloudflare-radar', 'firms', 'emsc', 'ucdp-candidate', 'sentinel1-rfi', 'ais-denmark', 'ofac-sdn', 'uk-sanctions', 'eu-sanctions', 'un-sanctions', 'eu-ships'],
  run(ctx) {
    return findings(ctx).findings.map(
      (f): ApiAttention =>
        finish(ctx, {
          key: `fusion:${f.id}`,
          subjectId: f.id,
          domain: 'geo',
          severity: findingSeverity(f),
          headline: `${f.headline}: ${f.label.toLowerCase()}`,
          reasons: f.pieces.filter((p) => p.counted).map((p) => ({ text: `${EVIDENCE_KIND_LABEL[p.kind]}: ${p.label}`, basis: p.basis })),
          evidenceKinds: f.kinds,
          time: f.time,
          rule: 'fusion',
          where: { ...f.location, what: 'The finding’s position' },
        }),
    );
  },
};

/** A finding as an item for the detail panel. */
export function findingItem(f: ApiFinding, attention: ApiItem['attention'] = []): ApiItem {
  return {
    id: f.id,
    kind: 'finding',
    kindLabel: f.id.startsWith('replay:') ? 'Finding, replayed from history' : 'Finding',
    label: f.headline,
    summary: f.says,
    severity: findingSeverity(f),
    time: f.time,
    location: f.location,
    statements: [],
    links: [],
    journal: [],
    watched: false,
    attention,
    finding: f,
  };
}
