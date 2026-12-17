import { describe, expect, it } from 'vitest';
import { headlinesOnly, parseFeed } from '../src/catalog/feeds';
import { redactString, shapeOfJson } from '../src/framework/shape';
import { checkResult } from '../src/framework/checks';
import type { Endpoint } from '../src/framework/types';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe('shape fixtures', () => {
  it('keep dates and short codes, redact prose and links', () => {
    expect(redactString('2026-12-11T18:53:12Z')).toBe('2026-12-11T18:53:12Z');
    expect(redactString('country/LA')).toBe('country/LA');
    expect(redactString('https://example.com/a/b')).toBe('https://example.invalid/redacted');
    expect(redactString('An outage affected the capital for several hours.')).toMatch(/^\[redacted \d+ chars\]$/);
  });

  it('keep structure and cap array length', () => {
    const shaped = shapeOfJson({ data: Array.from({ length: 100 }, (_, i) => ({ n: i, note: 'x'.repeat(80) })) }) as {
      data: { n: number; note: string }[];
    };
    expect(shaped.data).toHaveLength(25);
    expect(shaped.data[3]!.n).toBe(3);
    expect(shaped.data[3]!.note).toMatch(/redacted/);
  });
});

const RSS = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
<title>Feed</title><description>About the feed</description>
<item><title><![CDATA[Patch now: CVE-2026-149694 exploited]]></title><link>https://example.com/a</link><guid>a</guid>
<pubDate>Fri, 11 Dec 2026 16:28:00 GMT</pubDate><description/><content:encoded><![CDATA[<p>Long article text.</p>]]></content:encoded><category>News</category></item>
<item><title>Second</title><link>https://example.com/b</link><guid>b</guid>
<pubDate>Fri, 11 Dec 2026 01:06:13 -0800</pubDate><description>Summary text that must go.</description></item>
</channel></rss>`;

describe('news feeds', () => {
  it('read headline, link, UTC time, categories and CVE IDs', () => {
    const { records, rejected } = parseFeed(enc(RSS));
    expect(rejected).toEqual([]);
    expect(records[0]).toMatchObject({
      title: 'Patch now: CVE-2026-149694 exploited',
      url: 'https://example.com/a',
      published: '2026-12-11T16:28:00.000Z',
      categories: ['News'],
      cves: ['CVE-2026-149694'],
    });
    expect(records[1]!.published).toBe('2026-12-11T09:06:13.000Z');
  });

  it('bundle headlines only, and an empty element cannot swallow the next item', () => {
    const sub = headlinesOnly(enc(RSS));
    const out = dec(sub.body);
    expect(out).not.toContain('Long article text');
    expect(out).not.toContain('Summary text that must go');
    expect(out).toContain('<pubDate>Fri, 11 Dec 2026 16:28:00 GMT</pubDate>');
    expect(parseFeed(sub.body).records.map((r) => r.title)).toEqual(['Patch now: CVE-2026-149694 exploited', 'Second']);
    expect(sub.kept).toMatch(/removed/);
  });
});

describe('response checks', () => {
  const endpoint: Endpoint = { name: 'x', description: '', url: 'https://example.org', format: 'json', sample: 'x.json', newestWithinSeconds: 3_600, pageLimit: 3 };
  const at = new Date('2026-12-11T18:00:00Z');

  it('flag a source returning oldest records first', () => {
    const f = checkResult(endpoint, { records: [1], rejected: [], dataTime: '2026-12-01T00:00:00Z', newest: '2026-12-01T00:00:00Z' }, { obtainedAt: at });
    expect(f.map((x) => x.check)).toEqual(['recency']);
  });

  it('judge a capture of an earlier day by the end of that day', () => {
    const r = { records: [1], rejected: [], dataTime: '2026-12-01T23:40:00Z', newest: '2026-12-01T23:40:00Z' };
    expect(checkResult(endpoint, r, { obtainedAt: at, pastDay: '2026-12-01' })).toEqual([]);
    expect(checkResult(endpoint, r, { obtainedAt: at, pastDay: '2026-12-02' }).map((x) => x.message)).toEqual([expect.stringContaining('at the end of 2026-12-02, the day asked for')]);
  });

  it('flag a response that filled its page limit', () => {
    const f = checkResult(endpoint, { records: [1, 2, 3], rejected: [], dataTime: '2026-12-11T17:59:00Z', newest: '2026-12-11T17:59:00Z' }, { obtainedAt: at });
    expect(f.map((x) => x.check)).toEqual(['truncated']);
  });

  it('flag records dated after the response was obtained, unless a forecast', () => {
    const r = { records: [1], rejected: [], dataTime: '2026-12-13T00:00:00Z', newest: '2026-12-13T00:00:00Z' };
    expect(checkResult(endpoint, r, { obtainedAt: at }).map((x) => x.check)).toContain('future');
    expect(checkResult({ ...endpoint, mayContainFuture: true }, r, { obtainedAt: at }).map((x) => x.check)).not.toContain('future');
  });

  it('flag empty responses and too many rejects', () => {
    expect(checkResult(endpoint, { records: [], rejected: [], dataTime: null, newest: null }, { obtainedAt: at })[0]!.check).toBe('empty');
    const f = checkResult(endpoint, { records: [1], rejected: [{ index: 1, reason: 'bad' }], dataTime: '2026-12-11T17:59:00Z', newest: '2026-12-11T17:59:00Z' }, { obtainedAt: at });
    expect(f.map((x) => x.check)).toEqual(['rejected']);
  });
});
