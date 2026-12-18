/**
 * Bluesky posts, counted. Bluesky publishes every public post as it is
 * made, through a stream anyone may read without signing in (Jetstream).
 * Tesserae reads that stream and keeps counts only: for each five-minute
 * slot, how many new posts were made in each declared language, and how
 * many of them, and how many different accounts, used a word for an
 * earthquake.
 *
 * No post, text, account or name is kept. The accounts in a slot are held
 * in memory while it is read, to count each once, and forgotten when the
 * read ends. With nothing kept, a person who deletes a post has nothing
 * here to ask to have deleted.
 */
import { defineSource } from '../framework/define';
import type { AssembleContext, PostMoment } from '../framework/types';
import { text } from '../formats';

export const JETSTREAM_HOST = 'jetstream.us-east.bsky.network';
export const JETSTREAM = `wss://${JETSTREAM_HOST}/xrpc/network.bsky.jetstream.subscribeEvents`;
/** New posts only, as Jetstream filters them: no likes, follows or reposts. */
export const jetstreamUrl = (cursor: string) => `${JETSTREAM}?collections=app.bsky.feed.post&kinds=commit&cursor=${cursor}`;

/** Five-minute slots in a UTC day. */
export const BLUESKY_SLOTS = 288;
/**
 * How a day is counted; a change makes held days unreadable rather than
 * wrong. Version 1: five-minute slots by the time Jetstream saw each post,
 * the earthquake words below, languages as declared.
 */
export const BLUESKY_COUNTING = { version: 1, slotMinutes: 5 } as const;
const SLOT_MS = BLUESKY_COUNTING.slotMinutes * 60_000;
const DAY_MS = 86_400_000;
/** Bluesky's public instances replay the stream from at most 36 hours back. */
export const JETSTREAM_LOOKBACK_MS = 36 * 3_600_000;
/** A read asked to start nearer the 36-hour edge than this starts here instead. */
const LOOKBACK_MARGIN_MS = 20 * 60_000;
/** A slot is read once it ended this long before: the stream is a second or two behind. */
export const BLUESKY_SETTLE_MS = 2 * 60_000;
/**
 * The stream is read only round strong earthquakes: two hours before, for
 * the usual level, and half an hour after. Read nonstop it would move 10 to
 * 25 GB a day, most of it old posts being imported.
 */
export const BLUESKY_AROUND = { beforeMinutes: 120, afterMinutes: 30 } as const;
/** Posts made this long before or after Jetstream saw them are not new: imports of old posts, or a clock far out. */
export const BLUESKY_NEW_WITHIN_MS = 10 * 60_000;
/** Events come in the order Jetstream saw them: a few seconds past a slot's end are read so none near the edge is lost. */
const STRAGGLE_MS = 15_000;
/** A dropped connection is taken up again this many times in one read. */
const RECONNECTS = 6;

/**
 * Words for an earthquake. Matched in every post, whatever language it
 * declares, after lower-casing: at the start of a word ('w', so inflected
 * forms count) in scripts that space words, anywhere ('s') in those that do
 * not or that join words to particles. English only as whole words, so
 * that Quaker and Quake (a game) do not count.
 */
export const EARTHQUAKE_WORDS: readonly { lang: string; word: string; at: 'w' | 's' }[] = [
  { lang: 'ja', word: '地震', at: 's' },
  { lang: 'ja', word: '揺れ', at: 's' },
  { lang: 'ja', word: '震度', at: 's' },
  { lang: 'ko', word: '지진', at: 's' },
  { lang: 'es', word: 'terremoto', at: 'w' },
  { lang: 'es', word: 'sismo', at: 'w' },
  { lang: 'es', word: 'temblor', at: 'w' },
  { lang: 'it', word: 'sisma', at: 'w' },
  { lang: 'pt', word: 'tremor de terra', at: 'w' },
  { lang: 'fr', word: 'séisme', at: 'w' },
  { lang: 'fr', word: 'seisme', at: 'w' },
  { lang: 'fr', word: 'tremblement de terre', at: 'w' },
  { lang: 'fr', word: 'tremblements de terre', at: 'w' },
  { lang: 'de', word: 'erdbeben', at: 'w' },
  { lang: 'nl', word: 'aardbeving', at: 'w' },
  { lang: 'tr', word: 'deprem', at: 'w' },
  { lang: 'el', word: 'σεισμ', at: 'w' },
  { lang: 'ru', word: 'землетрясени', at: 'w' },
  { lang: 'uk', word: 'землетрус', at: 'w' },
  { lang: 'bg', word: 'земетресени', at: 'w' },
  { lang: 'sr', word: 'земљотрес', at: 'w' },
  { lang: 'mk', word: 'земјотрес', at: 'w' },
  { lang: 'sr', word: 'zemljotres', at: 'w' },
  { lang: 'hr', word: 'potres', at: 'w' },
  { lang: 'ro', word: 'cutremur', at: 'w' },
  { lang: 'pl', word: 'trzęsienie ziemi', at: 'w' },
  { lang: 'pl', word: 'trzęsienia ziemi', at: 'w' },
  { lang: 'pl', word: 'trzęsieniu ziemi', at: 'w' },
  { lang: 'cs', word: 'zemětřesení', at: 'w' },
  { lang: 'sk', word: 'zemetrasen', at: 'w' },
  { lang: 'hu', word: 'földrengés', at: 'w' },
  { lang: 'sv', word: 'jordskalv', at: 'w' },
  { lang: 'sv', word: 'jordbävning', at: 'w' },
  { lang: 'nb', word: 'jordskjelv', at: 'w' },
  { lang: 'da', word: 'jordskælv', at: 'w' },
  { lang: 'fi', word: 'maanjäristy', at: 'w' },
  { lang: 'is', word: 'jarðskjálft', at: 'w' },
  { lang: 'et', word: 'maavärin', at: 'w' },
  { lang: 'lv', word: 'zemestrīc', at: 'w' },
  { lang: 'lt', word: 'žemės drebėjim', at: 'w' },
  { lang: 'ca', word: 'terratrèmol', at: 'w' },
  { lang: 'sq', word: 'tërmet', at: 'w' },
  { lang: 'az', word: 'zəlzələ', at: 'w' },
  { lang: 'id', word: 'gempa', at: 'w' },
  { lang: 'tl', word: 'lindol', at: 'w' },
  { lang: 'vi', word: 'động đất', at: 'w' },
  { lang: 'sw', word: 'tetemeko la ardhi', at: 'w' },
  { lang: 'he', word: 'רעידת אדמה', at: 's' },
  { lang: 'he', word: 'רעידת האדמה', at: 's' },
  { lang: 'ar', word: 'زلزال', at: 's' },
  { lang: 'ar', word: 'زلازل', at: 's' },
  { lang: 'fa', word: 'زلزله', at: 's' },
  { lang: 'ur', word: 'زلزلہ', at: 's' },
  { lang: 'hi', word: 'भूकंप', at: 's' },
  { lang: 'ne', word: 'भूकम्प', at: 's' },
  { lang: 'bn', word: 'ভূমিকম্প', at: 's' },
  { lang: 'ta', word: 'நிலநடுக்கம்', at: 's' },
  { lang: 'th', word: 'แผ่นดินไหว', at: 's' },
  { lang: 'my', word: 'ငလျင်', at: 's' },
  { lang: 'ka', word: 'მიწისძვრ', at: 's' },
  { lang: 'hy', word: 'երկրաշարժ', at: 's' },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const atWordStart = EARTHQUAKE_WORDS.filter((w) => w.at === 'w').map((w) => escape(w.word.normalize('NFC')));
const anywhere = EARTHQUAKE_WORDS.filter((w) => w.at === 's').map((w) => escape(w.word.normalize('NFC')));
/** The whole test, as one expression: English whole words, then the rest. */
export const EARTHQUAKE_TEST = new RegExp(`(?<![\\p{L}\\p{N}])(?:earth)?quakes?(?![\\p{L}\\p{N}])|(?<![\\p{L}\\p{N}])(?:${atWordStart.join('|')})|${anywhere.join('|')}`, 'u');

/** Whether a post's text uses a word for an earthquake. */
export const mentionsEarthquake = (s: string): boolean => EARTHQUAKE_TEST.test(s.normalize('NFC').toLowerCase());

/** The languages a post declares, as base codes ('pt-BR' is 'pt'); 'und' when it declares none. */
export function postLanguages(langs: unknown): string[] {
  const out: string[] = [];
  if (Array.isArray(langs)) {
    for (const l of langs) {
      if (typeof l !== 'string') continue;
      const base = l.toLowerCase().split(/[-_]/)[0]!;
      if (/^[a-z]{2,3}$/.test(base) && !out.includes(base)) out.push(base);
    }
  }
  return out.length ? out : ['und'];
}

export interface BlueskyDay {
  day: string;
  counting: typeof BLUESKY_COUNTING;
  /** One character per five-minute slot from 00:00 UTC: '1' read, '0' not. */
  held: string;
  /** New posts per slot, each once. */
  all: number[];
  /** New posts per slot, by the language each declares (a post declaring two counts in both). */
  posts: Record<string, number[]>;
  /** Of those, the posts using a word for an earthquake, and the accounts that sent them, each counted once per slot. */
  earthquake: Record<string, { posts: number[]; accounts: number[] }>;
  totals: { posts: number; earthquake: number; slots: number };
  /**
   * The reads that made the day: the span each covered, the new posts it
   * counted, the old ones it passed over (imports) and the characters it
   * received. A read across midnight is listed in both days.
   */
  reads: { from: string; to: string; posts: number; old: number; chars: number }[];
}

const zeros = () => Array<number>(BLUESKY_SLOTS).fill(0);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`);
const floorSlot = (ms: number) => Math.floor(ms / SLOT_MS) * SLOT_MS;
const ceilSlot = (ms: number) => Math.ceil(ms / SLOT_MS) * SLOT_MS;

export function emptyBlueskyDay(day: string): BlueskyDay {
  return { day, counting: BLUESKY_COUNTING, held: '0'.repeat(BLUESKY_SLOTS), all: zeros(), posts: {}, earthquake: {}, totals: { posts: 0, earthquake: 0, slots: 0 }, reads: [] };
}

/**
 * Counts posts as they stream past. The accounts of each slot are held in a
 * set only until the slot is closed, then reduced to a number.
 */
export class BlueskyCounter {
  private readonly days = new Map<string, BlueskyDay>();
  private readonly accounts = new Map<string, Set<string>>();

  add(timeMs: number, did: string, langs: string[], postText: string): void {
    const day = dayOf(timeMs);
    const d = this.days.get(day) ?? emptyBlueskyDay(day);
    this.days.set(day, d);
    const slot = Math.floor((timeMs - dayStart(day)) / SLOT_MS);
    d.all[slot]!++;
    for (const l of langs) (d.posts[l] ??= zeros())[slot]!++;
    if (!postText || !mentionsEarthquake(postText)) return;
    for (const l of langs) {
      const e = (d.earthquake[l] ??= { posts: zeros(), accounts: zeros() });
      e.posts[slot]!++;
      const key = `${day}|${slot}|${l}`;
      const set = this.accounts.get(key) ?? new Set<string>();
      set.add(did);
      this.accounts.set(key, set);
    }
  }

  /**
   * The days counted, holding the whole slots of [fromMs, toMs), every
   * account set reduced to its size and forgotten. Posts counted in a slot
   * read only in part (at a moved-up start, or a read cut short) are dropped.
   */
  close(fromMs: number, toMs: number, read: { old: number; chars: number }): BlueskyDay[] {
    for (const [key, set] of this.accounts) {
      const [day, slot, l] = key.split('|') as [string, string, string];
      this.days.get(day)!.earthquake[l]!.accounts[Number(slot)] = set.size;
    }
    this.accounts.clear();
    const out: BlueskyDay[] = [];
    for (let start = dayStart(dayOf(fromMs)); start < toMs; start += DAY_MS) {
      const day = dayOf(start);
      const d = this.days.get(day) ?? emptyBlueskyDay(day);
      const keep = Array.from({ length: BLUESKY_SLOTS }, (_, i) => start + i * SLOT_MS >= fromMs && start + (i + 1) * SLOT_MS <= toMs);
      const cut = (row: number[]) => row.map((n, i) => (keep[i] ? n : 0));
      d.held = keep.map((k) => (k ? '1' : '0')).join('');
      d.all = cut(d.all);
      for (const l of Object.keys(d.posts)) d.posts[l] = cut(d.posts[l]!);
      for (const l of Object.keys(d.earthquake)) d.earthquake[l] = { posts: cut(d.earthquake[l]!.posts), accounts: cut(d.earthquake[l]!.accounts) };
      out.push(retotal(d));
    }
    // The read's own line: the posts kept, those in slots read only in part left out.
    const posts = out.reduce((t, d) => t + d.totals.posts, 0);
    for (const d of out) d.reads = [{ from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), posts, old: read.old, chars: read.chars }];
    return out;
  }
}

const sum = (row: readonly number[]) => row.reduce((a, b) => a + b, 0);

/** Totals: posts each once; earthquake posts by language (a post declaring two languages counts in both). */
function retotal(d: BlueskyDay): BlueskyDay {
  let earthquake = 0;
  for (const e of Object.values(d.earthquake)) earthquake += sum(e.posts);
  d.totals = { posts: sum(d.all), earthquake, slots: [...d.held].filter((c) => c === '1').length };
  return d;
}

/** A held day with a new read laid over it: slots the read holds take its counts; the others keep theirs. */
export function mergeBlueskyDay(held: BlueskyDay | null, fresh: BlueskyDay): BlueskyDay {
  if (!held || held.counting?.version !== BLUESKY_COUNTING.version) return fresh;
  if (held.day !== fresh.day) throw new Error(`bluesky: cannot lay ${fresh.day} over ${held.day}`);
  const take = [...fresh.held].map((c) => c === '1');
  const pick = (a: number[] | undefined, b: number[] | undefined) => {
    const out = zeros();
    for (let i = 0; i < BLUESKY_SLOTS; i++) out[i] = take[i] ? (b?.[i] ?? 0) : (a?.[i] ?? 0);
    return out;
  };
  const langs = (x: object, y: object) => [...new Set([...Object.keys(x), ...Object.keys(y)])].sort();
  const posts: BlueskyDay['posts'] = {};
  for (const l of langs(held.posts, fresh.posts)) {
    const row = pick(held.posts[l], fresh.posts[l]);
    if (row.some((n) => n)) posts[l] = row;
  }
  const earthquake: BlueskyDay['earthquake'] = {};
  for (const l of langs(held.earthquake, fresh.earthquake)) {
    const p = pick(held.earthquake[l]?.posts, fresh.earthquake[l]?.posts);
    if (p.some((n) => n)) earthquake[l] = { posts: p, accounts: pick(held.earthquake[l]?.accounts, fresh.earthquake[l]?.accounts) };
  }
  const heldMap = [...held.held].map((c, i) => (take[i] || c === '1' ? '1' : '0')).join('');
  const reads = [...held.reads];
  for (const r of fresh.reads) {
    const last = reads.at(-1);
    if (last && last.to === r.from) reads[reads.length - 1] = { from: last.from, to: r.to, posts: last.posts + r.posts, old: last.old + r.old, chars: last.chars + r.chars };
    else reads.push(r);
  }
  return retotal({ day: held.day, counting: BLUESKY_COUNTING, held: heldMap, all: pick(held.all, fresh.all), posts, earthquake, totals: held.totals, reads });
}

/** Checks a held day: its shape, that nothing is counted in a slot not read, and that its totals add up. */
export function checkBlueskyDay(d: BlueskyDay): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.day)) throw new Error(`bluesky: not a day: ${d.day}`);
  if (d.counting?.version !== BLUESKY_COUNTING.version || d.counting.slotMinutes !== BLUESKY_COUNTING.slotMinutes) throw new Error(`bluesky: ${d.day} was counted another way (version ${d.counting?.version})`);
  if (typeof d.held !== 'string' || !/^[01]{288}$/.test(d.held)) throw new Error(`bluesky: ${d.day} has no map of the slots read`);
  const row = (r: unknown, what: string) => {
    if (!Array.isArray(r) || r.length !== BLUESKY_SLOTS) throw new Error(`bluesky: ${d.day} ${what} is not a day of slots`);
    r.forEach((n, i) => {
      if (!Number.isInteger(n) || n < 0) throw new Error(`bluesky: ${d.day} ${what} slot ${i}: ${n}`);
      if (n && d.held[i] !== '1') throw new Error(`bluesky: ${d.day} ${what} counts slot ${i}, which was not read`);
    });
    return r as number[];
  };
  const all = row(d.all, 'posts');
  let earthquake = 0;
  for (const [l, r] of Object.entries(d.posts ?? {})) {
    if (!/^[a-z]{2,3}$/.test(l)) throw new Error(`bluesky: ${d.day} language ${l}`);
    row(r, `posts in ${l}`).forEach((n, i) => {
      if (n > all[i]!) throw new Error(`bluesky: ${d.day} ${l} slot ${i}: more posts than in all languages`);
    });
  }
  for (const [l, e] of Object.entries(d.earthquake ?? {})) {
    const p = row(e?.posts, `earthquake posts in ${l}`);
    const a = row(e?.accounts, `earthquake accounts in ${l}`);
    const inLang = d.posts[l];
    p.forEach((n, i) => {
      if (a[i]! > n) throw new Error(`bluesky: ${d.day} ${l} slot ${i}: more accounts than posts`);
      if (n > (inLang?.[i] ?? 0)) throw new Error(`bluesky: ${d.day} ${l} slot ${i}: more earthquake posts than posts`);
      if (n && !a[i]) throw new Error(`bluesky: ${d.day} ${l} slot ${i}: posts with no account`);
    });
    earthquake += sum(p);
  }
  const slots = [...d.held].filter((c) => c === '1').length;
  if (sum(all) !== d.totals?.posts || earthquake !== d.totals.earthquake || slots !== d.totals.slots) throw new Error(`bluesky: ${d.day} totals do not add up`);
  if (!Array.isArray(d.reads) || (slots && !d.reads.length)) throw new Error(`bluesky: ${d.day} says nothing of how it was read`);
}

/** The end of the newest slot held, as an ISO time, or null. */
export function newestBlueskySlot(d: BlueskyDay): string | null {
  const i = d.held.lastIndexOf('1');
  return i < 0 ? null : new Date(dayStart(d.day) + (i + 1) * SLOT_MS).toISOString();
}

/**
 * Read the stream over [fromMs, toMs) and count it. The read starts at a
 * time (Jetstream takes a cursor in microseconds) and stops once the stream
 * is 15 seconds past the end. A cursor older than 36 hours is moved up by
 * the server: then the slots before the first post read are not held. A
 * dropped connection is taken up again from the last event's sequence
 * number; that event comes again and is skipped.
 */
export async function readBluesky(ctx: Pick<AssembleContext, 'readSocket'>, fromMs: number, toMs: number): Promise<{ days: BlueskyDay[]; posts: number; old: number; chars: number; from: number; to: number }> {
  const counter = new BlueskyCounter();
  const st = { cursor: String(fromMs * 1000), lastSeq: -1, first: null as number | null, reached: null as number | null, done: false, chars: 0, old: 0 };
  const onMessage = (data: string): 'stop' | void => {
    const m = JSON.parse(data) as { $type?: string; payload?: Record<string, unknown> };
    const e = m.payload as { seq?: number; time?: string; operation?: string; collection?: string; did?: string; record?: { text?: unknown; langs?: unknown; createdAt?: unknown } } | undefined;
    if (m.$type !== 'message' || !e?.time) return;
    if (typeof e.seq === 'number') {
      if (e.seq <= st.lastSeq) return;
      st.lastSeq = e.seq;
    }
    const t = Date.parse(e.time);
    if (!Number.isFinite(t)) return;
    st.first ??= t;
    if (t >= toMs + STRAGGLE_MS) {
      st.done = true;
      return 'stop';
    }
    if (t < fromMs || t >= toMs) return;
    st.reached = Math.max(st.reached ?? t, t);
    if (e.operation !== 'create' || e.collection !== 'app.bsky.feed.post' || !e.record || typeof e.did !== 'string') return;
    // Old posts imported now (an archive brought over from elsewhere) are not new: from 18:29 to 18:34 UTC on 18 December 2026 they were nine in ten of the posts streamed.
    const made = typeof e.record.createdAt === 'string' ? Date.parse(e.record.createdAt) : NaN;
    if (!(Math.abs(t - made) <= BLUESKY_NEW_WITHIN_MS)) {
      st.old++;
      return;
    }
    counter.add(t, e.did, postLanguages(e.record.langs), typeof e.record.text === 'string' ? e.record.text : '');
  };
  for (let attempt = 0; attempt <= RECONNECTS && !st.done; attempt++) {
    const r = await ctx.readSocket(jetstreamUrl(st.cursor), onMessage, { timeoutMs: 20 * 60_000 });
    st.chars += r.bytes;
    if (r.ended === 'timeout') break;
    if (st.lastSeq >= 0) st.cursor = String(st.lastSeq);
  }
  if (st.first === null) throw new Error('Bluesky’s stream sent no posts');
  // A start past the 36-hour edge is moved up by the server: nothing before the first event was read.
  const from = st.first > fromMs + 60_000 ? ceilSlot(st.first) : fromMs;
  const to = st.done ? toMs : floorSlot(st.reached ?? from);
  if (to <= from) throw new Error(`Bluesky’s stream was read from ${new Date(fromMs).toISOString()}, but no whole five-minute slot was covered`);
  const days = counter.close(from, to, { old: st.old, chars: st.chars });
  return { days, posts: days[0]?.reads[0]?.posts ?? 0, old: st.old, chars: st.chars, from, to };
}

/**
 * The spans still to read round the moments given (strong earthquakes):
 * whole slots, inside the 36 hours, settled, and not already held. Spans
 * that overlap are read as one.
 */
export function blueskySpansWanted(now: Date, moments: readonly PostMoment[], held: (day: string) => BlueskyDay | null): { from: number; to: number; why: string[] }[] {
  const end = floorSlot(now.getTime() - BLUESKY_SETTLE_MS);
  const edge = ceilSlot(now.getTime() - JETSTREAM_LOOKBACK_MS + LOOKBACK_MARGIN_MS);
  const spans = moments
    .map((m) => {
      const t = floorSlot(Date.parse(m.time));
      return { from: Math.max(t - BLUESKY_AROUND.beforeMinutes * 60_000, edge), to: Math.min(t + BLUESKY_AROUND.afterMinutes * 60_000, end), why: [m.label] };
    })
    .filter((x) => Number.isFinite(x.from) && x.to > x.from)
    .sort((a, b) => a.from - b.from);
  const merged: typeof spans = [];
  for (const x of spans) {
    const last = merged.at(-1);
    if (last && x.from <= last.to) {
      last.to = Math.max(last.to, x.to);
      last.why.push(...x.why);
    } else merged.push({ ...x, why: [...x.why] });
  }
  const isHeld = (ms: number) => {
    const day = dayOf(ms);
    const d = held(day);
    return !!d && d.counting?.version === BLUESKY_COUNTING.version && d.held[Math.floor((ms - dayStart(day)) / SLOT_MS)] === '1';
  };
  const out: typeof spans = [];
  for (const x of merged) {
    const missing: number[] = [];
    for (let ms = x.from; ms < x.to; ms += SLOT_MS) if (!isHeld(ms)) missing.push(ms);
    if (missing.length) out.push({ from: missing[0]!, to: missing.at(-1)! + SLOT_MS, why: x.why });
  }
  return out;
}

export const bluesky = defineSource<BlueskyDay>({
  manifest: {
    id: 'bluesky',
    name: 'Bluesky posts, counted',
    provider: 'Bluesky Social, through its public stream (Jetstream)',
    homepage: 'https://bsky.network/docs/jetstream/',
    description:
      'How many people posted about an earthquake, and in which language: every new public post on Bluesky is read as it streams past, and only counts are kept, per five-minute slot and declared language. No post, text, account or name is stored.',
    domains: ['geo'],
    evidenceKind: 'social',
    milestone: 'M8',
    status: 'live',
    hosts: [JETSTREAM_HOST],
    auth: { kind: 'none', env: [] },
    // Looked at every five minutes; read only when a strong earthquake is new.
    cadence: { updatesEverySeconds: 1, fetchEverySeconds: 300, staleAfterSeconds: 7 * 86_400 },
    licence: {
      name: 'Bluesky’s Terms of Service and Developer Guidelines',
      url: 'https://bsky.social/about/support/tos',
      attribution: 'Counts made by Tesserae from public posts on Bluesky, read through Bluesky’s Jetstream.',
      redistribution: 'bundled',
      note: 'Counts only: no post, text, account or name is kept. Accounts are counted once per slot in memory and forgotten when the read ends, so there is nothing for a person to ask to have deleted. Nothing is ever posted, liked or followed.',
    },
    storageClass: 'derived',
    defaults: {
      order: 'The order Jetstream saw the events in, from the time asked for.',
      pagination: 'None: a stream, read from a time (a cursor in microseconds) until the slot wanted is passed.',
    },
    traps: [
      'The public stream reaches back 36 hours. Older posts are in Bluesky’s archive, which needs an API key; Tesserae does not use it, so a gap of more than 36 hours stays a gap.',
      'Searching posts (searchPosts) refuses programs that are not signed in since January 2025, and Bluesky asks that search be used only for what a person types. Search is not used.',
      'A post’s language is the one its app declared, usually the phone’s, not read from the text. About one post in nine declares none and is counted under und.',
      'Bots post about each catalogued earthquake within a minute, and on 18 December 2026 one account sent over 900 posts with earthquake words in one minute: accounts are counted, not posts.',
      'A post’s own time (createdAt) is set by the app and can be wrong; the time Jetstream saw it is used.',
      'Old posts imported from elsewhere stream past as new ones: from 18:29 to 18:34 UTC on 18 December 2026, 160,000 of 177,000 came from three accounts and were written over 30 days before. A post counts only if made within 10 minutes of when Jetstream saw it.',
      'About 50 new posts a second on 18 December 2026, sent as plain JSON with no compression offered for the live stream; with the imports, an hour of stream was about 1 GB. Read nonstop that is 10 to 25 GB a day, so the stream is read only round strong earthquakes. A read catches up at roughly 50 times real time.',
      'The connection drops every few minutes when reading fast; it is taken up again from the last sequence number.',
    ],
  },
  hostPolicies: { [JETSTREAM_HOST]: { minIntervalMs: 2_000, maxPerHour: 120 } },
  endpoints: [
    {
      name: 'counts',
      description: 'Round each strong earthquake of the last 36 hours: new posts per five-minute slot by declared language, and those using a word for an earthquake with the accounts that sent them.',
      url: JETSTREAM,
      format: 'json',
      sample: 'day.json',
      // Empty until a strong earthquake has been read round.
      mayBeEmpty: true,
      // A week of findings, and a margin.
      byDay: { keepDays: 16, size: (r) => (r as BlueskyDay).totals.slots },
      keepBodies: 24,
      async assemble(ctx) {
        const moments = ctx.interest.moments ?? [];
        const kept = new Map<string, BlueskyDay>();
        const heldOf = (day: string): BlueskyDay | null => {
          if (kept.has(day)) return kept.get(day)!;
          const d = ctx.pastDay !== undefined ? null : ((ctx.heldDay?.(day) as BlueskyDay | null | undefined) ?? null);
          return d && d.counting?.version === BLUESKY_COUNTING.version ? d : null;
        };
        let spans = blueskySpansWanted(ctx.now, moments, heldOf);
        if (ctx.pastDay !== undefined) {
          const a = dayStart(ctx.pastDay);
          spans = spans.map((x) => ({ ...x, from: Math.max(x.from, a), to: Math.min(x.to, a + DAY_MS) })).filter((x) => x.to > x.from);
          if (!spans.length) throw new Error(`No strong earthquake to read round on ${ctx.pastDay} within the 36 hours Bluesky’s public stream reaches back`);
        }
        const notes: string[] = [];
        for (const x of spans) {
          const got = await readBluesky(ctx, x.from, x.to);
          for (const d of got.days) kept.set(d.day, mergeBlueskyDay(heldOf(d.day), d));
          notes.push(`round ${x.why.join(' and ')}: ${got.posts.toLocaleString('en-GB')} new posts from ${new Date(got.from).toISOString().slice(0, 16)} to ${new Date(got.to).toISOString().slice(11, 16)} UTC, ${got.old.toLocaleString('en-GB')} old ones passed over, ${(got.chars / 1e6).toFixed(0)} million characters received`);
        }
        let days = [...kept.values()];
        if (!days.length) {
          // Nothing to read: the newest day held stands as it is.
          const today = dayOf(ctx.now.getTime());
          const newest = heldOf(today) ?? heldOf(dayOf(ctx.now.getTime() - DAY_MS));
          days = newest ? [newest] : [];
          notes.push(moments.length ? 'Nothing new to read: the spans round the strong earthquakes of the last 36 hours are held.' : 'Nothing to read: no strong earthquake in the last 36 hours.');
        }
        for (const d of days) checkBlueskyDay(d);
        return { body: new TextEncoder().encode(JSON.stringify({ days })), contentType: 'application/json', url: JETSTREAM, notes: `${notes.join('; ')}. Counts only were kept (counting ${BLUESKY_COUNTING.version}).` };
      },
    },
  ],
  parse(endpoint, body) {
    if (endpoint === 'counts') {
      const doc = JSON.parse(text(body)) as { days?: BlueskyDay[] };
      if (!Array.isArray(doc.days)) throw new Error('no days of counts');
      for (const d of doc.days) checkBlueskyDay(d);
      const newest = doc.days.map(newestBlueskySlot).filter((x): x is string => !!x).sort().at(-1) ?? null;
      return { records: doc.days, rejected: [], dataTime: newest, newest };
    }
    throw new Error(`bluesky has no endpoint ${endpoint}`);
  },
});
