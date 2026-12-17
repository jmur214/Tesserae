/**
 * The brief, items, search and watches, run on the real bundled samples:
 * what a fresh clone shows with no internet and no keys. The clock is set
 * just after the newest capture, so results do not drift with the date.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiAttentionList, ApiChanges, ApiItem, ApiMethods, ApiPosture, ApiSearch, ApiTrends, ApiUpcoming, ApiWatches } from '@tesserae/core';
import { SEVERITY_ORDER } from '@tesserae/core';
import { SOURCES, listSamples, loadSampleHistory } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
beforeAll(() => {
  // Bundled samples only: what CI and a fresh clone have.
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
});
afterAll(() => {
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

function newestCapture(): Date {
  const t = SOURCES.flatMap((s) => listSamples(s.manifest.id).filter((x) => x.scope === 'bundled').map((x) => x.meta.capturedAt)).sort().at(-1)!;
  return new Date(Date.parse(t) + 10 * 60_000);
}

async function start(opts: { omit?: string[]; webDist?: string } = {}) {
  const stores = memoryStores();
  const repos = reposFor(stores);
  const sources = SOURCES.filter((s) => !opts.omit?.includes(s.manifest.id));
  ingestSamples(repos, sources);
  let clock = newestCapture();
  const config = readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: opts.webDist ?? '/nonexistent' });
  const app = await buildApp({ config, stores, repos, sources, gateway: null, now: () => clock });
  const get = async <T,>(url: string) => {
    const res = await app.inject(url);
    expect(res.statusCode, url).toBe(200);
    return res.json<T>();
  };
  return {
    app,
    get,
    advance: (ms: number) => (clock = new Date(clock.getTime() + ms)),
    close: async () => {
      await app.close();
      stores.close();
    },
  };
}

type Ctx = Awaited<ReturnType<typeof start>>;
let s: Ctx;
// Loads every bundled sample: as long as the other server tests allow for it.
beforeAll(async () => {
  s = await start();
}, 60_000);
afterAll(async () => s.close());

const KNOWN = new Set(SOURCES.map((x) => x.manifest.id));

describe('posture', () => {
  it('assesses each domain from real data and names what drives it', async () => {
    const p = await s.get<ApiPosture>('/api/brief/posture');
    expect(p.sampleOnly).toBe(true);
    expect(p.overall.level).not.toBeNull();
    expect(p.overall.sentence).toMatch(/overall|Routine across/);
    for (const d of p.domains) {
      expect(d.level, d.domain).not.toBeNull();
      expect(d.basis.length).toBeGreaterThan(0);
      for (const b of d.basis) {
        expect(KNOWN.has(b.sourceId)).toBe(true);
        expect(b.mode).toBe('sample');
      }
      if (d.level !== 'routine') expect(d.drivers.length).toBeGreaterThan(0);
    }
    // The cyber level comes from CISA's list as captured: additions in the week before the capture.
    expect(p.domains.find((d) => d.domain === 'cyber')!.level).toBe('high');
  });

  it('says plainly what it cannot see, and does not call samples out of date', async () => {
    const geo = (await s.get<ApiPosture>('/api/brief/posture')).domains.find((d) => d.domain === 'geo')!;
    expect(geo.gaps.some((g) => /IODA captures stay on the machine/.test(g))).toBe(true);
    expect(geo.gaps.some((g) => /Cloudflare Radar is not collected/.test(g))).toBe(true);
    expect(geo.gaps.every((g) => !/out of date/.test(g))).toBe(true);
  });
});

describe('needs attention', () => {
  it('ranks by severity, and every item carries reasons with their sources and data times', async () => {
    const a = await s.get<ApiAttentionList>('/api/brief/attention');
    const methods = await s.get<ApiMethods>('/api/methods');
    const rules = new Set(methods.rules.map((r) => r.id));
    expect(a.failed).toEqual([]);
    expect(a.items.length).toBeGreaterThan(3);
    for (let i = 1; i < a.items.length; i++) {
      expect(SEVERITY_ORDER[a.items[i - 1]!.severity]).toBeGreaterThanOrEqual(SEVERITY_ORDER[a.items[i]!.severity]);
    }
    for (const item of a.items) {
      expect(rules.has(item.rule), item.rule).toBe(true);
      expect(item.reasons.length).toBeGreaterThan(0);
      for (const r of item.reasons) {
        expect(KNOWN.has(r.basis.sourceId)).toBe(true);
        expect(r.basis.dataTime, `${item.key}: ${r.text}`).not.toBeNull();
      }
      expect(item.evidenceKinds.length).toBeGreaterThan(0);
    }
  });

  it('raises the TeamCity addition to CISA’s list as high, with the CVSS and EPSS context', async () => {
    const a = await s.get<ApiAttentionList>('/api/brief/attention');
    const tc = a.items.find((i) => i.subjectId === 'cve:CVE-2026-136858')!;
    expect(tc.severity).toBe('high');
    const said = tc.reasons.map((r) => `${r.basis.sourceId}: ${r.text}`).join('\n');
    expect(said).toMatch(/cisa-kev: Added 10 Dec/);
    expect(said).toMatch(/cve-list: CVSS 9\.1 \(critical\)/);
    expect(said).toMatch(/epss: EPSS estimates \d+% probability/);
  });

  it('does not raise an old disaster because GDACS re-processed its record', async () => {
    const a = await s.get<ApiAttentionList>('/api/brief/attention');
    // Panama, 9 Oct: not current, but GDACS changed its "modified" date on 9 Dec.
    expect(a.items.some((i) => i.subjectId === 'event:gdacs:EQ-1570339')).toBe(false);
  });
});

describe('since you last looked', () => {
  it('records change only between two real captures, at the newer capture’s time', async () => {
    const c = await s.get<ApiChanges>('/api/brief/changes?all=1');
    const histories = SOURCES.flatMap((src) => src.endpoints.flatMap((e) => loadSampleHistory(src.manifest.id, e.name)));
    expect(histories.length).toBeGreaterThan(0);
    expect(c.total).toBeGreaterThan(0);
    const captureTimes = new Set(SOURCES.flatMap((src) => listSamples(src.manifest.id).map((x) => x.meta.capturedAt)));
    for (const change of [...c.notable, ...c.routine.flatMap((r) => r.examples)]) {
      expect(captureTimes.has(change.at), `${change.summary} at ${change.at}`).toBe(true);
      expect(change.at >= c.journalStart!).toBe(true);
    }
  });

  it('starts from the end of the previous visit; a refresh within half an hour is the same visit', async () => {
    const t = await start();
    try {
      expect((await t.app.inject({ method: 'POST', url: '/api/visit' })).statusCode).toBe(200);
      const first = await t.get<ApiChanges>('/api/brief/changes');
      expect(first.since).toBeNull();
      t.advance(10 * 60_000);
      await t.app.inject({ method: 'POST', url: '/api/visit' });
      expect((await t.get<ApiChanges>('/api/brief/changes')).since).toBeNull();
      t.advance(3 * 3_600_000);
      await t.app.inject({ method: 'POST', url: '/api/visit' });
      const later = await t.get<ApiChanges>('/api/brief/changes');
      expect(later.since).not.toBeNull();
      // The samples have not changed since, so nothing is new.
      expect(later.total).toBe(0);
    } finally {
      await t.close();
    }
    // Loads every bundled sample afresh.
  }, 30_000);
});

describe('next 48 hours', () => {
  it('counts from the data, not the clock, and every item has a source', async () => {
    const u = await s.get<ApiUpcoming>('/api/brief/upcoming');
    expect(u.items.length).toBeGreaterThan(0);
    for (const i of u.items) {
      expect(i.time >= u.from.slice(0, 10)).toBe(true);
      expect(i.time <= u.to).toBe(true);
      expect(KNOWN.has(i.basis.sourceId)).toBe(true);
    }
    expect(u.items.some((i) => i.kind === 'forecast')).toBe(true);
  });
});

describe('trends', () => {
  it('builds every trend, marks unfinished periods, and gives a baseline only where the data holds one', async () => {
    const t = await s.get<ApiTrends>('/api/brief/trends');
    expect(t.failed).toEqual([]);
    expect(t.trends.map((x) => x.key).sort()).toEqual(['claims-daily', 'kev-weekly', 'kp-3h', 'launches-weekly', 'objects-monthly', 'quakes-daily']);
    for (const tr of t.trends) {
      expect(tr.series.length).toBeGreaterThan(3);
      expect(tr.method.length).toBeGreaterThan(20);
      // Only the ends of a series can be partial.
      expect(tr.series.slice(1, -1).some((p) => p.partial), tr.key).toBe(false);
    }
    const kev = t.trends.find((x) => x.key === 'kev-weekly')!;
    expect(kev.baseline?.label).toMatch(/Median week/);
    expect(t.trends.find((x) => x.key === 'quakes-daily')!.baseline).toBeNull();
    expect(t.trends.find((x) => x.key === 'claims-daily')!.baseline).toBeNull();
  });
});

describe('items', () => {
  it('shows what each source says about a vulnerability, side by side', async () => {
    const item = await s.get<ApiItem>(`/api/items/${encodeURIComponent('cve:CVE-2026-136858')}`);
    expect(item.kindLabel).toBe('Vulnerability');
    const by = Object.fromEntries(item.statements.map((x) => [x.basis.sourceId, x]));
    expect(Object.keys(by)).toEqual(expect.arrayContaining(['cisa-kev', 'cve-list', 'epss']));
    expect(by['cisa-kev']!.facts.find((f) => f.label === 'US federal remediation deadline')!.value).toBe('2026-12-13T00:00:00.000Z');
    expect(item.summary).toMatch(/since 10 Dec 2026/);
    expect(item.attention.some((a) => a.severity === 'high')).toBe(true);
  });

  it('answers 404 for something no source has mentioned', async () => {
    const res = await s.app.inject(`/api/items/${encodeURIComponent('cve:CVE-1999-99999')}`);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'unknown-item', id: 'cve:CVE-1999-99999' });
  });
});

describe('search', () => {
  it('finds by name and by identifier, and says when an identifier is unknown to every source', async () => {
    const byName = await s.get<ApiSearch>('/api/search?q=fortinet');
    expect(byName.results.some((r) => r.id === 'cve:CVE-2026-147577')).toBe(true);
    const byId = await s.get<ApiSearch>('/api/search?q=CVE-2026-136858');
    expect(byId.results[0]).toMatchObject({ id: 'cve:CVE-2026-136858', match: 'id' });
    const unknown = await s.get<ApiSearch>('/api/search?q=CVE-1999-99999');
    expect(unknown.unknownId).toBe(true);
    expect(unknown.results).toEqual([]);
  });
});

describe('watches', () => {
  it('watching an item marks it on the brief, and unwatching clears it', async () => {
    const id = 'cve:CVE-2026-142748';
    expect((await s.app.inject({ method: 'PUT', url: `/api/watches/${encodeURIComponent(id)}` })).statusCode).toBe(200);
    expect((await s.get<ApiWatches>('/api/watches')).watches.map((w) => w.subjectId)).toContain(id);
    const a = await s.get<ApiAttentionList>('/api/brief/attention');
    const watched = a.items.find((i) => i.subjectId === id)!;
    expect(watched.watched).toBe(true);
    // Watched items lead their level.
    expect(a.items.filter((i) => i.severity === watched.severity)[0]!.subjectId).toBe(id);
    await s.app.inject({ method: 'DELETE', url: `/api/watches/${encodeURIComponent(id)}` });
    expect((await s.get<ApiWatches>('/api/watches')).watches).toEqual([]);
    expect((await s.app.inject({ method: 'PUT', url: '/api/watches/cve%3ACVE-1999-99999' })).statusCode).toBe(404);
  });
});

describe('one missing source', () => {
  // Each of the brief's sources, left out in turn: only its own domain may change.
  const BRIEF_SOURCES: Record<string, 'cyber' | 'geo' | 'space'> = {
    'cisa-kev': 'cyber',
    'cve-list': 'cyber',
    epss: 'cyber',
    'cisa-csaf': 'cyber',
    'usgs-earthquakes': 'geo',
    gdacs: 'geo',
    swpc: 'space',
    'launch-library': 'space',
  };
  it.each(Object.entries(BRIEF_SOURCES))('without %s, every panel still answers and other domains are unchanged', async (id, domain) => {
    const full = await s.get<ApiPosture>('/api/brief/posture');
    const t = await start({ omit: [id] });
    try {
      const p = await t.get<ApiPosture>('/api/brief/posture');
      for (const d of p.domains) {
        if (d.domain === domain) continue;
        expect(d.level, d.domain).toBe(full.domains.find((x) => x.domain === d.domain)!.level);
      }
      for (const url of ['/api/brief/attention', '/api/brief/changes', '/api/brief/upcoming', '/api/brief/trends']) await t.get(url);
      const a = await t.get<ApiAttentionList>('/api/brief/attention');
      expect(a.failed).toEqual([]);
      expect(a.items.every((i) => i.reasons.every((r) => r.basis.sourceId !== id))).toBe(true);
    } finally {
      await t.close();
    }
    // Each case starts a whole app from every bundled sample.
  }, 30_000);
});

describe('security of the page and of writes', () => {
  it('refuses changes sent from another site', async () => {
    const cross = await s.app.inject({ method: 'POST', url: '/api/visit', headers: { 'sec-fetch-site': 'cross-site' } });
    expect(cross.statusCode).toBe(403);
    const foreign = await s.app.inject({ method: 'POST', url: '/api/visit', headers: { origin: 'https://example.com', host: 'localhost:4600' } });
    expect(foreign.statusCode).toBe(403);
    const own = await s.app.inject({ method: 'POST', url: '/api/visit', headers: { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:4600', host: 'localhost:4600' } });
    expect(own.statusCode).toBe(200);
  });

  it('gives every page response its own style nonce, never cached', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'tesserae-dist-'));
    writeFileSync(join(dist, 'index.html'), '<!doctype html><meta name="csp-nonce" content="__CSP_NONCE__"><div id="root"></div>');
    const t = await start({ webDist: dist });
    try {
      const nonces = [];
      for (const url of ['/', '/brief-deep-link?open=cve%3ACVE-2026-136858', '/index.html']) {
        const res = await t.app.inject(url);
        expect(res.statusCode, url).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        const nonce = /content="([^"]+)"/.exec(res.body)![1]!;
        expect(nonce).not.toBe('__CSP_NONCE__');
        expect(String(res.headers['content-security-policy'])).toContain(`style-src 'self' 'nonce-${nonce}'`);
        nonces.push(nonce);
      }
      expect(new Set(nonces).size).toBe(nonces.length);
      // API responses carry no nonce.
      expect(String((await t.app.inject('/api/health')).headers['content-security-policy'])).toContain("style-src 'self';");
    } finally {
      await t.close();
    }
  }, 30_000);
});
