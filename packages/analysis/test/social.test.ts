/**
 * Posts round an earthquake, judged on the real counts held for the
 * magnitude 7.1 east of Hokkaido (the bundled Bluesky sample: 10:50 to
 * 13:20 UTC on 18 December 2026): a rise in Japanese, a rise already under
 * way, a language with too few posts, one with no rise, and a window read
 * only in part; then the rule "Strong earthquake" through fusion.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BlueskyDay } from '@tesserae/sources';
import { COUNTRY_LANGUAGES, correlate, languagesNear, POSTS, PostHistory, QUAKE_RULE, type FusionData, type SeismicItem } from '../src';

const SAMPLE = resolve(__dirname, '../../sources/samples/bluesky/day.json');
const days = (JSON.parse(readFileSync(SAMPLE, 'utf8')) as { days: BlueskyDay[] }).days;
const h = new PostHistory(days);
const STRUCK = '2026-12-18T12:54:45.853Z';

describe('judging the posts in one language', () => {
  it('finds the rise in Japanese, from the five minutes it struck in', () => {
    const j = h.judge(STRUCK, 'ja');
    expect(j.verdict).toBe('rise');
    expect(j.first).toMatchObject({ start: '2026-12-18T12:50:00.000Z', accounts: 11 });
    expect(j.peak).toMatchObject({ start: '2026-12-18T13:00:00.000Z', accounts: 786, posts: 3384 });
    expect(j.peak!.expected).toBeGreaterThan(2);
    expect(j.peak!.expected).toBeLessThan(3);
    expect(j.before).toMatchObject({ start: '2026-12-18T12:45:00.000Z', accounts: 6 });
    // The two busiest slots before (16 and 6 accounts) are set aside.
    expect(j.usual).toMatchObject({ slots: 24, accounts: 35 });
  });

  it('says a rise was already under way when it began in the slot before', () => {
    expect(h.judge('2026-12-18T13:01:00Z', 'ja').verdict).toBe('already');
  });

  it('says nothing from silence where too few write in the language', () => {
    const ru = h.judge(STRUCK, 'ru');
    expect(ru.verdict).toBe('too-few');
    expect(ru.usual!.allPosts).toBeLessThan(POSTS.minPosts);
    expect(h.judge(STRUCK, 'id').verdict).toBe('too-few');
  });

  it('finds no rise in a language with many posts and few about an earthquake', () => {
    const ko = h.judge(STRUCK, 'ko');
    expect(ko.verdict).toBe('none');
    expect(ko.peak!.accounts).toBeLessThan(POSTS.minAccounts);
  });

  it('waits while the slots after are not all read, and knows what was read', () => {
    expect(h.judge('2026-12-18T13:12:00Z', 'ko').verdict).toBe('not-held');
    expect(h.judge('2026-12-18T08:00:00Z', 'ja')).toMatchObject({ verdict: 'not-held', peak: null });
    expect(h.readRound(STRUCK)).toBe(true);
    expect(h.readRound('2026-12-17T12:00:00Z')).toBe(false);
    expect(h.spans()).toEqual([{ from: '2026-12-18T10:50:00.000Z', to: '2026-12-18T13:20:00.000Z' }]);
    expect(h.slotsHeld()).toBe(30);
  });

  it('reads the languages of the countries near, most spoken first, each once', () => {
    expect(languagesNear(['JP', 'RU'])).toEqual(['ja', 'ru']);
    expect(COUNTRY_LANGUAGES.IN).toEqual(expect.arrayContaining(['hi', 'en']));
    expect(languagesNear(['US', 'CA'])[0]).toBe('en');
    expect(languagesNear(['XX'])).toEqual([]);
  });

  it('looks for people within reach of the shaking: wider for a larger earthquake', () => {
    expect([POSTS.feltKm(null), POSTS.feltKm(5), POSTS.feltKm(6), POSTS.feltKm(7.1), POSTS.feltKm(9.1)]).toEqual([100, 100, 200, 429, 1000]);
  });
});

/* ------------------------------------------------------------------ */

const quake: SeismicItem = {
  type: 'seismic',
  id: 'usgs:us7000u727',
  subjectId: 'usgs:us7000u727',
  sourceId: 'usgs-earthquakes',
  kind: 'signatures',
  time: STRUCK,
  endTime: null,
  place: { lat: 44.0264, lon: 147.6085 },
  label: 'M7.1 earthquake, East of Hokkaido, Japan',
  url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000u727',
  magnitude: 7.1,
  eventType: 'earthquake',
  pagerAlert: 'yellow',
  placeName: 'East of Hokkaido, Japan',
};

function data(posts: PostHistory | null, near: string[] = ['JP', 'RU'], item: SeismicItem = quake): FusionData {
  return {
    items: [item],
    news: () => [],
    newsHeld: () => 0,
    newsSpan: null,
    explosionSpan: null,
    outageSpan: null,
    posts,
    measuredDays: [],
    liveRuns: [],
    countriesNear: () => near,
    countryName: (c) => ({ JP: 'Japan', RU: 'Russia', KR: 'South Korea' })[c] ?? null,
    bases: new Map(),
  };
}

const run = (d: FusionData) => correlate(d, { rules: ['strong-earthquake'] });

describe('the rule through fusion', () => {
  it('makes a finding of the earthquake and the posts about it', () => {
    const out = run(data(h));
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f.kinds).toEqual(['signatures', 'social']);
    expect(f.headline).toBe('Earthquake, East of Hokkaido, Japan, and posts about it');
    const p = f.pieces.find((x) => x.role === 'support')!;
    expect(p.label).toBe('Posts in Japanese on Bluesky using a word for an earthquake: 786 accounts in the five minutes to 13:05 UTC, where about 3 would be usual');
    expect(p.timing).toBe('Risen by 12:55 UTC, in the five minutes it struck in (12:54:45 UTC)');
    expect(p.baseRate).toBe('In the 2 hours before: 35 accounts in 22 five-minute slots (the 2 busiest set aside), of 46,241 posts in Japanese.');
    expect(p.counted).toBe(true);
    const url = new URL(p.url!);
    expect(url.hostname).toBe('bsky.app');
    expect(url.searchParams.get('q')).toBe('地震 lang:ja since:2026-12-18T12:45:00Z until:2026-12-18T13:05:00Z');
    // Counts only: nothing names an account or quotes a post.
    expect(JSON.stringify(f)).not.toMatch(/did:|@[a-z0-9-]+\.bsky\.social/);
  });

  it('says why the posts made no finding', () => {
    const reasons = (d: FusionData) => run(d).examined[0]!.without[0]!.reasons;
    expect(reasons(data(null))).toContain('No Bluesky post counts are held.');
    expect(reasons(data(new PostHistory([])))).toContain('No Bluesky post counts are held.');
    expect(reasons(data(h, ['RU']))).toContain('Too few posts are written in Russian on Bluesky (fewer than 1,000 in the 2 hours before) for silence to say anything; Russia is near it.');
    expect(reasons(data(h, ['KR']))[1]).toMatch(/^Posts in Korean using a word for an earthquake did not rise: at most 1 account in a five-minute slot to 12:55 UTC, where under 1 would be usual\.$/);
    expect(reasons(data(h, []))).toContain('No country has land within 429 km, so there is no language to look in.');
    const earlier = { ...quake, time: '2026-12-17T12:00:00.000Z' };
    expect(reasons(data(h, ['JP'], earlier))).toContain('Bluesky’s posts were not read round it: they are read only round strong earthquakes of the last 36 hours.');
    const after = { ...quake, time: '2026-12-18T13:01:00.000Z' };
    expect(reasons(data(h, ['JP'], after))).toContain('Posts in Japanese using a word for an earthquake had already risen in the five minutes before it struck (744 accounts, to 13:00 UTC): they were about something earlier.');
  });

  it('states its thresholds as the rule states them', () => {
    const rule = run(data(h)).rules.find((r) => r.id === 'strong-earthquake')!;
    expect(rule.version).toBe(2);
    expect(QUAKE_RULE.posts).toBe(POSTS);
    const method = rule.method.join(' ');
    expect(method).toContain(`with the ${POSTS.setAside} busiest slots set aside`);
    expect(method).toContain('No post, text or account is kept.');
    expect(JSON.stringify(rule.supports)).toMatch(/Bluesky/);
  });
});
