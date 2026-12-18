/**
 * The EU's list of ships: Annex XLII of Council Regulation (EU) No 833/2014.
 * Article 3s closes EU ports, anchorages and locks to each ship listed, and
 * bars buying, selling, chartering, crewing, flagging, financing, insuring
 * and serving it (bunkering, tugs, cargo, crew changes), and transfers of
 * cargo with it. Each entry gives the ship's name, its IMO number, the
 * grounds (a point of Article 3s(2)) and the date the listing applies from.
 *
 * Read from the EU Publications Office's repository, CELLAR: the route it
 * offers programs. eur-lex.europa.eu answers a program with a browser
 * challenge, not the page. The newest consolidated text is found by query,
 * then every act amending the regulation since, because the consolidated
 * text lags new listings by weeks. An entry keeps its number for good (a
 * deleted number is never reused), so each act's changes are applied in date
 * order, by number. A change written in a form not recognised is reported as
 * not read, never guessed.
 *
 * Only Annex XLII is kept from each document, its bytes as received, with the
 * size and SHA-256 of the whole document. Ships only: no persons.
 */
import { createHash } from 'node:crypto';
import { isValidImo, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import type { AssembleContext } from '../framework/types';
import { json, text, unzip, zip } from '../formats';
import { normaliseListings, compareListing, type SanctionRecord } from './sanctions';

const CELLAR = 'https://publications.europa.eu';
const SPARQL = `${CELLAR}/webapi/rdf/sparql`;
/** The regulation itself, by CELEX number. */
export const EU_SHIPS_ACT = '32014R0833';
/** Acts dated this many days before the consolidated text are read again: one adopted then may apply after it. Applying an act already in it changes nothing. */
export const EU_SHIPS_OVERLAP_DAYS = 14;

const PREFIX = 'PREFIX cdm: <http://publications.europa.eu/ontology/cdm#> PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>';
const Q_CONSOLIDATED = `${PREFIX} SELECT ?celex ?date WHERE { ?base cdm:resource_legal_id_celex "${EU_SHIPS_ACT}"^^xsd:string . ?c cdm:act_consolidated_consolidates_resource_legal ?base . ?c cdm:resource_legal_id_celex ?celex . OPTIONAL { ?c cdm:act_consolidated_date ?date } } ORDER BY DESC(?celex) LIMIT 3`;
const qAmending = (since: string) =>
  `${PREFIX} SELECT DISTINCT ?celex ?date WHERE { ?base cdm:resource_legal_id_celex "${EU_SHIPS_ACT}"^^xsd:string . ?act cdm:resource_legal_amends_resource_legal ?base . ?act cdm:resource_legal_id_celex ?celex . ?act cdm:work_date_document ?date . FILTER(?date >= "${since}"^^xsd:date) } ORDER BY ?date ?celex`;

/** What one document was, and what was kept from it. */
export interface EuShipsDoc {
  celex: string;
  /** The consolidated text's date, or the act's. */
  date: string;
  /** The stable address it was asked for by. */
  url: string;
  /** The whole document as received. */
  bytes: number;
  sha256: string;
  /** The zip entry holding what was kept, or null when the act does not change Annex XLII. */
  kept: string | null;
  keptBytes: number;
  /** The act's title, as its first lines give it. */
  title: string | null;
  /** The act says it changes Annex XLII. */
  says: boolean;
}

export interface EuShipsRead {
  /** When the catalogue was asked which texts are newest. */
  readAt: string;
  consolidated: EuShipsDoc;
  /** Acts amending the regulation dated from EU_SHIPS_OVERLAP_DAYS before the consolidated text, in date order. */
  acts: EuShipsDoc[];
}

/** One entry of the annex, as the law writes it. */
export interface EuShipEntry {
  n: number;
  name: string;
  imo: string;
  /** The grounds, in the law's words. */
  grounds: string;
  /** The points of Article 3s(2) the grounds cite: a to i. */
  points: string[];
  /** The date the listing applies from, YYYY-MM-DD. */
  applies: string | null;
  /** The CELEX number of the text the entry was read from. */
  from: string;
}

/** An act's changes to Annex XLII, as read. */
export interface EuShipsChanges {
  deleted: number[];
  /** Entries replaced: deleted, then given again in `added`. */
  replaced: number[];
  added: EuShipEntry[];
  /** The whole annex is replaced by the entries given. */
  whole: boolean;
  /** Changes written in a form not recognised: not applied. */
  unread: string[];
}

/* ------------------------------------------------------------------ */
/* Reading the markup                                                  */
/* ------------------------------------------------------------------ */

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** The text of a piece of markup: tags dropped, entities read, spaces collapsed. */
export function plain(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITY[e.toLowerCase()] ?? m),
    )
    .replace(/[\s\u00a0]+/g, ' ')
    .trim();
}

/** A cell's text without the act's quotation marks and closing punctuation (‘693.’ and 18.12.2026’;). */
const cell = (markup: string) =>
  plain(markup)
    .replace(/^[‘'"“]+/, '')
    .replace(/[’'"”]+[;.]?$/, '')
    .trim();

/** 18.12.2026 → 2026-12-18. */
export function euDate(v: string): string | null {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?$/.exec(v.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/** Table rows holding no other row: an act nests its entries' table inside the row of the step that gives them. */
const ROW = /<tr\b(?:(?!<tr\b)[\s\S])*?<\/tr>/g;

/** The entries in a piece of the annex: table rows of number, name, IMO number, grounds and date. */
export function entriesIn(markup: string, from: string): EuShipEntry[] {
  const out: EuShipEntry[] = [];
  for (const row of markup.match(ROW) ?? []) {
    const cells = (row.match(/<td\b[\s\S]*?<\/td>/g) ?? []).map(cell);
    if (cells.length !== 5) continue;
    const num = /^(\d+)\.?$/.exec(cells[0]!);
    if (!num) continue;
    const [, name, imo, grounds, date] = cells as [string, string, string, string, string];
    out.push({
      n: Number(num[1]),
      name,
      imo: imo.replace(/\s+/g, ''),
      grounds,
      points: [...new Set([...grounds.matchAll(/3s\s*(?:\(2\)|,\s*paragraph 2(?:\(2\))?),?\s*point \(([a-i])\)/g)].map((m) => m[1]!))],
      applies: euDate(date),
      from,
    });
  }
  return out;
}

/** Annex XLII of a consolidated text: from its division to the next annex's, bytes unchanged. */
export function consolidatedAnnex(markup: string): string | null {
  const i = markup.indexOf('<div id="anx_XLII">');
  if (i < 0) return null;
  const j = markup.indexOf('<div id="anx_', i + 1);
  return markup.slice(i, j < 0 ? undefined : j);
}

const AMENDS = /^ANNEX\s+[IVXLC]+\s+Annex XLII to Regulation \(EU\) No 833\/2014 is (amended as follows|replaced by the following)/;

/** The annex of an amending act that changes Annex XLII, bytes unchanged; and whether the act says it changes it at all. */
export function actAnnex(markup: string): { part: string | null; says: boolean } {
  const says = /Annex XLII (?:is|shall be) (?:amended|replaced)|Annex XLII to Regulation \(EU\) No 833\/2014 is (?:amended|replaced)/.test(plain(markup));
  const pieces = markup.split(/(?=<div class="eli-container" id="anx_)/).filter((p) => p.startsWith('<div class="eli-container" id="anx_'));
  for (const p of pieces) {
    const end = p.indexOf('<hr class="oj-doc-sep"/>');
    const piece = end < 0 ? p : p.slice(0, end);
    if (AMENDS.test(plain(piece.slice(0, 2_000)))) return { part: piece, says };
  }
  return { part: null, says };
}

const numbers = (v: string) => [...v.matchAll(/\d+/g)].map((m) => Number(m[0]));

/** What an act's annex does to Annex XLII. */
export function changesIn(part: string, from: string): EuShipsChanges {
  const t = plain(part);
  const whole = /Annex XLII to Regulation \(EU\) No 833\/2014 is replaced by the following/.test(t);
  const deleted: number[] = [];
  const replaced: number[] = [];
  const unread: string[] = [];
  // Instructions sit before the entries they give: read them from the text with the entries' rows taken out.
  const steps = plain(part.replace(ROW, (row) => ((row.match(/<td\b/g) ?? []).length === 5 ? ' ' : row)));
  const known = [
    { re: /\b[Ee]ntr(?:y|ies) ((?:\d+(?:, | and |,? and ))*\d+) (?:is|are) deleted/g, to: deleted },
    { re: /\b[Ee]ntr(?:y|ies) ((?:\d+(?:, | and |,? and ))*\d+) (?:is|are) replaced by the following/g, to: replaced },
  ];
  let rest = steps.replace(AMENDS, ' ');
  for (const k of known)
    rest = rest.replace(k.re, (_m, list: string) => {
      k.to.push(...numbers(list));
      return ' ';
    });
  rest = rest.replace(/the following entr(?:y is|ies are) added/gi, ' ');
  for (const m of rest.matchAll(/[^;:.]{0,80}\b(?:is|are) (?:deleted|replaced|added|inserted|amended|corrected)\b[^;:.]{0,40}/g)) unread.push(m[0].replace(/^\s*\(?\d+[.)]\s*/, '').trim());
  return { deleted, replaced, added: entriesIn(part, from), whole, unread };
}

/** The list as in force: the consolidated text's entries, with each later act's changes applied in date order. */
export function applyChanges(base: EuShipEntry[], acts: EuShipsChanges[]): Map<number, EuShipEntry> {
  const rows = new Map(base.map((e) => [e.n, e]));
  for (const a of acts) {
    if (a.whole) rows.clear();
    for (const n of [...a.deleted, ...a.replaced]) rows.delete(n);
    for (const e of a.added) rows.set(e.n, e);
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

/** What Article 3s(2) lists a ship for, by point, in short. */
export const EU_SHIP_GROUNDS: Record<string, string> = {
  a: 'carrying defence goods to or from Russia',
  b: 'carrying Russian oil with irregular and high-risk shipping practices',
  c: 'supporting Russia’s energy sector',
  d: 'undermining Ukraine’s food security or cultural heritage',
  e: 'carrying goods under the EU’s trade bans with Russia',
  f: 'circumventing EU sanctions',
  g: 'owned, chartered or operated by someone on the EU’s list',
  h: 'serving listed ships (bunkering, tugs)',
  i: 'transfers of cargo with listed ships',
};

const MEASURES =
  'Closed to EU ports, anchorages and locks. No one in the EU may buy, sell, charter, crew, flag, finance, insure or serve it (bunkering, tugs, cargo, crew changes), or transfer cargo with it (Article 3s(1)). Exceptions include emergencies and safety at sea.';

const PROGRAMME = 'Regulation (EU) No 833/2014, Article 3s';

/** Names a ship had before, as the law writes them: "Kavya (formerly Hana)", "STORMBRINGER (ex KRITI VIGOR)". */
function formerNames(name: string): string[] {
  return [...name.matchAll(/\((?:formerly|ex[.-]?)\s+([^)]+)\)/gi)].flatMap((m) => m[1]!.split(/,|\/| and /).map((s) => s.trim())).filter(Boolean);
}

const actUrl = (celex: string) => {
  const m = /^3(\d{4})R(\d{4})$/.exec(celex);
  return m ? `https://eur-lex.europa.eu/eli/reg/${m[1]}/${Number(m[2])}/oj` : `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${celex}`;
};

const actTitle = (celex: string) => {
  const m = /^3(\d{4})R(\d{4})$/.exec(celex);
  return m ? `Council Regulation (EU) ${m[1]}/${Number(m[2])}` : celex;
};

const dayText = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** One record per ship: a ship listed twice is shown once, listed from the earlier date. */
export function shipRecords(rows: Iterable<EuShipEntry>, read: EuShipsRead): SanctionRecord[] {
  const byImo = new Map<string, EuShipEntry[]>();
  for (const e of rows) {
    const a = byImo.get(e.imo);
    if (a) a.push(e);
    else byImo.set(e.imo, [e]);
  }
  const out: SanctionRecord[] = [];
  for (const [imo, es] of byImo) {
    es.sort((x, y) => (x.applies ?? '9999').localeCompare(y.applies ?? '9999') || x.n - y.n);
    const first = es[0]!;
    const names = [...new Set(es.map((e) => e.name))];
    const consolidated = first.from === read.consolidated.celex;
    const twice = es.length > 1 ? ` Listed ${es.length} times, as entries ${es.map((e) => e.n).join(' and ')}; the first applies from ${first.applies ? dayText(first.applies) : 'a date not given'}.` : '';
    out.push({
      list: 'eu-ships',
      listId: String(first.n),
      subject: 'vessel',
      name: first.name,
      aliases: [...new Set([...names.slice(1), ...names.flatMap(formerNames)])].filter((a) => a !== first.name),
      programmes: [PROGRAMME],
      designated: first.applies,
      updated: null,
      countries: [],
      countryCodes: [],
      places: [],
      unRef: null,
      imo: [imo],
      companyImo: [],
      companyIds: [],
      links: [],
      wallets: [],
      websites: [],
      measures: MEASURES,
      origin: null,
      legalAct: consolidated
        ? { title: `Regulation (EU) No 833/2014, Annex XLII, entry ${first.n} (consolidated text of ${dayText(read.consolidated.date)})`, url: `https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:${read.consolidated.celex}`, date: read.consolidated.date }
        : { title: `${actTitle(first.from)}, Annex XLII entry ${first.n}`, url: actUrl(first.from), date: read.acts.find((a) => a.celex === first.from)?.date ?? null },
      reason: `${first.grounds}${twice}`,
    });
  }
  return out.sort((a, b) => Number(a.listId) - Number(b.listId));
}

export interface EuShipsList {
  read: EuShipsRead;
  records: SanctionRecord[];
  /** Entries in force, before ships listed twice are joined. */
  entries: number;
  /** Per act after the consolidated text: what it changed, and what could not be read. */
  changes: { celex: string; date: string; deleted: number; added: number; unread: string[] }[];
}

/** The capture: read.json, the consolidated text's annex, and each act's annex. */
export function readEuShips(body: Uint8Array): EuShipsList {
  const files = unzip(body);
  const r = files['read.json'];
  if (!r) throw new Error('The capture says nothing of what it read');
  const read = json<EuShipsRead>(r);
  const c = read.consolidated.kept ? files[read.consolidated.kept] : undefined;
  if (!c) throw new Error('The capture holds no Annex XLII from the consolidated text');
  for (const d of [read.consolidated, ...read.acts]) if (!/^[0-9a-f]{64}$/.test(d.sha256) || !(d.bytes > 0)) throw new Error(`${d.celex}: the capture does not say what it was cut from`);
  const base = entriesIn(text(c), read.consolidated.celex);
  const acts = read.acts.map((a) => {
    const kept = a.kept ? files[a.kept] : undefined;
    if (a.kept && !kept) throw new Error(`The capture lacks ${a.kept}`);
    const ch = kept ? changesIn(text(kept), a.celex) : { deleted: [], replaced: [], added: [], whole: false, unread: [] };
    if (!a.kept && a.says) ch.unread.push('It says it changes Annex XLII, but no annex of it does so in a form Tesserae reads.');
    return { doc: a, ch };
  });
  const rows = applyChanges(
    base,
    acts.map((a) => a.ch),
  );
  const bad = [...rows.values()].filter((e) => !isValidImo(e.imo));
  if (bad.length) throw new Error(`entries ${bad.map((e) => e.n).join(', ')} give no valid IMO number`);
  return {
    read,
    records: shipRecords(rows.values(), read),
    entries: rows.size,
    changes: acts.filter((a) => a.doc.kept || a.ch.unread.length).map((a) => ({ celex: a.doc.celex, date: a.doc.date, deleted: a.ch.deleted.length, added: a.ch.added.length, unread: a.ch.unread })),
  };
}

/* ------------------------------------------------------------------ */
/* Fetching                                                            */
/* ------------------------------------------------------------------ */

type Bindings = { results: { bindings: Record<string, { value: string }>[] } };

async function sparql(ctx: AssembleContext, query: string): Promise<{ raw: Uint8Array; rows: Record<string, string>[] }> {
  const url = `${SPARQL}?query=${encodeURIComponent(query)}&format=${encodeURIComponent('application/sparql-results+json')}`;
  const r = await ctx.request(url, { accept: 'application/sparql-results+json' });
  if (r.status !== 200) throw new Error(`The catalogue answered ${r.status}`);
  const rows = json<Bindings>(r.body).results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
  return { raw: r.body, rows };
}

/** A document by CELEX number. CELLAR redirects to a plain-http address; the same address is asked for over https. */
async function document(ctx: AssembleContext, celex: string): Promise<{ body: Uint8Array; url: string }> {
  const url = `${CELLAR}/resource/celex/${celex}`;
  const init = { accept: 'application/xhtml+xml', headers: { 'Accept-Language': 'eng' } };
  const first = await ctx.request(url, { ...init, redirect: 'manual' });
  if (first.status === 200) return { body: first.body, url };
  const loc = first.headers.location;
  if (first.status < 300 || first.status >= 400 || !loc) throw new Error(`${celex}: CELLAR answered ${first.status}`);
  const next = new URL(loc, url);
  if (next.hostname !== new URL(CELLAR).hostname) throw new Error(`${celex}: CELLAR sent it elsewhere (${next.hostname})`);
  next.protocol = 'https:';
  const r = await ctx.request(next.toString(), init);
  if (r.status !== 200) throw new Error(`${celex}: CELLAR answered ${r.status}`);
  return { body: r.body, url };
}

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const utf8 = (s: string) => new TextEncoder().encode(s);

async function assembleEuShips(ctx: AssembleContext) {
  const readAt = ctx.now.toISOString();
  const cq = await sparql(ctx, Q_CONSOLIDATED);
  const newest = cq.rows.find((r) => /^02014R0833-\d{8}$/.test(r.celex ?? ''));
  if (!newest) throw new Error('The catalogue gives no consolidated text of Regulation 833/2014');
  const cDate = newest.date ?? `${newest.celex!.slice(11, 15)}-${newest.celex!.slice(15, 17)}-${newest.celex!.slice(17, 19)}`;
  const since = new Date(Date.parse(`${cDate}T00:00:00Z`) - EU_SHIPS_OVERLAP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const aq = await sparql(ctx, qAmending(since));
  // Corrigenda and other documents attached to an act carry a suffix: only acts themselves.
  const acts = [...new Map(aq.rows.filter((r) => /^3\d{4}R\d{4}$/.test(r.celex ?? '')).map((r) => [r.celex!, r.date!.slice(0, 10)])).entries()];

  const files: Record<string, Uint8Array> = { 'query-consolidated.json': cq.raw, 'query-amending.json': aq.raw };
  const c = await document(ctx, newest.celex!);
  const annex = consolidatedAnnex(text(c.body));
  if (!annex) throw new Error(`${newest.celex}: no Annex XLII in the consolidated text`);
  files['consolidated-annex-xlii.xhtml'] = utf8(annex);
  const read: EuShipsRead = {
    readAt,
    consolidated: { celex: newest.celex!, date: cDate, url: c.url, bytes: c.body.length, sha256: sha256(c.body), kept: 'consolidated-annex-xlii.xhtml', keptBytes: utf8(annex).length, title: null, says: false },
    acts: [],
  };
  for (const [celex, date] of acts) {
    const d = await document(ctx, celex);
    const markup = text(d.body);
    const { part, says } = actAnnex(markup);
    const title = /COUNCIL (?:IMPLEMENTING )?REGULATION \(EU\) \d{4}\/\d+ of \d{1,2} \w+ \d{4}/.exec(plain(markup.slice(0, 20_000)))?.[0] ?? null;
    const name = part ? `act-${celex}-annex-xlii.xhtml` : null;
    if (part && name) files[name] = utf8(part);
    read.acts.push({ celex, date, url: d.url, bytes: d.body.length, sha256: sha256(d.body), kept: name, keptBytes: part ? utf8(part).length : 0, title, says });
  }
  files['read.json'] = utf8(JSON.stringify(read, null, 1));
  return {
    body: zip(files),
    url: `${CELLAR}/resource/celex/`,
    notes: `Annex XLII of the consolidated text ${newest.celex} and the changes to it in each act amending the regulation since ${since}, cut from the documents as received (the size and SHA-256 of each whole document are in read.json), with the catalogue's two answers, in a zip container made by Tesserae.`,
  };
}

/* ------------------------------------------------------------------ */
/* The source                                                          */
/* ------------------------------------------------------------------ */

export const euShips = defineSource<SanctionRecord>({
  manifest: {
    id: 'eu-ships',
    name: 'EU list of banned ships (Annex XLII)',
    provider: 'Council of the EU (Regulation (EU) No 833/2014), read from the EU Publications Office (CELLAR)',
    homepage: 'https://eur-lex.europa.eu/eli/reg/2014/833/oj',
    description:
      'The ships the EU closes its ports to and bars from its services, listed in Annex XLII of Regulation (EU) No 833/2014: each ship’s name, IMO number, the grounds, and the date its listing applies from. Read from the newest consolidated text and every act amending it since, so new listings count from the day they apply.',
    domains: ['geo'],
    evidenceKind: 'published',
    milestone: 'M8',
    status: 'live',
    hosts: ['publications.europa.eu'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 12 * 3_600, staleAfterSeconds: 3 * 86_400 },
    licence: {
      name: 'EUR-Lex reuse notice (Decision 2011/833/EU)',
      url: 'https://eur-lex.europa.eu/content/legal-notice/legal-notice.html',
      attribution: '© European Union, https://eur-lex.europa.eu/, 1998–2026.',
      redistribution: 'bundled',
      note: 'Reuse is allowed with acknowledgement. Only the Official Journal is authentic: the consolidated text is a documentation tool. The sample is the whole list: Annex XLII of each text read, and nothing else.',
    },
    storageClass: 'reference',
    defaults: {
      order: 'By entry number: entries are numbered in the order they were added, and a deleted number is never reused.',
      pagination: 'None: the consolidated text is one document (about 10 MB, of which Annex XLII is about 0.7 MB), and each later act another.',
    },
    traps: [
      'eur-lex.europa.eu answers a program with a browser challenge (HTTP 202 with no body), not the page. The Publications Office serves the same documents to programs from its repository, CELLAR, by CELEX number.',
      'CELLAR redirects to a plain-http address. Tesserae asks for the same address over https.',
      'The consolidated text lags new listings by weeks. On 18 December 2026 the newest was of 27 November, and Regulation 2026/2846 of 17 December, in force the next day, had deleted 11 entries and added 74. So every act amending the regulation since is read too, and its changes to Annex XLII are applied by entry number.',
      `Acts dated up to ${EU_SHIPS_OVERLAP_DAYS} days before the consolidated text are read again, in case one applies after it. Applying an act the consolidated text already holds changes nothing, because entries keep their numbers.`,
      'An act writes its changes as "entries … are deleted", "entry … is replaced by the following" and "the following entries are added", numbered (1) or 1. Any other form is reported as not read, never guessed.',
      'A ship can be listed twice under two entry numbers (MIKHAIL ULYANOV, entries 586 and 616). It is shown once, listed from the earlier date.',
      'A deleted entry leaves a struck line, and its number is never used again: the ship is no longer listed.',
      'Cells carry the act’s quotation marks and closing punctuation (‘693.’ and 18.12.2026’;). They are stripped. Entry 648 is written without its full stop.',
      'The catalogue query service is open, with no key, and cuts off long queries at about a minute.',
      'Removals from the list are not yet noticed by Tesserae.',
    ],
  },
  hostPolicies: { 'publications.europa.eu': { minIntervalMs: 1_000, maxPerHour: 60 } },
  endpoints: [
    {
      name: 'list',
      description: 'Annex XLII of the newest consolidated text, and the changes to it in each act amending the regulation since.',
      url: `${CELLAR}/resource/celex/${EU_SHIPS_ACT}`,
      format: 'zip',
      sample: 'list.zip',
      minRecords: 500,
      assemble: assembleEuShips,
    },
  ],
  parse(_endpoint, body) {
    const l = readEuShips(body);
    return { records: l.records, rejected: [], dataTime: l.read.readAt, newest: latest(l.records.map((r) => (r.designated ? `${r.designated}T00:00:00.000Z` : null))) };
  },
  normalise(_endpoint, records, ctx) {
    return normaliseListings(records, ctx.dataTime);
  },
  compare(_subject, before, after) {
    return compareListing(before, after);
  },
});
