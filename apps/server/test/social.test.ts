/**
 * The posts judge tried on every earthquake of magnitude 4.5 and above in
 * the 36 hours Bluesky's stream reached back on 18 December 2026, as if
 * each were strong: real counts (fixtures/bluesky-36h.json), the real
 * country shapes, the rule's own code. Posts rose only after the magnitude
 * 7.1 east of Hokkaido.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countriesNearBy, languagesNear, POSTS, PostHistory, type PostVerdict } from '@tesserae/analysis';
import { checkBlueskyDay, type BlueskyDay } from '@tesserae/sources';
import { GEO } from '../src/fusion';

const doc = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/bluesky-36h.json'), 'utf8')) as {
  quakes: { id: string; time: string; magnitude: number; place: string; lat: number; lon: number }[];
  days: BlueskyDay[];
};

describe('posts round the earthquakes of 17 and 18 December 2026', () => {
  it('holds real counts that pass their checks, read round every one of them', () => {
    for (const d of doc.days) checkBlueskyDay(d);
    const h = new PostHistory(doc.days);
    expect(doc.quakes).toHaveLength(19);
    expect(doc.quakes.every((q) => h.readRound(q.time))).toBe(true);
  });

  it('finds a rise only after the magnitude 7.1 east of Hokkaido', () => {
    const h = new PostHistory(doc.days);
    const near = countriesNearBy(GEO);
    const out: Record<string, string> = {};
    const tally: Record<string, number> = {};
    for (const q of doc.quakes) {
      const langs = languagesNear(near({ lat: q.lat, lon: q.lon }, POSTS.feltKm(q.magnitude)));
      const verdicts = langs.map((l) => h.judge(q.time, l).verdict);
      const worst: PostVerdict | 'no land' = !langs.length ? 'no land' : verdicts.includes('rise') ? 'rise' : verdicts.includes('none') ? 'none' : verdicts.includes('already') ? 'already' : verdicts.includes('too-few') ? 'too-few' : 'not-held';
      tally[worst] = (tally[worst] ?? 0) + 1;
      if (langs.length) out[`M${q.magnitude} ${q.place}`] = langs.map((l, i) => `${l} ${verdicts[i]}`).join(', ');
    }
    expect(tally).toEqual({ 'no land': 9, 'too-few': 6, none: 3, rise: 1 });
    expect(out).toEqual({
      'M5.1 80 km N of Ruteng, Indonesia': 'id too-few',
      'M4.8 94 km N of Ruteng, Indonesia': 'id too-few',
      'M5.2 59 km ENE of Ossora, Russia': 'ru too-few',
      'M5.2 52 km ENE of Ossora, Russia': 'ru too-few',
      'M4.8 98 km WNW of Kirakira, Solomon Islands': 'en none',
      'M5.9 76 km SSW of Ende, Indonesia': 'id too-few',
      'M4.5 48 km SE of San Pedro de Atacama, Chile': 'es none, qu too-few, ay too-few',
      'M7.1 East of Hokkaido, Japan': 'ja rise, ru too-few',
      'M4.9 100 km SSE of Lorengau, Papua New Guinea': 'tpi too-few, en none',
      'M4.5 123 km WSW of Gorontalo, Indonesia': 'id too-few',
    });
  });

  it('is not raised by the English posts about Hokkaido half an hour later, near Papua New Guinea', () => {
    const h = new PostHistory(doc.days);
    const png = doc.quakes.find((q) => q.place.includes('Lorengau'))!;
    const j = h.judge(png.time, 'en');
    expect(j.verdict).toBe('none');
    expect(j.peak!.accounts).toBeGreaterThan(POSTS.minAccounts);
    expect(j.peak!.accounts).toBeLessThan(POSTS.factor * j.peak!.expected);
  });
});
