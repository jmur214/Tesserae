/**
 * Security news and government advisory feeds (RSS 2.0 and Atom).
 *
 * Only the headline, link, date, categories and identifiers found in the
 * text are kept for display. Article bodies are never stored or shown.
 */
import { entityId, extractCveIds, latest, type SourceManifest } from '@tesserae/core';
import { defineSource, type DefinedSource } from '../framework/define';
import { eventId, note, shortHash } from '../framework/normalise';
import type { Subset } from '../framework/types';
import { collect, text, toIso, xml } from '../formats';

export interface FeedItem {
  id: string;
  title: string;
  url: string | null;
  published: string | null;
  categories: string[];
  /** CVE IDs mentioned in the headline or summary. */
  cves: string[];
}

type Node = string | { '#text'?: string; '@_href'?: string; '@_rel'?: string; '@_term'?: string } | undefined;

const textOf = (n: unknown): string => {
  if (n === undefined || n === null) return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return textOf(n[0]);
  if (typeof n === 'object' && '#text' in (n as object)) return String((n as { '#text': unknown })['#text'] ?? '');
  return '';
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#8217': '’', '#8216': '‘', '#8220': '“', '#8221': '”', '#8211': '–', '#8212': '—', '#038': '&' };

export function plain(s: string): string {
  return s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&([a-z0-9#]+);/gi, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();
}

function linkOf(links: unknown): string | null {
  const list = Array.isArray(links) ? (links as Node[]) : [links as Node];
  for (const l of list) {
    if (typeof l === 'string' && l.trim()) return l.trim();
    if (l && typeof l === 'object' && l['@_href'] && (!l['@_rel'] || l['@_rel'] === 'alternate')) return l['@_href'];
  }
  return null;
}

export function parseFeed(body: Uint8Array): { records: FeedItem[]; rejected: { index: number; reason: string }[] } {
  const doc = xml<Record<string, Record<string, unknown>>>(body);
  const rss = doc.rss?.channel as Record<string, unknown> | undefined;
  const atom = doc.feed as Record<string, unknown> | undefined;
  const items = ((rss?.item ?? atom?.entry ?? []) as Record<string, unknown>[]) || [];
  return collect(items, (it) => {
    const title = plain(textOf(it.title));
    const url = linkOf(it.link);
    const published = toIso(textOf(it.pubDate ?? it.published ?? it.updated ?? it['dc:date']));
    const id = textOf(it.guid ?? it.id) || url || title;
    if (!title || !id) return null;
    const summary = plain(textOf(it.description ?? it.summary ?? ''));
    const categories = (Array.isArray(it.category) ? it.category : [])
      .map((c: Node) => (typeof c === 'object' && c?.['@_term'] ? c['@_term'] : textOf(c)))
      .map((c: string) => plain(c))
      .filter(Boolean);
    return { id, title, url, published, categories, cves: extractCveIds(`${title} ${summary}`) };
  });
}

/** Elements that carry article text. Everything else in the feed is kept verbatim. */
const BODY_NAMES = 'description|content:encoded|summary|content';
const BODY_EMPTY = new RegExp(`<(${BODY_NAMES})(\\s[^>]*)?\\/>`, 'g');
const BODY_FULL = new RegExp(`<(${BODY_NAMES})(\\s[^>]*)?>[\\s\\S]*?<\\/\\1>`, 'g');
const ITEM = /<(item|entry)[\s>][\s\S]*?<\/\1>/g;
/** Bundled feed samples keep at most this many items, in the feed's own order. */
const MAX_BUNDLED_ITEMS = 200;

/**
 * Bundled samples of publishers' feeds keep headlines and links only: the
 * elements that carry article text are removed and the rest of the file is
 * left exactly as sent.
 */
export function headlinesOnly(body: Uint8Array): Subset {
  const src = text(body);
  let removed = 0;
  let items = 0;
  // Self-closing elements first, so an empty one cannot swallow what follows it.
  const count = () => {
    removed++;
    return '';
  };
  const out = src
    .replace(ITEM, (item) => (++items > MAX_BUNDLED_ITEMS ? '' : item))
    .replace(BODY_EMPTY, count)
    .replace(BODY_FULL, count);
  const dropped = Math.max(0, items - MAX_BUNDLED_ITEMS);
  return {
    body: new TextEncoder().encode(out),
    kept:
      `Headlines, links, dates and categories, verbatim. ${removed} elements carrying article text (description, summary, content) were removed.` +
      (dropped ? ` Only the first ${MAX_BUNDLED_ITEMS} of ${items} items were kept, in the feed's own order.` : ''),
    original: `${items} items, ${body.byteLength} bytes`,
  };
}

interface FeedSpec {
  id: string;
  name: string;
  provider: string;
  homepage: string;
  url: string;
  description: string;
  licence: SourceManifest['licence'];
  /** Expected gap between posts. Sets staleness. */
  postsEverySeconds: number;
  evidenceKind?: SourceManifest['evidenceKind'];
  traps?: string[];
  /** Bundled samples drop article text. True for every feed not under an open licence. */
  headlinesOnly?: boolean;
}

const PUBLISHER_COPYRIGHT = (who: string, homepage: string): SourceManifest['licence'] => ({
  name: `© ${who}. Headlines and links shown with attribution.`,
  url: homepage,
  attribution: `Headlines: ${who}.`,
  redistribution: 'bundled',
  note: 'Bundled samples keep headlines and links only; article text stays in local samples.',
});

function defineFeed(spec: FeedSpec): DefinedSource<FeedItem> {
  const host = new URL(spec.url).hostname;
  return defineSource<FeedItem>({
    manifest: {
      id: spec.id,
      name: spec.name,
      provider: spec.provider,
      homepage: spec.homepage,
      description: spec.description,
      domains: ['cyber'],
      evidenceKind: spec.evidenceKind ?? 'published',
      milestone: 'M1',
      status: 'live',
      hosts: [host],
      auth: { kind: 'none', env: [] },
      cadence: {
        updatesEverySeconds: spec.postsEverySeconds,
        fetchEverySeconds: Math.max(900, Math.min(3_600, spec.postsEverySeconds / 4)),
        staleAfterSeconds: Math.max(3 * spec.postsEverySeconds, 2 * 86_400),
      },
      licence: spec.licence,
      storageClass: 'event',
      defaults: { order: 'Newest first.', pagination: 'None: the feed holds the latest items only.' },
      traps: ['Timestamps carry mixed time-zone offsets: normalise to UTC before sorting.', ...(spec.traps ?? [])],
    },
    endpoints: [
      {
        name: 'feed',
        description: 'Latest items.',
        url: spec.url,
        format: 'xml',
        sample: 'feed.xml',
        newestWithinSeconds: Math.max(4 * spec.postsEverySeconds, 7 * 86_400),
        ...(spec.headlinesOnly === false ? {} : { bundleSubset: headlinesOnly }),
      },
    ],
    parse(_endpoint, body) {
      const c = parseFeed(body);
      const newest = latest(c.records.map((r) => r.published));
      return { ...c, dataTime: newest, newest };
    },
    normalise(_endpoint, records, ctx) {
      const events = records.map((r) => ({
        id: eventId(spec.id, shortHash(r.id)),
        type: 'report',
        domain: 'cyber' as const,
        time: r.published ?? ctx.dataTime ?? ctx.obtainedAt.toISOString(),
        endTime: null,
        title: r.title,
        location: null,
        entities: r.cves.map((c) => entityId('cve', c)),
        body: { url: r.url, categories: r.categories, guid: r.id, publisher: spec.provider, dated: r.published !== null },
      }));
      return { entities: [], events, links: events.flatMap((e) => e.entities.map((to) => ({ from: e.id, relation: 'mentions', to }))) };
    },
    compare(_subject, before, after) {
      return before ? [] : [note('added', `${spec.provider}: ${String(after.title ?? '')}`, 'routine')];
    },
  });
}

const DAY = 86_400;

export const feeds = [
  defineFeed({
    id: 'ncsc-uk',
    name: 'NCSC UK news and reports',
    provider: 'National Cyber Security Centre (UK)',
    homepage: 'https://www.ncsc.gov.uk/',
    url: 'https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml',
    description: 'Guidance, news, reports and threat assessments from the UK’s national cyber security authority.',
    licence: {
      name: 'Open Government Licence v3.0',
      url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
      attribution: 'Contains public sector information licensed under the Open Government Licence v3.0 (NCSC).',
      redistribution: 'bundled',
    },
    postsEverySeconds: 3 * DAY,
    headlinesOnly: false,
  }),
  defineFeed({
    id: 'sans-isc',
    name: 'SANS Internet Storm Center diaries',
    provider: 'SANS Internet Storm Center',
    homepage: 'https://isc.sans.edu/',
    url: 'https://isc.sans.edu/rssfeed_full.xml',
    description: 'Daily handler diaries on current attacks, scanning and malware.',
    licence: {
      name: 'CC BY-NC-SA 4.0',
      url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
      attribution: 'Diaries: SANS Internet Storm Center (isc.sans.edu), CC BY-NC-SA 4.0.',
      redistribution: 'bundled',
      note: 'The diaries are non-commercial share-alike, which does not fit this repository’s licence: bundled samples keep headlines and links only.',
    },
    postsEverySeconds: DAY,
  }),
  defineFeed({
    id: 'bleepingcomputer',
    name: 'BleepingComputer',
    provider: 'BleepingComputer',
    homepage: 'https://www.bleepingcomputer.com/',
    url: 'https://www.bleepingcomputer.com/feed/',
    description: 'Security news.',
    licence: PUBLISHER_COPYRIGHT('BleepingComputer', 'https://www.bleepingcomputer.com/'),
    postsEverySeconds: DAY / 4,
  }),
  defineFeed({
    id: 'the-record',
    name: 'The Record',
    provider: 'Recorded Future News',
    homepage: 'https://therecord.media/',
    url: 'https://therecord.media/feed',
    description: 'Cybersecurity news.',
    licence: PUBLISHER_COPYRIGHT('Recorded Future News', 'https://therecord.media/'),
    postsEverySeconds: DAY / 4,
  }),
  defineFeed({
    id: 'krebsonsecurity',
    name: 'Krebs on Security',
    provider: 'Brian Krebs',
    homepage: 'https://krebsonsecurity.com/',
    url: 'https://krebsonsecurity.com/feed/',
    description: 'Investigative security reporting.',
    licence: PUBLISHER_COPYRIGHT('Krebs on Security', 'https://krebsonsecurity.com/'),
    postsEverySeconds: 7 * DAY,
  }),
  defineFeed({
    id: 'the-hacker-news',
    name: 'The Hacker News',
    provider: 'The Hacker News',
    homepage: 'https://thehackernews.com/',
    url: 'https://feeds.feedburner.com/TheHackersNews',
    description: 'Security news.',
    licence: PUBLISHER_COPYRIGHT('The Hacker News', 'https://thehackernews.com/'),
    postsEverySeconds: DAY / 4,
  }),
  defineFeed({
    id: 'google-threat-intel',
    name: 'Google Threat Intelligence blog',
    provider: 'Google Cloud (Mandiant, GTIG)',
    homepage: 'https://cloud.google.com/blog/topics/threat-intelligence',
    url: 'https://feeds.feedburner.com/threatintelligence/pvexyqv7v0v',
    description: 'Threat research from Google’s threat intelligence group.',
    licence: PUBLISHER_COPYRIGHT('Google', 'https://cloud.google.com/blog/topics/threat-intelligence'),
    postsEverySeconds: 7 * DAY,
    traps: ['The old blog feed path returns 404; the feed now lives on FeedBurner.'],
  }),
  defineFeed({
    id: 'msrc-update-guide',
    name: 'Microsoft Security Update Guide',
    provider: 'Microsoft Security Response Center',
    homepage: 'https://msrc.microsoft.com/update-guide',
    url: 'https://api.msrc.microsoft.com/update-guide/rss',
    description: 'Microsoft vulnerability and update notices.',
    licence: PUBLISHER_COPYRIGHT('Microsoft', 'https://msrc.microsoft.com/update-guide'),
    postsEverySeconds: DAY,
    traps: ['Very large (about 6,000 items, 3.4 MB): fetch conditionally.', 'The MSRC blog feed URLs now return HTML.'],
  }),
  defineFeed({
    id: 'unit42',
    name: 'Unit 42',
    provider: 'Palo Alto Networks',
    homepage: 'https://unit42.paloaltonetworks.com/',
    url: 'https://unit42.paloaltonetworks.com/feed/',
    description: 'Threat research.',
    licence: PUBLISHER_COPYRIGHT('Palo Alto Networks', 'https://unit42.paloaltonetworks.com/'),
    postsEverySeconds: 3 * DAY,
  }),
  defineFeed({
    id: 'talos',
    name: 'Cisco Talos',
    provider: 'Cisco Talos',
    homepage: 'https://blog.talosintelligence.com/',
    url: 'https://blog.talosintelligence.com/rss/',
    description: 'Threat research.',
    licence: PUBLISHER_COPYRIGHT('Cisco Talos', 'https://blog.talosintelligence.com/'),
    postsEverySeconds: 3 * DAY,
  }),
];
