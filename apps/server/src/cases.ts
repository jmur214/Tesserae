/**
 * Cases v0: pin anything Tesserae can show, with a frozen snapshot of what
 * the sources said and the hash of the raw response, add notes, and export
 * the case as STIX 2.1, a MISP event or CSV. An address, domain or URL
 * in a case stays under the gateway's guard for as long as it is pinned.
 */
import { randomUUID } from 'node:crypto';
import { dossier, hostsToGuard, idForQuery, networkOf, SANCTION_PAGE, type IntelReader } from '@tesserae/analysis';
import type { ApiCase, ApiCaseExchange, ApiCaseItem, ApiCaseProvenance, ApiCaseSnapshot, ApiCaseSummary, ApiItem } from '@tesserae/core';
import { parseEntityId } from '@tesserae/core';
import { SANCTION_LIST_NAME } from '@tesserae/sources';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { caseCsv, exportsFor, mispEvent, stixBundle } from './exchange';
import { pivotContext, type InvestigateDeps } from './investigate';
import type { CaseItemRow, CaseRow } from './user';

export interface CaseDeps extends InvestigateDeps {
  item: (r: IntelReader, t: Date, id: string) => ApiItem | null;
}

const INDICATORS = new Set(['ip', 'domain', 'url']);
const TITLE_MAX = 200;
const NOTES_MAX = 100_000;

/** What was true when the item was pinned, enough to show it and export it without intel.db. */
export function snapshotFor(deps: CaseDeps, r: IntelReader, t: Date, subjectId: string): { id: string; kind: string; snapshot: ApiCaseSnapshot } | null {
  const id = idForQuery(subjectId) ?? subjectId;
  const parsed = parseEntityId(id);
  const item = deps.item(r, t, id);
  const ctx = pivotContext(deps, r, t);
  const d = parsed ? dossier(ctx, { query: id, from: null }) : null;
  if (!item && !d) return null;
  const kind = parsed?.kind ?? item?.kind ?? 'item';

  const provenance: ApiCaseProvenance[] = [];
  const seen = new Set<string>();
  // The hash of the raw response behind the stored state: of the claim's own endpoint, or of the source's only endpoint.
  const states = deps.repos.intel.allStates();
  const shaOf = (sourceId: string, endpoint: string | null): string | null => {
    const ep =
      endpoint ??
      (() => {
        const own = states.filter((x) => x.source_id === sourceId);
        return own.length === 1 ? own[0]!.endpoint : null;
      })();
    return ep ? (deps.repos.intel.state(sourceId, ep)?.raw_sha256 ?? null) : null;
  };
  for (const c of deps.repos.fused.claimsFor(id)) {
    const src = r.source(c.source_id);
    seen.add(c.source_id);
    provenance.push({
      sourceId: c.source_id,
      sourceName: src?.name ?? c.source_id,
      mode: c.mode ?? src?.mode ?? 'none',
      dataTime: c.data_time,
      obtainedAt: c.obtained_at,
      rawSha256: c.raw_sha256 ?? shaOf(c.source_id, c.endpoint),
    });
  }
  // Sources behind the dossier's own sentence (the network an address is in, the lists that name it).
  for (const g of d?.pivots ?? []) {
    if (g.strength === 'weak') continue;
    for (const e of g.edges) {
      if (seen.has(e.basis.sourceId)) continue;
      seen.add(e.basis.sourceId);
      provenance.push({
        sourceId: e.basis.sourceId,
        sourceName: e.basis.sourceName,
        mode: e.basis.mode,
        dataTime: e.basis.dataTime,
        obtainedAt: e.basis.obtainedAt,
        rawSha256: shaOf(e.basis.sourceId, null),
      });
    }
  }
  for (const s of item?.statements ?? []) {
    if (seen.has(s.basis.sourceId)) continue;
    seen.add(s.basis.sourceId);
    provenance.push({
      sourceId: s.basis.sourceId,
      sourceName: s.basis.sourceName,
      mode: s.basis.mode,
      dataTime: s.basis.dataTime,
      obtainedAt: s.basis.obtainedAt,
      rawSha256: shaOf(s.basis.sourceId, null),
    });
  }

  const exchange: ApiCaseExchange = {};
  const threat = ctx.threat;
  if (kind === 'attack' && parsed) {
    const o = threat.byAttackId.get(parsed.value);
    if (o?.attackId) {
      exchange.attack = {
        stixId: o.stixId,
        type: o.type,
        attackId: o.attackId,
        name: o.name,
        aliases: o.aliases.filter((a) => a !== o.name),
        url: o.url,
        created: o.created,
        modified: o.modified,
        description: o.description,
        revoked: o.revoked,
      };
      const rels = [...(threat.usesFrom.get(o.stixId) ?? []), ...(threat.attributedTo.get(o.stixId) ?? [])];
      exchange.relationships = rels.flatMap((rel) => {
        const target = threat.byStix.get(rel.target);
        if (!target?.attackId) return [];
        return [
          {
            stixId: rel.stixId,
            type: rel.type,
            target: `attack:${target.attackId}`,
            description: rel.description,
            created: rel.created,
            modified: rel.modified,
          },
        ];
      });
    }
  } else if (kind === 'actor' && parsed?.value.startsWith('misp:')) {
    const a = threat.mispActors.get(parsed.value.slice(5));
    if (a)
      exchange.misp = {
        uuid: a.uuid,
        name: a.name,
        synonyms: a.synonyms,
        description: a.description,
      };
  } else if (kind === 'sparta' && parsed) {
    const sp = threat.sparta.get(parsed.value);
    if (sp) exchange.sparta = { id: sp.id, name: sp.name };
  } else if (kind === 'ip' && parsed) {
    const n = networkOf(ctx.infra, parsed.value);
    if (n) exchange.network = { asn: n.asn, name: n.name };
  } else if (kind === 'asn' && parsed) {
    const number = Number(parsed.value.replace(/^AS/i, ''));
    exchange.asn = { number, name: ctx.infra.asnNames.get(number) ?? ctx.infra.dropNetworks.get(number)?.name ?? null };
  }
  if (INDICATORS.has(kind)) {
    const software = d?.pivots.find((g) => g.key === 'software');
    if (software) exchange.mappedSoftware = software.edges.map((e) => e.node.id);
  }
  // What the other exchange formats need, frozen with the rest. A listing keeps names only: never a date of birth, document number or address.
  const sanctions = ctx.sanctions;
  if (kind === 'listing') {
    const rec = sanctions.byId.get(id);
    const list = rec ? sanctions.lists.find((l) => l.list === rec.list) : null;
    if (rec)
      exchange.listing = {
        list: rec.list,
        listName: SANCTION_LIST_NAME[rec.list],
        listId: rec.listId,
        subject: rec.subject,
        name: rec.name,
        aliases: rec.aliases.slice(0, 10),
        imo: rec.imo,
        url: (list && SANCTION_PAGE[list.sourceId]) ?? null,
      };
  } else if (kind === 'company' && parsed) {
    const co = sanctions.companies.byLei.get(parsed.value);
    if (co) exchange.company = { lei: co.lei, name: co.name, nameLatin: co.nameLatin, jurisdiction: co.jurisdiction, status: co.status };
  } else if (kind === 'wallet' && parsed) {
    const key = /^0x[0-9a-f]{40}$/i.test(parsed.value) ? parsed.value.toLowerCase() : parsed.value;
    const recs = sanctions.byWallet.get(key) ?? [];
    exchange.wallet = { address: parsed.value, currencies: [...new Set(recs.flatMap((r) => r.wallets.filter((w) => (/^0x/i.test(w.address) ? w.address.toLowerCase() : w.address) === key).map((w) => w.currency)))] };
  } else if (kind === 'vessel' && parsed) {
    const imo = /^imo:(\d{7})$/.exec(parsed.value)?.[1] ?? null;
    const mmsi = /^mmsi:(\d{9})$/.exec(parsed.value)?.[1] ?? null;
    const names = imo ? [...new Set((sanctions.byImo.get(imo) ?? []).filter((r) => r.subject === 'vessel').map((r) => r.name))] : [];
    exchange.vessel = { imo, mmsi, names };
  }
  // A kind the investigation does not cover says so in its dossier; the item's own words describe it better.
  const known = d && d.verdictLevel !== 'unrecognised' ? d : null;

  return {
    id,
    kind,
    snapshot: {
      label: item?.label ?? d!.node.label,
      kindLabel: known && kind === 'actor' ? known.node.kindLabel : (item?.kindLabel ?? d!.node.kindLabel),
      summary: known?.verdict ?? item?.summary ?? null,
      listed: INDICATORS.has(kind) || kind === 'cidr' ? d?.verdictLevel === 'listed' : null,
      provenance,
      statements: item?.statements ?? [],
      exchange,
    },
  };
}

function toItem(row: CaseItemRow): ApiCaseItem {
  const snapshot = JSON.parse(row.snapshot) as ApiCaseSnapshot;
  return {
    subjectId: row.subject_id,
    kind: row.kind,
    note: row.note,
    pinnedAt: row.pinned_at,
    snapshot,
    exports: exportsFor(row.kind, snapshot.exchange, parseEntityId(row.subject_id)?.value ?? ''),
  };
}

const summaryOf = (c: CaseRow & { items: number }): ApiCaseSummary => ({
  id: c.id,
  title: c.title,
  items: c.items,
  createdAt: c.created_at,
  updatedAt: c.updated_at,
});

/** A safe file name from a case title. */
const fileName = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'case';

export function caseRoutes(app: FastifyInstance, deps: CaseDeps): void {
  const { repos, guard, now } = deps;
  // Whatever is pinned stays guarded across restarts.
  for (const id of repos.user.pinnedSubjects()) for (const h of hostsToGuard(id)) guard.add(h);

  const load = (id: string): ApiCase | null => {
    const c = repos.user.caseById(id);
    if (!c) return null;
    const pinned = repos.user.caseItems(id).map(toItem);
    return {
      id: c.id,
      title: c.title,
      notes: c.notes,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      items: pinned.length,
      pinned,
    };
  };
  const notFound = (reply: FastifyReply, id: string) => reply.code(404).send({ error: 'unknown-case', id });

  app.get('/api/cases', async () => ({
    cases: repos.user.cases().map(summaryOf),
  }));

  app.post<{ Body: { title?: unknown } }>('/api/cases', async (req, reply) => {
    const raw = req.body?.title;
    if (raw !== undefined && typeof raw !== 'string') return reply.code(400).send({ error: 'title must be text' });
    const title = (raw ?? '').trim().slice(0, TITLE_MAX) || 'Untitled case';
    const id = randomUUID();
    repos.user.createCase(id, title, now().toISOString());
    return reply.code(201).send(load(id));
  });

  app.get<{ Params: { id: string } }>('/api/cases/:id', async (req, reply) => load(req.params.id) ?? notFound(reply, req.params.id));

  app.patch<{
    Params: { id: string };
    Body: { title?: unknown; notes?: unknown };
  }>('/api/cases/:id', async (req, reply) => {
    const { title, notes } = req.body ?? {};
    if ((title !== undefined && typeof title !== 'string') || (notes !== undefined && typeof notes !== 'string')) {
      return reply.code(400).send({ error: 'title and notes must be text' });
    }
    if (typeof notes === 'string' && notes.length > NOTES_MAX) return reply.code(400).send({ error: `notes are limited to ${NOTES_MAX} characters` });
    const t = typeof title === 'string' ? title.trim().slice(0, TITLE_MAX) || 'Untitled case' : undefined;
    if (!repos.user.updateCase(req.params.id, { title: t, notes: notes as string | undefined }, now().toISOString())) return notFound(reply, req.params.id);
    return load(req.params.id);
  });

  app.delete<{ Params: { id: string } }>('/api/cases/:id', async (req) => ({
    deleted: repos.user.deleteCase(req.params.id),
  }));

  app.put<{
    Params: { id: string };
    Body: { subjectId?: unknown; note?: unknown };
  }>('/api/cases/:id/items', async (req, reply) => {
    const { subjectId, note } = req.body ?? {};
    if (typeof subjectId !== 'string' || !subjectId || subjectId.length > 2048) return reply.code(400).send({ error: 'subjectId is required' });
    if (note !== undefined && typeof note !== 'string') return reply.code(400).send({ error: 'note must be text' });
    if (!repos.user.caseById(req.params.id)) return notFound(reply, req.params.id);
    const t = now();
    // Guard first, as Investigate does: the host is protected before anything else runs.
    for (const h of hostsToGuard(idForQuery(subjectId) ?? subjectId)) guard.add(h);
    const snap = snapshotFor(deps, deps.reader(t), t, subjectId);
    if (!snap) return reply.code(404).send({ error: 'unknown-item', id: subjectId });
    repos.user.pin(
      req.params.id,
      {
        subject_id: snap.id,
        kind: snap.kind,
        pinned_at: t.toISOString(),
        snapshot: JSON.stringify(snap.snapshot),
        note: note as string | undefined,
      },
      t.toISOString(),
    );
    return load(req.params.id);
  });

  app.patch<{
    Params: { id: string };
    Querystring: { subject?: string };
    Body: { note?: unknown };
  }>('/api/cases/:id/items', async (req, reply) => {
    const note = req.body?.note;
    if (typeof note !== 'string' || note.length > NOTES_MAX) return reply.code(400).send({ error: 'note must be text' });
    if (!repos.user.setItemNote(req.params.id, req.query.subject ?? '', note, now().toISOString())) return reply.code(404).send({ error: 'not-pinned' });
    return load(req.params.id);
  });

  app.delete<{ Params: { id: string }; Querystring: { subject?: string } }>('/api/cases/:id/items', async (req, reply) => {
    if (!repos.user.unpin(req.params.id, req.query.subject ?? '', now().toISOString())) return reply.code(404).send({ error: 'not-pinned' });
    return load(req.params.id);
  });

  app.get<{ Params: { id: string; format: string } }>('/api/cases/:id/export/:format', async (req, reply) => {
    const c = load(req.params.id);
    if (!c) return notFound(reply, req.params.id);
    const { format } = req.params;
    if (format !== 'stix' && format !== 'misp' && format !== 'csv') return reply.code(404).send({ error: 'unknown-format', format });
    if (!c.pinned.length) return reply.code(409).send({ error: 'nothing-to-export', message: 'Nothing is pinned to this case yet.' });
    if (format === 'csv')
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="${fileName(c.title)}.csv"`)
        .send(caseCsv(c));
    const out = format === 'stix' ? stixBundle(c)!.bundle : mispEvent(c)!.event;
    return reply
      .header('content-type', 'application/json; charset=utf-8')
      .header('content-disposition', `attachment; filename="${fileName(c.title)}.${format}.json"`)
      .send(JSON.stringify(out, null, 2));
  });
}
