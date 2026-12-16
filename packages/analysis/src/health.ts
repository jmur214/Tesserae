/**
 * Internet health for the Cyber screen: country outages as the brief's
 * outage rule raises them, with what IODA holds behind them, and a plain
 * statement of what is not shown yet (routing hijacks and leaks).
 */
import type { ApiInternetHealth } from '@tesserae/core';
import { basisOf } from './reader';
import { outages } from './rules/geo';
import type { RuleContext } from './rules/types';
import { plural } from './text';

interface OutageBody {
  entityType: string;
  entityCode: string;
  ongoing: boolean;
}

export const ROUTING_NOT_COLLECTED =
  'Routing hijacks and leaks are not shown yet. Cloudflare Radar publishes them, but it needs a free token (CLOUDFLARE_RADAR_TOKEN), and its reader is written only once a real response has been captured. GRIP, Georgia Tech’s hijack feed, allows academic and educational use only, so it is held back.';

export function internetHealth(ctx: RuleContext): ApiInternetHealth {
  const src = ctx.r.source('ioda');
  const routing = { state: 'not-collected' as const, text: ROUTING_NOT_COLLECTED };
  if (!src?.obtainedAt) {
    return {
      outages: {
        state: 'not-held',
        basis: null,
        items: [],
        countryEvents: 0,
        countriesUnderWay: 0,
        regionEvents: 0,
        notes: [
          'IODA’s terms do not allow its data to be shared, so a fresh copy of Tesserae holds none. Run Tesserae online, or collect it on this computer with “pnpm capture ioda”; the copy stays on this computer.',
        ],
      },
      routing,
    };
  }
  const notes: string[] = [];
  const items = outages.run({ ...ctx, note: (t) => notes.push(t) });
  const events = ctx.r.events<OutageBody>('ioda', { type: 'outage' });
  const country = events.filter((e) => e.body.entityType === 'country');
  const underWay = new Set(country.filter((e) => e.body.ongoing).map((e) => e.body.entityCode)).size;
  const regionEvents = events.filter((e) => e.body.entityType === 'region').length;
  notes.push(
    `IODA holds ${plural(country.length, 'country-level outage event')}; ${plural(underWay, 'country', 'countries')} ${underWay === 1 ? 'has' : 'have'} one under way at the data time on some signal, most of them short or seen by one signal only. Only those that meet the rule are listed. Region-level events (${regionEvents.toLocaleString('en-GB')}) are not listed or drawn: they need IODA’s own region boundaries.`,
  );
  return {
    outages: { state: 'held', basis: basisOf(src), items, countryEvents: country.length, countriesUnderWay: underWay, regionEvents, notes },
    routing,
  };
}
