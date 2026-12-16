/**
 * What security headlines name: vulnerabilities and ATT&CK objects by the
 * pattern of their identifiers, and groups, software, campaigns and actors
 * by one of their names (a gazetteer built from ATT&CK, MISP and RansomLook).
 *
 * Names are looked for in headlines only: article text is not stored.
 * Vulnerability IDs also come from a feed's own summary, as the feed source
 * extracted them when it parsed the feed. A name in a headline
 * is a weak link. It shows the headline uses the name, not that the story is
 * about that entry, and a name that several entries share is never resolved
 * to one of them. Matching is conservative: losing a true mention is better
 * than linking a headline to the wrong group.
 */
import { entityId, type ApiBasis, type ApiNews, type ApiNewsHeadline, type ApiNewsItem, type ApiNewsMention } from '@tesserae/core';
import { feeds } from '@tesserae/sources';
import plainNames from './gazetteer/plain-names.json' with { type: 'json' };
import { basisOf, type IntelReader } from './reader';
import { date, list, plural } from './text';
import { RANSOM_GROUP_LABEL, THREAT_TYPE_LABEL, type ThreatIndex } from './threat';

/**
 * The news and research feeds, by source ID. Microsoft's update guide is left out: each of
 * its items is one vulnerability notice, which the vulnerability views already show.
 */
export const NEWS_SOURCES: readonly string[] = feeds.map((f) => f.manifest.id).filter((id) => id !== 'msrc-update-guide');

const RARE = new Set(plainNames.rare);
const COMMON = new Set(plainNames.common);

/**
 * Names of two or more words that are everyday phrases, so a headline using one
 * says nothing about the group. Found by reading the gazetteer's multi-word names.
 */
export const EVERYDAY_PHRASES: ReadonlySet<string> = new Set([
  'Animal Farm',
  'Cutting Edge',
  'Dust Storm',
  'Evil Eye',
  'Line Runner',
  'Outer Space',
  'Quick Assist',
  'Rising Sun',
  'Storm Cloud',
  'The Big Bang',
]);

export type NameForm = 'distinct' | 'rare-word' | 'common-word' | 'unchecked' | 'short' | 'phrase';

/**
 * Whether a name is looked for in headlines, and why not.
 * - Under four characters: never (Tor, Net, cmd, SEA, UPS).
 * - One plain word: only if rare in English, as checked by scripts/plain-names.py.
 *   A word that script has not seen (a newer release) waits until it is run again.
 * - A digit, a hyphen, a capital inside a word, or two or more words: distinctive by form,
 *   except a short list of everyday phrases.
 */
export function nameForm(name: string): NameForm {
  const n = name.trim();
  if ([...n].length < 4) return 'short';
  if (EVERYDAY_PHRASES.has(n)) return 'phrase';
  if (/^\p{L}+$/u.test(n) && !/\p{Ll}\p{Lu}/u.test(n)) {
    const w = n.toLowerCase();
    return RARE.has(w) ? 'rare-word' : COMMON.has(w) ? 'common-word' : 'unchecked';
  }
  return 'distinct';
}

/** How headlines are matched, paragraph by paragraph, for the Methods page. Built from the constants that run. */
export const NEWS_METHOD: string[] = [
  'Headlines from security news and research feeds are matched against the names and other names of ATT&CK groups, software and campaigns, MISP threat actors and RansomLook groups. Only headlines are read: article text is not stored. Vulnerability and ATT&CK IDs are found by their pattern, and an ATT&CK ID counts only if the stored release has it.',
  `Matching is conservative. A name must appear as whole words in exact case, and where two names overlap the longer one wins, so “Cobalt Strike” is not also read as the group “Cobalt”. Names under four characters are never looked for. A one-word name is looked for only if it is rare in English: below ${plainNames.threshold} on the Zipf scale of the wordfreq word lists (about three uses in ten million words), checked once by scripts/plain-names.py. That leaves out ${plainNames.common.length} names such as Play, Chaos and Havoc, and keeps ${plainNames.rare.length} such as Qilin and Sandworm. A one-word name the check has not seen waits until it is run again.`,
  `Names of two or more words are looked for, except ${EVERYDAY_PHRASES.size} everyday phrases such as “Outer Space” and “Rising Sun”.`,
  'A name in a headline is a weak link: it shows the headline uses the name, not that the story is about that entry. Where several entries carry the name, every one is listed and none is chosen. Microsoft’s update guide is left out of the news panel because each of its items is a single vulnerability notice.',
];

const searchable = (f: NameForm) => f === 'distinct' || f === 'rare-word';

type Ref = ApiNewsMention['refs'][number];

export interface Gazetteer {
  /** Exact name → what carries it. */
  names: Map<string, Ref[]>;
  /** First word of a name → names that start with it. */
  byFirst: Map<string, string[]>;
  /** Names left out, by reason. */
  leftOut: Record<Exclude<NameForm, 'distinct' | 'rare-word'>, number>;
}

const WORD = /[^\p{L}\p{N}]+/u;
const ALNUM = /[\p{L}\p{N}]/u;

export function buildGazetteer(idx: ThreatIndex): Gazetteer {
  const names = new Map<string, Ref[]>();
  const leftOut = { 'common-word': 0, unchecked: 0, short: 0, phrase: 0 };
  const seenOut = new Set<string>();
  const add = (raw: string, ref: Ref) => {
    const name = raw.trim();
    const form = nameForm(name);
    if (!searchable(form)) {
      if (!seenOut.has(name)) {
        seenOut.add(name);
        leftOut[form as keyof typeof leftOut]++;
      }
      return;
    }
    const refs = names.get(name) ?? [];
    if (!refs.some((r) => r.id === ref.id)) refs.push(ref);
    names.set(name, refs);
  };
  for (const o of idx.byStix.values()) {
    if (!o.attackId || o.revoked) continue;
    if (o.type !== 'intrusion-set' && o.type !== 'malware' && o.type !== 'tool' && o.type !== 'campaign') continue;
    const kind = THREAT_TYPE_LABEL[o.type === 'intrusion-set' ? 'group' : o.type];
    const ref = { id: entityId('attack', o.attackId), officialId: o.attackId, label: o.name, kind: `${kind} (ATT&CK)` };
    for (const n of new Set([o.name, ...o.aliases])) add(n, ref);
  }
  for (const a of idx.mispActors.values()) {
    const ref = { id: entityId('actor', `misp:${a.uuid}`), officialId: a.uuid, label: a.name, kind: THREAT_TYPE_LABEL.actor };
    for (const n of new Set([a.name, ...a.synonyms])) add(n, ref);
  }
  for (const [gid, g] of idx.ransomGroups) {
    // RansomLook keys its groups in lower case; headlines write them capitalised.
    const shown = g.name.charAt(0).toUpperCase() + g.name.slice(1);
    add(shown, { id: gid, officialId: g.name, label: g.name, kind: RANSOM_GROUP_LABEL });
  }
  const byFirst = new Map<string, string[]>();
  for (const n of names.keys()) {
    const first = n.split(WORD).find(Boolean);
    if (!first) continue;
    const list = byFirst.get(first) ?? [];
    list.push(n);
    byFirst.set(first, list);
  }
  return { names, byFirst, leftOut };
}

/** ATT&CK identifiers: techniques, groups, software and campaigns. Kept only if the stored release has them. */
const ATTACK_ID = /(?<![\p{L}\p{N}])(T\d{4}(?:\.\d{3})?|G\d{4}|S\d{4}|C\d{4})(?![\p{L}\p{N}])/gu;
const CVE_ID = /(?<![\p{L}\p{N}])CVE-\d{4}-\d{4,}(?![\p{L}\p{N}])/gu;

/** The names a headline uses: whole words, exact case, and where two overlap the longer wins. */
export function namesIn(title: string, g: Gazetteer): string[] {
  const words = new Set(title.split(WORD).filter(Boolean));
  const found: { start: number; end: number; name: string }[] = [];
  for (const w of words) {
    for (const name of g.byFirst.get(w) ?? []) {
      for (let at = title.indexOf(name); at >= 0; at = title.indexOf(name, at + 1)) {
        const before = title.charAt(at - 1);
        const after = title.charAt(at + name.length);
        if ((before && ALNUM.test(before)) || (after && ALNUM.test(after))) continue;
        found.push({ start: at, end: at + name.length, name });
      }
    }
  }
  found.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const kept: typeof found = [];
  for (const f of found) if (!kept.some((k) => f.start < k.end && k.start < f.end)) kept.push(f);
  return [...new Set(kept.sort((a, b) => a.start - b.start).map((k) => k.name))];
}

interface FeedBody {
  url?: string | null;
  publisher?: string;
  dated?: boolean;
}

export interface NewsIndex {
  items: ApiNewsItem[];
  /** Entity ID → headlines that name it, with the words used. */
  byEntity: Map<string, { item: ApiNewsItem; mention: ApiNewsMention }[]>;
  basis: ApiBasis[];
  gazetteer: Gazetteer;
}

export function buildNewsIndex(r: IntelReader, idx: ThreatIndex, cveLabel?: (id: string) => string | null): NewsIndex {
  const g = buildGazetteer(idx);
  const items: ApiNewsItem[] = [];
  const basis: ApiBasis[] = [];
  for (const sourceId of NEWS_SOURCES) {
    const src = r.source(sourceId);
    const events = r.events<FeedBody>(sourceId);
    if (!src || !events.length) continue;
    basis.push(basisOf(src));
    for (const e of events) {
      const mentions: ApiNewsMention[] = [];
      const cves = new Set([...e.entities.filter((x) => x.startsWith('cve:')).map((x) => x.slice(4)), ...(e.title.match(CVE_ID) ?? [])]);
      for (const c of cves) {
        mentions.push({ text: c, how: 'identifier', refs: [{ id: entityId('cve', c), officialId: c, label: cveLabel?.(c) ?? c, kind: THREAT_TYPE_LABEL.vulnerability }] });
      }
      for (const m of e.title.matchAll(ATTACK_ID)) {
        const o = idx.byAttackId.get(m[1]!);
        if (!o || mentions.some((x) => x.text === m[1])) continue;
        const kind = o.type === 'intrusion-set' ? 'group' : o.type === 'attack-pattern' ? 'technique' : o.type === 'x-mitre-tactic' ? 'tactic' : o.type;
        mentions.push({ text: m[1]!, how: 'identifier', refs: [{ id: entityId('attack', m[1]!), officialId: m[1]!, label: o.name, kind: `${THREAT_TYPE_LABEL[kind]} (ATT&CK)` }] });
      }
      for (const n of namesIn(e.title, g)) mentions.push({ text: n, how: 'name', refs: g.names.get(n) ?? [] });
      items.push({
        id: e.id,
        sourceId,
        publisher: src.provider,
        title: e.title,
        url: typeof e.body?.url === 'string' ? e.body.url : null,
        time: e.time,
        dated: e.body?.dated !== false,
        mentions,
      });
    }
  }
  items.sort((a, b) => b.time.localeCompare(a.time) || a.publisher.localeCompare(b.publisher));
  const byEntity = new Map<string, { item: ApiNewsItem; mention: ApiNewsMention }[]>();
  for (const item of items)
    for (const mention of item.mentions)
      for (const ref of mention.refs) {
        const list = byEntity.get(ref.id) ?? [];
        list.push({ item, mention });
        byEntity.set(ref.id, list);
      }
  return { items, byEntity, basis, gazetteer: g };
}

const DAY_MS = 86_400_000;

/** Headlines from the window to the newest stored one that name something Tesserae holds. */
export function newsSummary(n: NewsIndex, windowDays = 7): ApiNews {
  const dated = n.items.filter((i) => i.dated);
  const to = dated[0]?.time ?? n.items[0]?.time ?? null;
  const from = to ? new Date(new Date(to).getTime() - windowDays * DAY_MS).toISOString() : null;
  const inWindow = from ? n.items.filter((i) => i.time > from) : [];
  const naming = inWindow.filter((i) => i.mentions.length);
  const notes: string[] = [];
  if (!n.basis.length) notes.push('No news feed holds headlines yet.');
  else {
    notes.push(
      'Names are looked for in headlines only, since article text is not stored; vulnerability IDs also come from a feed’s own summary where it has one. A name in a headline shows the headline uses it, not that the story is about that entry. Where several entries share a name, all are listed and none is chosen.',
    );
    const { leftOut } = n.gazetteer;
    const skipped = leftOut['common-word'] + leftOut.phrase + leftOut.short;
    notes.push(
      `${plural(skipped, 'name')} that are everyday words, everyday phrases or under four characters (such as Play, Chaos or Tor) are not looked for, so a story about one of those groups is missed here.`,
    );
    if (leftOut.unchecked)
      notes.push(
        `${plural(leftOut.unchecked, 'one-word name')} from newer data ${leftOut.unchecked === 1 ? 'has' : 'have'} not been checked against English yet, so ${leftOut.unchecked === 1 ? 'it is' : 'they are'} not looked for until the check is run again.`,
      );
    const stale = n.basis.filter((b) => b.stale).map((b) => b.sourceName);
    if (stale.length) notes.push(`${stale.length === 1 ? 'One feed is' : `${stale.length} feeds are`} out of date: ${list(stale)}.`);
    const undated = inWindow.filter((i) => !i.dated).length;
    if (undated) notes.push(`${plural(undated, 'headline')} came without a date and ${undated === 1 ? 'is' : 'are'} placed by when Tesserae first held ${undated === 1 ? 'it' : 'them'}.`);
  }
  return { basis: n.basis, from, to, windowDays, headlines: inWindow.length, naming: naming.length, items: naming, notes };
}

/** Headlines that use one of an entry's names or its identifier, newest first. */
export function newsFor(n: NewsIndex, id: string, limit = 10): { news: ApiNewsHeadline[]; newsTotal: number } {
  const hits = n.byEntity.get(id) ?? [];
  const seen = new Set<string>();
  const news: ApiNewsHeadline[] = [];
  for (const { item, mention } of hits) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    news.push({
      id: item.id,
      sourceId: item.sourceId,
      publisher: item.publisher,
      title: item.title,
      url: item.url,
      time: item.time,
      dated: item.dated,
      matched: mention.text,
      how: mention.how,
      sharedWith: mention.refs.length - 1,
    });
  }
  return { news: news.slice(0, limit), newsTotal: news.length };
}

/** A short line for a headline's time: its own date, or when it was first held if it had none. */
export function headlineTime(h: { time: string; dated: boolean }): string {
  return h.dated ? date(h.time) : `undated, first held ${date(h.time)}`;
}
