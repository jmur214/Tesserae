/**
 * Actors, software and techniques. The index reads the whole ATT&CK release
 * and MISP's galaxy, so it is built once per data version and reused.
 */
import { breachSummary, buildThreatIndex, ransomwareSummary, threatDetail, threatLandscape, type IntelReader, type ThreatIndex, type VulnIndex } from '@tesserae/analysis';
import type { ApiBreaches, ApiRansomware, ApiThreatDetail, ApiThreatLandscape } from '@tesserae/core';
import type { FastifyInstance } from 'fastify';
import type { Repos } from './repos';

export class ThreatCache {
  private key = '';
  private index: ThreatIndex | null = null;

  constructor(private readonly repos: Repos) {}

  get(r: IntelReader, now: Date): ThreatIndex {
    const key = `${this.repos.intel.dataVersion()}|${Math.floor(now.getTime() / 300_000)}`;
    if (!this.index || key !== this.key) {
      this.index = buildThreatIndex(r);
      this.key = key;
    }
    return this.index;
  }

  /** The detail, with each named vulnerability's urgency tier where Tesserae holds the record. */
  detail(r: IntelReader, now: Date, id: string, vulns: () => VulnIndex): ApiThreatDetail | null {
    if (!id.startsWith('attack:') && !id.startsWith('actor:misp:') && !id.startsWith('sparta:')) return null;
    const d = threatDetail(this.get(r, now), id);
    if (!d || !d.vulnerabilities.length) return d;
    const v = vulns();
    return {
      ...d,
      vulnerabilities: d.vulnerabilities.map((l) => {
        const a = v.byId.get(l.id);
        return a ? { ...l, tier: a.summary.tier, label: a.summary.title } : l;
      }),
    };
  }
}

export function threatRoutes(app: FastifyInstance, deps: { cache: ThreatCache; reader: (t?: Date) => IntelReader; now: () => Date }): void {
  app.get('/api/threats', async (): Promise<ApiThreatLandscape> => {
    const t = deps.now();
    return threatLandscape(deps.cache.get(deps.reader(t), t));
  });
  app.get('/api/threats/ransomware', async (): Promise<ApiRansomware> => {
    const t = deps.now();
    return ransomwareSummary(deps.cache.get(deps.reader(t), t));
  });
  app.get('/api/threats/breaches', async (): Promise<ApiBreaches> => {
    const t = deps.now();
    return breachSummary(deps.cache.get(deps.reader(t), t));
  });
}
