/**
 * The brief as a file, from the bundled samples: readable offline (no
 * script, nothing fetched), every statement with its source and data time,
 * and every source cited listed with its licence.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SOURCES } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { basisText, esc, mdText, when } from '../src/brief-export';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores, type Stores } from '../src/db';
import { reposFor } from '../src/repos';

const ALL_SAMPLES = 60_000;
const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
let stores: Stores;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  app = await buildApp({ config: readConfig({ TESSERAE_OFFLINE: '1', TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway: null, now: () => new Date('2026-12-18T21:00:00Z') });
}, ALL_SAMPLES);

afterAll(async () => {
  await app.close();
  stores.close();
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

describe('text', () => {
  it('says when in UTC, and a calendar day as a date', () => {
    expect(when('2026-12-18T20:42:06.000Z')).toBe('18 Dec 2026 20:42 UTC');
    expect(when('2026-12-18T00:00:00.000Z', true)).toBe('18 Dec 2026');
    expect(basisText({ sourceId: 'x', sourceName: 'X', mode: 'sample', dataTime: '2026-12-10T20:48:33Z', obtainedAt: null, stale: true })).toBe('X, stored sample, data 10 Dec 2026 20:48 UTC');
    expect(basisText({ sourceId: 'x', sourceName: 'X', mode: 'live', dataTime: null, obtainedAt: null, stale: true })).toBe('X, live, no data time stated, out of date');
  });

  it('never lets the sources’ words become markup', () => {
    expect(mdText('a [link](https://example.org) <b>x</b> *y* `z` | w')).toBe('a \\[link\\](https://example.org) \\<b\\>x\\</b\\> \\*y\\* \\`z\\` \\| w');
    expect(mdText('# not a heading')).toBe('\\# not a heading');
    expect(mdText('1. not a list')).toBe('1\\. not a list');
    expect(mdText('two\nlines')).toBe('two lines');
    expect(esc('<script>"&\'')).toBe('&lt;script&gt;&quot;&amp;&#39;');
  });
});

describe('/api/brief/export', () => {
  it('writes Markdown with every section, each statement’s source and data time, and the sources it cites', async () => {
    const res = await app.inject('/api/brief/export?format=md');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/markdown; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="tesserae-brief-2026-12-18T2100Z.md"');
    const md = res.body;
    expect(md.startsWith('# Brief, 18 December 2026\n\n**High overall, driven by cyber.**')).toBe(true);
    expect(md).toContain('Every source here is a stored sample of real data, not live collection: nothing in this brief is live.');
    const headings = md.split('\n').filter((l) => l.startsWith('## '));
    expect(headings).toEqual(['## Posture', '## New alerts', '## Needs attention', '## Since you last looked', '## Next 48 hours', '## Trends', '## Sources']);
    expect(md).toContain('Raised by the rule “');
    // Every source line names how it was obtained and its data time.
    const sourceLines = md.split('\n').filter((l) => l.startsWith('- Sources: '));
    expect(sourceLines.length).toBeGreaterThan(10);
    for (const l of sourceLines) for (const part of l.slice(11).split('; ')) expect(part).toMatch(/, (stored sample|live|collected earlier), (data \d|no data time stated)/);
    // Every source named in the body is in the table, with its licence.
    const table = md.slice(md.indexOf('## Sources'));
    const named = new Set([...md.slice(0, md.indexOf('## Sources')).matchAll(/(?:Sources: |\()([^;()]+?), (?:stored sample|live|collected earlier),/g)].map((m) => m[1]!.replace(/\\/g, '')));
    expect(named.size).toBeGreaterThan(8);
    for (const n of named) expect(table, n).toContain(`| ${n.replace(/[|]/g, '\\|')} |`);
    expect(table).toContain('| Known Exploited Vulnerabilities | CISA |');
    expect(table).toMatch(/\| Known Exploited Vulnerabilities \| CISA \| stored sample, data 10 Dec 2026 20:48 UTC, captured 11 Dec 2026 20:03 UTC \| CC0 1\.0/);
  }, ALL_SAMPLES);

  it('writes a web page that runs nothing and fetches nothing, and only this app may frame', async () => {
    const res = await app.inject('/api/brief/export');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['content-disposition']).toBeUndefined();
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toMatch(/^default-src 'none'; style-src 'nonce-[A-Za-z0-9+/=]+'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'$/);
    const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
    const html = res.body;
    expect(html).toContain(`<style nonce="${nonce}">`);
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'">`);
    expect(html).not.toMatch(/<script|<img|<link|<iframe|\bsrc=|url\(/i);
    // Links only to the sources' and licences' own pages, never back into this app.
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]!);
    expect(hrefs.length).toBeGreaterThan(5);
    for (const h of hrefs) expect(h).toMatch(/^https:\/\//);
    expect(html).toContain('<h1>Brief, 18 December 2026</h1>');
    expect(html).toContain('<p class="sample">Every source here is a stored sample');
    expect(html).toContain('<h2>Sources</h2>');

    const download = await app.inject('/api/brief/export?download=1');
    expect(download.headers['content-disposition']).toBe('attachment; filename="tesserae-brief-2026-12-18T2100Z.html"');
    expect((await app.inject('/api/brief/export?format=pdf')).statusCode).toBe(400);
  }, ALL_SAMPLES);

  it('records no visit', async () => {
    await app.inject('/api/brief/export');
    expect(stores.user.prepare('SELECT COUNT(*) AS n FROM visits').get()).toEqual({ n: 0 });
  });
});
