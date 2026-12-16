/**
 * The scheduler runs an endpoint that takes minutes by design alongside the
 * others, never two runs of it at once, and waits a whole cadence after a
 * run however it ends. No request leaves the test: the endpoints assemble
 * their bodies themselves.
 */
import { describe, expect, it } from 'vitest';
import { SOURCES, reduceRun, type DefinedSource, type Endpoint } from '@tesserae/sources';
import { memoryStores } from '../src/db';
import { createGateway } from '../src/gateway';
import { reposFor } from '../src/repos';
import { Scheduler } from '../src/scheduler';

const base = SOURCES.find((s) => s.manifest.id === 'adsb-live')!;
const emptyRun = () => ({ body: new TextEncoder().encode(JSON.stringify(reduceRun([], []))), contentType: 'application/json', url: 'https://api.adsb.lol/v2/point/', notes: 'made by the test' });

function testSource(id: string, endpoint: Partial<Endpoint>): DefinedSource {
  return { ...base, manifest: { ...base.manifest, id }, endpoints: [{ ...base.endpoints[0]!, ...endpoint }] } as DefinedSource;
}

describe('scheduler', () => {
  it('runs a minutes-long endpoint alongside the others, never twice at once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let slowStarts = 0;
    let quickRuns = 0;
    const slow = testSource('slow-test', {
      runsForSeconds: 360,
      async assemble() {
        slowStarts++;
        await gate;
        return emptyRun();
      },
    });
    const quick = testSource('quick-test', {
      runsForSeconds: undefined,
      async assemble() {
        quickRuns++;
        return emptyRun();
      },
    });
    const stores = memoryStores();
    const gateway = createGateway({
      fetchImpl: (async () => {
        throw new Error('no request may leave this test');
      }) as never,
    });
    let t = Date.parse('2026-12-16T23:00:00Z');
    const log: string[] = [];
    const scheduler = new Scheduler(gateway, reposFor(stores), [slow, quick], { now: () => new Date(t), log: (m) => log.push(m) });

    // Both start; the quick one finishes while the slow one is still going.
    expect(await scheduler.tick()).toBe(2);
    expect(slowStarts).toBe(1);
    expect(quickRuns).toBe(1);
    expect(reposFor(stores).intel.lastLiveAttempt('quick-test', 'areas')).not.toBeNull();
    expect(log).toEqual(['collected quick-test/areas']);

    // A cadence on, the quick one is due again; the slow one is still going and is not started twice.
    t += base.manifest.cadence.fetchEverySeconds * 1000 + 1;
    expect(await scheduler.tick()).toBe(1);
    expect(slowStarts).toBe(1);
    expect(quickRuns).toBe(2);

    release();
    await scheduler.settled();
    expect(log.at(-1)).toBe('collected slow-test/areas');
    // It waits a whole cadence from when it finished.
    expect(await scheduler.tick()).toBe(0);
    t += base.manifest.cadence.fetchEverySeconds * 1000 + 1;
    expect(await scheduler.tick()).toBe(2);
    await scheduler.settled();
    expect(slowStarts).toBe(2);
    stores.close();
  });

  it('waits a whole cadence after a run that throws', async () => {
    let starts = 0;
    const broken = testSource('broken-test', {
      runsForSeconds: 360,
      async assemble() {
        starts++;
        throw new Error('the API sent nonsense');
      },
    });
    const stores = memoryStores();
    const gateway = createGateway({ fetchImpl: (async () => new Response('', { status: 500 })) as never });
    let t = Date.parse('2026-12-16T23:00:00Z');
    const log: string[] = [];
    const scheduler = new Scheduler(gateway, reposFor(stores), [broken], { now: () => new Date(t), log: (m) => log.push(m) });
    expect(await scheduler.tick()).toBe(1);
    await scheduler.settled();
    expect(log[0]).toMatch(/^failed broken-test\/areas: .*the API sent nonsense/);
    t += 60_000;
    expect(await scheduler.tick()).toBe(0);
    expect(starts).toBe(1);
    stores.close();
  });
});
