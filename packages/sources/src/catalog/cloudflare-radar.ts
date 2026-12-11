import { defineSource, NotCapturedYet } from '../framework/define';

/**
 * Registered so the Sources page can show it as waiting for a key.
 * Its parser is written only once a real response has been captured.
 */
export const cloudflareRadar = defineSource<never>({
  manifest: {
    id: 'cloudflare-radar',
    name: 'Outage annotations and routing incidents',
    provider: 'Cloudflare Radar',
    homepage: 'https://radar.cloudflare.com/',
    description: 'Verified internet outages with cause, plus routing hijack and leak events.',
    domains: ['cyber', 'geo'],
    evidenceKind: 'network',
    milestone: 'M1',
    status: 'unverified',
    hosts: ['api.cloudflare.com'],
    auth: { kind: 'key-required', env: ['CLOUDFLARE_RADAR_TOKEN'], note: 'Free Cloudflare account; a token with Radar read permission.' },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 3_600, staleAfterSeconds: 2 * 86_400 },
    licence: {
      name: 'CC BY-NC 4.0',
      url: 'https://creativecommons.org/licenses/by-nc/4.0/',
      attribution: 'Data: Cloudflare Radar (radar.cloudflare.com).',
      redistribution: 'bundled',
    },
    storageClass: 'event',
    defaults: { order: 'Not yet verified.', pagination: 'Not yet verified.' },
    traps: [],
  },
  endpoints: [
    {
      name: 'outages',
      description: 'Outage annotations, last 7 days.',
      url: 'https://api.cloudflare.com/client/v4/radar/annotations/outages?dateRange=7d&format=json',
      headers: { authorization: 'Bearer {CLOUDFLARE_RADAR_TOKEN}' },
      format: 'json',
      sample: 'outages.json',
      mayBeEmpty: true,
    },
  ],
  parse() {
    throw new NotCapturedYet('cloudflare-radar');
  },
});
