/**
 * Sanctions lists from the primary publishers: OFAC's SDN list (United
 * States), the UK Sanctions List (FCDO), the EU's consolidated financial
 * sanctions list and the UN Security Council Consolidated List. Each listing
 * is identified by the list's own ID, never by name: two lists' entries are
 * linked only where an official identifier says so (a UN reference number,
 * an IMO ship number), and are never merged.
 *
 * What is kept is deliberately narrow. A listing's names, programme, dates,
 * the countries the list gives, and the identifiers that let other data join
 * it (IMO numbers, digital-currency addresses, websites). Dates of birth,
 * passport and national ID numbers and street addresses of individuals are
 * not stored: the official list holds them, and Tesserae links to it.
 *
 * The bundled samples keep entities, ships and aircraft only. The UK's Open
 * Government Licence does not cover personal data, and the same rule is
 * applied to every list, so no individual's record is redistributed. The UN
 * list is not bundled at all: its terms allow personal, non-commercial use
 * only, so it is fetched for a local copy and never redistributed.
 */
import { XMLParser } from 'fast-xml-parser';
import { entityId, isValidImo, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import type { CompanyKey, EntityClaim, Subset } from '../framework/types';
import { collect, text } from '../formats';
import { OFAC_COUNTRY, UK_COUNTRY, UN_COUNTRY } from './sanction-countries';

export type SanctionList = 'ofac' | 'uk' | 'eu' | 'un' | 'eu-ships';
export type SanctionSubject = 'individual' | 'entity' | 'vessel' | 'aircraft';

/** How a listing names a country: where it is, whose national it is, or whose flag a ship flies. */
export type SanctionPlaceRole = 'address' | 'nationality' | 'flag';

export interface SanctionPlace {
  /** As the list writes it. */
  name: string;
  /** ISO 3166-1 alpha-2: the EU's own code, or OFAC's and the UK's names through a table. Null where the list names a region, an unknown or a false flag. */
  code: string | null;
  role: SanctionPlaceRole;
}

export interface SanctionRecord {
  list: SanctionList;
  /** The list's own ID: OFAC's uid, the UK's Unique ID, the EU reference number, the UN reference in the UN's form. */
  listId: string;
  subject: SanctionSubject;
  name: string;
  /** Other names as the list gives them, in its order, without the primary name. */
  aliases: string[];
  /** OFAC programme tags, the UK regime, the EU programme code, or the UN sanctions list (its committee's regime). */
  programmes: string[];
  /** When the listing was made, as the list dates it (UK, EU, UN). OFAC's list gives no date. */
  designated: string | null;
  /** When the list last changed the entry (UK, UN), or the date of its latest legal act (EU). */
  updated: string | null;
  /** Countries as the list writes them: addresses, nationalities, flags. */
  countries: string[];
  /** ISO 3166-1 alpha-2 codes, where the list gives codes (EU only). */
  countryCodes: string[];
  /** Each country the listing names, with how it names it. Addresses of individuals are never kept. */
  places: SanctionPlace[];
  /** The UN reference the list says the entry implements, in the UN's own form (QDe.123). Null on the UN's own entries, whose listId is that reference. */
  unRef: string | null;
  /** IMO ship numbers, seven digits, as stated on a ship's entry. */
  imo: string[];
  /** IMO numbers stated on a company's entry: IMO also numbers shipowners and managers. Never joined to a ship. */
  companyImo: string[];
  /** For entities only: the company identifiers the list states (an LEI, a SWIFT/BIC code, a company-register number), which join it to GLEIF's register. */
  companyIds: CompanyId[];
  /** Entries this one is linked to, by the name the list gives them (OFAC's "Linked To"). Followed only within the same list, and only to a name one entry has. */
  links: string[];
  /** Digital-currency addresses OFAC names, with OFAC's currency code. */
  wallets: { currency: string; address: string }[];
  /** Websites the list names, lower-cased host names. Never contacted. */
  websites: string[];
  /** The measures, in the list's words (UK). */
  measures: string | null;
  /** Where the UK listing comes from: UK, UN or both. */
  origin: string | null;
  /** The legal act behind an EU listing, and its Official Journal link. */
  legalAct: { title: string; url: string | null; date: string | null } | null;
  /** The list's own statement of reasons or remark, for entities, ships and aircraft only. */
  reason: string | null;
}

/**
 * A company identifier a list states: the value as written (trimmed; a BIC
 * in capitals), and for a register number the country the list gives for
 * it, or else the entity's only address country.
 */
export interface CompanyId extends CompanyKey {
  /** The list's own name for it ("Registration Number"). */
  label: string;
}

/** A SWIFT/BIC code in its 11-character form ("VTBRRUMM" is "VTBRRUMMXXX"), or null. */
export function bic11(v: string): string | null {
  const b = v.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(b)) return null;
  return b.length === 8 ? `${b}XXX` : b;
}

/** A register number worth joining: at least six letters or digits, and no words. */
function registerValue(v: string | null): string | null {
  const n = v?.replace(/\s+/g, ' ').trim();
  if (!n || /:/.test(n) || !/^[0-9A-Za-z][0-9A-Za-z ./-]*$/.test(n)) return null;
  return n.replace(/[^0-9A-Za-z]/g, '').length >= 6 ? n : null;
}

/** OFAC's id types that name a company register. "UK Company Number" is Companies House's. */
const OFAC_REGISTER = new Set([
  'Registration Number',
  'Business Registration Number',
  'Company Number',
  'Commercial Registry Number',
  'UK Company Number',
  'Registration ID',
  'Business Number',
  'Enterprise Number',
  'Public Registration Number',
  'Certificate of Incorporation Number',
  'Chamber of Commerce Number',
  'Business Registration Document #',
]);

/** The one address country of an entity, when the list gives exactly one code. */
function onlyAddress(ps: SanctionPlace[]): string | null {
  const codes = [...new Set(ps.filter((p) => p.role === 'address' && p.code).map((p) => p.code!))];
  return codes.length === 1 ? codes[0]! : null;
}

function uniqIds(ids: CompanyId[]): CompanyId[] {
  const seen = new Set<string>();
  return ids.filter((i) => {
    const k = `${i.type}|${i.value}|${i.country ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const SANCTION_LIST_NAME: Record<SanctionList, string> = {
  ofac: 'OFAC SDN list',
  uk: 'UK Sanctions List',
  eu: 'EU financial sanctions list',
  un: 'UN Security Council Consolidated List',
  'eu-ships': 'EU list of banned ships',
};

/** listing:ofac:36, listing:uk:RUS3811, listing:eu:EU.21976, listing:un:QDe.004 */
export function listingId(list: SanctionList, id: string): string {
  return entityId('listing', `${list}:${id}`);
}

/** vessel:imo:9321304, the form search recognises. */
export function vesselId(imo: string): string {
  return entityId('vessel', `imo:${imo}`);
}

export function walletId(address: string): string {
  return entityId('wallet', address);
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

const ARRAYS = new Set([
  // OFAC
  'sdnEntry', 'program', 'aka', 'address', 'id', 'nationality', 'citizenship',
  // UK
  'Designation', 'Name', 'Address', 'IMONumber', 'CurrentBelievedFlagOfShip', 'Nationality', 'Website',
  // EU
  'sanctionEntity', 'nameAlias', 'identification', 'regulation', 'remark',
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  trimValues: true,
  removeNSPrefix: true,
  isArray: (name) => ARRAYS.has(name),
});

type Node = Record<string, unknown>;
const arr = (v: unknown): Node[] => (Array.isArray(v) ? (v as Node[]) : v && typeof v === 'object' ? [v as Node] : []);
const txt = (v: unknown): string | null => {
  if (typeof v === 'string') return v.replace(/\s+/g, ' ').trim() || null;
  if (v && typeof v === 'object' && '#text' in (v as Node)) return txt((v as Node)['#text']);
  return null;
};
const uniq = (xs: (string | null | undefined)[]): string[] => [...new Set(xs.filter((x): x is string => !!x))];

/** dd/mm/yyyy (UK) or mm/dd/yyyy (OFAC) to yyyy-mm-dd. */
function dmy(v: string | null, order: 'dmy' | 'mdy'): string | null {
  const m = v?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const [a, b, y] = [Number(m[1]), Number(m[2]), m[3]];
  const [d, mo] = order === 'dmy' ? [a, b] : [b, a];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Seven-digit IMO numbers in a field ("IMO 9321304", "IMO9321304", "9321304"). */
export function imoNumbers(v: string | null): string[] {
  if (!v) return [];
  return uniq([...v.matchAll(/(?<!\d)(\d{7})(?!\d)/g)].map((m) => m[1]));
}

function host(v: string | null): string | null {
  if (!v) return null;
  const h = v.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#\s]/)[0];
  return /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(h ?? '') ? h! : null;
}

/** The UN's own form of a reference: two letters, e or i, a dot, the number (QDe.123). The UK writes some as QDE.123. */
export function canonicalUnRef(v: string | null): string | null {
  const t = v?.trim();
  if (!t) return null;
  const m = t.match(/^([A-Za-z]{2})([EeIi])\.(\d+)$/);
  return m ? `${m[1]!.toUpperCase()}${m[2]!.toLowerCase()}.${m[3]}` : t;
}

/** Midnight UTC of a date, for a list that dates itself by day only. */
const dayStart = (d: string | null) => (d ? `${d}T00:00:00.000Z` : null);

/**
 * The file's time: the server's Last-Modified when it falls on the date the
 * file states, otherwise the stated date. Some lists state a day, not a time.
 */
function fileTime(stated: string | null, lastModified: Date | null): string | null {
  const lm = lastModified && !Number.isNaN(lastModified.getTime()) ? lastModified.toISOString() : null;
  if (lm && stated && lm.slice(0, 10) === stated) return lm;
  return dayStart(stated) ?? lm;
}

/**
 * Keep whole elements, byte for byte, between a file's head and tail. Used
 * for the bundled subsets: the kept entries are verbatim and in order.
 */
function keepElements(xmlText: string, open: RegExp, close: string, keep: (element: string) => boolean): { body: string; kept: number; total: number } {
  const kept: string[] = [];
  let first = -1;
  let last = 0;
  let total = 0;
  open.lastIndex = 0;
  for (let m = open.exec(xmlText); m; m = open.exec(xmlText)) {
    const end = xmlText.indexOf(close, m.index);
    if (end < 0) break;
    const stop = end + close.length;
    if (first < 0) first = m.index;
    total += 1;
    const el = xmlText.slice(m.index, stop);
    if (keep(el)) kept.push(el);
    last = stop;
    open.lastIndex = stop;
  }
  if (first < 0) return { body: xmlText, kept: 0, total: 0 };
  const head = xmlText.slice(0, first);
  return { body: head + kept.join('\n  ') + xmlText.slice(last), kept: kept.length, total };
}

const enc = (s: string) => new TextEncoder().encode(s);

/** A list's country names, by role, with codes from its table; once per name and role. */
function places(table: Readonly<Record<string, string>>, groups: [SanctionPlaceRole, (string | null)[]][]): SanctionPlace[] {
  const out: SanctionPlace[] = [];
  for (const [role, names] of groups)
    for (const name of names) {
      if (!name || out.some((p) => p.name === name && p.role === role)) continue;
      out.push({ name, code: table[name] ?? null, role });
    }
  return out;
}

/* ------------------------------------------------------------------ */
/* OFAC                                                                */
/* ------------------------------------------------------------------ */

const OFAC_SUBJECT: Record<string, SanctionSubject> = { Individual: 'individual', Entity: 'entity', Vessel: 'vessel', Aircraft: 'aircraft' };

/** OFAC's own currency code from "Digital Currency Address - XBT". */
const WALLET_TYPE = /^Digital Currency Address - (\w+)$/;

function ofacName(e: Node): string | null {
  return uniq([txt(e.firstName), txt(e.lastName)]).join(' ') || null;
}

function ofacCompanyIds(ids: Node[], pl: SanctionPlace[]): CompanyId[] {
  const out: CompanyId[] = [];
  for (const i of ids) {
    const label = txt(i.idType);
    const value = txt(i.idNumber)?.trim();
    if (!label || !value) continue;
    if (label === 'Legal Entity Number') out.push({ type: 'lei', value: value.toUpperCase(), country: null, label });
    else if (label === 'SWIFT/BIC') out.push({ type: 'bic', value: value.replace(/\s+/g, '').toUpperCase(), country: null, label });
    else if (OFAC_REGISTER.has(label)) {
      const v = registerValue(value);
      const named = txt(i.idCountry);
      const country = label === 'UK Company Number' ? 'GB' : named ? (OFAC_COUNTRY[named] ?? null) : onlyAddress(pl);
      if (v) out.push({ type: 'register', value: v, country, label });
    }
  }
  return uniqIds(out);
}

export function parseOfac(body: Uint8Array, lastModified: Date | null) {
  const root = (parser.parse(text(body)) as Node).sdnList as Node | undefined;
  const info = (root?.publshInformation ?? {}) as Node;
  const published = dmy(txt(info.Publish_Date), 'mdy');
  const total = Number(txt(info.Record_Count));
  const c = collect(arr(root?.sdnEntry), (e): SanctionRecord | null => {
    const uid = txt(e.uid);
    const subject = OFAC_SUBJECT[txt(e.sdnType) ?? ''];
    const name = ofacName(e);
    if (!uid || !/^\d+$/.test(uid) || !subject || !name) return null;
    const ids = arr((e.idList as Node | undefined)?.id);
    const typed = (t: string) => ids.filter((i) => txt(i.idType) === t).map((i) => txt(i.idNumber));
    const vessel = (e.vesselInfo ?? {}) as Node;
    const personal = subject === 'individual';
    const pl = places(OFAC_COUNTRY, [
      ['address', personal ? [] : arr((e.addressList as Node | undefined)?.address).map((a) => txt(a.country))],
      ['nationality', [...arr((e.nationalityList as Node | undefined)?.nationality), ...arr((e.citizenshipList as Node | undefined)?.citizenship)].map((n) => txt(n.country))],
      ['flag', [txt(vessel.vesselFlag)]],
    ]);
    return {
      list: 'ofac',
      listId: uid,
      subject,
      name,
      aliases: uniq(arr((e.akaList as Node | undefined)?.aka).map(ofacName)).filter((a) => a !== name),
      programmes: uniq(arr((e.programList as Node | undefined)?.program).map(txt)),
      designated: null,
      updated: null,
      countries: uniq([
        ...(personal ? [] : arr((e.addressList as Node | undefined)?.address).map((a) => txt(a.country))),
        ...arr((e.nationalityList as Node | undefined)?.nationality).map((n) => txt(n.country)),
        ...arr((e.citizenshipList as Node | undefined)?.citizenship).map((n) => txt(n.country)),
        txt(vessel.vesselFlag),
      ]),
      countryCodes: [],
      places: pl,
      unRef: null,
      imo: subject === 'vessel' ? uniq(typed('Vessel Registration Identification').flatMap(imoNumbers)) : [],
      companyImo: subject === 'vessel' ? [] : uniq(typed('Vessel Registration Identification').flatMap(imoNumbers)),
      wallets: ids
        .map((i) => ({ m: WALLET_TYPE.exec(txt(i.idType) ?? ''), address: txt(i.idNumber) }))
        .filter((w): w is { m: RegExpExecArray; address: string } => !!w.m && !!w.address)
        .map((w) => ({ currency: w.m[1]!, address: w.address })),
      websites: uniq(typed('Website').map(host)),
      companyIds: subject === 'entity' ? ofacCompanyIds(ids, pl) : [],
      links: personal ? [] : uniq([...(txt(e.remarks) ?? '').matchAll(/Linked To: ([^)]+)\)/g)].map((m) => m[1]!.trim())),
      measures: null,
      origin: null,
      legalAct: null,
      reason: personal ? null : txt(e.remarks),
    };
  });
  const t = fileTime(published, lastModified);
  return { ...c, dataTime: t, newest: t, sourceTotal: Number.isInteger(total) ? total : null };
}

/** OFAC subset: no individuals. Ships, entities naming a digital-currency address or website, cyber programmes, and the newest 400 others. */
export function ofacSubset(body: Uint8Array): Subset | null {
  const xmlText = text(body);
  const open = /<sdnEntry>/g;
  const uidOf = (el: string) => Number(/<uid>(\d+)<\/uid>/.exec(el)?.[1] ?? 0);
  const typeOf = (el: string) => /<sdnType>([^<]+)<\/sdnType>/.exec(el)?.[1] ?? '';
  // First pass: the uids of the newest 400 non-individual entries.
  const uids: number[] = [];
  keepElements(xmlText, open, '</sdnEntry>', (el) => {
    if (typeOf(el) !== 'Individual') uids.push(uidOf(el));
    return false;
  });
  const newest = new Set(uids.sort((a, b) => b - a).slice(0, 400));
  const r = keepElements(xmlText, open, '</sdnEntry>', (el) => {
    const type = typeOf(el);
    if (type === 'Individual') return false;
    return (
      type === 'Vessel' ||
      newest.has(uidOf(el)) ||
      /<idType>(Digital Currency Address - \w+|Website)<\/idType>/.test(el) ||
      /<program>CYBER\d*<\/program>/.test(el)
    );
  });
  return {
    body: enc(r.body),
    kept: `${r.kept} of ${r.total} entries, verbatim and in the original order, with no individuals: every vessel, every entity or aircraft naming a digital-currency address or website, every entry in a CYBER programme, and the 400 other entities and aircraft with the highest uid (OFAC assigns uids in sequence, so these are among the newest). The header, including Record_Count, is kept as published.`,
    original: `${r.total} entries, ${body.byteLength} bytes`,
  };
}

/* ------------------------------------------------------------------ */
/* UK                                                                  */
/* ------------------------------------------------------------------ */

const UK_SUBJECT: Record<string, SanctionSubject> = { Individual: 'individual', Entity: 'entity', Ship: 'vessel' };

function ukName(n: Node): string | null {
  return txt(n.Name6) ?? (uniq([1, 2, 3, 4, 5].map((i) => txt(n[`Name${i}`]))).join(' ') || null);
}

/** Tax and other numbers the UK writes in the same field: not company-register numbers, so never joined. */
const UK_NOT_REGISTER = /\b(INN|KPP|TIN|VAT|CFE|Revenue Agency|Tax)\b/i;
/** Register names the UK writes before a number, and the country each belongs to. */
const UK_REGISTER_WORD: [RegExp, string | null][] = [
  [/\bOGRN\b/i, 'RU'],
  [/\bUSCC\b/i, 'CN'],
  [/\bThai\b/i, 'TH'],
  [/\bregist(ration|ry)\b/i, null],
];

/**
 * The UK's business registration numbers are free text: "1534407 (BVI)",
 * "OGRN: 1021603067683", "INN - 5410108110". Register numbers are kept,
 * with the country the text or the address gives; tax numbers are not.
 */
function ukCompanyIds(raw: (string | null)[], pl: SanctionPlace[]): CompanyId[] {
  const out: CompanyId[] = [];
  for (const r of raw) {
    let t = r?.trim();
    if (!t || UK_NOT_REGISTER.test(t)) continue;
    let country: string | null = null;
    const paren = /^(.*?)\s*\(([^)]+)\)$/.exec(t);
    if (paren) {
      const where = paren[2]!.trim();
      country = UK_COUNTRY[where] ?? (where === 'BVI' ? 'VG' : null);
      if (!country) continue;
      t = paren[1]!;
    }
    const labelled = /^(.*?)\s*[:–-]\s+(.+)$/.exec(t) ?? /^([A-Za-z][A-Za-z ]*?)\s+(\d[\d ]+)$/.exec(t);
    if (labelled) {
      const word = UK_REGISTER_WORD.find(([re]) => re.test(labelled[1]!));
      if (!word) continue;
      country ??= word[1];
      t = labelled[2]!;
      if (word[1]) t = t.replace(/\s+/g, '');
    }
    const v = registerValue(t);
    if (v) out.push({ type: 'register', value: v, country: country ?? onlyAddress(pl), label: 'Business Registration Number' });
  }
  return uniqIds(out);
}

export function parseUk(body: Uint8Array, lastModified: Date | null) {
  const root = (parser.parse(text(body)) as Node).Designations as Node | undefined;
  const generated = dmy(txt(root?.DateGenerated), 'dmy');
  const c = collect(arr(root?.Designation), (d): SanctionRecord | null => {
    const id = txt(d.UniqueID);
    const subject = UK_SUBJECT[txt(d.IndividualEntityShip) ?? ''];
    const names = arr((d.Names as Node | undefined)?.Name);
    // Some entries open with an empty Primary Name and give the name in a second one.
    const primary = names.find((n) => txt(n.NameType) === 'Primary Name' && ukName(n)) ?? names.find((n) => ukName(n));
    const name = primary ? ukName(primary) : null;
    if (!id || !subject || !name) return null;
    const personal = subject === 'individual';
    const ship = ((d.ShipDetails as Node | undefined)?.Ship ?? {}) as Node;
    const individual = ((d.IndividualDetails as Node | undefined)?.Individual ?? {}) as Node;
    const entity = ((d.EntityDetails as Node | undefined)?.Entity ?? {}) as Node;
    const pl = places(UK_COUNTRY, [
      ['address', personal ? [] : arr((d.Addresses as Node | undefined)?.Address).map((a) => txt(a.AddressCountry))],
      ['nationality', arr((individual.Nationalities as Node | undefined)?.Nationality).map(txt)],
      ['flag', arr((ship.CurrentBelievedFlagOfShips as Node | undefined)?.CurrentBelievedFlagOfShip).map(txt)],
    ]);
    return {
      list: 'uk',
      listId: id,
      subject,
      name,
      aliases: uniq(names.filter((n) => n !== primary).map(ukName)).filter((a) => a !== name),
      programmes: uniq([txt(d.RegimeName)]),
      designated: dmy(txt(d.DateDesignated), 'dmy'),
      updated: dmy(txt(d.LastUpdated), 'dmy'),
      countries: uniq([
        ...(personal ? [] : arr((d.Addresses as Node | undefined)?.Address).map((a) => txt(a.AddressCountry))),
        ...arr((individual.Nationalities as Node | undefined)?.Nationality).map(txt),
        ...arr((ship.CurrentBelievedFlagOfShips as Node | undefined)?.CurrentBelievedFlagOfShip).map(txt),
      ]),
      countryCodes: [],
      places: pl,
      unRef: canonicalUnRef(txt(d.UNReferenceNumber)),
      imo: uniq([
        ...arr((ship.IMONumbers as Node | undefined)?.IMONumber).flatMap((n) => imoNumbers(txt(n))),
        // A ship listed under its number has it as its name: "IMO 9321304".
        ...(subject === 'vessel' ? imoNumbers(name) : []),
      ]),
      companyImo: [],
      wallets: [],
      websites: uniq(arr((d.Websites as Node | undefined)?.Website).map((w) => host(txt(w)))),
      companyIds: subject === 'entity' ? ukCompanyIds(arr((entity.BusinessRegistrationNumbers as Node | undefined)?.BusinessRegistrationNumber).map(txt), pl) : [],
      links: [],
      measures: txt(d.SanctionsImposed)?.replace(/\s*\|\s*/g, '; ') ?? null,
      origin: txt(d.DesignationSource),
      legalAct: null,
      reason: personal ? null : txt(d.UKStatementofReasons),
    };
  });
  const newest = latest(c.records.map((r) => dayStart(r.updated)));
  return { ...c, dataTime: fileTime(generated, lastModified), newest };
}

/** UK subset: no individuals. Every ship, every entry with a UN reference, and entities listed or changed in the 90 days before the file's date. */
export function ukSubset(body: Uint8Array): Subset | null {
  const xmlText = text(body);
  const gen = dmy(/<DateGenerated>([^<]+)<\/DateGenerated>/.exec(xmlText)?.[1] ?? null, 'dmy');
  const since = gen ? new Date(Date.parse(gen) - 90 * 86_400_000).toISOString().slice(0, 10) : '0000';
  const r = keepElements(xmlText, /<Designation>/g, '</Designation>', (el) => {
    const type = /<IndividualEntityShip>([^<]+)</.exec(el)?.[1];
    if (type !== 'Entity' && type !== 'Ship') return false;
    if (type === 'Ship' || /<UNReferenceNumber>\s*\S/.test(el)) return true;
    const dates = [/<DateDesignated>([^<]+)</.exec(el)?.[1], /<LastUpdated>([^<]+)</.exec(el)?.[1]].map((d) => dmy(d ?? null, 'dmy') ?? '');
    return dates.some((d) => d >= since);
  });
  return {
    body: enc(r.body),
    kept: `${r.kept} of ${r.total} designations, verbatim and in the original order, with no individuals (the Open Government Licence does not cover personal data): every ship, every entity with a UN reference, and every entity designated or updated in the 90 days before the file's date.`,
    original: `${r.total} designations, ${body.byteLength} bytes`,
  };
}

/* ------------------------------------------------------------------ */
/* EU                                                                  */
/* ------------------------------------------------------------------ */

const EU_ISO = /^[A-Z]{2}$/;
/** EU codes for states that no longer exist: kept as written, with no code. */
const EU_FORMER = new Set(['AN', 'CS', 'YU']);

function euPlaces(groups: [SanctionPlaceRole, Node[]][]): SanctionPlace[] {
  const out: SanctionPlace[] = [];
  for (const [role, nodes] of groups)
    for (const n of nodes) {
      const name = txt(n['@_countryDescription']);
      const code = txt(n['@_countryIso2Code']);
      if (!name || name === 'UNKNOWN') continue;
      const place = { name, code: code && EU_ISO.test(code) && code !== '00' && !EU_FORMER.has(code) ? code : null, role };
      if (!out.some((p) => p.name === place.name && p.role === role)) out.push(place);
    }
  return out;
}

/** The EU's register numbers, with the country it gives for each (or the entity's only address country). Tax numbers are not joined. */
function euCompanyIds(ids: Node[], pl: SanctionPlace[]): CompanyId[] {
  const out: CompanyId[] = [];
  for (const i of ids) {
    const code = txt(i['@_identificationTypeCode']);
    const value = txt(i['@_number']);
    if (!value) continue;
    if (code === 'regnumber') {
      const v = registerValue(value);
      const c = txt(i['@_countryIso2Code']);
      if (v) out.push({ type: 'register', value: v, country: c && EU_ISO.test(c) && c !== '00' && !EU_FORMER.has(c) ? c : onlyAddress(pl), label: 'Registration Number' });
    } else if (code === 'swiftbic') out.push({ type: 'bic', value: value.replace(/\s+/g, '').toUpperCase(), country: null, label: 'SWIFT/BIC' });
  }
  return uniqIds(out);
}

export function parseEu(body: Uint8Array) {
  const root = (parser.parse(text(body)) as Node).export as Node | undefined;
  const generated = txt(root?.['@_generationDate']);
  const c = collect(arr(root?.sanctionEntity), (e): SanctionRecord | null => {
    const ref = txt(e['@_euReferenceNumber']);
    const code = txt((e.subjectType as Node | undefined)?.['@_code']);
    const aliases = arr(e.nameAlias).map((a) => txt(a['@_wholeName']));
    const name = aliases.find(Boolean) ?? null;
    if (!ref || !name || (code !== 'person' && code !== 'enterprise')) return null;
    const personal = code === 'person';
    const ids = arr(e.identification);
    const reg = arr(e.regulation).sort((a, b) => String(b['@_publicationDate'] ?? '').localeCompare(String(a['@_publicationDate'] ?? '')))[0];
    // The EU has no ship subject type: a ship is an enterprise with an IMO identification.
    // Most of these numbers fail the ship check digit and sit on shipping companies.
    const imoAll = uniq(ids.filter((i) => txt(i['@_identificationTypeCode']) === 'imo').flatMap((i) => imoNumbers(txt(i['@_number']))));
    const imo = imoAll.filter(isValidImo);
    const places = [...arr(e.citizenship), ...(personal ? [] : arr(e.address))];
    const pl = euPlaces([
      ['nationality', arr(e.citizenship)],
      ['address', personal ? [] : arr(e.address)],
    ]);
    const subject: SanctionSubject = personal ? 'individual' : imo.length ? 'vessel' : 'entity';
    return {
      list: 'eu',
      listId: ref,
      subject,
      name,
      aliases: uniq(aliases).filter((a) => a !== name),
      programmes: uniq(arr(e.regulation).map((r) => txt(r['@_programme']))),
      designated: txt(e['@_designationDate']),
      updated: reg ? txt(reg['@_publicationDate']) : null,
      countries: uniq(places.map((p) => txt(p['@_countryDescription']))).filter((n) => n !== 'UNKNOWN'),
      countryCodes: uniq(places.map((p) => txt(p['@_countryIso2Code']))).filter((x) => EU_ISO.test(x) && x !== '00'),
      places: pl,
      unRef: canonicalUnRef(txt(e['@_unitedNationId'])),
      imo,
      companyImo: imoAll.filter((n) => !isValidImo(n)),
      wallets: [],
      websites: [],
      companyIds: subject === 'entity' ? euCompanyIds(ids, pl) : [],
      links: [],
      measures: null,
      origin: null,
      legalAct: reg ? { title: txt(reg['@_numberTitle']) ?? 'Legal act', url: txt(reg.publicationUrl), date: txt(reg['@_publicationDate']) } : null,
      reason: personal ? null : (arr(e.remark).map(txt).filter(Boolean).join(' ') || null),
    };
  });
  const t = generated && !Number.isNaN(Date.parse(generated)) ? new Date(generated).toISOString() : null;
  const newest = latest(c.records.map((r) => dayStart(r.designated)));
  return { ...c, dataTime: t, newest };
}

/** EU subset: no individuals. Every entry with an IMO number or a UN reference, and entities listed in the 90 days before the file's date. */
export function euSubset(body: Uint8Array): Subset | null {
  const xmlText = text(body);
  const gen = /generationDate="(\d{4}-\d{2}-\d{2})/.exec(xmlText)?.[1];
  const since = gen ? new Date(Date.parse(gen) - 90 * 86_400_000).toISOString().slice(0, 10) : '0000';
  const r = keepElements(xmlText, /<sanctionEntity\b/g, '</sanctionEntity>', (el) => {
    if (!/<subjectType code="enterprise"/.test(el)) return false;
    if (/identificationTypeCode="imo"/.test(el) || /unitedNationId="[^"]+"/.test(el)) return true;
    return (/designationDate="(\d{4}-\d{2}-\d{2})"/.exec(el)?.[1] ?? '') >= since;
  });
  return {
    body: enc(r.body),
    kept: `${r.kept} of ${r.total} entries, verbatim and in the original order, with no persons: every entry with an IMO number or a UN reference, and every enterprise designated in the 90 days before the file's date.`,
    original: `${r.total} entries, ${body.byteLength} bytes`,
  };
}

/* ------------------------------------------------------------------ */
/* UN                                                                  */
/* ------------------------------------------------------------------ */

const UN_ARRAYS = new Set(['INDIVIDUAL', 'ENTITY', 'INDIVIDUAL_ALIAS', 'ENTITY_ALIAS', 'ENTITY_ADDRESS', 'NATIONALITY', 'LAST_DAY_UPDATED', 'VALUE']);

const unParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => UN_ARRAYS.has(name),
});

/** The UN dates by day; a few dates carry a zone suffix (2001-10-06-04:00), which is dropped. */
const unDay = (v: string | null): string | null => v?.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;

/** <NATIONALITY><VALUE>…</VALUE></NATIONALITY>: the values, once each. */
const unValues = (v: unknown): string[] => uniq(arr(v).flatMap((n) => (Array.isArray(n.VALUE) ? n.VALUE : [n.VALUE]).map(txt)));

/**
 * The UN's list types, written out as the committees name their regimes.
 * The list abbreviates them, and "GB" is Guinea-Bissau, not Great Britain.
 * A type not here is kept as the list writes it.
 */
const UN_REGIME: Readonly<Record<string, string>> = {
  'Al-Qaida': 'ISIL (Da’esh) and Al-Qaida',
  CAR: 'Central African Republic',
  DPRK: 'DPRK',
  DRC: 'Democratic Republic of the Congo',
  GB: 'Guinea-Bissau',
  Haiti: 'Haiti',
  Iran: 'Iran',
  Iraq: 'Iraq',
  Libya: 'Libya',
  Somalia: 'Somalia',
  SouthSudan: 'South Sudan',
  Sudan: 'Sudan',
  Taliban: 'Taliban',
  Yemen: 'Yemen',
};

/** What the UN writes where it has no value. */
const UN_NONE = /^(na|n\/a|unknown|none)$/i;

/**
 * A ship's IMO number as the UN writes it on a ship's entry ("IMO: nnnnnnn").
 * Companies' numbers are written "IMO number: nnnnnnn", "International
 * Maritime Organization (IMO) Number: nnnnnnn" or "IMO nnnnnnn".
 */
const UN_SHIP_IMO = /\bIMO:\s*(\d{7})(?!\d)/g;
/** Any IMO number a remark states, in any of those forms. Other seven-digit numbers in a remark are not IMO numbers. */
const UN_ANY_IMO = /\bIMO\b[^\d.;]{0,30}?(\d{7})(?!\d)/g;
const UN_FLAG = /\bFlag State:\s*([^.\n]+)/;

export function parseUn(body: Uint8Array) {
  const root = (unParser.parse(text(body)) as Node).CONSOLIDATED_LIST as Node | undefined;
  const generated = txt(root?.['@_dateGenerated']);
  const entries: ['individual' | 'entity', Node][] = [
    ...arr((root?.INDIVIDUALS as Node | undefined)?.INDIVIDUAL).map((e) => ['individual', e] as ['individual', Node]),
    ...arr((root?.ENTITIES as Node | undefined)?.ENTITY).map((e) => ['entity', e] as ['entity', Node]),
  ];
  const c = collect(entries, ([kind, e]): SanctionRecord | null => {
    // A few references carry a trailing space ("KPe.056 "): the UN's form is trimmed.
    const ref = canonicalUnRef(txt(e.REFERENCE_NUMBER));
    const name = [e.FIRST_NAME, e.SECOND_NAME, e.THIRD_NAME, e.FOURTH_NAME].map(txt).filter(Boolean).join(' ') || null;
    if (!ref || !name) return null;
    const personal = kind === 'individual';
    const aliases = uniq([...arr(personal ? e.INDIVIDUAL_ALIAS : e.ENTITY_ALIAS).map((a) => txt(a.ALIAS_NAME)), txt(e.NAME_ORIGINAL_SCRIPT)]).filter((a) => a !== name);
    // An individual's comments hold personal details: they are never read.
    const remark = personal ? null : txt(e.COMMENTS1);
    const shipImo = uniq([...(remark ?? '').matchAll(UN_SHIP_IMO)].map((m) => m[1])).filter(isValidImo);
    const flag = shipImo.length ? (UN_FLAG.exec(remark ?? '')?.[1]?.trim() ?? null) : null;
    const nationalities = personal ? unValues(e.NATIONALITY).filter((n) => !UN_NONE.test(n)) : [];
    const addresses = personal ? [] : uniq(arr(e.ENTITY_ADDRESS).map((a) => txt(a.COUNTRY))).filter((n) => !UN_NONE.test(n));
    const flags = flag && !UN_NONE.test(flag) ? [flag] : [];
    const placed = places(UN_COUNTRY, [
      ['nationality', nationalities],
      ['address', addresses],
      ['flag', flags],
    ]);
    return {
      list: 'un',
      listId: ref,
      subject: personal ? 'individual' : shipImo.length ? 'vessel' : 'entity',
      name,
      aliases,
      programmes: uniq([txt(e.UN_LIST_TYPE)].map((t) => (t ? (UN_REGIME[t] ?? t) : null))),
      designated: unDay(txt(e.LISTED_ON)),
      updated: unValues(e.LAST_DAY_UPDATED).map(unDay).filter((d): d is string => !!d).sort().at(-1) ?? null,
      countries: uniq([...nationalities, ...addresses, ...flags]),
      countryCodes: [],
      places: placed,
      unRef: null,
      imo: shipImo,
      companyImo: uniq([...(remark ?? '').matchAll(UN_ANY_IMO)].map((m) => m[1])).filter((n) => !shipImo.includes(n)),
      companyIds: [],
      links: [],
      wallets: [],
      websites: [],
      measures: null,
      origin: null,
      legalAct: null,
      reason: remark,
    };
  });
  const t = generated && !Number.isNaN(Date.parse(generated)) ? new Date(generated).toISOString() : null;
  const newest = latest(c.records.map((r) => dayStart(r.designated)));
  return { ...c, dataTime: t, newest };
}

/* ------------------------------------------------------------------ */
/* Normalising: one shape for every list                               */
/* ------------------------------------------------------------------ */

const SUBJECT_WORD: Record<SanctionSubject, string> = { individual: 'a person', entity: 'an entity', vessel: 'a ship', aircraft: 'an aircraft' };

export function normaliseListings(records: SanctionRecord[], dataTime: string | null) {
  const entities: EntityClaim[] = [];
  const links: { from: string; relation: string; to: string }[] = [];
  for (const r of records) {
    const id = listingId(r.list, r.listId);
    entities.push({
      id,
      kind: 'listing',
      label: r.name,
      labelRank: 2,
      searchTerms: uniq([r.listId, ...r.aliases.slice(0, 20), ...r.imo.map((n) => `IMO ${n}`), ...r.wallets.map((w) => w.address), r.unRef]),
      // The statement's time is the file's; the entry's own dates are facts in its body.
      dataTime,
      body: { ...r },
    });
    // A number that fails the IMO check digit is kept on the entry but joins nothing.
    for (const n of r.imo) if (isValidImo(n)) links.push({ from: id, relation: 'names-vessel', to: vesselId(n) });
    for (const w of r.wallets) links.push({ from: id, relation: 'names-address', to: walletId(w.address) });
    for (const h of r.websites) links.push({ from: id, relation: 'names-website', to: entityId('domain', h) });
    for (const cc of r.countryCodes) links.push({ from: id, relation: 'located', to: entityId('country', cc) });
    if (r.unRef) links.push({ from: id, relation: 'implements', to: listingId('un', r.unRef) });
  }
  return { entities, events: [], links };
}

export function compareListing(before: Record<string, unknown> | null, after: Record<string, unknown>) {
  const a = after as unknown as SanctionRecord;
  const listName = SANCTION_LIST_NAME[a.list];
  const programme = a.programmes.length ? ` under ${a.programmes.slice(0, 2).join(', ')}` : '';
  if (!before) return [note('added', `${listName} lists ${a.name} (${a.listId}), ${SUBJECT_WORD[a.subject]}${programme}.`, 'routine')];
  const b = before as unknown as SanctionRecord;
  const out = [];
  const added = a.programmes.filter((p) => !b.programmes.includes(p));
  if (added.length) out.push(note('programmes', `${listName} now also lists ${a.name} (${a.listId}) under ${added.join(', ')}.`, 'routine', b.programmes, a.programmes));
  if (b.name !== a.name) out.push(note('name', `${listName} renamed entry ${a.listId} from ${b.name} to ${a.name}.`, 'routine', b.name, a.name));
  return out;
}

/* ------------------------------------------------------------------ */
/* The sources                                                         */
/* ------------------------------------------------------------------ */

const NO_PERSONAL =
  'Dates of birth, passport and national ID numbers and the street addresses of individuals are not stored. Open the official list for the full entry.';

export const ofacSdn = defineSource<SanctionRecord>({
  manifest: {
    id: 'ofac-sdn',
    name: 'OFAC SDN list',
    provider: 'US Treasury, Office of Foreign Assets Control',
    homepage: 'https://sanctionslist.ofac.treas.gov/',
    description:
      'The Specially Designated Nationals and Blocked Persons list: people, entities, ships and aircraft the United States sanctions, with their programmes, other names and identifiers, including digital-currency addresses and IMO ship numbers.',
    domains: ['geo', 'cyber'],
    evidenceKind: 'published',
    milestone: 'M5',
    status: 'live',
    hosts: ['sanctionslistservice.ofac.treas.gov', 'wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 14 * 86_400 },
    licence: {
      name: 'US Government work (public domain)',
      url: 'https://www.usa.gov/government-copyright',
      attribution: 'Sanctions data: US Treasury, Office of Foreign Assets Control.',
      redistribution: 'bundled',
      note: 'The bundled sample keeps no individuals, by Tesserae’s own rule for personal data.',
    },
    storageClass: 'reference',
    defaults: { order: 'By uid, ascending: uids are assigned in sequence, so the newest entries come last.', pagination: 'None: the whole list in one file (about 30 MB).' },
    traps: [
      'The file gives no date for any entry: when an entry was added is known only from comparing copies, or from OFAC’s Recent Actions pages.',
      'Publish_Date is a day only. The time shown is the file’s Last-Modified header on that day.',
      'The URL redirects to a signed address on Amazon S3 that expires within the hour. Only the stable URL is stored.',
      'Digital-currency addresses are typed identifiers ("Digital Currency Address - XBT"); in the CSV edition they appear only inside free-text remarks.',
      'IMO numbers are written several ways ("IMO 9321304", "IMO  9321304", "9321304"), and a few vessel IDs are not IMO numbers at all.',
      'Some companies carry an IMO number in the vessel-registration field: IMO numbers shipowners and managers too. Those are kept as company numbers and never joined to a ship.',
      'Removals from the list are not yet noticed by Tesserae.',
      NO_PERSONAL,
    ],
  },
  endpoints: [
    {
      name: 'sdn',
      description: 'The whole SDN list in OFAC’s XML.',
      url: 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML',
      format: 'xml',
      sample: 'sdn.xml',
      minRecords: 1_000,
      bundleSubset: ofacSubset,
    },
  ],
  parse(_endpoint, body, ctx) {
    return parseOfac(body, ctx.lastModified);
  },
  normalise(_endpoint, records, ctx) {
    return normaliseListings(records, ctx.dataTime);
  },
  compare(_subject, before, after) {
    return compareListing(before, after);
  },
});

export const ukSanctions = defineSource<SanctionRecord>({
  manifest: {
    id: 'uk-sanctions',
    name: 'UK Sanctions List',
    provider: 'UK Foreign, Commonwealth and Development Office',
    homepage: 'https://www.gov.uk/government/publications/the-uk-sanctions-list',
    description:
      'Every person, entity and ship designated under UK sanctions regulations, with the regime, the dates of designation and last change, the measures imposed, the UN reference where a listing implements one, and IMO numbers for ships.',
    domains: ['geo'],
    evidenceKind: 'published',
    milestone: 'M5',
    status: 'changed',
    hosts: ['sanctionslist.fcdo.gov.uk'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 14 * 86_400 },
    licence: {
      name: 'Open Government Licence v3.0',
      url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
      attribution: 'Contains public sector information licensed under the Open Government Licence v3.0 (UK Sanctions List, FCDO).',
      redistribution: 'bundled',
      note: 'The licence does not cover personal data, so the bundled sample keeps no individuals.',
    },
    storageClass: 'reference',
    defaults: { order: 'By Unique ID, which groups entries by regime.', pagination: 'None: the whole list in one file (about 22 MB).' },
    traps: [
      'The OFSI Consolidated List closed on 28 January 2026. Its old files still download and are silently frozen; this is the list that replaced it.',
      'Dates are dd/mm/yyyy, and DateGenerated is a day only. The time shown is the file’s Last-Modified header on that day.',
      'Some ships are listed under their IMO number as the primary name ("IMO 9321304"), with the ship’s name as an alias. A ship can carry more than one IMO number.',
      'Some entries open with an empty Primary Name and give the name in a second one.',
      'Some UN references are written with an upper-case letter where the UN uses lower case (QDE.123 for QDe.123). Tesserae uses the UN’s form so lists can be compared.',
      'A CDN serves the file: its Date header can be older than the request.',
      'Removals from the list are not yet noticed by Tesserae.',
      NO_PERSONAL,
    ],
  },
  endpoints: [
    {
      name: 'list',
      description: 'The whole UK Sanctions List in XML.',
      url: 'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.xml',
      format: 'xml',
      sample: 'uk-sanctions-list.xml',
      minRecords: 500,
      bundleSubset: ukSubset,
    },
  ],
  parse(_endpoint, body, ctx) {
    return parseUk(body, ctx.lastModified);
  },
  normalise(_endpoint, records, ctx) {
    return normaliseListings(records, ctx.dataTime);
  },
  compare(_subject, before, after) {
    return compareListing(before, after);
  },
});

export const euSanctions = defineSource<SanctionRecord>({
  manifest: {
    id: 'eu-sanctions',
    name: 'EU financial sanctions list',
    provider: 'European Commission (DG FISMA)',
    homepage: 'https://data.europa.eu/data/datasets/consolidated-list-of-persons-groups-and-entities-subject-to-eu-financial-sanctions',
    description:
      'The consolidated list of persons, groups and entities subject to EU financial sanctions, with the programme, the date of designation, the legal act and its Official Journal link, the UN reference where a listing implements one, and IMO numbers.',
    domains: ['geo'],
    evidenceKind: 'published',
    milestone: 'M5',
    status: 'live',
    hosts: ['webgate.ec.europa.eu'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 14 * 86_400 },
    licence: {
      name: 'European Commission reuse notice (Decision 2011/833/EU)',
      url: 'https://eur-lex.europa.eu/eli/dec/2011/833/oj',
      attribution: 'Sanctions data: European Commission, consolidated list of persons, groups and entities subject to EU financial sanctions.',
      redistribution: 'bundled',
      note: 'Reuse is allowed with acknowledgement. Only the Official Journal is authentic. The bundled sample keeps no persons, by Tesserae’s own rule for personal data.',
    },
    storageClass: 'reference',
    defaults: { order: 'By internal ID, ascending.', pagination: 'None: the whole list in one file (about 32 MB).' },
    traps: [
      'The download URL carries a fixed token that the Commission publishes for everyone on data.europa.eu. It is not an account key.',
      'The file can lag the Official Journal: a listing can be in force before it appears here. Only the Official Journal is authentic.',
      'Ships have no subject type of their own: they are enterprises with an IMO identification. Most such numbers fail the ship check digit and belong to shipping companies (IMO numbers owners and managers too), so only numbers that pass it are treated as ships.',
      'Removals from the list are not yet noticed by Tesserae.',
      NO_PERSONAL,
    ],
  },
  endpoints: [
    {
      name: 'list',
      description: 'The whole consolidated list in XML (schema 1.1).',
      url: 'https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw',
      format: 'xml',
      sample: 'eu-sanctions-list.xml',
      minRecords: 500,
      bundleSubset: euSubset,
    },
  ],
  parse(_endpoint, body) {
    return parseEu(body);
  },
  normalise(_endpoint, records, ctx) {
    return normaliseListings(records, ctx.dataTime);
  },
  compare(_subject, before, after) {
    return compareListing(before, after);
  },
});

export const unSanctions = defineSource<SanctionRecord>({
  manifest: {
    id: 'un-sanctions',
    name: 'UN Security Council Consolidated List',
    provider: 'United Nations Security Council',
    homepage: 'https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list',
    description:
      'Every individual and entity the Security Council’s sanctions committees list, with the regime, the date of listing and of each amendment, and the reference number the UK and EU lists cite when they implement a UN listing.',
    domains: ['geo'],
    evidenceKind: 'published',
    milestone: 'M5',
    status: 'live',
    hosts: ['scsanctions.un.org', 'unsolprodfiles.blob.core.windows.net'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 14 * 86_400 },
    licence: {
      name: 'United Nations terms of use',
      url: 'https://www.un.org/en/about-us/terms-of-use',
      attribution: 'Sanctions data: United Nations Security Council Consolidated List.',
      redistribution: 'local-only',
      note: 'The terms allow downloading for personal, non-commercial use, without any right to redistribute. Copies stay on your machine; no sample is bundled.',
    },
    storageClass: 'reference',
    defaults: { order: 'Individuals, then entities, each by internal ID.', pagination: 'None: the whole list in one file (about 2 MB).' },
    traps: [
      'The URL redirects to a signed address on Azure Blob Storage that expires within the hour. Only the stable URL is stored.',
      'Some reference numbers carry a trailing space ("KPe.056 "). Tesserae trims them, so the UK and EU lists’ references join.',
      'A few dates carry a zone suffix ("2001-10-06-04:00"). The list dates by day, and the suffix is dropped.',
      'The regime is an abbreviated list type ("GB" is Guinea-Bissau, not Great Britain; "Al-Qaida" is the ISIL (Da’esh) and Al-Qaida list). Tesserae writes it out.',
      'Ships have no subject type of their own: they are entities whose remarks give "IMO: nnnnnnn" and a flag state. Companies’ IMO numbers are written "IMO number:", and are never joined to a ship.',
      'Removals from the list are not yet noticed by Tesserae.',
      NO_PERSONAL,
    ],
  },
  endpoints: [
    {
      name: 'list',
      description: 'The whole consolidated list in XML.',
      url: 'https://scsanctions.un.org/resources/xml/en/consolidated.xml',
      format: 'xml',
      sample: 'consolidated.xml',
      minRecords: 500,
      constructedShape:
        'its individuals’ entries hold dates of birth and document numbers, which shaping would keep. The fixture is written by hand in the same structure, with invented entries.',
    },
  ],
  parse(_endpoint, body) {
    return parseUn(body);
  },
  normalise(_endpoint, records, ctx) {
    return normaliseListings(records, ctx.dataTime);
  },
  compare(_subject, before, after) {
    return compareListing(before, after);
  },
});
