/**
 * Bluesky's counts: the words matched, the counting (each account once per
 * slot, partial slots dropped, old posts passed over), a read taken up again
 * after a dropped connection, the spans read round strong earthquakes, the
 * gateway's WebSocket checks, and the captured sample: the five-minute
 * slots round the magnitude 7.1 east of Hokkaido on 18 December 2026.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceManifest } from '@tesserae/core';
import {
  BLUESKY_SLOTS,
  BlueskyCounter,
  blueskySpansWanted,
  checkBlueskyDay,
  emptyBlueskyDay,
  jetstreamUrl,
  JETSTREAM_HOST,
  mentionsEarthquake,
  mergeBlueskyDay,
  newestBlueskySlot,
  postLanguages,
  readBluesky,
  type BlueskyDay,
} from '../src/catalog/bluesky';
import { EgressGateway, type SocketRead, type WebSocketInstance, type WebSocketLike } from '../src/framework/egress';

const SAMPLE = resolve(__dirname, '../samples/bluesky/day.json');
const T = (iso: string) => Date.parse(iso);
const slotOf = (iso: string) => (T(iso) - T(`${iso.slice(0, 10)}T00:00:00Z`)) / 300_000;

describe('words for an earthquake', () => {
  it('finds them in many languages, after lower-casing and in either Unicode form', () => {
    for (const s of ['地震だ！', '震度4の揺れ', '지진 났어', 'Earthquake!', 'quake felt here', 'two quakes', 'Erdbebengebiet', 'Un séisme', 'Un se\u0301isme', 'gempa bumi', 'Deprem oldu', 'Землетрясение', 'زلزال', 'भूकंप', 'แผ่นดินไหว']) {
      expect(mentionsEarthquake(s), s).toBe(true);
    }
  });

  it('does not count English inside other words, or a word for an earthquake inside another word', () => {
    for (const s of ['A Quaker meeting', 'Quaked out', 'earthquakeproof', 'di tempat itu', 'potrebno', 'nothing here']) {
      expect(mentionsEarthquake(s), s).toBe(false);
    }
  });

  it('reads the languages a post declares as base codes, and und when none', () => {
    expect(postLanguages(['pt-BR', 'en', 'pt'])).toEqual(['pt', 'en']);
    expect(postLanguages(['zh_Hant'])).toEqual(['zh']);
    expect(postLanguages([])).toEqual(['und']);
    expect(postLanguages(undefined)).toEqual(['und']);
    expect(postLanguages(['', 7, 'x-klingon-long'])).toEqual(['und']);
  });
});

describe('counting a read', () => {
  it('counts posts per slot and language, and each account once per slot', () => {
    const c = new BlueskyCounter();
    const t = T('2026-12-18T12:55:00Z');
    c.add(t + 1_000, 'did:a', ['ja'], '地震！');
    c.add(t + 2_000, 'did:a', ['ja'], 'また地震');
    c.add(t + 3_000, 'did:b', ['ja', 'en'], '地震 earthquake');
    c.add(t + 4_000, 'did:c', ['ja'], 'おはよう');
    c.add(t + 300_000, 'did:a', ['ja'], '揺れた');
    const [d] = c.close(t, t + 600_000, { old: 0, chars: 1 });
    checkBlueskyDay(d!);
    const s = slotOf('2026-12-18T12:55:00Z');
    expect(d!.all.slice(s, s + 2)).toEqual([4, 1]);
    expect(d!.posts.ja!.slice(s, s + 2)).toEqual([4, 1]);
    expect(d!.posts.en![s]).toBe(1);
    expect(d!.earthquake.ja!.posts.slice(s, s + 2)).toEqual([3, 1]);
    expect(d!.earthquake.ja!.accounts.slice(s, s + 2)).toEqual([2, 1]);
    expect(d!.earthquake.en!.accounts[s]).toBe(1);
    expect(d!.totals).toEqual({ posts: 5, earthquake: 5, slots: 2 });
    expect(newestBlueskySlot(d!)).toBe('2026-12-18T13:05:00.000Z');
    // Nothing of an account is kept.
    expect(JSON.stringify(d)).not.toContain('did:');
  });

  it('drops posts counted in a slot read only in part', () => {
    const c = new BlueskyCounter();
    c.add(T('2026-12-18T12:54:00Z'), 'did:a', ['en'], 'quake');
    c.add(T('2026-12-18T12:56:00Z'), 'did:b', ['en'], 'quake');
    const [d] = c.close(T('2026-12-18T12:55:00Z'), T('2026-12-18T13:00:00Z'), { old: 0, chars: 1 });
    checkBlueskyDay(d!);
    expect(d!.totals).toEqual({ posts: 1, earthquake: 1, slots: 1 });
  });

  it('splits a read across midnight into two days, each saying how it was read', () => {
    const c = new BlueskyCounter();
    c.add(T('2026-12-17T23:58:00Z'), 'did:a', ['en'], 'hi');
    c.add(T('2026-12-18T00:01:00Z'), 'did:b', ['en'], 'hi');
    const days = c.close(T('2026-12-17T23:55:00Z'), T('2026-12-18T00:05:00Z'), { old: 3, chars: 9 });
    expect(days.map((d) => [d.day, d.totals.posts, d.totals.slots])).toEqual([
      ['2026-12-17', 1, 1],
      ['2026-12-18', 1, 1],
    ]);
    for (const d of days) {
      checkBlueskyDay(d);
      expect(d.reads[0]!.from).toBe('2026-12-17T23:55:00.000Z');
    }
  });

  it('lays a new read over a day held, joining reads that follow on', () => {
    const one = (from: string, to: string, did: string) => {
      const c = new BlueskyCounter();
      c.add(T(from) + 1_000, did, ['ja'], '地震');
      return c.close(T(from), T(to), { old: 1, chars: 10 })[0]!;
    };
    const held = one('2026-12-18T12:00:00Z', '2026-12-18T12:10:00Z', 'did:a');
    const fresh = one('2026-12-18T12:10:00Z', '2026-12-18T12:15:00Z', 'did:b');
    const m = mergeBlueskyDay(held, fresh);
    checkBlueskyDay(m);
    expect(m.totals).toEqual({ posts: 2, earthquake: 2, slots: 3 });
    expect(m.reads).toEqual([{ from: '2026-12-18T12:00:00.000Z', to: '2026-12-18T12:15:00.000Z', posts: 2, old: 2, chars: 20 }]);
    const apart = one('2026-12-18T14:00:00Z', '2026-12-18T14:05:00Z', 'did:c');
    expect(mergeBlueskyDay(m, apart).reads).toHaveLength(2);
    expect(mergeBlueskyDay(null, fresh)).toBe(fresh);
  });

  it('refuses a day that counts a slot not read, more accounts than posts, or totals that do not add up', () => {
    const c = new BlueskyCounter();
    c.add(T('2026-12-18T12:00:30Z'), 'did:a', ['ja'], '地震');
    const good = () => structuredClone(c.close(T('2026-12-18T12:00:00Z'), T('2026-12-18T12:05:00Z'), { old: 0, chars: 1 })[0]!) as BlueskyDay;
    const g = good();
    expect(() => checkBlueskyDay(g)).not.toThrow();
    const a = structuredClone(g);
    a.all[200] = 1;
    expect(() => checkBlueskyDay(a)).toThrow('not read');
    const b = structuredClone(g);
    b.earthquake.ja!.accounts[144] = 2;
    expect(() => checkBlueskyDay(b)).toThrow('more accounts than posts');
    const t = structuredClone(g);
    t.totals.posts = 9;
    expect(() => checkBlueskyDay(t)).toThrow('do not add up');
    const v = structuredClone(g) as unknown as { counting: { version: number } };
    v.counting = { version: 99 };
    expect(() => checkBlueskyDay(v as unknown as BlueskyDay)).toThrow('another way');
    expect(() => checkBlueskyDay(emptyBlueskyDay('2026-12-18'))).not.toThrow();
  });
});

/** A fake stream: each connection plays from the cursor asked for, and may drop after a few events. */
function fakeStream(events: { seq: number; time: string; did?: string; text?: string; langs?: string[]; createdAt?: string; operation?: string }[], dropAfter: number[] = []) {
  const urls: string[] = [];
  let connection = 0;
  const readSocket = async (url: string, onMessage: (data: string) => 'stop' | void): Promise<SocketRead> => {
    urls.push(url);
    const cursor = Number(new URL(url).searchParams.get('cursor'));
    // A cursor of 10^15 or more is a time in microseconds; less, a sequence number (inclusive).
    const from = cursor >= 1e15 ? events.findIndex((e) => T(e.time) * 1000 >= cursor) : events.findIndex((e) => e.seq >= cursor);
    const drop = dropAfter[connection++] ?? Infinity;
    let n = 0;
    for (const e of from < 0 ? [] : events.slice(from)) {
      if (n++ >= drop) return { ended: 'closed', code: 1006, messages: n, bytes: n };
      const payload = { $type: 'app.bsky.jetstream.defs#commit', seq: e.seq, time: e.time, did: e.did ?? `did:${e.seq}`, operation: e.operation ?? 'create', collection: 'app.bsky.feed.post', record: { text: e.text ?? 'hello', langs: e.langs ?? ['en'], createdAt: e.createdAt ?? e.time } };
      if (onMessage(JSON.stringify({ $type: 'message', payload })) === 'stop') return { ended: 'stopped', messages: n, bytes: n };
    }
    return { ended: 'closed', code: 1000, messages: n, bytes: n };
  };
  return { readSocket, urls };
}

describe('reading the stream', () => {
  const ev = (seq: number, time: string, extra: Record<string, unknown> = {}) => ({ seq, time, ...extra });
  const events = [
    ev(1, '2026-12-18T11:59:59Z'),
    ev(2, '2026-12-18T12:00:10Z', { text: 'earthquake!', did: 'did:a' }),
    ev(3, '2026-12-18T12:01:00Z', { text: 'earthquake', did: 'did:a' }),
    ev(4, '2026-12-18T12:02:00Z', { createdAt: '2024-01-01T00:00:00Z', text: 'earthquake' }),
    ev(5, '2026-12-18T12:03:00Z', { operation: 'delete' }),
    ev(6, '2026-12-18T12:06:00Z', { text: 'earthquake', did: 'did:b', langs: ['ja'] }),
    ev(7, '2026-12-18T12:09:59Z'),
    ev(8, '2026-12-18T12:10:05Z'),
    ev(9, '2026-12-18T12:10:20Z'),
  ];

  it('counts new posts only, passes over imports of old ones, and stops past the end', async () => {
    const s = fakeStream(events);
    const got = await readBluesky(s, T('2026-12-18T12:00:00Z'), T('2026-12-18T12:10:00Z'));
    expect(got.posts).toBe(4);
    expect(got.old).toBe(1);
    const d = got.days[0]!;
    checkBlueskyDay(d);
    const s0 = slotOf('2026-12-18T12:00:00Z');
    expect(d.all.slice(s0, s0 + 2)).toEqual([2, 2]);
    expect(d.earthquake.en!.accounts[s0]).toBe(1);
    expect(d.earthquake.ja!.accounts[s0 + 1]).toBe(1);
    expect(s.urls).toEqual([jetstreamUrl(String(T('2026-12-18T12:00:00Z') * 1000))]);
    expect(s.urls[0]).toContain(`wss://${JETSTREAM_HOST}/`);
    expect(s.urls[0]).toContain('collections=app.bsky.feed.post');
  });

  it('takes a dropped connection up again from the last sequence number, counting nothing twice', async () => {
    const s = fakeStream(events, [3, 2]);
    const got = await readBluesky(s, T('2026-12-18T12:00:00Z'), T('2026-12-18T12:10:00Z'));
    // Three events, then a drop: taken up from the third's sequence number, which comes again and is skipped.
    expect(s.urls.map((u) => new URL(u).searchParams.get('cursor'))).toEqual([String(T('2026-12-18T12:00:00Z') * 1000), '4', '5']);
    expect(got.posts).toBe(4);
    expect(got.old).toBe(1);
    expect(got.days[0]!.totals.posts).toBe(4);
  });

  it('holds only whole slots from the first event when the server moved a start past its 36 hours up', async () => {
    const later = [...events.slice(5), ev(10, '2026-12-18T12:20:30Z')];
    const got = await readBluesky(fakeStream(later), T('2026-12-18T11:00:00Z'), T('2026-12-18T12:20:00Z'));
    expect([got.from, got.to].map((t) => new Date(t).toISOString())).toEqual(['2026-12-18T12:10:00.000Z', '2026-12-18T12:20:00.000Z']);
    // The posts at 12:06 and 12:09:59 were in a slot read only in part: left out, and not reported as read.
    expect(got.posts).toBe(2);
    expect(got.days[0]!.reads[0]!.posts).toBe(2);
    await expect(readBluesky(fakeStream(events.slice(5)), T('2026-12-18T11:00:00Z'), T('2026-12-18T12:05:00Z'))).rejects.toThrow('no whole five-minute slot');
  });

  it('says when the stream sent nothing', async () => {
    await expect(readBluesky(fakeStream([]), T('2026-12-18T12:00:00Z'), T('2026-12-18T12:10:00Z'))).rejects.toThrow('sent no posts');
  });
});

describe('the spans read round strong earthquakes', () => {
  const now = new Date('2026-12-18T19:00:00Z');
  const none = () => null;

  it('reads two hours before to half an hour after, in whole settled slots', () => {
    expect(blueskySpansWanted(now, [{ time: '2026-12-18T12:54:45Z', label: 'the M7.1' }], none)).toEqual([{ from: T('2026-12-18T10:50:00Z'), to: T('2026-12-18T13:20:00Z'), why: ['the M7.1'] }]);
    // A new one: only as far as the stream has settled.
    expect(blueskySpansWanted(now, [{ time: '2026-12-18T18:56:00Z', label: 'new' }], none)[0]!.to).toBe(T('2026-12-18T18:55:00Z'));
  });

  it('reads overlapping spans as one, and nothing beyond the 36 hours', () => {
    const spans = blueskySpansWanted(now, [
      { time: '2026-12-18T12:54:45Z', label: 'a' },
      { time: '2026-12-18T13:30:00Z', label: 'b' },
      { time: '2026-12-17T07:30:00Z', label: 'edge' },
      { time: '2026-12-16T12:00:00Z', label: 'gone' },
    ], none);
    expect(spans).toEqual([
      { from: T('2026-12-17T07:20:00Z'), to: T('2026-12-17T08:00:00Z'), why: ['edge'] },
      { from: T('2026-12-18T10:50:00Z'), to: T('2026-12-18T14:00:00Z'), why: ['a', 'b'] },
    ]);
  });

  it('leaves out the slots already held', () => {
    const c = new BlueskyCounter();
    c.add(T('2026-12-18T11:00:00Z'), 'did:a', ['en'], 'hi');
    const held = c.close(T('2026-12-18T10:50:00Z'), T('2026-12-18T13:00:00Z'), { old: 0, chars: 1 })[0]!;
    const spans = blueskySpansWanted(now, [{ time: '2026-12-18T12:54:45Z', label: 'a' }], (day) => (day === '2026-12-18' ? held : null));
    expect(spans).toEqual([{ from: T('2026-12-18T13:00:00Z'), to: T('2026-12-18T13:20:00Z'), why: ['a'] }]);
    const all = c.close(T('2026-12-18T10:50:00Z'), T('2026-12-18T13:20:00Z'), { old: 0, chars: 1 })[0]!;
    expect(blueskySpansWanted(now, [{ time: '2026-12-18T12:54:45Z', label: 'a' }], () => all)).toEqual([]);
  });
});

describe('the gateway’s stream', () => {
  const manifest = { id: 'bluesky', hosts: [JETSTREAM_HOST] } as unknown as SourceManifest;

  function fakeSocket(script: (ws: WebSocketInstance) => void) {
    const opened: { url: string; headers: Record<string, string> }[] = [];
    const closed: number[] = [];
    const Impl = class implements WebSocketInstance {
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      onclose: ((ev: { code: number }) => void) | null = null;
      constructor(url: string, init: { headers: Record<string, string> }) {
        opened.push({ url, headers: init.headers });
        setTimeout(() => script(this), 0);
      }
      close() {
        closed.push(1);
      }
    } as unknown as WebSocketLike;
    const g = new EgressGateway({ webSocketImpl: Impl, env: {} });
    g.register(manifest, { [JETSTREAM_HOST]: { minIntervalMs: 0 } });
    return { g, opened, closed };
  }

  it('hands each message over and closes when the reader says stop, sending nothing', async () => {
    const { g, opened, closed } = fakeSocket((ws) => {
      ws.onopen?.();
      for (const m of ['a', 'bb', 'ccc', 'dddd']) ws.onmessage?.({ data: m });
    });
    const got: string[] = [];
    const r = await g.socket('bluesky', jetstreamUrl('1'), (m) => (got.push(m), m === 'ccc' ? 'stop' : undefined));
    expect(r).toEqual({ ended: 'stopped', messages: 3, bytes: 6 });
    expect(got).toEqual(['a', 'bb', 'ccc']);
    expect(closed).toHaveLength(1);
    expect(opened[0]!.headers['user-agent']).toMatch(/receive-only/);
  });

  it('ends with the code when the server closes, and is a network error when it never opens', async () => {
    const closes = fakeSocket((ws) => {
      ws.onopen?.();
      ws.onclose?.({ code: 1006 });
    });
    await expect(closes.g.socket('bluesky', jetstreamUrl('1'), () => {})).resolves.toMatchObject({ ended: 'closed', code: 1006 });
    const fails = fakeSocket((ws) => ws.onerror?.(new Error('refused')));
    await expect(fails.g.socket('bluesky', jetstreamUrl('1'), () => {})).rejects.toMatchObject({ code: 'network' });
  });

  it('lets the source reach only its own host', async () => {
    const { g, opened } = fakeSocket(() => {});
    await expect(g.socket('bluesky', 'wss://jetstream2.us-west.bsky.network/x', () => {})).rejects.toMatchObject({ code: 'host-not-allowed' });
    expect(opened).toHaveLength(0);
  });
});

describe('the captured sample', () => {
  const doc = JSON.parse(readFileSync(SAMPLE, 'utf8')) as { days: BlueskyDay[] };
  const d = doc.days[0]!;

  it('holds the slots round the magnitude 7.1 east of Hokkaido, and passes its checks', () => {
    expect(doc.days).toHaveLength(1);
    checkBlueskyDay(d);
    expect(d.day).toBe('2026-12-18');
    expect(d.held.indexOf('1')).toBe(slotOf('2026-12-18T10:50:00Z'));
    expect(newestBlueskySlot(d)).toBe('2026-12-18T13:20:00.000Z');
    expect(d.totals.slots).toBe(30);
    expect(d.held.length).toBe(BLUESKY_SLOTS);
    expect(d.reads).toHaveLength(1);
    expect(d.reads[0]!.old).toBeGreaterThan(0);
  });

  it('shows the rise in Japanese: from a few accounts a slot to hundreds in the ten minutes after', () => {
    const s = slotOf('2026-12-18T12:50:00Z');
    const ja = d.earthquake.ja!.accounts;
    expect(Math.max(...ja.slice(s - 24, s))).toBeLessThan(20);
    expect(ja.slice(s, s + 3)).toEqual([11, 744, 786]);
  });

  it('keeps counts only: no text, account or name', () => {
    const raw = readFileSync(SAMPLE, 'utf8');
    expect(raw).not.toMatch(/did:|"text"|"handle"|"rkey"|"cid"|at:\/\//);
  });
});
