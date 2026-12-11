/**
 * Live collection. Deliberately unhurried: one request at a time, each
 * endpoint at its manifest's cadence, and never sooner than one cadence
 * after the last attempt or the sample's capture, so restarts and fresh
 * samples do not hammer anyone.
 */
import { credentialsPresent, listSamples, type CveInterest, type DefinedSource, type EgressGateway, type Endpoint } from '@tesserae/sources';
import { collectLive, type Clock } from './collector';
import type { FusedStore } from './fused';
import type { IntelStore } from './store';

export interface SchedulerOptions {
  tickMs?: number;
  now?: Clock;
  log?: (msg: string) => void;
  /** CVE IDs the app tracks, for endpoints that fetch per vulnerability. */
  interest?: () => CveInterest;
}

const everyMs = (source: DefinedSource, endpoint: Endpoint) => (endpoint.fetchEverySeconds ?? source.manifest.cadence.fetchEverySeconds) * 1000;

interface Job {
  source: DefinedSource;
  endpoint: Endpoint;
  dueAt: number;
}

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly jobs: Job[] = [];
  private readonly now: Clock;
  private readonly log: (msg: string) => void;
  private readonly tickMs: number;
  private readonly interest: (() => CveInterest) | undefined;

  constructor(
    private readonly gateway: EgressGateway,
    private readonly stores: { intel: IntelStore; fused: FusedStore },
    sources: readonly DefinedSource[],
    opts: SchedulerOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => {});
    this.tickMs = opts.tickMs ?? 30_000;
    this.interest = opts.interest;
    for (const h of stores.intel.haltedHosts()) gateway.halt(h.host, h.reason);
    for (const source of sources) {
      if (source.manifest.status === 'dead' || !credentialsPresent(source.manifest)) continue;
      const captured = new Map(listSamples(source.manifest.id).map((s) => [s.meta.endpoint, Date.parse(s.meta.capturedAt)]));
      for (const endpoint of source.endpoints) {
        if (endpoint.captureOnly) continue;
        const every = everyMs(source, endpoint);
        const last = stores.intel.lastLiveAttempt(source.manifest.id, endpoint.name);
        const since = Math.max(last ? Date.parse(last) : 0, captured.get(endpoint.name) ?? 0);
        this.jobs.push({ source, endpoint, dueAt: since ? since + every : 0 });
      }
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.tickMs);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Run every due job, one at a time. Returns how many ran. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let ran = 0;
    try {
      for (const job of [...this.jobs].sort((a, b) => a.dueAt - b.dueAt)) {
        if (!this.timer && ran > 0) break; // stopped mid-tick
        if (job.dueAt > this.now().getTime()) continue;
        const hosts = job.source.manifest.hosts;
        if (hosts.length && hosts.every((h) => this.gateway.isHalted(h))) continue;
        // Working out the interest reads the whole store: only assembled endpoints need it.
        const interest = job.endpoint.assemble ? this.interest?.() : undefined;
        const res = await collectLive(this.gateway, this.stores, job.source, job.endpoint, this.now, interest);
        ran++;
        job.dueAt = this.now().getTime() + everyMs(job.source, job.endpoint);
        this.log(`${res.ok ? 'collected' : 'failed'} ${job.source.manifest.id}/${job.endpoint.name}${res.error ? `: ${res.error}` : ''}`);
      }
    } finally {
      this.running = false;
    }
    return ran;
  }
}
