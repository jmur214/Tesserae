/**
 * RansomLook: posts on ransomware and extortion groups' leak sites, as the
 * project's crawlers recorded them. Each post is a claim, in the group's own
 * words, that it attacked or holds data from the victim it names. A claim is
 * not a confirmed attack.
 *
 * A group is its own entity, keyed by RansomLook's name for it
 * (`actor:ransomlook:qilin`), and never merged with an ATT&CK or MISP entry
 * that shares a name. Each post is an event keyed by the UUID RansomLook
 * gives it. Only the group, the victim as named and the time are kept for
 * display: the posts' own descriptions, magnet links, screenshots and leak
 * site paths are never shown or followed.
 */
import { defang, entityId } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { eventId, note } from '../framework/normalise';
import { collect, json, zonedToIso } from '../formats';
import type { EntityClaim, EventRecord } from '../framework/types';

/** RansomLook's times carry no zone. They are Luxembourg local time (see traps). */
const RANSOMLOOK_ZONE = 'Europe/Luxembourg';

export interface ClaimRecord {
  /** RansomLook's UUID for the post. */
  uuid: string;
  /** RansomLook's name for the group: "qilin", "the gentlemen". */
  group: string;
  /** The victim as the post names it: a company name or a domain. */
  victim: string;
  /** When RansomLook first saw the post, in UTC. Not when the attack happened. */
  discovered: string;
}

interface RawPost {
  post_title?: unknown;
  discovered?: unknown;
  group_name?: unknown;
  misp_uuid?: unknown;
  private?: unknown;
}

const DOMAIN_LIKE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i;

/** The victim's domain, where the post names the victim by one. */
export function victimDomain(victim: string): string | null {
  const v = victim.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  return DOMAIN_LIKE.test(v) && !v.includes('*') ? v : null;
}

export function groupId(group: string): string {
  return entityId('actor', `ransomlook:${group.trim().toLowerCase()}`);
}

export const ransomlook = defineSource<ClaimRecord>({
  manifest: {
    id: 'ransomlook',
    name: 'RansomLook',
    provider: 'RansomLook project',
    homepage: 'https://www.ransomlook.io/',
    description:
      'Claims posted on ransomware and extortion groups’ leak sites in the past 7 days: which group names which victim, and when the post was first seen. Claims are the groups’ own word, not confirmed attacks.',
    domains: ['cyber'],
    evidenceKind: 'published',
    milestone: 'M4',
    status: 'live',
    hosts: ['www.ransomlook.io'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 2 * 86_400 },
    licence: {
      name: 'CC BY 4.0',
      url: 'https://www.ransomlook.io/about',
      attribution: 'Ransomware claims: RansomLook (ransomlook.io), CC BY 4.0.',
      redistribution: 'bundled',
      note: 'RansomLook records what groups claim; it does not verify the claims, and neither does Tesserae.',
    },
    storageClass: 'event',
    defaults: { order: 'Newest first.', pagination: 'None: one response per window of days.' },
    traps: [
      'Times carry no time zone and are Luxembourg local time: at capture the newest post read 17:15:16 while the server’s Date header said 16:37:19 GMT. They are converted to UTC.',
      '“Discovered” is when RansomLook first saw the post, not when the attack happened. Groups often post weeks later, and repost old victims.',
      'A post is a claim by a criminal group. Some groups invent or recycle victims to look bigger.',
      'The bare domain ransomlook.io only redirects to www.ransomlook.io.',
      'Posts can carry descriptions, magnet links to stolen data and screenshots. Tesserae never shows or follows them.',
    ],
  },
  endpoints: [
    {
      name: 'recent',
      description: 'Posts first seen in the past 7 days, with the group, the victim as named and the time.',
      url: 'https://www.ransomlook.io/api/last/7',
      format: 'json',
      sample: 'last-7-days.json',
      minRecords: 50,
      newestWithinSeconds: 2 * 86_400,
    },
  ],
  parse(_endpoint, body) {
    const raw = json<RawPost[]>(body);
    const { records, rejected } = collect(Array.isArray(raw) ? raw : [], (p): ClaimRecord | null => {
      const uuid = typeof p.misp_uuid === 'string' ? p.misp_uuid.trim().toLowerCase() : '';
      const group = typeof p.group_name === 'string' ? p.group_name.trim() : '';
      const victim = typeof p.post_title === 'string' ? p.post_title.replace(/\s+/g, ' ').trim() : '';
      const discovered = typeof p.discovered === 'string' ? zonedToIso(p.discovered, RANSOMLOOK_ZONE) : null;
      if (!/^[0-9a-f-]{36}$/.test(uuid) || !group || !victim || !discovered || p.private === true) return null;
      return { uuid, group, victim, discovered };
    });
    let newest: string | null = null;
    for (const r of records) if (!newest || r.discovered > newest) newest = r.discovered;
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(_endpoint, records) {
    const entities = new Map<string, EntityClaim>();
    const events: EventRecord[] = [];
    const links: { from: string; relation: string; to: string }[] = [];
    for (const c of records) {
      const gid = groupId(c.group);
      const seen = entities.get(gid);
      if (!seen) {
        entities.set(gid, {
          id: gid,
          kind: 'actor',
          label: c.group,
          labelRank: 2,
          searchTerms: ['ransomware', 'leak site'],
          dataTime: c.discovered,
          body: { tracker: 'ransomlook', name: c.group },
        });
      } else if (c.discovered > (seen.dataTime ?? '')) seen.dataTime = c.discovered;
      const id = eventId('ransomlook', c.uuid);
      const domain = victimDomain(c.victim);
      events.push({
        id,
        type: 'claim',
        domain: 'cyber',
        time: c.discovered,
        endTime: null,
        // A victim named by a domain is defanged here too, so no display of the title can make it a link.
        title: `${c.group} claims ${domain ? defang(c.victim) : c.victim}`,
        location: null,
        entities: [gid, ...(domain ? [entityId('domain', domain)] : [])],
        body: { ...c, domain },
      });
      links.push({ from: id, relation: 'claimed-by', to: gid });
      if (domain) links.push({ from: id, relation: 'names-victim', to: entityId('domain', domain) });
    }
    return { entities: [...entities.values()], events, links };
  },
  compare(_subject, before, after) {
    // A new post is routine on its own; it is shown first to anyone who watches the domain it names.
    if (before) return [];
    const c = after as unknown as ClaimRecord;
    return [note('added', `${c.group} claims ${victimDomain(c.victim) ? defang(c.victim) : c.victim} on its leak site.`, 'routine')];
  },
});
