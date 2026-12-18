/**
 * A case out to other tools: a STIX 2.1 bundle, a MISP event, and CSV. All
 * are built only from what was frozen when each item was pinned, so an export
 * shows what the case holds, not what the sources say today.
 *
 * Choices, each documented on the Methods page:
 * - Official IDs are kept: an ATT&CK object goes out under its own STIX ID,
 *   a MISP threat actor under its cluster UUID, an address under the
 *   deterministic ID STIX defines for it.
 * - Objects Tesserae makes (a vulnerability, an indicator, a note, a link)
 *   take a name-based UUID in Tesserae's own namespace, so exporting the same
 *   case again gives the same IDs and a receiving tool updates rather than
 *   duplicates. STIX recommends random UUIDs for these; stability is worth
 *   more here.
 * - An address becomes an indicator only if a stored list named it when it
 *   was pinned. Otherwise it goes out as a plain observable: being in a case
 *   is not evidence of being hostile.
 * - Where facts came from a stored sample, every note and comment says so.
 */
import { createHash } from 'node:crypto';
import type { ApiCase, ApiCaseItem } from '@tesserae/core';
import { extractCveMentions, parseEntityId } from '@tesserae/core';
import { attackPlainText } from '@tesserae/sources';

/** STIX 2.1's namespace for deterministic observable IDs (section 2.9). */
const STIX_SCO_NAMESPACE = '00abedb4-aa42-466c-9c01-fed23315a9b7';
/** Tesserae's namespace for the IDs of objects it makes. */
const TESSERAE_NAMESPACE = '5b0b6c1e-3f0a-4f35-9d3c-6a1f2e8b4c70';
/** MITRE's identity, the creator of every ATT&CK object. */
export const MITRE_IDENTITY = 'identity--c78cb6e5-0c4b-4611-8297-d1b8b55e40b5';

/** RFC 4122 version 5: SHA-1 of the namespace and the name. */
export function uuidv5(name: string, namespace: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const b = createHash('sha1')
    .update(Buffer.concat([ns, Buffer.from(name, 'utf8')]))
    .digest()
    .subarray(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x50;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const ours = (type: string, name: string) => `${type}--${uuidv5(name, TESSERAE_NAMESPACE)}`;
/** STIX's deterministic ID: the canonical JSON of the ID-contributing properties. Keys here are single, so JSON.stringify is canonical. */
const observableId = (type: string, props: Record<string, unknown>) => `${type}--${uuidv5(JSON.stringify(props), STIX_SCO_NAMESPACE)}`;
/** STIX timestamps carry milliseconds and end in Z. */
const ts = (t: string) => new Date(t).toISOString();
/** A string literal inside a STIX pattern. */
const literal = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const ATTACK_STIX_TYPES = new Set(['intrusion-set', 'malware', 'tool', 'attack-pattern', 'campaign']);
const MISP_ATTACK_GALAXY: Record<string, string> = {
  'intrusion-set': 'mitre-intrusion-set',
  malware: 'mitre-malware',
  tool: 'mitre-tool',
  'attack-pattern': 'mitre-attack-pattern',
  campaign: 'mitre-campaign',
};

/** A hash's algorithm, by its length in hex digits. */
const HASH_ALGORITHM: Record<number, { stix: string; misp: string }> = {
  32: { stix: 'MD5', misp: 'md5' },
  40: { stix: 'SHA-1', misp: 'sha1' },
  64: { stix: 'SHA-256', misp: 'sha256' },
  128: { stix: 'SHA-512', misp: 'sha512' },
};
const hashAlgorithm = (v: string) => (/^[0-9a-f]+$/i.test(v) ? (HASH_ALGORITHM[v.length] ?? null) : null);

/**
 * How each exchange format carries an item. Where the format has its own kind
 * of object (an address, a country, a company, a person or organisation on a
 * list, a file hash, a wallet in MISP), the item goes as one. Where it has
 * none (a satellite, a launch, a ship in STIX), it goes as a note or an
 * annotation with its identifier and sources: nothing is made to look like a
 * kind of object it is not. An actor goes as a threat actor only when MISP's
 * galaxy describes it, so shares an ID; a leak-site group goes as a note.
 */
export function exportsFor(kind: string, exchange: ApiCaseItem['snapshot']['exchange'], value = ''): ApiCaseItem['exports'] {
  const both = { stix: 'object', misp: 'object' } as const;
  const notes = { stix: 'note', misp: 'note' } as const;
  if (['ip', 'cidr', 'domain', 'url', 'asn', 'cve', 'sparta', 'country'].includes(kind)) return both;
  if (kind === 'actor') return exchange.misp ? both : notes;
  if (kind === 'attack') return exchange.attack && ATTACK_STIX_TYPES.has(exchange.attack.type) ? both : notes;
  if (kind === 'hash') return hashAlgorithm(value) ? both : notes;
  if (kind === 'company') return exchange.company ? both : notes;
  if (kind === 'listing') return exchange.listing && (exchange.listing.subject === 'individual' || exchange.listing.subject === 'entity') ? both : notes;
  // STIX 2.1 has no object for a digital-currency address or a ship; MISP has one for each (a ship needs its MMSI).
  if (kind === 'wallet') return { stix: 'note', misp: 'object' };
  if (kind === 'vessel') return { stix: 'note', misp: exchange.vessel?.mmsi ? 'object' : 'note' };
  return notes;
}

/** The identifier a register outside Tesserae gives an item, as a STIX external reference: on a note, and in a CSV row. */
function registerRef(kind: string, value: string, ex: ApiCaseItem['snapshot']['exchange']): { source_name: string; external_id: string; url?: string; description?: string } | null {
  switch (kind) {
    case 'country':
      return { source_name: 'iso-3166-1', external_id: value, description: 'ISO 3166-1 country code' };
    case 'company':
      return { source_name: 'gleif', external_id: value, url: `https://search.gleif.org/#/record/${value}`, description: 'Legal Entity Identifier (ISO 17442)' };
    case 'cve':
      return { source_name: 'cve', external_id: value.toUpperCase() };
    case 'sparta':
      return { source_name: 'sparta', external_id: value };
    case 'sat':
      return value.startsWith('intl:')
        ? { source_name: 'cospar', external_id: value.slice(5), description: 'International designator' }
        : { source_name: 'satcat', external_id: value, description: 'Satellite catalogue number (US Space Force, as CelesTrak publishes it)' };
    case 'aircraft':
      return { source_name: 'icao-24-bit-address', external_id: value.toUpperCase(), description: 'ICAO 24-bit aircraft address' };
    case 'vessel':
      return ex.vessel?.imo
        ? { source_name: 'imo', external_id: ex.vessel.imo, description: 'IMO ship identification number' }
        : ex.vessel?.mmsi
          ? { source_name: 'mmsi', external_id: ex.vessel.mmsi, description: 'Maritime Mobile Service Identity' }
          : null;
    case 'listing':
      return ex.listing ? { source_name: ex.listing.listName, external_id: ex.listing.listId, ...(ex.listing.url ? { url: ex.listing.url } : {}) } : null;
    case 'launch':
      return { source_name: 'launch-library-2', external_id: value, description: 'The Space Devs launch ID' };
    case 'advisory':
      return { source_name: 'cisa', external_id: value, url: `https://www.cisa.gov/news-events/ics-advisories/${value.toLowerCase()}` };
    case 'spacewx':
      return { source_name: 'noaa-space-weather-scales', external_id: value, url: 'https://www.swpc.noaa.gov/noaa-scales-explanation' };
    case 'breach':
      return value.startsWith('hibp:') ? { source_name: 'haveibeenpwned', external_id: value.slice(5) } : null;
    case 'actor':
    case 'event':
      return value.startsWith('ransomlook:') ? { source_name: 'ransomlook', external_id: value.slice('ransomlook:'.length) } : null;
    case 'attack':
      return ex.attack ? { source_name: 'mitre-attack', external_id: ex.attack.attackId, ...(ex.attack.url ? { url: ex.attack.url } : {}) } : null;
    default:
      return null;
  }
}

/** How an item is identified, in words, for a note or an annotation. */
function identifierText(item: ApiCaseItem): string {
  const { kind, value } = subjectOf(item);
  const ex = item.snapshot.exchange;
  const ref = registerRef(kind, value, ex);
  const lines = [`${item.snapshot.kindLabel}: ${item.snapshot.label}`, `Tesserae ID: ${item.subjectId}`];
  if (ref) lines.push(`${ref.description ?? ref.source_name}: ${ref.external_id}`);
  if (ex.wallet) lines.push(`Address: ${ex.wallet.address}${ex.wallet.currencies.length ? ` (currency as the list gives it: ${ex.wallet.currencies.join(', ')})` : ''}`);
  if (ex.vessel?.names.length) lines.push(`Names the lists give it: ${ex.vessel.names.join('; ')}`);
  if (ex.listing?.imo.length) lines.push(`IMO number stated: ${ex.listing.imo.join(', ')}`);
  return lines.join('\n');
}

/** An item's kind and value; one with an ID Tesserae cannot read is left out of the export. */
const subjectOf = (item: ApiCaseItem) => parseEntityId(item.subjectId) ?? { kind: '', value: '' };

const fromSample = (item: ApiCaseItem) => item.snapshot.provenance.some((p) => p.mode === 'sample');

/** Where an item's facts came from, in plain words, for a note or a comment. */
export function provenanceText(item: ApiCaseItem): string {
  const lines = [`Pinned ${item.pinnedAt}.${item.snapshot.summary ? ` ${item.snapshot.summary}` : ''}`];
  for (const p of item.snapshot.provenance) {
    const how = p.mode === 'sample' ? 'a stored sample of real data' : p.mode === 'live' ? 'live collection' : 'no stored data';
    lines.push(
      `Source: ${p.sourceName}, from ${how}; data time ${p.dataTime ?? 'not stated'}; obtained ${p.obtainedAt ?? 'not stated'}${p.rawSha256 ? `; raw response SHA-256 ${p.rawSha256}` : ''}.`,
    );
  }
  if (!item.snapshot.provenance.length) lines.push('No source made a statement about it directly when it was pinned.');
  return lines.join('\n');
}

type StixObject = Record<string, unknown> & { type: string; id: string };

export interface StixExport {
  bundle: { type: 'bundle'; id: string; objects: StixObject[] };
}

export function stixBundle(c: ApiCase): StixExport | null {
  const objects = new Map<string, StixObject>();
  const add = (o: StixObject) => {
    if (!objects.has(o.id)) objects.set(o.id, o);
    return o.id;
  };
  /** The STIX object that stands for each pinned subject. */
  const primary = new Map<string, string>();
  /** The indicator made for a listed address, domain or URL. */
  const indicatorOf = new Map<string, string>();
  /** Items no STIX object stands for: each goes as a note on the case, made once the case's grouping exists. */
  const asNotes: ApiCaseItem[] = [];
  const pinnedItems = c.pinned;
  if (!pinnedItems.length) return null;

  for (const item of pinnedItems) {
    const { kind, value } = subjectOf(item);
    const pinned = ts(item.pinnedAt);
    const ex = item.snapshot.exchange;
    const own: string[] = [];
    if (item.exports.stix === 'note') {
      asNotes.push(item);
      continue;
    }
    if (kind === 'ip' || kind === 'cidr' || kind === 'domain' || kind === 'url') {
      // STIX 2.1 lets an address object hold a CIDR block; a pattern matches the block with ISSUBSET.
      const type = kind === 'ip' || kind === 'cidr' ? (value.includes(':') ? 'ipv6-addr' : 'ipv4-addr') : kind === 'domain' ? 'domain-name' : 'url';
      const sco = add({
        type,
        spec_version: '2.1',
        id: observableId(type, { value }),
        value,
      });
      own.push(sco);
      primary.set(item.subjectId, sco);
      if (item.snapshot.listed) {
        const ind = add({
          type: 'indicator',
          spec_version: '2.1',
          id: ours('indicator', `indicator|${item.subjectId}`),
          created: pinned,
          modified: pinned,
          name: value,
          description: item.snapshot.summary ?? undefined,
          indicator_types: ['malicious-activity'],
          pattern: `[${type}:value ${kind === 'cidr' ? 'ISSUBSET' : '='} ${literal(value)}]`,
          pattern_type: 'stix',
          valid_from: pinned,
        });
        own.push(ind);
        indicatorOf.set(item.subjectId, ind);
      }
      if (ex.network && type !== 'domain-name' && type !== 'url') {
        const as = add({
          type: 'autonomous-system',
          spec_version: '2.1',
          id: observableId('autonomous-system', { number: ex.network.asn }),
          number: ex.network.asn,
          ...(ex.network.name ? { name: ex.network.name } : {}),
        });
        own.push(
          as,
          add({
            type: 'relationship',
            spec_version: '2.1',
            id: ours('relationship', `belongs-to|${sco}|${as}`),
            created: pinned,
            modified: pinned,
            relationship_type: 'belongs-to',
            source_ref: sco,
            target_ref: as,
            description: 'Placed by public routing data (origin AS), as stored when pinned.',
          }),
        );
      }
    } else if (kind === 'asn' && ex.asn) {
      const as = add({
        type: 'autonomous-system',
        spec_version: '2.1',
        id: observableId('autonomous-system', { number: ex.asn.number }),
        number: ex.asn.number,
        ...(ex.asn.name ? { name: ex.asn.name } : {}),
      });
      own.push(as);
      primary.set(item.subjectId, as);
    } else if (kind === 'cve') {
      const cve = value.toUpperCase();
      const v = add({
        type: 'vulnerability',
        spec_version: '2.1',
        id: ours('vulnerability', `vulnerability|${cve}`),
        created: pinned,
        modified: pinned,
        name: cve,
        description: item.snapshot.label !== cve ? item.snapshot.label : undefined,
        external_references: [{ source_name: 'cve', external_id: cve }],
      });
      own.push(v);
      primary.set(item.subjectId, v);
    } else if (kind === 'attack' && ex.attack) {
      const a = ex.attack;
      const created = ts(a.created ?? a.modified ?? item.pinnedAt);
      const o = add({
        type: a.type,
        spec_version: '2.1',
        id: a.stixId,
        created_by_ref: MITRE_IDENTITY,
        created,
        modified: ts(a.modified ?? a.created ?? item.pinnedAt),
        name: a.name,
        description: a.description || undefined,
        ...(a.aliases.length && a.type !== 'attack-pattern' ? { aliases: a.aliases } : {}),
        ...(a.type === 'malware' ? { is_family: true } : {}),
        ...(a.revoked ? { revoked: true } : {}),
        external_references: [
          {
            source_name: 'mitre-attack',
            external_id: a.attackId,
            ...(a.url ? { url: a.url } : {}),
          },
        ],
      });
      own.push(o);
      primary.set(item.subjectId, o);
    } else if (kind === 'actor' && ex.misp) {
      const m = ex.misp;
      const o = add({
        type: 'threat-actor',
        spec_version: '2.1',
        id: `threat-actor--${m.uuid}`,
        created: pinned,
        modified: pinned,
        name: m.name,
        description: m.description || undefined,
        ...(m.synonyms.length ? { aliases: m.synonyms } : {}),
        external_references: [
          {
            source_name: 'misp-galaxy',
            description: 'MISP threat-actor galaxy cluster',
            external_id: m.uuid,
          },
        ],
      });
      own.push(o);
      primary.set(item.subjectId, o);
    } else if (kind === 'sparta' && ex.sparta) {
      const o = add({
        type: 'attack-pattern',
        spec_version: '2.1',
        id: ours('attack-pattern', `sparta|${ex.sparta.id}`),
        created: pinned,
        modified: pinned,
        name: ex.sparta.name,
        external_references: [{ source_name: 'sparta', external_id: ex.sparta.id }],
      });
      own.push(o);
      primary.set(item.subjectId, o);
    } else if (kind === 'country') {
      const o = add({
        type: 'location',
        spec_version: '2.1',
        id: ours('location', `country|${value}`),
        created: pinned,
        modified: pinned,
        name: item.snapshot.label,
        country: value,
      });
      own.push(o);
      primary.set(item.subjectId, o);
    } else if (kind === 'hash' && hashAlgorithm(value)) {
      const algo = hashAlgorithm(value)!.stix;
      const hashes = { [algo]: value.toLowerCase() };
      // STIX's deterministic ID for a file is made from its hashes.
      const o = add({ type: 'file', spec_version: '2.1', id: observableId('file', { hashes }), hashes });
      own.push(o);
      primary.set(item.subjectId, o);
    } else if (kind === 'company' && ex.company) {
      const co = ex.company;
      const o = add({
        type: 'identity',
        spec_version: '2.1',
        id: ours('identity', `lei|${co.lei}`),
        created: pinned,
        modified: pinned,
        name: co.nameLatin ? `${co.name} (${co.nameLatin})` : co.name,
        identity_class: 'organization',
        description: item.snapshot.summary ?? undefined,
        external_references: [registerRef('company', co.lei, ex)!],
      });
      own.push(o);
      primary.set(item.subjectId, o);
    } else if (kind === 'listing' && ex.listing) {
      const l = ex.listing;
      const o = add({
        type: 'identity',
        spec_version: '2.1',
        id: ours('identity', `listing|${l.list}|${l.listId}`),
        created: pinned,
        modified: pinned,
        name: l.name,
        identity_class: l.subject === 'individual' ? 'individual' : 'organization',
        description: item.snapshot.summary ?? undefined,
        external_references: [registerRef(kind, value, ex)!],
      });
      own.push(o);
      primary.set(item.subjectId, o);
    } else {
      asNotes.push(item);
      continue;
    }
    add({
      type: 'note',
      spec_version: '2.1',
      id: ours('note', `note|${c.id}|${item.subjectId}`),
      created: pinned,
      modified: pinned,
      abstract: `Pinned to the case “${c.title}”${fromSample(item) ? ', from stored sample data' : ''}`,
      content: `${provenanceText(item)}${item.note ? `\n\n${item.note}` : ''}`,
      object_refs: own,
    });
  }

  // Links between pinned items: ATT&CK's own relationships under their own IDs, and what Tesserae reads or maps, said as such.
  for (const item of pinnedItems) {
    const ex = item.snapshot.exchange;
    const from = primary.get(item.subjectId);
    if (!from) continue;
    const pinned = ts(item.pinnedAt);
    for (const rel of ex.relationships ?? []) {
      const to = primary.get(rel.target);
      if (to) {
        add({
          type: 'relationship',
          spec_version: '2.1',
          id: rel.stixId,
          created_by_ref: MITRE_IDENTITY,
          created: ts(rel.created ?? rel.modified ?? item.pinnedAt),
          modified: ts(rel.modified ?? rel.created ?? item.pinnedAt),
          relationship_type: rel.type,
          source_ref: from,
          target_ref: to,
          description: rel.description ?? undefined,
        });
      }
      // ATT&CK's text names a vulnerability: a link Tesserae reads from the text, made as "targets".
      for (const cve of extractCveMentions(rel.description ?? '')) {
        const v = primary.get(`cve:${cve}`);
        if (!v) continue;
        add({
          type: 'relationship',
          spec_version: '2.1',
          id: ours('relationship', `targets|${from}|${v}`),
          created: pinned,
          modified: pinned,
          relationship_type: 'targets',
          source_ref: from,
          target_ref: v,
          description: `Read by Tesserae from the text ATT&CK gives for a link: “${attackPlainText(rel.description ?? '')}”`,
        });
      }
    }
    const ind = indicatorOf.get(item.subjectId);
    for (const sw of ex.mappedSoftware ?? []) {
      const to = primary.get(sw);
      if (!ind || !to) continue;
      add({
        type: 'relationship',
        spec_version: '2.1',
        id: ours('relationship', `indicates|${ind}|${to}`),
        created: pinned,
        modified: pinned,
        relationship_type: 'indicates',
        source_ref: ind,
        target_ref: to,
        description:
          `${item.snapshot.summary ?? ''} The list names software in a free-text label; Tesserae maps the label to this ATT&CK identifier with its own table (see Methods).`.trim(),
      });
    }
  }

  const groupingId = ours('grouping', `case|${c.id}`);
  // An item no STIX object stands for: a note on the case, with its identifier, its register's own ID and its sources.
  for (const item of asNotes) {
    const { kind, value } = subjectOf(item);
    const pinned = ts(item.pinnedAt);
    const ref = registerRef(kind, value, item.snapshot.exchange);
    add({
      type: 'note',
      spec_version: '2.1',
      id: ours('note', `note|${c.id}|${item.subjectId}`),
      created: pinned,
      modified: pinned,
      abstract: `${item.snapshot.kindLabel}: ${item.snapshot.label}, pinned to the case “${c.title}”${fromSample(item) ? ', from stored sample data' : ''}`,
      content: `${identifierText(item)}\n\n${provenanceText(item)}${item.note ? `\n\n${item.note}` : ''}\n\nSTIX 2.1 has no object for this kind of thing, so it goes as a note on the case.`,
      ...(ref ? { external_references: [ref] } : {}),
      object_refs: [groupingId],
    });
  }

  const refs = [...objects.keys()];
  const grouping: StixObject = {
    type: 'grouping',
    spec_version: '2.1',
    id: groupingId,
    created: ts(c.createdAt),
    modified: ts(c.updatedAt),
    name: c.title,
    context: 'unspecified',
    object_refs: refs,
  };
  const all: StixObject[] = [grouping, ...objects.values()];
  if (c.notes.trim()) {
    all.push({
      type: 'note',
      spec_version: '2.1',
      id: ours('note', `case-notes|${c.id}`),
      created: ts(c.createdAt),
      modified: ts(c.updatedAt),
      abstract: `Notes on the case “${c.title}”`,
      content: c.notes,
      object_refs: [grouping.id],
    });
  }
  return {
    bundle: {
      type: 'bundle',
      id: ours('bundle', `bundle|${c.id}|${c.updatedAt}`),
      objects: all.map(clean),
    },
  };
}

/** Drop properties left undefined, so the JSON has no empty keys. */
function clean(o: StixObject): StixObject {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as StixObject;
}

/* ------------------------------------------------------------------ */
/* MISP                                                                */
/* ------------------------------------------------------------------ */

export interface MispExport {
  event: { Event: Record<string, unknown> };
}

const epoch = (t: string) => String(Math.floor(Date.parse(t) / 1000));

/**
 * The MISP object templates used, as MISP's object repository defines them
 * (github.com/MISP/misp-objects, CC0): name, template UUID and version.
 */
export const MISP_TEMPLATES = {
  geolocation: { uuid: 'cd6f2238-ba55-4888-82c4-104e6e1acf21', version: '9', metaCategory: 'misc', description: 'An object to describe a geographic location.' },
  'legal-entity': { uuid: '14f5688f-d89c-469f-9878-c48bf6c41c65', version: '2', metaCategory: 'misc', description: 'An object to describe a legal entity.' },
  organization: { uuid: 'f750e12b-127a-432c-b022-b3f9153c4e2a', version: '9', metaCategory: 'misc', description: 'An object which describes an organization.' },
  person: { uuid: 'a15b0477-e9d1-4b9c-9546-abe78a4f4248', version: '21', metaCategory: 'misc', description: 'An object which describes a person or an identity.' },
  'coin-address': { uuid: 'd0e6997e-78da-4815-a6a1-cfc1c1cb8a46', version: '7', metaCategory: 'financial', description: 'An address used in a cryptocurrency' },
  ais: { uuid: 'ef90551a-ff34-472c-9fba-c272c4435baa', version: '4', metaCategory: 'marine', description: 'Automatic Identification System (AIS) is an automatic tracking system used on ships and by vessel traffic services (VTS).' },
  annotation: { uuid: '5d8dc046-15a1-4ca3-a09f-ed4ede7c4487', version: '3', metaCategory: 'misc', description: 'An annotation object allowing analysts to add annotations, comments, executive summary to a MISP event, objects or attributes.' },
} as const;

/** The category MISP gives each attribute type by default (PyMISP's describeTypes). */
const MISP_CATEGORY: Record<string, string> = { text: 'Other', 'full-name': 'Person', btc: 'Financial fraud', xmr: 'Financial fraud', link: 'External analysis' };

/** OFAC's currency codes, as MISP's coin-address template names the currency. Only codes both write alike, or are stated to mean the same coin, are given. */
const COIN_SYMBOL: Record<string, string> = { XBT: 'BTC', BTC: 'BTC', ETH: 'ETH', TRX: 'TRX', USDT: 'USDT', LTC: 'LTC', BCH: 'BCH', BSV: 'BSV', XMR: 'XMR', ZEC: 'ZEC', DASH: 'DASH', XRP: 'XRP', ETC: 'ETC', BTG: 'BTG' };

export function mispEvent(c: ApiCase): MispExport | null {
  const attributes: Record<string, unknown>[] = [];
  const objects: Record<string, unknown>[] = [];
  const tags = new Map<string, { name: string }>();
  const tag = (name: string) => tags.set(name, { name });
  const items = c.pinned;
  if (!items.length) return null;

  for (const item of items) {
    const { kind, value } = subjectOf(item);
    const ex = item.snapshot.exchange;
    const comment = `${provenanceText(item)}${item.note ? `\n\n${item.note}` : ''}`;
    const timestamp = epoch(item.pinnedAt);
    const attr = (type: string, category: string, v: string, toIds: boolean) =>
      attributes.push({
        uuid: uuidv5(`misp|${c.id}|${item.subjectId}`, TESSERAE_NAMESPACE),
        type,
        category,
        value: v,
        to_ids: toIds,
        distribution: '5',
        timestamp,
        comment,
      });
    /** A MISP object from one of its templates; each attribute's type is the template's. */
    const object = (name: keyof typeof MISP_TEMPLATES, attrs: [relation: string, type: string, value: string][], objectComment = comment) => {
      const t = MISP_TEMPLATES[name];
      const uuid = uuidv5(`misp-object|${c.id}|${item.subjectId}`, TESSERAE_NAMESPACE);
      objects.push({
        uuid,
        name,
        'meta-category': t.metaCategory,
        description: t.description,
        template_uuid: t.uuid,
        template_version: t.version,
        distribution: '5',
        timestamp,
        comment: objectComment,
        Attribute: attrs.map(([relation, type, v]) => ({
          uuid: uuidv5(`misp-object|${c.id}|${item.subjectId}|${relation}|${v}`, TESSERAE_NAMESPACE),
          object_relation: relation,
          type,
          category: MISP_CATEGORY[type] ?? 'Other',
          value: v,
          to_ids: false,
          distribution: '5',
          timestamp,
        })),
      });
    };

    if (item.exports.misp === 'note') {
      // MISP has no object for this kind: an annotation with its identifier and sources.
      object(
        'annotation',
        [
          ['text', 'text', `${identifierText(item)}\n\n${comment}\n\nMISP has no object for this kind of thing, so it goes as an annotation.`],
          ['type', 'text', 'Annotation'],
          ['format', 'text', 'text'],
        ],
        `${item.snapshot.kindLabel}: ${item.snapshot.label}`,
      );
    } else if (kind === 'ip' || kind === 'cidr') attr('ip-dst', 'Network activity', value, item.snapshot.listed === true);
    else if (kind === 'domain') attr('domain', 'Network activity', value, item.snapshot.listed === true);
    else if (kind === 'url') attr('url', 'Network activity', value, item.snapshot.listed === true);
    else if (kind === 'asn' && ex.asn) attr('AS', 'Network activity', `AS${ex.asn.number}`, false);
    else if (kind === 'cve') attr('vulnerability', 'External analysis', value.toUpperCase(), false);
    // No stored list names file hashes, so a hash is never marked for detection.
    else if (kind === 'hash' && hashAlgorithm(value)) attr(hashAlgorithm(value)!.misp, 'Payload delivery', value.toLowerCase(), false);
    // Galaxy tags use MISP's own cluster values: "Name - ID" for ATT&CK, the name for the others.
    else if (kind === 'attack' && ex.attack && MISP_ATTACK_GALAXY[ex.attack.type])
      tag(`misp-galaxy:${MISP_ATTACK_GALAXY[ex.attack.type]}="${ex.attack.name} - ${ex.attack.attackId}"`);
    else if (kind === 'actor' && ex.misp) tag(`misp-galaxy:threat-actor="${ex.misp.name}"`);
    else if (kind === 'sparta' && ex.sparta) tag(`misp-galaxy:sparta-techniques="${ex.sparta.name}"`);
    else if (kind === 'country')
      object('geolocation', [
        ['countrycode', 'text', value],
        ['country', 'text', item.snapshot.label],
      ]);
    else if (kind === 'company' && ex.company)
      object('legal-entity', [
        ['name', 'text', ex.company.name],
        ...(ex.company.nameLatin ? [['commercial-name', 'text', ex.company.nameLatin] as [string, string, string]] : []),
        ['text', 'text', [`Legal Entity Identifier (ISO 17442): ${ex.company.lei}`, ex.company.jurisdiction && `Registered under the law of: ${ex.company.jurisdiction}`, ex.company.status && `Status in GLEIF's register: ${ex.company.status}`].filter(Boolean).join('\n')],
      ]);
    else if (kind === 'listing' && ex.listing) {
      const l = ex.listing;
      const listed = `Named on the ${l.listName}, entry ${l.listId}. ${item.snapshot.summary ?? ''}`.trim();
      if (l.subject === 'individual')
        object('person', [
          ['full-name', 'full-name', l.name],
          ...l.aliases.map((a) => ['alias', 'text', a] as [string, string, string]),
          ['text', 'text', listed],
        ]);
      else
        object('organization', [
          ['name', 'text', l.name],
          ...l.aliases.map((a) => ['alias', 'text', a] as [string, string, string]),
          ['description', 'text', listed],
        ]);
    } else if (kind === 'wallet' && ex.wallet) {
      const codes = ex.wallet.currencies;
      const symbol = codes.length === 1 ? COIN_SYMBOL[codes[0]!.toUpperCase()] : undefined;
      const field: [string, string] = symbol === 'BTC' ? ['address', 'btc'] : symbol === 'XMR' ? ['address-xmr', 'xmr'] : ['address-crypto', 'text'];
      object('coin-address', [
        [field[0], field[1], ex.wallet.address],
        ...(symbol ? [['symbol', 'text', symbol] as [string, string, string]] : []),
        ['text', 'text', codes.length ? `The list gives the currency as ${codes.join(', ')}.` : 'No currency is given.'],
      ]);
    } else if (kind === 'vessel' && ex.vessel?.mmsi)
      object('ais', [
        ['MMSI', 'text', ex.vessel.mmsi],
        ...(ex.vessel.imo ? [['IMO-number', 'text', ex.vessel.imo] as [string, string, string]] : []),
        ...(ex.vessel.names[0] ? [['name', 'text', ex.vessel.names[0]] as [string, string, string]] : []),
      ]);
  }
  if (items.some(fromSample)) tag('tesserae:data="stored-sample"');

  return {
    event: {
      Event: {
        uuid: c.id,
        info: c.title,
        date: c.createdAt.slice(0, 10),
        timestamp: epoch(c.updatedAt),
        published: false,
        // Ongoing analysis, your organisation only, and no threat level: Tesserae does not grade one.
        analysis: '1',
        distribution: '0',
        threat_level_id: '4',
        Attribute: attributes,
        Object: objects,
        Tag: [...tags.values()],
        ...(c.notes.trim()
          ? {
              EventReport: [
                {
                  uuid: uuidv5(`misp-report|${c.id}`, TESSERAE_NAMESPACE),
                  name: 'Case notes',
                  content: c.notes,
                  distribution: '5',
                },
              ],
            }
          : {}),
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

function csvCell(v: string | null | undefined): string {
  if (v === null || v === undefined) return '';
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** One row per pinned item, as frozen when pinned, with each source's mode, data time, fetch time and raw hash beside it. */
export function caseCsv(c: ApiCase): string {
  const cols = ['kind', 'id', 'label', 'register_id', 'summary', 'note', 'pinned_at', 'sources', 'modes', 'data_times', 'obtained_at', 'raw_sha256', 'stix', 'misp'] as const;
  const rows = c.pinned.map((item) => {
    const { kind, value } = subjectOf(item);
    const ref = registerRef(kind, value, item.snapshot.exchange);
    const p = item.snapshot.provenance;
    const join = (f: (x: (typeof p)[number]) => string | null) => p.map((x) => f(x) ?? '').join('; ');
    const row: Record<(typeof cols)[number], string> = {
      kind: item.snapshot.kindLabel,
      id: item.subjectId,
      label: item.snapshot.label,
      register_id: ref ? `${ref.source_name} ${ref.external_id}` : '',
      summary: item.snapshot.summary ?? '',
      note: item.note,
      pinned_at: item.pinnedAt,
      sources: join((x) => x.sourceName),
      modes: join((x) => (x.mode === 'sample' ? 'stored sample' : x.mode)),
      data_times: join((x) => x.dataTime),
      obtained_at: join((x) => x.obtainedAt),
      raw_sha256: join((x) => x.rawSha256),
      stix: item.exports.stix,
      misp: item.exports.misp,
    };
    return cols.map((k) => csvCell(row[k])).join(',');
  });
  return [cols.join(','), ...rows].join('\r\n') + '\r\n';
}
