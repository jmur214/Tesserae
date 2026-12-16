/**
 * A case out to other tools: a STIX 2.1 bundle and a MISP event. Both are
 * built only from what was frozen when each item was pinned, so an export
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
const observableId = (type: string, props: Record<string, string | number>) => `${type}--${uuidv5(JSON.stringify(props), STIX_SCO_NAMESPACE)}`;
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

/** Which exchange formats can carry an item. Only cyber objects in this version. */
export function exportsFor(kind: string, exchange: ApiCaseItem['snapshot']['exchange']): ApiCaseItem['exports'] {
  if (['ip', 'cidr', 'domain', 'url', 'asn', 'cve', 'sparta'].includes(kind)) return { stix: true, misp: true };
  // Only an actor MISP's galaxy describes has an ID the exchange formats share. A leak-site group is left out, not invented.
  if (kind === 'actor' && exchange.misp) return { stix: true, misp: true };
  if (kind === 'attack' && exchange.attack && ATTACK_STIX_TYPES.has(exchange.attack.type)) return { stix: true, misp: true };
  return { stix: false, misp: false };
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
  skipped: string[];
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
  const skipped: string[] = [];
  const pinnedItems = c.pinned.filter((i) => {
    if (!i.exports.stix) skipped.push(i.subjectId);
    return i.exports.stix;
  });
  if (!pinnedItems.length) return null;

  for (const item of pinnedItems) {
    const { kind, value } = subjectOf(item);
    const pinned = ts(item.pinnedAt);
    const ex = item.snapshot.exchange;
    const own: string[] = [];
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
    } else {
      skipped.push(item.subjectId);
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

  const refs = [...objects.keys()];
  const grouping: StixObject = {
    type: 'grouping',
    spec_version: '2.1',
    id: ours('grouping', `case|${c.id}`),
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
    skipped,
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
  skipped: string[];
}

const epoch = (t: string) => String(Math.floor(Date.parse(t) / 1000));

export function mispEvent(c: ApiCase): MispExport | null {
  const attributes: Record<string, unknown>[] = [];
  const tags = new Map<string, { name: string }>();
  const skipped: string[] = [];
  const tag = (name: string) => tags.set(name, { name });
  const items = c.pinned.filter((i) => {
    if (!i.exports.misp) skipped.push(i.subjectId);
    return i.exports.misp;
  });
  if (!items.length) return null;

  for (const item of items) {
    const { kind, value } = subjectOf(item);
    const ex = item.snapshot.exchange;
    const attr = (type: string, category: string, v: string, toIds: boolean) =>
      attributes.push({
        uuid: uuidv5(`misp|${c.id}|${item.subjectId}`, TESSERAE_NAMESPACE),
        type,
        category,
        value: v,
        to_ids: toIds,
        distribution: '5',
        timestamp: epoch(item.pinnedAt),
        comment: `${provenanceText(item)}${item.note ? `\n\n${item.note}` : ''}`,
      });
    if (kind === 'ip' || kind === 'cidr') attr('ip-dst', 'Network activity', value, item.snapshot.listed === true);
    else if (kind === 'domain') attr('domain', 'Network activity', value, item.snapshot.listed === true);
    else if (kind === 'url') attr('url', 'Network activity', value, item.snapshot.listed === true);
    else if (kind === 'asn' && ex.asn) attr('AS', 'Network activity', `AS${ex.asn.number}`, false);
    else if (kind === 'cve') attr('vulnerability', 'External analysis', value.toUpperCase(), false);
    // Galaxy tags use MISP's own cluster values: "Name - ID" for ATT&CK, the name for the others.
    else if (kind === 'attack' && ex.attack && MISP_ATTACK_GALAXY[ex.attack.type])
      tag(`misp-galaxy:${MISP_ATTACK_GALAXY[ex.attack.type]}="${ex.attack.name} - ${ex.attack.attackId}"`);
    else if (kind === 'actor' && ex.misp) tag(`misp-galaxy:threat-actor="${ex.misp.name}"`);
    else if (kind === 'sparta' && ex.sparta) tag(`misp-galaxy:sparta-techniques="${ex.sparta.name}"`);
    else skipped.push(item.subjectId);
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
    skipped,
  };
}
