/**
 * MISP galaxy: community-kept clusters of threat actors, and the mirror of
 * Aerospace's SPARTA framework of attacks on spacecraft.
 *
 * A MISP actor is its own entity, keyed by its UUID. It is never merged
 * with an ATT&CK group, not even where MISP relates the two: those links
 * are many-to-many (MISP relates ATT&CK's G0059 to seven of its entries)
 * and sometimes disagree with MISP's own name list. Each link is shown as
 * MISP's statement.
 */
import { entityId } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { json } from '../formats';
import type { EntityClaim, Rejected } from '../framework/types';

export interface MispRelated {
  uuid: string;
  type: string;
}

export interface MispActor {
  cluster: 'threat-actor';
  uuid: string;
  name: string;
  description: string;
  /** ISO 3166-1 alpha-2, as MISP gives it. The country the actor is said to operate from. */
  country: string | null;
  /** CFR's suspected state sponsor, as written ("China", "Iran (Islamic Republic of)"). */
  sponsor: string | null;
  /** MISP's attribution confidence, 0–100, where stated. */
  confidence: number | null;
  incident: string | null;
  victims: string[];
  sectors: string[];
  synonyms: string[];
  refs: string[];
  related: MispRelated[];
  /** ATT&CK group IDs MISP lists among this actor's names ("G0006"). */
  attackNames: string[];
}

export interface SpartaItem {
  cluster: 'sparta';
  uuid: string;
  /** DE-0001, DE-0002.01; SV-AC-1 for SPARTA's threat list. */
  id: string;
  name: string;
  description: string;
  tactics: string[];
  /** A technique, a sub-technique, or an entry from SPARTA's threat list. */
  kind: 'technique' | 'sub-technique' | 'threat';
  parent: string | null;
  refs: string[];
}

export type MispRecord = MispActor | SpartaItem;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : arr(v).filter((x): x is string => typeof x === 'string'));

function toActor(v: Obj): MispActor | null {
  const uuid = s(v.uuid);
  const name = s(v.value);
  if (!uuid || !name) return null;
  const m = obj(v.meta);
  const country = s(m.country);
  const conf = Number(s(m['attribution-confidence']));
  return {
    cluster: 'threat-actor',
    uuid,
    name,
    description: s(v.description) ?? '',
    country: country && /^[A-Z]{2}$/.test(country) ? country : null,
    sponsor: s(m['cfr-suspected-state-sponsor']),
    confidence: Number.isFinite(conf) ? conf : null,
    incident: s(m['cfr-type-of-incident']),
    victims: strings(m['cfr-suspected-victims']),
    sectors: [...new Set([...strings(m['cfr-target-category']), ...strings(m['targeted-sector'])])],
    synonyms: strings(m.synonyms),
    refs: strings(m.refs),
    related: arr(v.related)
      .map(obj)
      .map((r) => ({ uuid: String(r['dest-uuid'] ?? ''), type: String(r.type ?? '') }))
      .filter((r) => r.uuid),
    attackNames: [
      ...new Set(
        strings(m['name-attribution'])
          .map((n) => /^(G\d{4})(?::|$)/.exec(n)?.[1])
          .filter((g): g is string => !!g),
      ),
    ],
  };
}

function toSparta(v: Obj): SpartaItem | null {
  const uuid = s(v.uuid);
  const name = s(v.value);
  const m = obj(v.meta);
  const id = s(m.external_id);
  if (!uuid || !name || !id) return null;
  const tactics = strings(m.kill_chain).map((k) => k.replace(/^sparta:/, ''));
  const threat = !tactics.length && /^SV-/.test(id);
  const dot = id.indexOf('.');
  return {
    cluster: 'sparta',
    uuid,
    id,
    name,
    description: s(v.description) ?? '',
    tactics,
    kind: threat ? 'threat' : dot > 0 ? 'sub-technique' : 'technique',
    parent: dot > 0 ? id.slice(0, dot) : null,
    refs: strings(m.refs),
  };
}

const RAW = 'https://raw.githubusercontent.com/MISP/misp-galaxy/main/clusters/';

export const mispGalaxy = defineSource<MispRecord>({
  manifest: {
    id: 'misp-galaxy',
    name: 'MISP galaxy',
    provider: 'MISP Project and contributors',
    homepage: 'https://github.com/MISP/misp-galaxy',
    description:
      'Community-kept threat-actor profiles (country, suspected sponsor, victims, other names) and the mirror of SPARTA, Aerospace’s framework of attacks on spacecraft and ground systems.',
    domains: ['cyber', 'space'],
    evidenceKind: 'published',
    milestone: 'M4',
    status: 'live',
    hosts: ['raw.githubusercontent.com'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 7 * 86_400, fetchEverySeconds: 7 * 86_400, staleAfterSeconds: 180 * 86_400 },
    licence: {
      name: 'CC0 1.0 (or BSD 2-Clause)',
      url: 'https://github.com/MISP/misp-galaxy/blob/main/LICENSE.md',
      attribution:
        'MISP galaxy, dual-licensed CC0 1.0 or BSD 2-Clause. SPARTA content © The Aerospace Corporation, from sparta.aerospace.org, as mirrored by MISP.',
      redistribution: 'bundled',
    },
    storageClass: 'reference',
    defaults: { order: 'Cluster values in the file’s own order.', pagination: 'None: one file per cluster.' },
    traps: [
      'Cluster files carry a version number but no date. Only the time Tesserae obtained them is known.',
      'Under half of the 1,132 actors have a country. "Country" is where the actor is said to operate from; the suspected state sponsor is a separate field, as CFR words it.',
      'Links to ATT&CK groups are many-to-many: one ATT&CK group is related to up to seven MISP actors, and MISP’s name list sometimes names a different group. Never merge on them.',
      'The SPARTA mirror does not say which SPARTA release it holds. Its SV- entries come from SPARTA’s threat list, not its techniques, and have no tactic.',
    ],
  },
  endpoints: [
    {
      name: 'threat-actor',
      description: 'Threat-actor profiles: other names, country, suspected sponsor, victims and sectors, with references.',
      url: `${RAW}threat-actor.json`,
      format: 'json',
      sample: 'threat-actor.json',
      undated: 'The cluster states a version number, not a date.',
      minRecords: 500,
    },
    {
      name: 'sparta-techniques',
      description: 'SPARTA techniques, sub-techniques and threats against spacecraft and their ground systems.',
      url: `${RAW}sparta-techniques.json`,
      format: 'json',
      sample: 'sparta-techniques.json',
      undated: 'The cluster states a version number, not a date.',
      minRecords: 100,
    },
  ],
  parse(endpoint, body) {
    const values = arr(json<Obj>(body).values).map(obj);
    const records: MispRecord[] = [];
    const rejected: Rejected[] = [];
    values.forEach((v, index) => {
      const r = endpoint === 'threat-actor' ? toActor(v) : toSparta(v);
      if (r) records.push(r);
      else rejected.push({ index, reason: 'value without a UUID, name or ID' });
    });
    return { records, rejected, dataTime: null, newest: null };
  },
  normalise(endpoint, records) {
    const entities: EntityClaim[] = [];
    const links: { from: string; relation: string; to: string }[] = [];
    if (endpoint === 'threat-actor') {
      for (const a of records as MispActor[]) {
        const id = entityId('actor', `misp:${a.uuid}`);
        entities.push({
          id,
          kind: 'actor',
          label: a.name,
          labelRank: 2,
          searchTerms: a.synonyms,
          dataTime: null,
          body: {
            description: a.description,
            country: a.country,
            sponsor: a.sponsor,
            confidence: a.confidence,
            incident: a.incident,
            victims: a.victims,
            sectors: a.sectors,
            synonyms: a.synonyms,
            refs: a.refs,
            attackNames: a.attackNames,
          },
        });
        if (a.country) links.push({ from: id, relation: 'operates-from', to: entityId('country', a.country) });
      }
    } else {
      for (const t of records as SpartaItem[]) {
        entities.push({
          id: entityId('sparta', t.id),
          kind: 'sparta',
          label: t.name,
          labelRank: 3,
          dataTime: null,
          body: { description: t.description, tactics: t.tactics, kind: t.kind, parent: t.parent, refs: t.refs },
        });
      }
    }
    return { entities, events: [], links };
  },
});
