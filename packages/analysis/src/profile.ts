/**
 * What's yours (M9): the software you run, matched to vulnerabilities by
 * identifier only. An entry is a vendor and product exactly as a source
 * spells them, or a GitHub repository. A product's name in the text never
 * matches, and two spellings of one product are never joined: the records
 * that use each are shown, and you choose. Places, countries and satellites
 * you follow match by the position or country code a source gives, or by
 * catalogue number: never by a name.
 */
import type { ApiYours } from '@tesserae/core';
import type { CveRecord, KevRecord, NvdRecord, OsvRecord } from '@tesserae/sources';
import { githubRepo } from '@tesserae/sources';
import type { GeoLookup } from './fusion/evidence';
import { km } from './fusion/geo';
import type { IntelReader } from './reader';

/** "JetBrains TeamCity"; a product that already starts with its vendor's name is not repeated: "Ajax.NET Professional". */
export function softwareLabel(vendor: string, product: string): string {
  const v = vendor.trim();
  const p = product.trim();
  return p.toLowerCase().startsWith(v.toLowerCase()) ? p : `${v} ${p}`;
}

/** Where a spelling was read. */
export type SpellingSource = 'cve-list' | 'cisa-kev' | 'nvd';

export const SPELLING_SOURCE_LABEL: Record<SpellingSource, string> = {
  'cve-list': 'CVE record',
  'cisa-kev': 'CISA’s exploited list',
  nvd: 'NVD product identifier',
};

/** One identifier a vulnerability's records give for the software it is in. */
export type SoftwareKey =
  | { kind: 'product'; vendor: string; product: string; source: SpellingSource }
  | { kind: 'repo'; repo: string; how: 'osv' | 'record' | 'link' };

/** An entry in your profile. Vendor, product and repo are case-folded. */
export interface ProfileSoftware {
  id: string;
  kind: 'product' | 'repo';
  vendor: string | null;
  product: string | null;
  repo: string | null;
  /** The spelling as you chose it, for display. */
  label: string;
  addedAt: string;
}

const fold = (s: string) => s.trim().toLowerCase();
const usable = (s: string | null | undefined): s is string => !!s && s.trim() !== '' && fold(s) !== 'n/a' && s.trim() !== '*' && s.trim() !== '-';

/** The ID an entry is stored under: one per spelling, so adding it twice changes nothing. */
export function softwareId(e: { kind: 'product'; vendor: string; product: string } | { kind: 'repo'; repo: string }): string {
  return e.kind === 'product' ? `product:${JSON.stringify([fold(e.vendor), fold(e.product)])}` : `repo:${fold(e.repo)}`;
}

/**
 * Every identifier the held records give for one vulnerability: each of the
 * CVE record's affected entries (not only the first), CISA's vendor and
 * product, NVD's product identifiers, and the repositories OSV and the
 * record name or link into.
 */
export function softwareKeys(i: { cve?: CveRecord | null; kev?: KevRecord | null; nvd?: NvdRecord | null; osv?: OsvRecord | null }): SoftwareKey[] {
  const out: SoftwareKey[] = [];
  const seen = new Set<string>();
  const push = (k: SoftwareKey) => {
    const id = k.kind === 'product' ? `p\u0000${k.source}\u0000${fold(k.vendor)}\u0000${fold(k.product)}` : `r\u0000${k.how}\u0000${k.repo}`;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(k);
    }
  };
  for (const a of i.cve?.affected ?? []) {
    if (usable(a.vendor) && usable(a.product)) push({ kind: 'product', vendor: a.vendor.trim(), product: a.product.trim(), source: 'cve-list' });
    const repo = a.repo ? githubRepo(a.repo) : null;
    if (repo) push({ kind: 'repo', repo, how: 'record' });
  }
  if (i.kev && usable(i.kev.vendor) && usable(i.kev.product)) push({ kind: 'product', vendor: i.kev.vendor.trim(), product: i.kev.product.trim(), source: 'cisa-kev' });
  for (const cpe of i.nvd?.cpes ?? []) {
    const [v, p] = cpe.split(':');
    if (usable(v) && usable(p)) push({ kind: 'product', vendor: v, product: p, source: 'nvd' });
  }
  for (const repo of i.osv?.repos ?? []) push({ kind: 'repo', repo: fold(repo), how: 'osv' });
  for (const url of i.cve?.references ?? []) {
    const repo = githubRepo(url);
    if (repo) push({ kind: 'repo', repo, how: 'link' });
  }
  return out;
}

/** The same keys, read from what the store holds for one CVE. */
export function softwareKeysFor(r: IntelReader, cveEntity: string): SoftwareKey[] {
  return softwareKeys({
    cve: r.claim<CveRecord>(cveEntity, 'cve-list')?.body,
    kev: r.claim<KevRecord>(cveEntity, 'cisa-kev')?.body,
    nvd: r.claim<NvdRecord>(cveEntity, 'nvd')?.body,
    osv: r.claim<OsvRecord>(cveEntity, 'osv')?.body,
  });
}

const why = (k: SoftwareKey): string => {
  if (k.kind === 'repo')
    return k.how === 'osv' ? `OSV maps it to the repository ${k.repo}.` : k.how === 'record' ? `The CVE record names the repository ${k.repo}.` : `The CVE record links into the repository ${k.repo}.`;
  if (k.source === 'nvd') return `NVD’s product identifier is ${k.vendor}:${k.product}.`;
  return `${k.source === 'cve-list' ? 'The CVE record' : 'CISA’s exploited list'} names vendor “${k.vendor}” and product “${k.product}”.`;
};

/** Matches vulnerabilities to your software. Built once per request from the profile. */
export class SoftwareMatcher {
  private readonly products = new Map<string, ProfileSoftware>();
  private readonly repos = new Map<string, ProfileSoftware>();

  constructor(readonly entries: readonly ProfileSoftware[]) {
    for (const e of entries) {
      if (e.kind === 'product' && e.vendor && e.product) this.products.set(`${e.vendor}\u0000${e.product}`, e);
      if (e.kind === 'repo' && e.repo) this.repos.set(e.repo, e);
    }
  }

  get empty(): boolean {
    return this.entries.length === 0;
  }

  /** Which of your entries the keys name, each with the record and the words that named it. */
  match(keys: readonly SoftwareKey[]): ApiYours[] {
    if (this.empty) return [];
    const out: ApiYours[] = [];
    for (const k of keys) {
      const e = k.kind === 'product' ? this.products.get(`${fold(k.vendor)}\u0000${fold(k.product)}`) : this.repos.get(k.repo);
      if (!e) continue;
      const line = why(k);
      const have = out.find((y) => y.entry === e.label);
      if (have) {
        if (!have.why.includes(line)) have.why.push(line);
      } else out.push({ kind: 'software', entry: e.label, entryId: e.id, why: [line] });
    }
    return out;
  }

  /** For a subject ID: only vulnerabilities carry software identifiers. */
  matchSubject(r: IntelReader, subjectId: string): ApiYours[] {
    return this.empty || !subjectId.startsWith('cve:') ? [] : this.match(softwareKeysFor(r, subjectId));
  }
}

export const NO_SOFTWARE = new SoftwareMatcher([]);

/* ------------------------------------------------------------------ */
/* Places, countries and satellites (part 2)                           */
/* ------------------------------------------------------------------ */

/** The radii a place may have, in km. */
export const PLACE_RADII = [25, 50, 100, 250, 500] as const;

export type ProfileInterest =
  | { id: string; kind: 'place'; label: string; lat: number; lon: number; radiusKm: number; addedAt: string }
  | { id: string; kind: 'country'; label: string; iso2: string; iso3: string | null; addedAt: string }
  | { id: string; kind: 'satellite'; label: string; norad: number; addedAt: string };

/** A position kept to two decimals: about a kilometre, which is all a place of interest needs. */
export const placeRound = (v: number): number => Math.round(v * 100) / 100;

export function interestId(e: { kind: 'place'; lat: number; lon: number; radiusKm: number } | { kind: 'country'; iso2: string } | { kind: 'satellite'; norad: number }): string {
  if (e.kind === 'place') return `place:${placeRound(e.lat).toFixed(2)},${placeRound(e.lon).toFixed(2)},${e.radiusKm}`;
  if (e.kind === 'country') return `country:${e.iso2.toUpperCase()}`;
  return `satellite:${e.norad}`;
}

/** A position a source gives for an item's subject. */
export interface StatedPosition {
  lat: number;
  lon: number;
  /** Who gives it, to start a sentence: "USGS’s epicentre", "The finding’s position". */
  what: string;
  /** Said when the point stands for a wider area. */
  caveat?: string;
}

/** A country a source codes an item's subject to, by its own code. */
export interface CodedCountry {
  iso2?: string;
  iso3?: string;
  /** The source, to start a sentence: "GDACS". */
  by: string;
}

export interface InterestSubject {
  subjectId: string;
  children: readonly { subjectId: string }[];
  where?: StatedPosition;
  coded?: readonly CodedCountry[];
}

/** "about 40 km", or "under 1 km": positions are kept to about a kilometre. */
export function distanceWords(d: number): string {
  return d < 1 ? 'under 1 km' : `about ${Math.round(d).toLocaleString('en-GB')} km`;
}

/** Matches items to the places, countries and satellites you follow, by stated position, country code or catalogue number only. */
export class InterestMatcher {
  constructor(readonly entries: readonly ProfileInterest[]) {}

  get empty(): boolean {
    return this.entries.length === 0;
  }

  match(s: InterestSubject, geo?: GeoLookup): ApiYours[] {
    const out: ApiYours[] = [];
    for (const e of this.entries) {
      const why = this.why(e, s, geo);
      if (why.length) out.push({ kind: e.kind, entry: e.label, entryId: e.id, why });
    }
    return out;
  }

  private why(e: ProfileInterest, s: InterestSubject, geo?: GeoLookup): string[] {
    if (e.kind === 'satellite') {
      const id = `sat:${e.norad}`;
      if (s.subjectId === id) return [`Its subject is catalogue number ${e.norad}.`];
      return s.children.some((c) => c.subjectId === id) ? [`It includes catalogue number ${e.norad}.`] : [];
    }
    if (e.kind === 'place') {
      if (!s.where) return [];
      const d = km(s.where, e);
      if (d > e.radiusKm) return [];
      return [`${s.where.what} is ${distanceWords(d)} from ${e.label}, within the ${e.radiusKm} km you chose.`, ...(s.where.caveat ? [s.where.caveat] : [])];
    }
    // A country: the source's own code where it gives one; its position on land only where it gives none.
    if (s.coded?.length) {
      const c = s.coded.find((x) => (x.iso2 && x.iso2.toUpperCase() === e.iso2) || (x.iso3 && e.iso3 && x.iso3.toUpperCase() === e.iso3));
      return c ? [`${c.by} codes it to ${e.label}.`] : [];
    }
    if (s.where && geo && geo.countryIsoAt(s.where.lat, s.where.lon) === e.iso2) return [`${s.where.what} is on land in ${e.label}, by the basemap’s borders.`];
    return [];
  }
}

export const NO_INTERESTS = new InterestMatcher([]);

export const PROFILE_METHOD = [
  'An entry is a vendor and product exactly as a source spells them (the CVE record’s affected list, CISA’s exploited list or NVD’s product identifiers), or a GitHub repository. Spellings are chosen from those the stored records use; nothing typed is searched for in text.',
  'A vulnerability is yours when one of its records names the pair (any of the CVE record’s affected entries, not only the first), when OSV or the CVE record names the repository, or when the record links into it. Letter case and spaces at the ends are ignored; nothing else is.',
  'A product’s name in a title or description never matches. Two spellings of one product are never joined: the screen shows the other spellings the same records use, and you choose whether to add them.',
  'Yours come first within each severity in the brief and within each urgency tier, after anything you watch, and each says which entry and why. Severity and tier never change. An exploited-list addition in software you run is listed on its own.',
  'A place is a name, a position kept to two decimals (about a kilometre) and a radius. An item is near it when the position its source gives (an epicentre, a disaster alert’s point, a finding’s position, a launch pad) lies within the radius, measured on the sphere. GDACS gives one point for an event that may cover a wide area, and the item says so.',
  'A country is chosen from the basemap’s list. An item is in it when its source codes it there (GDACS’s ISO code, IODA’s, Launch Library’s), or, where the source gives a position and no code, when the position is on that country’s land by the basemap’s borders. At sea no country matches, and a country’s name in the text never does.',
  'A satellite is a catalogue number. An item names it when its subject, or an item grouped under it, is that number. A satellite’s name never matches.',
  'The profile is kept on this machine. No request to a source is shaped by it: a place does not choose the areas sampled for GNSS interference. It is never exported: a saved brief is ranked without it.',
];

/** A spelling the stored records use, with where it was read and how many vulnerabilities use it. */
export interface Spelling {
  id: string;
  kind: 'product' | 'repo';
  vendor: string | null;
  product: string | null;
  repo: string | null;
  /** As the source wrote it (the commonest writing when letter case differs). */
  label: string;
  /** The vendor and product as written, for adding: stored case-folded, shown as written. */
  written: { vendor: string; product: string } | null;
  sources: string[];
  /** Indexes into the list it was built from: the vulnerabilities whose records use it. */
  items: number[];
}

const REPO_HOW_LABEL: Record<'osv' | 'record' | 'link', string> = { osv: 'OSV', record: 'CVE record', link: 'CVE record (link)' };

/** Every spelling the held vulnerabilities' records use, most used first. Spellings are never merged. */
export function softwareSpellings(list: readonly { software: readonly SoftwareKey[] }[]): Spelling[] {
  const by = new Map<string, Spelling & { writings: Map<string, { n: number; vendor: string; product: string }> }>();
  list.forEach((a, n) => {
    for (const k of a.software) {
      const id = softwareId(k);
      let s = by.get(id);
      if (!s) {
        s =
          k.kind === 'product'
            ? { id, kind: 'product', vendor: fold(k.vendor), product: fold(k.product), repo: null, label: '', written: null, sources: [], items: [], writings: new Map() }
            : { id, kind: 'repo', vendor: null, product: null, repo: k.repo, label: k.repo, written: null, sources: [], items: [], writings: new Map() };
        by.set(id, s);
      }
      const source = k.kind === 'product' ? SPELLING_SOURCE_LABEL[k.source] : REPO_HOW_LABEL[k.how];
      if (!s.sources.includes(source)) s.sources.push(source);
      if (s.items.at(-1) !== n) s.items.push(n);
      if (k.kind === 'product') {
        const w = `${k.vendor}\u0000${k.product}`;
        const had = s.writings.get(w);
        if (had) had.n++;
        else s.writings.set(w, { n: 1, vendor: k.vendor, product: k.product });
      }
    }
  });
  return [...by.values()]
    .map(({ writings, ...s }) => {
      if (s.kind !== 'product') return s;
      const w = [...writings.values()].sort((x, y) => y.n - x.n || `${x.vendor} ${x.product}`.localeCompare(`${y.vendor} ${y.product}`))[0]!;
      return { ...s, label: softwareLabel(w.vendor, w.product), written: { vendor: w.vendor, product: w.product } };
    })
    .sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
}

/**
 * For one entry, the other spellings the same records use, with how many of
 * those records use each. Shown so you can choose to add them; never joined.
 */
export function alsoSpelled(entryId: string, spellings: ReadonlyMap<string, Spelling>, list: readonly { software: readonly SoftwareKey[] }[], limit = 6): { spelling: Spelling; records: number }[] {
  const own = spellings.get(entryId);
  if (!own) return [];
  const counts = new Map<string, number>();
  for (const n of own.items) for (const id of new Set(list[n]!.software.map((k) => softwareId(k)))) if (id !== entryId) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts]
    .map(([id, records]) => ({ spelling: spellings.get(id)!, records }))
    .sort((a, b) => b.records - a.records || a.spelling.label.localeCompare(b.spelling.label))
    .slice(0, limit);
}
