/**
 * Live collection. Deliberately unhurried: one request at a time, each
 * endpoint at its manifest's cadence, and never sooner than one cadence
 * after the last attempt or the sample's capture, so restarts and fresh
 * samples do not hammer anyone. An endpoint that takes minutes by design
 * (snapshots spaced apart) runs alongside the others instead of holding
 * them up; it never overlaps a run of its own.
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
  /** Called after each run, however it ended: the standing rules read what it recorded. */
  afterRun?: () => void;
}

const everyMs = (source: DefinedSource, endpoint: Endpoint) => (endpoint.fetchEverySeconds ?? source.manifest.cadence.fetchEverySeconds) * 1000;

interface Job {
  source: DefinedSource;
  endpoint: Endpoint;
  dueAt: number;
  /** Set while a job that runs alongside the others is still going. */
  inFlight?: Promise<void>;
}

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;
  private readonly jobs: Job[] = [];
  private readonly now: Clock;
  private readonly log: (msg: string) => void;
  private readonly tickMs: number;
  private readonly interest: (() => CveInterest) | undefined;
  private readonly afterRun: (() => void) | undefined;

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
    this.afterRun = opts.afterRun;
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
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(), this.tickMs);
    void this.tick();
  }

  /** No new job starts after this; one that runs alongside the others finishes its run. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.stopped = true;
  }

  /** Wait for jobs that run alongside the others (for tests and shutdown). */
  async settled(): Promise<void> {
    await Promise.all(this.jobs.map((j) => j.inFlight));
  }

  /** Run every due job, one at a time. Returns how many ran. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let ran = 0;
    try {
      for (const job of [...this.jobs].sort((a, b) => a.dueAt - b.dueAt)) {
        if (this.stopped) break; // stopped mid-tick
        if (job.dueAt > this.now().getTime()) continue;
        const hosts = job.source.manifest.hosts;
        if (hosts.length && hosts.every((h) => this.gateway.isHalted(h))) continue;
        if (job.inFlight) continue;
        // Working out the interest reads the whole store: only assembled endpoints need it.
        const interest = job.endpoint.assemble ? this.interest?.() : undefined;
        const run = async () => {
          try {
            const res = await collectLive(this.gateway, this.stores, job.source, job.endpoint, this.now, interest);
            this.log(`${res.ok ? 'collected' : 'failed'} ${job.source.manifest.id}/${job.endpoint.name}${res.error ? `: ${res.error}` : ''}`);
          } finally {
            // Even after a throw: a failing job waits a whole cadence, never a tick.
            job.dueAt = this.now().getTime() + everyMs(job.source, job.endpoint);
            this.afterRun?.();
          }
        };
        ran++;
        if (job.endpoint.runsForSeconds) {
          // Spaced out by design (snapshots minutes apart): run alongside the rest rather than hold them up.
          job.inFlight = run()
            .catch((e: unknown) => this.log(`failed ${job.source.manifest.id}/${job.endpoint.name}: ${(e as Error).message}`))
            .finally(() => {
              job.inFlight = undefined;
            });
          continue;
        }
        await run();
      }
    } finally {
      this.running = false;
    }
    return ran;
  }
}
