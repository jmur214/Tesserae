/**
 * Posts round an earthquake: did people write about one, within minutes,
 * in a language spoken where it struck? Read from Bluesky's counts (counts
 * only: no post or account is kept), which the collector reads round each
 * strong earthquake of the last 36 hours.
 */
import { BLUESKY_AROUND, BLUESKY_COUNTING, BLUESKY_SLOTS, EARTHQUAKE_WORDS, type BlueskyDay } from '@tesserae/sources';
import languagesDoc from '../gazetteer/languages.json' with { type: 'json' };

const SLOT_MS = BLUESKY_COUNTING.slotMinutes * 60_000;

/** The languages spoken in each country (Unicode CLDR): the most spoken, and official ones spoken by at least 10%. */
export const COUNTRY_LANGUAGES: Readonly<Record<string, readonly string[]>> = languagesDoc.languages;
export const LANGUAGES_SOURCE: string = languagesDoc._source;

export const POSTS = {
  /** Where people would feel it: 100 km at magnitude 5, twice as far for each magnitude more, at most 1,000 km. */
  feltKm: (magnitude: number | null) => Math.round(Math.min(1_000, Math.max(100, 100 * 2 ** ((magnitude ?? 5) - 5)))),
  /** The slots judged: the one it struck in and the two after, so 10 to 15 minutes. */
  windowSlots: 3,
  /** The usual level: the slots in the two hours before the one it struck in. */
  usualSlots: BLUESKY_AROUND.beforeMinutes / BLUESKY_COUNTING.slotMinutes,
  /** At least this many of them read. */
  minUsualSlots: 18,
  /** The busiest slots before are set aside, so that an earlier rise does not raise the usual level. */
  setAside: 2,
  /** A rise: at least this many accounts in one slot, and this many times the usual share of posts in the language. */
  minAccounts: 10,
  factor: 5,
  /** Fewer posts than this in the language in the two hours before, and no rise says nothing. */
  minPosts: 1_000,
} as const;

export type PostVerdict = 'rise' | 'none' | 'already' | 'too-few' | 'not-held';

export interface PostSlot {
  /** The slot's start, ISO. */
  start: string;
  accounts: number;
  posts: number;
  /** Accounts expected at the usual share for this many posts. */
  expected: number;
}

export interface LanguageJudgement {
  lang: string;
  verdict: PostVerdict;
  /** The busiest slot judged, when the window was read. */
  peak: PostSlot | null;
  /** The first slot judged with a rise. */
  first: PostSlot | null;
  /** The slot before the one it struck in. */
  before: PostSlot | null;
  /** The two hours before: slots read, accounts and posts in them (the busiest set aside), all posts in the language. */
  usual: { slots: number; accounts: number; posts: number; allPosts: number; rate: number } | null;
}

/** A language's name in English, for the reasons and labels. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The word a person would search Bluesky with, for a language. */
export function earthquakeWord(lang: string): string {
  return EARTHQUAKE_WORDS.find((w) => w.lang === lang)?.word ?? 'earthquake';
}

/** Bluesky's counts held, slot by slot. */
export class PostHistory {
  readonly days: string[];
  private readonly byDay = new Map<string, BlueskyDay>();

  constructor(days: readonly BlueskyDay[]) {
    for (const d of days) {
      if (d.counting?.version !== BLUESKY_COUNTING.version) continue;
      const had = this.byDay.get(d.day);
      if (!had || d.totals.slots > had.totals.slots) this.byDay.set(d.day, d);
    }
    this.days = [...this.byDay.keys()].sort();
  }

  /** Slots read, in all. */
  slotsHeld(): number {
    let n = 0;
    for (const d of this.byDay.values()) n += d.totals.slots;
    return n;
  }

  /** The spans read, oldest first: runs of slots read one after another. */
  spans(): { from: string; to: string }[] {
    const out: { from: number; to: number }[] = [];
    for (const day of this.days) {
      const d = this.byDay.get(day)!;
      const start = Date.parse(`${day}T00:00:00Z`);
      for (let i = 0; i < BLUESKY_SLOTS; i++) {
        if (d.held[i] !== '1') continue;
        const a = start + i * SLOT_MS;
        const last = out.at(-1);
        if (last && last.to === a) last.to = a + SLOT_MS;
        else out.push({ from: a, to: a + SLOT_MS });
      }
    }
    return out.map((x) => ({ from: new Date(x.from).toISOString(), to: new Date(x.to).toISOString() }));
  }

  /** One slot by its start: whether read, all posts, posts in a language, and accounts using an earthquake word in it. */
  slot(startMs: number, lang: string): { held: boolean; all: number; posts: number; accounts: number } {
    const day = new Date(startMs).toISOString().slice(0, 10);
    const d = this.byDay.get(day);
    const i = Math.floor((startMs - Date.parse(`${day}T00:00:00Z`)) / SLOT_MS);
    if (!d || d.held[i] !== '1') return { held: false, all: 0, posts: 0, accounts: 0 };
    return { held: true, all: d.all[i] ?? 0, posts: d.posts[lang]?.[i] ?? 0, accounts: d.earthquake[lang]?.accounts[i] ?? 0 };
  }

  /** The posts round a moment, in one language. */
  judge(time: string, lang: string): LanguageJudgement {
    const s0 = Math.floor(Date.parse(time) / SLOT_MS) * SLOT_MS;
    const out: LanguageJudgement = { lang, verdict: 'not-held', peak: null, first: null, before: null, usual: null };
    const before: { accounts: number; posts: number }[] = [];
    for (let k = POSTS.usualSlots; k >= 1; k--) {
      const s = this.slot(s0 - k * SLOT_MS, lang);
      if (s.held) before.push({ accounts: s.accounts, posts: s.posts });
    }
    const allPosts = before.reduce((a, b) => a + b.posts, 0);
    const kept = [...before].sort((a, b) => b.accounts - a.accounts).slice(POSTS.setAside);
    const accounts = kept.reduce((a, b) => a + b.accounts, 0);
    const posts = kept.reduce((a, b) => a + b.posts, 0);
    const rate = posts ? accounts / posts : 0;
    out.usual = { slots: before.length, accounts, posts, allPosts, rate };
    const at = (ms: number): PostSlot | null => {
      const s = this.slot(ms, lang);
      return s.held ? { start: new Date(ms).toISOString(), accounts: s.accounts, posts: s.posts, expected: rate * s.posts } : null;
    };
    const window = Array.from({ length: POSTS.windowSlots }, (_, k) => at(s0 + k * SLOT_MS));
    if (before.length < POSTS.minUsualSlots || !window[0] || !window[1]) return out;
    const raised = (s: PostSlot) => s.accounts >= Math.max(POSTS.minAccounts, POSTS.factor * s.expected);
    const read = window.filter((s): s is PostSlot => !!s);
    out.peak = read.reduce((a, b) => (b.accounts > a.accounts ? b : a));
    out.first = read.find(raised) ?? null;
    out.before = at(s0 - SLOT_MS);
    if (out.before && raised(out.before)) out.verdict = 'already';
    else if (out.first) out.verdict = 'rise';
    else if (read.length < POSTS.windowSlots) out.verdict = 'not-held';
    else if (allPosts < POSTS.minPosts) out.verdict = 'too-few';
    else out.verdict = 'none';
    return out;
  }

  /** Whether any slot round a moment was read: the span the collector reads. */
  readRound(time: string): boolean {
    const s0 = Math.floor(Date.parse(time) / SLOT_MS) * SLOT_MS;
    for (let ms = s0 - BLUESKY_AROUND.beforeMinutes * 60_000; ms < s0 + BLUESKY_AROUND.afterMinutes * 60_000; ms += SLOT_MS) {
      const day = new Date(ms).toISOString().slice(0, 10);
      if (this.byDay.get(day)?.held[Math.floor((ms - Date.parse(`${day}T00:00:00Z`)) / SLOT_MS)] === '1') return true;
    }
    return false;
  }
}

/** The languages of the countries with land within a distance, most spoken first, each once. */
export function languagesNear(countries: readonly string[]): string[] {
  const out: string[] = [];
  for (const c of countries) for (const l of COUNTRY_LANGUAGES[c] ?? []) if (!out.includes(l)) out.push(l);
  return out;
}

