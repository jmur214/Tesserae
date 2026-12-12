/**
 * MITRE ATT&CK, Enterprise domain: groups, software, techniques and
 * campaigns, and how they relate, from MITRE's own STIX 2.1 bundle.
 *
 * Identity is the ATT&CK ID (G0006, S0154, T1190, C0027), never the name.
 * Revoked objects stay, with the relationship that names their successor,
 * because the framework was restructured twice in 2025–26 and old IDs
 * still appear in reports. Detection analytics, data components and
 * mitigations are not kept: Tesserae does not use them yet.
 */
import { entityId, extractCveMentions, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { note } from '../framework/normalise';
import { json } from '../formats';
import type { EntityClaim, Rejected, Subset, SubsetContext } from '../framework/types';
import { C2_FAMILY_IDS } from './c2-families';

export const ATTACK_OBJECT_TYPES = ['attack-pattern', 'malware', 'tool', 'intrusion-set', 'campaign', 'x-mitre-tactic'] as const;
export type AttackObjectType = (typeof ATTACK_OBJECT_TYPES)[number];
export const ATTACK_RELATIONSHIPS = ['uses', 'subtechnique-of', 'revoked-by', 'attributed-to'] as const;
export type AttackRelationshipType = (typeof ATTACK_RELATIONSHIPS)[number];

export interface AttackRef {
  name: string;
  url: string | null;
}

export interface AttackObject {
  kind: 'object';
  stixId: string;
  type: AttackObjectType;
  /** T1190, S0154, G0006, C0027, TA0001. Null only for objects MITRE gives no ID. */
  attackId: string | null;
  name: string;
  aliases: string[];
  /** MITRE's text, with its Markdown links and "(Citation: …)" markers as written. */
  description: string;
  url: string | null;
  revoked: boolean;
  deprecated: boolean;
  created: string | null;
  modified: string | null;
  /** Tactic short names for a technique, for example "initial-access". */
  tactics: string[];
  /** A tactic's own short name. */
  shortName: string | null;
  platforms: string[];
  subtechnique: boolean;
  /** Campaigns: first and last seen, as MITRE states them. */
  firstSeen: string | null;
  lastSeen: string | null;
}

export interface AttackRelationship {
  kind: 'relationship';
  stixId: string;
  type: AttackRelationshipType;
  source: string;
  target: string;
  description: string | null;
  refs: AttackRef[];
  created: string | null;
  modified: string | null;
}

export interface AttackRelease {
  kind: 'release';
  name: string;
  version: string;
  modified: string | null;
}

/** The matrix: its tactics in ATT&CK's own order, by STIX ID. */
export interface AttackMatrix {
  kind: 'matrix';
  name: string;
  tactics: string[];
}

export type AttackRecord = AttackObject | AttackRelationship | AttackRelease | AttackMatrix;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const strings = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');

function attackRef(o: Obj): { id: string | null; url: string | null } {
  const r = arr(o.external_references).map(obj).find((x) => x.source_name === 'mitre-attack' || x.source_name === 'mitre-ics-attack');
  return { id: s(r?.external_id), url: s(r?.url) };
}

function toObject(o: Obj): AttackObject | null {
  const type = o.type as AttackObjectType;
  const stixId = s(o.id);
  const name = s(o.name);
  if (!stixId || !name) return null;
  const ref = attackRef(o);
  const aliases = [...strings(o.aliases), ...strings(o.x_mitre_aliases)].filter((a) => a !== name);
  return {
    kind: 'object',
    stixId,
    type,
    attackId: ref.id,
    name,
    aliases: [...new Set(aliases)],
    description: s(o.description) ?? '',
    url: ref.url,
    revoked: o.revoked === true,
    deprecated: o.x_mitre_deprecated === true,
    created: s(o.created),
    modified: s(o.modified),
    tactics: arr(o.kill_chain_phases)
      .map(obj)
      .filter((k) => k.kill_chain_name === 'mitre-attack')
      .map((k) => String(k.phase_name)),
    shortName: s(o.x_mitre_shortname),
    platforms: strings(o.x_mitre_platforms),
    subtechnique: o.x_mitre_is_subtechnique === true,
    firstSeen: s(o.first_seen),
    lastSeen: s(o.last_seen),
  };
}

function toRelationship(o: Obj): AttackRelationship | null {
  const stixId = s(o.id);
  const source = s(o.source_ref);
  const target = s(o.target_ref);
  if (!stixId || !source || !target) return null;
  return {
    kind: 'relationship',
    stixId,
    type: o.relationship_type as AttackRelationshipType,
    source,
    target,
    description: s(o.description),
    refs: arr(o.external_references)
      .map(obj)
      .map((r) => ({ name: String(r.source_name ?? ''), url: s(r.url) }))
      .filter((r) => r.name),
    created: s(o.created),
    modified: s(o.modified),
  };
}

/** Parse a whole bundle (or the bundled subset) into the records Tesserae keeps. */
export function parseAttackBundle(body: Uint8Array): { records: AttackRecord[]; rejected: Rejected[]; release: AttackRelease | null } {
  const bundle = json<Obj>(body);
  const objects = arr(bundle.objects).map(obj);
  const records: AttackRecord[] = [];
  const rejected: Rejected[] = [];
  let release: AttackRelease | null = null;
  objects.forEach((o, index) => {
    if (o.type === 'x-mitre-collection') {
      const version = s(o.x_mitre_version);
      if (version) release = { kind: 'release', name: s(o.name) ?? 'ATT&CK', version, modified: s(o.modified) };
      return;
    }
    if (o.type === 'x-mitre-matrix') {
      const name = s(o.name);
      if (name) records.push({ kind: 'matrix', name, tactics: strings(o.tactic_refs) });
      return;
    }
    if ((ATTACK_OBJECT_TYPES as readonly unknown[]).includes(o.type)) {
      const r = toObject(o);
      if (r) records.push(r);
      else rejected.push({ index, reason: `${String(o.type)} without an ID or name` });
    } else if (o.type === 'relationship' && (ATTACK_RELATIONSHIPS as readonly unknown[]).includes(o.relationship_type)) {
      // A relationship ATT&CK has withdrawn is no longer its statement.
      if (o.revoked === true || o.x_mitre_deprecated === true) return;
      const r = toRelationship(o);
      if (r) records.push(r);
      else rejected.push({ index, reason: 'relationship without its ends' });
    }
  });
  if (release) records.push(release);
  return { records, rejected, release };
}

/**
 * The bundled sample keeps every group, campaign, piece of software,
 * technique and tactic whole, every relationship from a group or campaign,
 * the structural relationships, and the techniques of the software the
 * bundled infrastructure feeds point to. The collection object is kept,
 * with its contents list cut to what was kept, so the release version
 * stays readable.
 */
export function attackSubset(body: Uint8Array, _ctx: SubsetContext): Subset | null {
  const bundle = json<Obj>(body);
  const objects = arr(bundle.objects).map(obj);
  const byId = new Map(objects.map((o) => [String(o.id), o]));
  const keepTypes = new Set<unknown>([...ATTACK_OBJECT_TYPES, 'identity', 'marking-definition', 'x-mitre-matrix']);
  const keptSoftware = new Set(
    objects.filter((o) => (o.type === 'malware' || o.type === 'tool') && C2_FAMILY_IDS.has(attackRef(o).id ?? '')).map((o) => String(o.id)),
  );
  const kept = objects.filter((o) => {
    if (keepTypes.has(o.type)) return true;
    if (o.type !== 'relationship') return false;
    const t = o.relationship_type;
    if (t === 'subtechnique-of' || t === 'revoked-by' || t === 'attributed-to') return true;
    if (t !== 'uses') return false;
    const from = byId.get(String(o.source_ref))?.type;
    return from === 'intrusion-set' || from === 'campaign' || keptSoftware.has(String(o.source_ref));
  });
  const keptIds = new Set(kept.map((o) => String(o.id)));
  const collection = objects.find((o) => o.type === 'x-mitre-collection');
  const out = collection
    ? [
        { ...collection, x_mitre_contents: arr(collection.x_mitre_contents).filter((c) => keptIds.has(String(obj(c).object_ref))) },
        ...kept,
      ]
    : kept;
  const version = s(collection?.x_mitre_version) ?? 'unknown';
  return {
    body: new TextEncoder().encode(JSON.stringify({ ...bundle, objects: out })),
    kept:
      `${out.length} of ${objects.length} objects of ATT&CK ${version}, each unchanged: every group, campaign, piece of software, technique and tactic; ` +
      'every relationship from a group or campaign; sub-technique, revocation and attribution links; and the techniques of Cobalt Strike, ' +
      'which the bundled infrastructure feeds name. Left out: detection analytics, data components, mitigations, and the techniques of other software. ' +
      'The collection object’s contents list is cut to the objects kept.',
    original: `${objects.length} objects, ${body.byteLength} bytes`,
  };
}

/** Markdown links to their text, citation markers removed: MITRE's prose for display. */
export function attackPlainText(description: string): string {
  return description
    .replace(/\[([^\]]+)\]\((?:https?:\/\/[^)\s]+)\)/g, '$1')
    .replace(/\s*\(Citation: [^)]+\)/g, '')
    .replace(/<\/?code>/g, '')
    .trim();
}

/** The citation names in a description, in order, once each. */
export function attackCitations(description: string): string[] {
  return [...new Set([...description.matchAll(/\(Citation: ([^)]+)\)/g)].map((m) => m[1]!.trim()))];
}

const TYPE_WORD: Record<AttackObjectType, string> = {
  'intrusion-set': 'group',
  campaign: 'campaign',
  malware: 'malware',
  tool: 'tool',
  'attack-pattern': 'technique',
  'x-mitre-tactic': 'tactic',
};

export const mitreAttack = defineSource<AttackRecord>({
  manifest: {
    id: 'mitre-attack',
    name: 'MITRE ATT&CK (Enterprise)',
    provider: 'The MITRE Corporation',
    homepage: 'https://attack.mitre.org/',
    description:
      'Groups, software, techniques and campaigns, and which uses which, as MITRE documents them from published reporting. Each link cites its report.',
    domains: ['cyber'],
    evidenceKind: 'published',
    milestone: 'M4',
    status: 'changed',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 180 * 86_400, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 400 * 86_400 },
    licence: {
      name: 'ATT&CK Terms of Use',
      url: 'https://attack.mitre.org/resources/legal-and-branding/terms-of-use/',
      attribution: '© 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'By object type, then as MITRE generated them.', pagination: 'None: one bundle per domain and release.' },
    traps: [
      'Version 18 removed per-technique detection text and data sources; version 19 split Defense Evasion in two, so there are 15 tactics.',
      'Revoked objects remain in the bundle. A "revoked-by" relationship names the successor; follow it rather than dropping the old ID.',
      'Deprecated objects have no successor. They are shown as deprecated, not removed.',
      'Groups carry no country. Attribution, where it exists, is in the description text and its citations.',
      'The unversioned file name always holds the latest release: read the version from the collection object, not the URL.',
      'Descriptions are Markdown with "(Citation: …)" markers that point into each object’s external references.',
      'Relationships can themselves be revoked or deprecated. Those are no longer ATT&CK’s statement and are skipped.',
    ],
  },
  endpoints: [
    {
      name: 'enterprise',
      description: 'The latest Enterprise ATT&CK release as one STIX 2.1 bundle.',
      url: 'https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack.json',
      format: 'json',
      sample: 'enterprise-attack.json',
      minRecords: 5_000,
      bundleSubset: attackSubset,
    },
  ],
  parse(_endpoint, body) {
    const { records, rejected, release } = parseAttackBundle(body);
    const newest = latest(records.map((r) => ('modified' in r ? r.modified : null)).filter((t): t is string => !!t));
    // The release's own date; the newest object only if the release is not stated.
    return { records, rejected, dataTime: (release as AttackRelease | null)?.modified ?? newest, newest };
  },
  normalise(_endpoint, records) {
    const objects = records.filter((r): r is AttackObject => r.kind === 'object');
    const rels = records.filter((r): r is AttackRelationship => r.kind === 'relationship');
    const byStix = new Map(objects.map((o) => [o.stixId, o]));
    const successor = new Map(rels.filter((r) => r.type === 'revoked-by').map((r) => [r.source, r.target]));
    const entities: EntityClaim[] = [];
    for (const o of objects) {
      if (!o.attackId) continue;
      const next = successor.get(o.stixId);
      const nextId = next ? (byStix.get(next)?.attackId ?? null) : null;
      entities.push({
        id: entityId('attack', o.attackId),
        kind: 'attack',
        label: o.name,
        labelRank: 3,
        searchTerms: o.aliases,
        dataTime: o.modified,
        body: {
          type: TYPE_WORD[o.type],
          description: attackPlainText(o.description),
          aliases: o.aliases,
          url: o.url,
          revoked: o.revoked,
          revokedBy: nextId,
          deprecated: o.deprecated,
          tactics: o.tactics,
          platforms: o.platforms,
          subtechnique: o.subtechnique,
          firstSeen: o.firstSeen,
          lastSeen: o.lastSeen,
          created: o.created,
          modified: o.modified,
        },
      });
    }
    // A vulnerability named in a relationship's cited text: "exploited CVE-… (Citation: …)".
    const links: { from: string; relation: string; to: string }[] = [];
    for (const r of rels) {
      if (r.type !== 'uses' || !r.description) continue;
      const from = byStix.get(r.source)?.attackId;
      if (!from) continue;
      for (const cve of extractCveMentions(r.description)) links.push({ from: entityId('attack', from), relation: 'exploited', to: entityId('cve', cve) });
    }
    return { entities, events: [], links };
  },
  compare(subject, before, after) {
    if (!before) return [];
    const out = [];
    if (after.revoked === true && before.revoked !== true) {
      const by = typeof after.revokedBy === 'string' ? `, replaced by ${after.revokedBy}` : '';
      out.push(note('revoked', `ATT&CK revoked ${subject.id.slice('attack:'.length)}${by}.`, 'routine', false, true));
    }
    if (after.deprecated === true && before.deprecated !== true) {
      out.push(note('deprecated', `ATT&CK deprecated ${subject.id.slice('attack:'.length)}.`, 'routine', false, true));
    }
    return out;
  },
});
