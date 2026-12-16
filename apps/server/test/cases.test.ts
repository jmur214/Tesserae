/**
 * Cases v0 on the real bundled samples: pin the M4 pivot chain, keep notes,
 * and export it. Every exported STIX object is checked against the official
 * STIX 2.1 JSON schemas (OASIS, vendored under test/fixtures), and the MISP
 * event against MISP's own conventions: attribute types and galaxy tag
 * values as MISP's galaxy files write them ("APT29 - G0016").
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
import { MITRE_IDENTITY, uuidv5 } from '../src/exchange';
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
    expect(g.exports).toEqual({ stix: true, misp: true });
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

  it('says plainly when nothing in a case can be exported', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: 'Countries' }, 201);
    const after = await call<ApiCase>('PUT', `/api/cases/${c.id}/items`, { subjectId: 'country:FR' });
    expect(after.pinned[0]!.exports).toEqual({ stix: false, misp: false });
    const res = await app.inject(`/api/cases/${c.id}/export/stix`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'nothing-to-export' });
  });

  it('pins a leak-site group and a breach, but leaves them out of the exchange formats', async () => {
    const c = await call<ApiCase>('POST', '/api/cases', { title: 'Exposure' }, 201);
    await call('PUT', `/api/cases/${c.id}/items`, { subjectId: 'actor:ransomlook:qilin' });
    const after = await call<ApiCase>('PUT', `/api/cases/${c.id}/items`, { subjectId: 'breach:hibp:DoorDash2026' });
    const group = after.pinned.find((i) => i.subjectId === 'actor:ransomlook:qilin')!;
    expect(group.snapshot.summary).toMatch(/^qilin: a group that posts claims on a leak site/);
    expect(group.snapshot.provenance.map((p) => p.sourceId)).toEqual(['ransomlook']);
    // No shared ID exists for a group a tracker names, so none is made up.
    expect(group.exports).toEqual({ stix: false, misp: false });
    const breach = after.pinned.find((i) => i.subjectId === 'breach:hibp:DoorDash2026')!;
    expect(breach.snapshot.summary).toMatch(/^DoorDash \(2026\): a breach Have I Been Pwned records, which it dates to 22 Oct 2026/);
    expect(breach.exports).toEqual({ stix: false, misp: false });
    expect((await app.inject(`/api/cases/${c.id}/export/misp`)).statusCode).toBe(409);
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
