/**
 * Cases v0 on the real bundled samples: pin the M4 pivot chain, keep notes,
 * and export it. Every exported STIX object is checked against the official
 * STIX 2.1 JSON schemas (OASIS, vendored under test/fixtures), and the MISP
 * event against MISP's own conventions: attribute types and categories as
 * PyMISP's table gives them, objects as MISP's object templates define them,
 * and galaxy tag values as MISP's galaxy files write them ("APT29 - G0016").
 */
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ApiCase } from '@tesserae/core';
import { SOURCES, listSamples, type EgressGateway } from '@tesserae/sources';
import { buildApp } from '../src/app';
import { ingestSamples } from '../src/collector';
import { readConfig } from '../src/config';
import { memoryStores } from '../src/db';
import { mispEvent, MITRE_IDENTITY, stixBundle, uuidv5 } from '../src/exchange';
import { createGateway } from '../src/gateway';
import { reposFor } from '../src/repos';

const previousLocal = process.env.TESSERAE_LOCAL_SAMPLES;
const SCHEMAS = join(import.meta.dirname, 'fixtures/stix-2.1-schemas/schemas');

function newestCapture(): Date {
  const t = SOURCES.flatMap((s) => listSamples(s.manifest.id).filter((x) => x.scope === 'bundled').map((x) => x.meta.capturedAt)).sort().at(-1)!;
  return new Date(Date.parse(t) + 10 * 60_000);
}

let stores: ReturnType<typeof memoryStores>;
let repos: ReturnType<typeof reposFor>;
let app: Awaited<ReturnType<typeof buildApp>>;
const clock = newestCapture();
const contacted: string[] = [];
const recorder = () =>
  createGateway({
    fetchImpl: (async (url: string | URL) => {
      contacted.push(String(url));
      return new Response('{}', { status: 200 });
    }) as never,
  });
const start = (gateway: EgressGateway) => buildApp({ config: readConfig({ TESSERAE_WEB_DIST: '/nonexistent' }), stores, repos, sources: SOURCES, gateway, now: () => clock });

beforeAll(async () => {
  process.env.TESSERAE_LOCAL_SAMPLES = join(tmpdir(), 'tesserae-no-local-samples');
  stores = memoryStores();
  repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  app = await start(recorder());
}, 60_000);

afterAll(async () => {
  await app.close();
  stores.close();
  if (previousLocal === undefined) delete process.env.TESSERAE_LOCAL_SAMPLES;
  else process.env.TESSERAE_LOCAL_SAMPLES = previousLocal;
});

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, status = 200): Promise<T> {
  const res = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  expect(res.statusCode, `${method} ${url}: ${res.body.slice(0, 200)}`).toBe(status);
  return res.json<T>();
}

/** The M4 chain, by official IDs: address, network, software, group, technique, vulnerability, MISP's actor, a space technique. */
const MISP_APT29 = 'actor:misp:b2056ff0-00b9-482e-b11c-c771daa5f28a';
const CHAIN = ['ip:1.117.74.144', 'asn:AS45090', 'attack:S0154', 'attack:G0016', 'attack:T1190', 'cve:CVE-2019-19781', MISP_APT29, 'ip:8.8.8.8', 'sparta:DE-0001'];
/** One item of each kind outside cyber, all from the bundled samples. */
const XMR = 'wallet:44dZUJ7w1T3fKAvFW8XyXUVoAGSbFvXef2wcbnsjNKGWYorpLJBjth5VKSFhLGkpYKJb2J341tdZHBnbpv72WL7e8zuxfR2';
const ALL_KINDS = [
  'country:UA',
  'company:25340000QGMWTRG3X533',
  'listing:ofac:4632',
  'listing:ofac:27197',
  'listing:eu-ships:1',
  'wallet:TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81',
  XMR,
  'vessel:imo:7406784',
  'hash:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  'sat:25544',
  'launch:0196fba7-dd6c-4ba0-bf71-e1460930ffde',
  'advisory:ICSA-26-316-01',
  'spacewx:G',
  'product:yamcs',
];

const MISP = join(import.meta.dirname, 'fixtures/misp');
interface MispTemplate {
  name: string;
  uuid: string;
  version: number;
  'meta-category': string;
  required?: string[];
  requiredOneOf?: string[];
  attributes: Record<string, { 'misp-attribute': string; multiple?: boolean; values_list?: string[]; categories?: string[] }>;
}
interface MispObject {
  name: string;
  template_uuid: string;
  template_version: string;
  'meta-category': string;
  Attribute: { object_relation: string; type: string; category: string; value: string }[];
}
const describeTypes = JSON.parse(readFileSync(join(MISP, 'describeTypes.json'), 'utf8')).result as { types: string[]; category_type_mappings: Record<string, string[]> };
/** An attribute's type is one MISP knows, and its category one MISP allows for that type. */
function expectMispType(a: { type: unknown; category: unknown }) {
  expect(describeTypes.types, String(a.type)).toContain(a.type);
  expect(describeTypes.category_type_mappings[String(a.category)], `${String(a.category)} / ${String(a.type)}`).toContain(a.type);
}
/** An object is its template's: name, UUID, version, each relation's type, the required relations, and single relations once. */
function expectMispObject(o: MispObject) {
  const t = JSON.parse(readFileSync(join(MISP, 'objects', `${o.name}.json`), 'utf8')) as MispTemplate;
  expect([o.template_uuid, o.template_version, o['meta-category']]).toEqual([t.uuid, String(t.version), t['meta-category']]);
  const relations = o.Attribute.map((a) => a.object_relation);
  for (const a of o.Attribute) {
    const def = t.attributes[a.object_relation];
    expect(def, `${o.name}.${a.object_relation}`).toBeTruthy();
    expect(a.type, `${o.name}.${a.object_relation}`).toBe(def!['misp-attribute']);
    if (def!.values_list) expect(def!.values_list, `${o.name}.${a.object_relation}`).toContain(a.value);
    if (def!.categories) expect(def!.categories).toContain(a.category);
    if (!def!.multiple) expect(relations.filter((r) => r === a.object_relation), `${o.name}.${a.object_relation} once`).toHaveLength(1);
    expectMispType(a);
  }
  for (const r of t.required ?? []) expect(relations, `${o.name} requires ${r}`).toContain(r);
  if (t.requiredOneOf) expect(relations.some((r) => t.requiredOneOf!.includes(r)), `${o.name} requires one of ${t.requiredOneOf.join(', ')}`).toBe(true);
}

async function chainCase(): Promise<ApiCase> {
  const c = await call<ApiCase>('POST', '/api/cases', { title: 'Cobalt Strike on Tencent Cloud' }, 201);
  for (const subjectId of CHAIN) await call('PUT', `/api/cases/${c.id}/items`, { subjectId });
  return call<ApiCase>('PATCH', `/api/cases/${c.id}`, { notes: '# Working notes\n\nStarted from a C2 list entry.' });
}

describe('cases', () => {
  it('names UUIDs as RFC 4122 version 5 does', () => {
    // RFC 4122's DNS namespace and a well-known test value.
    expect(uuidv5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
  });

  it('pins items with a frozen snapshot: what was said, by whom, from which raw response', async () => {
    const c = await chainCase();
    expect(c.items).toBe(CHAIN.length);
    const ip = c.pinned.find((i) => i.subjectId === 'ip:1.117.74.144')!;
    expect(ip.snapshot.listed).toBe(true);
    expect(ip.snapshot.summary).toMatch(/^C2IntelFeeds lists it/);
    expect(ip.snapshot.label).toBe('1[.]117[.]74[.]144');
    const c2 = ip.snapshot.provenance.find((p) => p.sourceId === 'c2intel-feeds')!;
    expect(c2.mode).toBe('sample');
    expect(c2.rawSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(ip.snapshot.exchange.network).toEqual({ asn: 45090, name: 'Shenzhen Tencent Computer Systems Company Limited' });
    expect(ip.snapshot.exchange.mappedSoftware).toEqual(['attack:S0154']);
    expect(c.pinned.find((i) => i.subjectId === 'ip:8.8.8.8')!.snapshot.listed).toBe(false);
    const g = c.pinned.find((i) => i.subjectId === 'attack:G0016')!;
    expect(g.snapshot.exchange.attack).toMatchObject({ attackId: 'G0016', type: 'intrusion-set', stixId: 'intrusion-set--899ce53f-13a0-479b-a0e4-67d46e241542' });
    expect(g.exports).toEqual({ stix: 'object', misp: 'object' });
  });

  it('keeps a note when an item is pinned again, and rejects what it cannot pin', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: '  ' }, 201);
    expect(c.title).toBe('Untitled case');
    await call('PUT', `/api/cases/${c.id}/items`, { subjectId: 'cve:CVE-2019-19781', note: 'Patched on our side?' });
    const again = await call<ApiCase>('PUT', `/api/cases/${c.id}/items`, { subjectId: 'cve:CVE-2019-19781' });
    expect(again.pinned[0]!.note).toBe('Patched on our side?');
    await call('PUT', `/api/cases/${c.id}/items`, { subjectId: 'attack:G9999' }, 404);
    await call('PUT', `/api/cases/${c.id}/items`, { note: 'x' }, 400);
    await call('PUT', '/api/cases/nope/items', { subjectId: 'cve:CVE-2019-19781' }, 404);
    const removed = await call<ApiCase>('DELETE', `/api/cases/${c.id}/items?subject=${encodeURIComponent('cve:CVE-2019-19781')}`);
    expect(removed.pinned).toEqual([]);
    expect(await call('DELETE', `/api/cases/${c.id}`)).toEqual({ deleted: true });
    await call('GET', `/api/cases/${c.id}`, undefined, 404);
  });

  it('exports STIX 2.1 that the official schemas accept, with official IDs kept', async () => {
    const c = await chainCase();
    const bundle = await call<{ type: string; id: string; objects: Record<string, unknown>[] }>('GET', `/api/cases/${c.id}/export/stix`);
    // The schemas' patterns escape '-', which JavaScript allows only without the Unicode flag.
    const ajv = new Ajv2020({ strict: false, allErrors: true, unicodeRegExp: false, logger: false });
    addFormats.default(ajv);
    for (const dir of ['common', 'sdos', 'sros', 'observables']) {
      for (const f of readdirSync(join(SCHEMAS, dir))) ajv.addSchema(JSON.parse(readFileSync(join(SCHEMAS, dir, f), 'utf8')));
    }
    const base = 'http://raw.githubusercontent.com/oasis-open/cti-stix2-json-schemas/stix2.1/schemas';
    const where: Record<string, string> = { relationship: 'sros' };
    for (const o of bundle.objects) {
      const type = String(o.type);
      const dir = where[type] ?? (readdirSync(join(SCHEMAS, 'sdos')).includes(`${type}.json`) ? 'sdos' : 'observables');
      // Each object against its own type's schema: the bundle's own schema lets unknown types through.
      expect(ajv.validate(`${base}/${dir}/${type}.json`, o), `${type} ${String(o.id)}: ${JSON.stringify(ajv.errors)}`).toBe(true);
    }
    // The published bundle schema leaves grouping and note out of its list of known types, and its
    // fallback for custom objects then matches two branches of a oneOf: it rejects even the
    // specification's own example grouping (section 4.7). Each was checked against its own schema
    // above; the envelope is checked with the rest.
    const envelope = { ...bundle, objects: bundle.objects.filter((o) => o.type !== 'grouping' && o.type !== 'note') };
    expect(ajv.validate(`${base}/common/bundle.json`, envelope), 'the bundle envelope').toBe(true);

    const byId = new Map(bundle.objects.map((o) => [o.id as string, o]));
    const ofType = (t: string) => bundle.objects.filter((o) => o.type === t);
    // ATT&CK objects and relationships keep MITRE's own IDs and creator.
    const apt29 = byId.get('intrusion-set--899ce53f-13a0-479b-a0e4-67d46e241542')!;
    expect(apt29).toMatchObject({ name: 'APT29', created_by_ref: MITRE_IDENTITY, external_references: [{ source_name: 'mitre-attack', external_id: 'G0016' }] });
    const uses = ofType('relationship').filter((r) => r.relationship_type === 'uses');
    expect(uses.length).toBeGreaterThanOrEqual(2);
    for (const r of uses) expect(r.created_by_ref).toBe(MITRE_IDENTITY);
    // MISP's actor keeps its cluster UUID, and is not merged with ATT&CK's group of the same name.
    expect(byId.get('threat-actor--b2056ff0-00b9-482e-b11c-c771daa5f28a')).toMatchObject({ name: 'APT29' });
    // Only the listed address becomes an indicator; 8.8.8.8 is a plain observable.
    const indicators = ofType('indicator');
    expect(indicators.map((i) => i.pattern)).toEqual(["[ipv4-addr:value = '1.117.74.144']"]);
    expect(ofType('ipv4-addr').map((o) => o.value).sort()).toEqual(['1.117.74.144', '8.8.8.8']);
    expect(byId.get(`ipv4-addr--${uuidv5('{"value":"8.8.8.8"}', '00abedb4-aa42-466c-9c01-fed23315a9b7')}`)).toBeTruthy();
    // Links Tesserae reads or maps say so.
    const targets = ofType('relationship').find((r) => r.relationship_type === 'targets')!;
    expect(targets.source_ref).toBe(apt29.id);
    expect(String(targets.description)).toMatch(/^Read by Tesserae from the text ATT&CK gives/);
    const indicates = ofType('relationship').find((r) => r.relationship_type === 'indicates')!;
    expect(String(indicates.description)).toContain('Tesserae maps the label');
    expect(ofType('relationship').find((r) => r.relationship_type === 'belongs-to')).toBeTruthy();
    // Every object is in the case's grouping, and every note says the data was a stored sample.
    const grouping = ofType('grouping')[0]!;
    expect(new Set(grouping.object_refs as string[])).toEqual(new Set(bundle.objects.filter((o) => o.type !== 'grouping' && !String(o.id).includes(`note--${uuidv5(`case-notes|${c.id}`, '5b0b6c1e-3f0a-4f35-9d3c-6a1f2e8b4c70')}`)).map((o) => o.id)));
    const notes = ofType('note').filter((n) => String(n.abstract).startsWith('Pinned'));
    expect(notes).toHaveLength(CHAIN.length);
    for (const n of notes.filter((x) => String(x.content).includes('Source:'))) expect(String(n.content)).toContain('stored sample of real data');
    expect(ofType('note').some((n) => n.content === '# Working notes\n\nStarted from a C2 list entry.')).toBe(true);

    // The same case exports with the same IDs, so a receiving tool updates rather than duplicates.
    const again = await call<typeof bundle>('GET', `/api/cases/${c.id}/export/stix`);
    expect(again).toEqual(bundle);
  });

  it('exports a MISP event with MISP’s attribute types and galaxy tag values', async () => {
    const c = await chainCase();
    const res = await app.inject(`/api/cases/${c.id}/export/misp`);
    expect(res.headers['content-disposition']).toBe('attachment; filename="cobalt-strike-on-tencent-cloud.misp.json"');
    const e = res.json<{ Event: Record<string, unknown> & { Attribute: Record<string, unknown>[]; Tag: { name: string }[] } }>().Event;
    expect(e).toMatchObject({ uuid: c.id, info: 'Cobalt Strike on Tencent Cloud', distribution: '0', threat_level_id: '4', published: false });
    expect(e.Attribute.map((a) => [a.type, a.value, a.to_ids])).toEqual([
      ['ip-dst', '1.117.74.144', true],
      ['AS', 'AS45090', false],
      ['vulnerability', 'CVE-2019-19781', false],
      ['ip-dst', '8.8.8.8', false],
    ]);
    expect(String(e.Attribute[0]!.comment)).toMatch(/Source: C2IntelFeeds, from a stored sample of real data; .* raw response SHA-256 [0-9a-f]{64}\./);
    expect(e.Tag.map((t) => t.name)).toEqual([
      'misp-galaxy:mitre-malware="Cobalt Strike - S0154"',
      'misp-galaxy:mitre-intrusion-set="APT29 - G0016"',
      'misp-galaxy:mitre-attack-pattern="Exploit Public-Facing Application - T1190"',
      'misp-galaxy:threat-actor="APT29"',
      'misp-galaxy:sparta-techniques="Disable Fault Management"',
      'tesserae:data="stored-sample"',
    ]);
    expect(e.EventReport).toEqual([expect.objectContaining({ name: 'Case notes', content: '# Working notes\n\nStarted from a C2 list entry.' })]);
  });

  it('exports a range on Spamhaus DROP as an address block, matched by ISSUBSET', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: 'DROP range' }, 201);
    const pinned = await call<ApiCase>('PUT', `/api/cases/${c.id}/items`, { subjectId: 'cidr:1.10.16.0/20' });
    expect(pinned.pinned[0]!.snapshot.listed).toBe(true);
    expect(pinned.pinned[0]!.snapshot.provenance.map((p) => p.sourceId)).toContain('spamhaus-drop');
    const bundle = await call<{ objects: Record<string, unknown>[] }>('GET', `/api/cases/${c.id}/export/stix`);
    const ajv = new Ajv2020({ strict: false, allErrors: true, unicodeRegExp: false, logger: false });
    addFormats.default(ajv);
    for (const dir of ['common', 'sdos', 'observables']) {
      for (const f of readdirSync(join(SCHEMAS, dir))) ajv.addSchema(JSON.parse(readFileSync(join(SCHEMAS, dir, f), 'utf8')));
    }
    const base = 'http://raw.githubusercontent.com/oasis-open/cti-stix2-json-schemas/stix2.1/schemas';
    const block = bundle.objects.find((o) => o.type === 'ipv4-addr')!;
    expect(block.value).toBe('1.10.16.0/20');
    expect(ajv.validate(`${base}/observables/ipv4-addr.json`, block), JSON.stringify(ajv.errors)).toBe(true);
    const ind = bundle.objects.find((o) => o.type === 'indicator')!;
    expect(ind.pattern).toBe("[ipv4-addr:value ISSUBSET '1.10.16.0/20']");
    expect(ajv.validate(`${base}/sdos/indicator.json`, ind), JSON.stringify(ajv.errors)).toBe(true);
    const misp = await call<{ Event: { Attribute: Record<string, unknown>[] } }>('GET', `/api/cases/${c.id}/export/misp`);
    expect(misp.Event.Attribute.map((a) => [a.type, a.value, a.to_ids])).toEqual([['ip-dst', '1.10.16.0/20', true]]);
  });

  it('says plainly when a case holds nothing to export', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: 'Empty' }, 201);
    for (const format of ['stix', 'misp', 'csv']) {
      const res = await app.inject(`/api/cases/${c.id}/export/${format}`);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: 'nothing-to-export', message: 'Nothing is pinned to this case yet.' });
    }
    expect((await app.inject(`/api/cases/${c.id}/export/pdf`)).statusCode).toBe(404);
  });

  it('carries a leak-site group and a breach as notes: no shared ID is made up for them', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: 'Exposure' }, 201);
    await call('PUT', `/api/cases/${c.id}/items`, { subjectId: 'actor:ransomlook:qilin' });
    const after = await call<ApiCase>('PUT', `/api/cases/${c.id}/items`, { subjectId: 'breach:hibp:DoorDash2026' });
    const group = after.pinned.find((i) => i.subjectId === 'actor:ransomlook:qilin')!;
    expect(group.snapshot.summary).toMatch(/^qilin: a group that posts claims on a leak site/);
    expect(group.snapshot.kindLabel).not.toContain('MISP');
    expect(group.snapshot.provenance.map((p) => p.sourceId)).toEqual(['ransomlook']);
    expect(group.exports).toEqual({ stix: 'note', misp: 'note' });
    const breach = after.pinned.find((i) => i.subjectId === 'breach:hibp:DoorDash2026')!;
    expect(breach.snapshot.summary).toMatch(/^DoorDash \(2026\): a breach Have I Been Pwned records, which it dates to 22 Oct 2026/);
    expect(breach.exports).toEqual({ stix: 'note', misp: 'note' });
    const bundle = await call<{ objects: Record<string, unknown>[] }>('GET', `/api/cases/${c.id}/export/stix`);
    expect(bundle.objects.filter((o) => o.type === 'threat-actor')).toEqual([]);
    expect(bundle.objects.filter((o) => o.type === 'note').map((n) => n.external_references)).toEqual([[{ source_name: 'ransomlook', external_id: 'qilin' }], [{ source_name: 'haveibeenpwned', external_id: 'DoorDash2026' }]]);
  });

  it('exports every domain: standard objects where the formats have them, notes where they have none', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: 'Across domains' }, 201);
    for (const subjectId of ALL_KINDS) await call('PUT', `/api/cases/${c.id}/items`, { subjectId });
    const full = await call<ApiCase>('GET', `/api/cases/${c.id}`);
    expect(full.pinned.map((i) => i.subjectId).sort()).toEqual([...ALL_KINDS].sort());
    const carry = Object.fromEntries(full.pinned.map((i) => [i.subjectId, `${i.exports.stix}/${i.exports.misp}`]));
    expect(carry).toEqual({
      'country:UA': 'object/object',
      'company:25340000QGMWTRG3X533': 'object/object',
      'listing:ofac:4632': 'object/object',
      'listing:ofac:27197': 'note/note',
      'listing:eu-ships:1': 'note/note',
      'wallet:TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81': 'note/object',
      [XMR]: 'note/object',
      'vessel:imo:7406784': 'note/note',
      'hash:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855': 'object/object',
      'sat:25544': 'note/note',
      'launch:0196fba7-dd6c-4ba0-bf71-e1460930ffde': 'note/note',
      'advisory:ICSA-26-316-01': 'note/note',
      'spacewx:G': 'note/note',
      'product:yamcs': 'note/note',
    });
    // A kind the investigation does not cover keeps the item's own words, not a "no investigation" line.
    for (const i of full.pinned) expect(i.snapshot.summary ?? '', i.subjectId).not.toMatch(/no investigation for this kind/);
    // A listing keeps names only.
    const bank = full.pinned.find((i) => i.subjectId === 'listing:ofac:4632')!.snapshot.exchange.listing!;
    expect(bank).toMatchObject({ list: 'ofac', listName: 'OFAC SDN list', listId: '4632', subject: 'entity', name: 'BANK MARKAZI JOMHOURI ISLAMI IRAN', url: 'https://sanctionslist.ofac.treas.gov/' });
    expect(Object.keys(bank).sort()).toEqual(['aliases', 'imo', 'list', 'listId', 'listName', 'name', 'subject', 'url']);

    // STIX: every object against its own type's official schema.
    const bundle = await call<{ objects: Record<string, unknown>[] }>('GET', `/api/cases/${c.id}/export/stix`);
    const ajv = new Ajv2020({ strict: false, allErrors: true, unicodeRegExp: false, logger: false });
    addFormats.default(ajv);
    for (const dir of ['common', 'sdos', 'sros', 'observables']) {
      for (const f of readdirSync(join(SCHEMAS, dir))) ajv.addSchema(JSON.parse(readFileSync(join(SCHEMAS, dir, f), 'utf8')));
    }
    const base = 'http://raw.githubusercontent.com/oasis-open/cti-stix2-json-schemas/stix2.1/schemas';
    for (const o of bundle.objects) {
      const type = String(o.type);
      const dir = readdirSync(join(SCHEMAS, 'sdos')).includes(`${type}.json`) ? 'sdos' : 'observables';
      expect(ajv.validate(`${base}/${dir}/${type}.json`, o), `${type} ${String(o.id)}: ${JSON.stringify(ajv.errors)}`).toBe(true);
    }
    const ofType = (t: string) => bundle.objects.filter((o) => o.type === t);
    expect(ofType('location')).toEqual([expect.objectContaining({ name: 'Ukraine', country: 'UA' })]);
    expect(ofType('file')).toEqual([{ type: 'file', spec_version: '2.1', id: `file--${uuidv5('{"hashes":{"SHA-256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}}', '00abedb4-aa42-466c-9c01-fed23315a9b7')}`, hashes: { 'SHA-256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' } }]);
    const identities = ofType('identity');
    expect(identities.map((i) => [i.name, i.identity_class, (i.external_references as { source_name: string; external_id: string }[])[0]!.external_id])).toEqual([
      ['Публичное акционерное общество "БыстроБанк" (PJSC "BystroBank")', 'organization', '25340000QGMWTRG3X533'],
      ['BANK MARKAZI JOMHOURI ISLAMI IRAN', 'organization', '4632'],
    ]);
    const grouping = ofType('grouping')[0]!;
    const itemNotes = ofType('note').filter((n) => (n.object_refs as string[]).includes(String(grouping.id)));
    // One note for each item no STIX object stands for, with its register's own ID where it has one.
    expect(itemNotes).toHaveLength(Object.values(carry).filter((v) => v.startsWith('note')).length);
    const refs = Object.fromEntries(itemNotes.map((n) => [String(n.abstract).split(',')[0], ((n.external_references ?? []) as { source_name: string; external_id: string }[]).map((r) => `${r.source_name} ${r.external_id}`)]));
    expect(refs['Satellite or object: ISS (ZARYA)']).toEqual(['satcat 25544']);
    expect(refs['Ship: IMO 7406784 (EBANO)'] ?? refs[Object.keys(refs).find((k) => k.startsWith('Ship'))!]).toEqual(['imo 7406784']);
    expect(Object.values(refs).flat()).toEqual(expect.arrayContaining(['OFAC SDN list 27197', 'EU list of banned ships 1', 'launch-library-2 0196fba7-dd6c-4ba0-bf71-e1460930ffde', 'cisa ICSA-26-316-01', 'noaa-space-weather-scales G']));
    for (const n of itemNotes) {
      expect(String(n.content)).toContain('STIX 2.1 has no object for this kind of thing, so it goes as a note on the case.');
      expect(String(n.content)).toMatch(/^.+: .+\nTesserae ID: /);
    }

    // MISP: every object against its template, every attribute's type and category against MISP's own table.
    const e = (await call<{ Event: { Attribute: { type: string; category: string; value: unknown; to_ids: boolean }[]; Object: MispObject[]; Tag: { name: string }[] } }>('GET', `/api/cases/${c.id}/export/misp`)).Event;
    for (const a of e.Attribute) expectMispType(a);
    for (const o of e.Object) expectMispObject(o);
    const objectOf = (name: string) => e.Object.filter((o) => o.name === name).map((o) => Object.fromEntries(o.Attribute.map((a) => [a.object_relation, a.value])));
    expect(e.Attribute.map((a) => [a.type, a.value, a.to_ids])).toEqual([['sha256', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', false]]);
    expect(objectOf('geolocation')).toEqual([{ countrycode: 'UA', country: 'Ukraine' }]);
    expect(objectOf('legal-entity')).toEqual([{ name: 'Публичное акционерное общество "БыстроБанк"', 'commercial-name': 'PJSC "BystroBank"', text: expect.stringMatching(/^Legal Entity Identifier \(ISO 17442\): 25340000QGMWTRG3X533\nRegistered under the law of: RU/) }]);
    expect(objectOf('organization')).toEqual([expect.objectContaining({ name: 'BANK MARKAZI JOMHOURI ISLAMI IRAN', description: expect.stringMatching(/^Named on the OFAC SDN list, entry 4632\./) })]);
    expect(objectOf('coin-address')).toEqual([
      { 'address-crypto': 'TNiq9AXBp9EjUqhDhrwrfvAA8U3GUQZH81', symbol: 'TRX', text: 'The list gives the currency as TRX.' },
      { 'address-xmr': XMR.slice('wallet:'.length), symbol: 'XMR', text: 'The list gives the currency as XMR.' },
    ]);
    expect(objectOf('annotation')).toHaveLength(Object.values(carry).filter((v) => v.endsWith('note')).length);
    expect(e.Tag.map((t) => t.name)).toEqual(['tesserae:data="stored-sample"']);

    // CSV: one row per item, its register's ID, and each source's mode and data time.
    const res = await app.inject(`/api/cases/${c.id}/export/csv`);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="across-domains.csv"');
    const lines = res.body.trimEnd().split('\r\n');
    expect(lines[0]).toBe('kind,id,label,register_id,summary,note,pinned_at,sources,modes,data_times,obtained_at,raw_sha256,stix,misp');
    expect(lines).toHaveLength(ALL_KINDS.length + 1);
    const sat = lines.find((l) => l.includes(',sat:25544,'))!;
    expect(sat).toMatch(/^Satellite or object,sat:25544,ISS \(ZARYA\),satcat 25544,.*,Orbital elements; Satellite catalogue; SatNOGS transmitter database,stored sample; stored sample; stored sample,.*,note,note$/);
    expect(lines.find((l) => l.startsWith('Company (LEI),'))).toContain(',gleif 25340000QGMWTRG3X533,');
    expect(lines.find((l) => l.startsWith('Country,'))).toContain(',iso-3166-1 UA,');
  });

  it('writes a person on a list as MISP’s person object, with names only', () => {
    // Made up for this test: the bundled samples hold no individuals.
    const item: ApiCase['pinned'][number] = {
      subjectId: 'listing:uk:EXAMPLE1',
      kind: 'listing',
      note: '',
      pinnedAt: '2026-12-18T12:00:00.000Z',
      snapshot: {
        label: 'Example Person',
        kindLabel: 'Sanctions listing',
        summary: 'Made up for a test.',
        listed: null,
        provenance: [],
        statements: [],
        exchange: { listing: { list: 'uk', listName: 'UK Sanctions List', listId: 'EXAMPLE1', subject: 'individual', name: 'Example Person', aliases: ['E. Person'], imo: [], url: null } },
      },
      exports: { stix: 'object', misp: 'object' },
    };
    const c: ApiCase = { id: '00000000-0000-4000-8000-000000000001', title: 'Test', items: 1, createdAt: item.pinnedAt, updatedAt: item.pinnedAt, notes: '', pinned: [item] };
    const o = (mispEvent(c)!.event.Event.Object as MispObject[])[0]!;
    expectMispObject(o);
    expect(o.Attribute.map((a) => [a.object_relation, a.value])).toEqual([
      ['full-name', 'Example Person'],
      ['alias', 'E. Person'],
      ['text', 'Named on the UK Sanctions List, entry EXAMPLE1. Made up for a test.'],
    ]);
    expect(stixBundle(c)!.bundle.objects.find((x) => x.type === 'identity')).toMatchObject({ name: 'Example Person', identity_class: 'individual' });
  });

  it('keeps a pinned host under guard, across a restart', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: 'Guarded' }, 201);
    await call('PUT', `/api/cases/${c.id}/items`, { subjectId: 'domain:pinned-example.net' });
    // A fresh process over the same stores: the guard is rebuilt from the cases before any request.
    const gateway = recorder();
    const restarted = await start(gateway);
    try {
      await expect(gateway.fetch('mitre-attack', 'https://pinned-example.net/x')).rejects.toMatchObject({ code: 'investigated-host' });
      expect(contacted).toEqual([]);
    } finally {
      await restarted.close();
    }
  });
});
