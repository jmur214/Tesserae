/**
 * Command line for sources and samples.
 *
 *   list                         every source, its status and its samples
 *   samples                      every stored sample and what it holds
 *   capture <source|all> [endpoint] [--scope bundled|local] [--skip a,b] [--keep-previous] [--keep-history <n>]
 *           [--keep-raw <dir>] [--day YYYY-MM-DD] [--at <time>]
 *                                fetch live and store as a sample; with --keep-previous the
 *                                sample it replaces moves to history/ (one is kept, or n with
 *                                --keep-history); --keep-raw also writes the responses an
 *                                assembled endpoint read, for fixtures; --day reads an earlier
 *                                day, for an endpoint that reads one day; --at (ISO, may be
 *                                repeated) reads Bluesky round that moment, as round a strong
 *                                earthquake, if it is within the last 36 hours
 *   import <source> <endpoint> <file> --url <url> [--headers <curl -D file>]
 *          [--route direct|mirror|intermediary] [--scope bundled|local]
 *                                store a response captured some other way
 *   verify-live [source ...]     fetch live, parse and check; stores nothing
 *   check                        parse and check every stored sample
 *   shapes                       write shape fixtures from local-only samples
 *   replay <id|all>                     run a fusion replay from its captured files, offline, and print what it found;
 *   replay-capture <id|all> [--refill]  fetch the files a fusion replay reads (packages/sources/replays);
 *                                with --refill, only the news files a capture could not read
 */
import { appendFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  type CaptureMeta,
  type CveInterest,
  type PostMoment,
  EgressError,
  SHAPE_FIXTURES_DIR,
  SOURCES,
  captureEndpoint,
  credentialsPresent,
  checkResult,
  endpointOf,
  fetchContext,
  formatAge,
  getSource,
  importCapture,
  listSamples,
  loadSample,
  PINNED_IDS,
  REPO_ROOT,
  resolveUrl,
  shapeOfJson,
  shapeOfXml,
  type DefinedSource,
  type SampleScope,
  useSecretKeeper,
} from '@tesserae/sources';
import { cidrRange, extractCveIds, intToIpv4 } from '@tesserae/core';
import { gzipSync } from 'node:zlib';
import { buildVulnIndex, companiesWanted, conjunctionObjectsWanted, postMomentsWanted, recordsWanted } from '@tesserae/analysis';
import { ingestSamples } from './collector';
import { loadDotEnv } from './config';
import { memoryStores } from './db';
import { createGateway } from './gateway';
import { lazyUserDbKeeper } from './keeper';
import { StoreReader } from './reader';
import { GEO } from './fusion';
import { captureCloud } from './cloud';
import { captureLook } from './look';
import { REPLAYS_DIR, captureReplay, refillReplay, replayIds, runReplay } from './replays';
import { reposFor } from './repos';

loadDotEnv();

// A sign-in a source renews replaces its refresh token: the command line keeps the new one in user.db too, as the app does.
const keeper = lazyUserDbKeeper(process.env.TESSERAE_DATA_DIR ?? join(REPO_ROOT, 'data'));
useSecretKeeper(keeper);
process.on('exit', () => keeper.close());

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    scope: { type: 'string' },
    skip: { type: 'string' },
    url: { type: 'string' },
    headers: { type: 'string' },
    route: { type: 'string' },
    notes: { type: 'string' },
    'keep-previous': { type: 'boolean' },
    'keep-history': { type: 'string' },
    day: { type: 'string' },
    'keep-raw': { type: 'string' },
    refill: { type: 'boolean' },
    at: { type: 'string', multiple: true },
  },
});

const [command, ...args] = positionals;

function need(id: string | undefined): DefinedSource {
  const s = id ? getSource(id) : undefined;
  if (!s) {
    console.error(`Unknown source "${id ?? ''}". Known: ${SOURCES.map((x) => x.manifest.id).join(', ')}`);
    process.exit(2);
  }
  return s;
}

function scopeArg(): SampleScope | undefined {
  if (!values.scope) return undefined;
  if (values.scope !== 'bundled' && values.scope !== 'local') throw new Error('--scope must be bundled or local');
  return values.scope;
}

function keepHistory(): number | undefined {
  if (values['keep-history'] !== undefined) {
    const n = Number(values['keep-history']);
    if (!Number.isInteger(n) || n < 1 || n > 90) throw new Error('--keep-history must be a whole number from 1 to 90');
    return n;
  }
  return values['keep-previous'] ? 1 : undefined;
}

function pastDay(): string | undefined {
  if (values.day === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.day) || Number.isNaN(Date.parse(`${values.day}T00:00:00Z`))) throw new Error('--day must be a UTC day, YYYY-MM-DD');
  return values.day;
}

/** --at: moments to read Bluesky round, in place of the strong earthquakes held. */
function momentsAsked(): PostMoment[] | undefined {
  if (!values.at?.length) return undefined;
  return values.at.map((v) => {
    if (Number.isNaN(Date.parse(v))) throw new Error('--at must be a time, ISO 8601');
    const time = new Date(v).toISOString();
    return { time, label: `the moment asked for (${time.slice(0, 16)} UTC)` };
  });
}

const pad = (s: string, n: number) => (s.length >= n ? s : s + ' '.repeat(n - s.length));

/** CVE IDs mentioned by other bundled samples, so subsets of related sources join up. */
/** CVE IDs a bundled sample of one endpoint mentions. */
function cvesInSample(sourceId: string, endpoint: string): string[] {
  const sample = loadSample(sourceId, endpoint);
  if (!sample || sample.scope !== 'bundled') return [];
  const res = need(sourceId).parse(endpoint, sample.body, { obtainedAt: new Date(sample.meta.capturedAt), lastModified: null });
  return res.records.flatMap((r) => extractCveIds(JSON.stringify(r)));
}

/**
 * CVE IDs the other bundled samples mention, so subsets join up: a
 * vulnerability on the exploited list keeps its CVE record, its scores and
 * its exploit evidence. An endpoint never keeps CVEs because of itself.
 */
function relatedCves(sourceId: string, endpoint: string): Set<string> {
  const ids = new Set<string>(PINNED_IDS);
  const from: [string, string][] = [
    ['cisa-kev', 'catalog'],
    ['cisa-csaf', 'documents'],
    ['cve-list', 'delta'],
    ['osv', 'space-software'],
    ['cve-list', 'records'],
  ];
  // Earlier days' scores keep the same vulnerabilities as today's.
  if (sourceId === 'epss' && endpoint !== 'scores') from.push(['epss', 'scores']);
  for (const [s, e] of from) if (!(s === sourceId && e === endpoint)) for (const id of cvesInSample(s, e)) ids.add(id);
  return ids;
}

/**
 * IPv4 addresses the other bundled samples list, so subsets join up: the
 * blocklist sample keeps every C2 address, and the network sample keeps
 * the range of every address either lists.
 */
function relatedIps(sourceId: string, c2Only = false): Set<string> {
  const from: [string, string][] = [
    ['c2intel-feeds', 'ips'],
    ['c2intel-feeds', 'domains'],
  ];
  if ((sourceId === 'ip-asn' || sourceId === 'ip-country') && !c2Only) from.push(['ipsum', 'list'], ['tor-exits', 'exits'], ['spamhaus-drop', 'ranges']);
  const ips = new Set<string>();
  for (const [s, e] of from) {
    const sample = loadSample(s, e);
    if (!sample || sample.scope !== 'bundled') continue;
    const res = need(s).parse(e, sample.body, { obtainedAt: new Date(sample.meta.capturedAt), lastModified: null });
    for (const r of res.records as { ip?: string | null; host?: string; kind?: string; cidr?: string }[]) {
      if (r.kind === 'ip' && r.host) ips.add(r.host);
      if (r.ip) ips.add(r.ip);
      // A DROP range: its first address, to learn which network (if any) announces it.
      if (r.kind === 'range' && r.cidr) {
        const c = cidrRange(r.cidr);
        if (c) ips.add(intToIpv4(c.start));
      }
    }
  }
  return ips;
}

/**
 * The set fetched one request each, worked out from the bundled samples
 * exactly as the running app works it out from its store.
 */
let wanted: CveInterest | null = null;
function interestFromSamples(): CveInterest {
  if (wanted) return wanted;
  const stores = memoryStores();
  const repos = reposFor(stores);
  ingestSamples(repos, SOURCES);
  const r = new StoreReader(repos, SOURCES, null, new Date(), true);
  wanted = { focus: recordsWanted(buildVulnIndex(r), PINNED_IDS), objects: conjunctionObjectsWanted(r, new Set()), moments: momentsAsked() ?? postMomentsWanted(r, new Date()), companies: companiesWanted(r) };
  stores.close();
  return wanted;
}

/** Retry only when the connection drops. HTTP errors are never retried. */
async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof EgressError && e.code === 'network' && attempt < 3) {
        console.log(`  ${label}: connection dropped (${e.message}); retrying in 8 s`);
        await new Promise((r) => setTimeout(r, 8_000));
        continue;
      }
      throw e;
    }
  }
}

/** Read a `curl -D` header dump: the last response block wins (proxies add their own). */
function readCurlHeaders(path: string): { status: number; headers: Record<string, string> } {
  const blocks = readFileSync(path, 'utf8')
    .split(/\r?\n\r?\n/)
    .map((b) => b.trim())
    .filter((b) => /^HTTP\/\S+ \d{3}/.test(b));
  const last = blocks.at(-1);
  if (!last) throw new Error(`${path} holds no HTTP response headers`);
  const [statusLine, ...lines] = last.split(/\r?\n/);
  const status = Number(/^HTTP\/\S+ (\d{3})/.exec(statusLine ?? '')?.[1]);
  const headers: Record<string, string> = {};
  for (const l of lines) {
    const i = l.indexOf(':');
    if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
  }
  return { status, headers };
}

const isoOrNull = (v: string | undefined) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

function summarise(source: DefinedSource, endpoint: string, meta: CaptureMeta, records: number, rejected: number) {
  const trunc = meta.truncation ? ` · subset: ${meta.truncation.kept}` : '';
  console.log(
    `  ✓ ${source.manifest.id}/${endpoint}: ${records} records, ${rejected} rejected, data time ${meta.dataTime ?? 'none'}, ` +
      `${(meta.bytes / 1024).toFixed(0)} KB${trunc}`,
  );
}

/**
 * --keep-raw <dir>: also write each response an assembled endpoint reads,
 * numbered, with an index of URLs and times. For building test fixtures on
 * this computer: raw responses can hold what a sample leaves out, so they
 * are never committed as they are.
 */
function keepRaw(): ((url: string, body: Uint8Array) => void) | undefined {
  const dir = values['keep-raw'];
  if (!dir) return undefined;
  mkdirSync(dir, { recursive: true });
  let k = 0;
  return (url, body) => {
    const file = `${String(++k).padStart(3, '0')}.raw`;
    writeFileSync(join(dir, file), body);
    appendFileSync(join(dir, 'index.tsv'), `${file}\t${new Date().toISOString()}\t${url}\n`);
  };
}

async function cmdCapture() {
  const target = args[0];
  const only = args[1];
  const skip = new Set((values.skip ?? '').split(',').filter(Boolean));
  const gateway = createGateway();
  const sources = target === 'all' ? SOURCES : [need(target)];
  // A lookup service is asked only about the fixed examples in its endpoints, and only when named on purpose.
  if (target !== 'all' && sources[0]!.manifest.lookup) {
    gateway.setLocalOnly(false);
    console.log(`  ! ${target} is a lookup service: capturing asks it about its endpoints' fixed examples.`);
  }
  let failed = 0;
  for (const source of sources) {
    if (skip.has(source.manifest.id)) continue;
    if (!credentialsPresent(source.manifest)) {
      console.log(`  – ${source.manifest.id}: needs ${source.manifest.auth.env.join(', ')}; skipped`);
      continue;
    }
    for (const endpoint of source.endpoints) {
      if (only && endpoint.name !== only) continue;
      try {
        const out = await withRetry(`${source.manifest.id}/${endpoint.name}`, () =>
          captureEndpoint(gateway, source, endpoint.name, {
            scope: scopeArg(),
            keepCves: relatedCves(source.manifest.id, endpoint.name),
            keepIps: relatedIps(source.manifest.id),
            keepNetworksOf: relatedIps(source.manifest.id, true),
            interest: interestFromSamples(),
            keepPrevious: keepHistory(),
            pastDay: pastDay(),
            onResponse: keepRaw(),
          }),
        );
        summarise(source, endpoint.name, out.meta, out.result.records.length, out.result.rejected.length);
        const failures = checkResult(endpoint, out.result, { obtainedAt: new Date(out.meta.capturedAt), pastDay: out.meta.pastDay });
        for (const f of failures) console.log(`    ! ${f.check}: ${f.message}`);
      } catch (e) {
        failed++;
        console.log(`  ✗ ${source.manifest.id}/${endpoint.name}: ${(e as Error).message}`);
      }
    }
  }
  process.exitCode = failed ? 1 : 0;
}

function cmdImport() {
  const [sourceId, endpointName, file] = args;
  const source = need(sourceId);
  if (!endpointName || !file) throw new Error('usage: import <source> <endpoint> <file> --url <url> [--headers <file>]');
  endpointOf(source, endpointName);
  if (!values.url) throw new Error('--url is required: the exact request that produced this file');
  const route = (values.route ?? 'direct') as CaptureMeta['route'];
  const h = values.headers ? readCurlHeaders(values.headers) : null;
  const serverDate = isoOrNull(h?.headers.date);
  const out = importCapture(source, endpointName, new Uint8Array(readFileSync(file)), {
    url: values.url,
    // Without headers, the file's own time is all we have: say so.
    capturedAt: serverDate ?? new Date().toISOString(),
    serverDate,
    httpStatus: h?.status ?? 200,
    contentType: h?.headers['content-type'] ?? null,
    lastModified: isoOrNull(h?.headers['last-modified']),
    route,
    scope: scopeArg(),
    keepCves: relatedCves(source.manifest.id, endpointName),
    keepIps: relatedIps(source.manifest.id),
    keepNetworksOf: relatedIps(source.manifest.id, true),
    notes: [values.notes, h ? `Captured with curl; capture time is the server's Date header.` : 'Imported without headers: capture time is the import time.']
      .filter(Boolean)
      .join(' '),
  });
  summarise(source, endpointName, out.meta, out.result.records.length, out.result.rejected.length);
}

async function cmdVerifyLive() {
  const gateway = createGateway();
  const wanted = args.length ? args.map(need) : SOURCES;
  let bad = 0;
  for (const source of wanted) {
    if (!credentialsPresent(source.manifest)) {
      console.log(`– ${pad(source.manifest.id, 22)} needs ${source.manifest.auth.env.join(', ')}`);
      continue;
    }
    for (const endpoint of source.endpoints) {
      if (endpoint.captureOnly) continue;
      const label = `${source.manifest.id}/${endpoint.name}`;
      try {
        const ctx = fetchContext(gateway, source, new Date());
        const url = await resolveUrl(endpoint, ctx);
        const res = await withRetry(label, () => gateway.fetch(source.manifest.id, url, { headers: endpoint.headers }));
        const obtainedAt = new Date(res.obtainedAt);
        const lm = res.headers['last-modified'];
        const result = source.parse(endpoint.name, res.body, { obtainedAt, lastModified: lm ? new Date(lm) : null });
        const failures = checkResult(endpoint, result, { obtainedAt });
        const age = result.dataTime ? formatAge((obtainedAt.getTime() - Date.parse(result.dataTime)) / 1000) : 'no data time';
        console.log(`${failures.length ? '!' : '✓'} ${pad(label, 34)} ${pad(String(result.records.length), 7)} records · data ${age} old`);
        for (const f of failures) console.log(`    ${f.check}: ${f.message}`);
        if (failures.length) bad++;
      } catch (e) {
        bad++;
        console.log(`✗ ${pad(label, 34)} ${(e as Error).message}`);
      }
    }
  }
  process.exitCode = bad ? 1 : 0;
}

function cmdList() {
  for (const s of SOURCES) {
    const m = s.manifest;
    const samples = listSamples(m.id);
    const sampleText = samples.length
      ? samples.map((x) => `${x.meta.endpoint}(${x.scope === 'bundled' ? 'B' : 'L'})`).join(' ')
      : 'no samples';
    console.log(`${pad(m.id, 20)} ${pad(m.milestone, 3)} ${pad(m.status, 12)} ${pad(m.licence.redistribution, 10)} ${sampleText}`);
  }
}

function cmdSamples() {
  for (const s of SOURCES) {
    for (const x of listSamples(s.manifest.id)) {
      const m = x.meta;
      console.log(
        `${pad(`${m.sourceId}/${m.endpoint}`, 34)} ${pad(x.scope, 8)} captured ${m.capturedAt.slice(0, 16)}Z · data ${m.dataTime?.slice(0, 16) ?? 'none'} · ` +
          `${(m.bytes / 1024).toFixed(0)} KB${m.truncation ? ' · subset' : ''}`,
      );
    }
  }
}

function cmdCheck() {
  let bad = 0;
  for (const s of SOURCES) {
    for (const x of listSamples(s.manifest.id)) {
      const sample = loadSample(s.manifest.id, x.meta.endpoint)!;
      const endpoint = endpointOf(s, x.meta.endpoint);
      const obtainedAt = new Date(sample.meta.capturedAt);
      const result = s.parse(endpoint.name, sample.body, {
        obtainedAt,
        lastModified: sample.meta.lastModified ? new Date(sample.meta.lastModified) : null,
      });
      const failures = checkResult(endpoint, result, { obtainedAt, pastDay: sample.meta.pastDay });
      console.log(`${failures.length ? '!' : '✓'} ${pad(`${s.manifest.id}/${endpoint.name}`, 34)} ${result.records.length} records`);
      for (const f of failures) console.log(`    ${f.check}: ${f.message}`);
      if (failures.length) bad++;
    }
  }
  process.exitCode = bad ? 1 : 0;
}

/** Shape fixtures let CI test parsers of sources whose samples cannot be committed. */
function cmdShapes() {
  for (const s of SOURCES) {
    for (const x of listSamples(s.manifest.id)) {
      if (x.scope !== 'local') continue;
      const endpoint = endpointOf(s, x.meta.endpoint);
      if (endpoint.constructedShape) {
        console.log(`  – ${s.manifest.id}/${endpoint.name}: not shaped from the sample: ${endpoint.constructedShape}`);
        continue;
      }
      const sample = loadSample(s.manifest.id, endpoint.name)!;
      let shaped: string;
      if (endpoint.format === 'json') shaped = JSON.stringify(shapeOfJson(JSON.parse(new TextDecoder().decode(sample.body))), null, 1);
      else if (endpoint.format === 'xml') shaped = shapeOfXml(new TextDecoder().decode(sample.body));
      else {
        console.log(`  – ${s.manifest.id}/${endpoint.name}: no shape writer for ${endpoint.format}`);
        continue;
      }
      const dir = join(SHAPE_FIXTURES_DIR, s.manifest.id);
      mkdirSync(dir, { recursive: true });
      const bytes = new TextEncoder().encode(shaped);
      const name = `${endpoint.name}.${endpoint.format}.shape${bytes.byteLength > 256 * 1024 ? '.gz' : ''}`;
      writeFileSync(join(dir, name), bytes.byteLength > 256 * 1024 ? gzipSync(bytes, { level: 9 }) : bytes);
      // The parser must still accept the fixture.
      const res = s.parse(endpoint.name, bytes, { obtainedAt: new Date(sample.meta.capturedAt), lastModified: null });
      console.log(`  ✓ ${s.manifest.id}/${basename(name)}: ${res.records.length} records parse from the shape`);
    }
  }
}

/** Fetch the captured files of one fusion replay, or all, through the egress gateway. */
async function cmdReplayCapture() {
  const target = args[0];
  if (!target) throw new Error('usage: replay-capture <id|all> [--refill]');
  const ids = target === 'all' ? replayIds() : [target];
  const refill = values.refill === true;
  const gateway = createGateway();
  for (const id of ids) {
    console.log(`${id}:`);
    await (refill ? refillReplay : captureReplay)(id, gateway, (line) => console.log(line));
  }
}

/**
 * Capture the Sentinel-2 look stored with a replay: at its first finding's
 * place and time, at the width its replay.json names under "look". Asks
 * the archive (a lookup service) on purpose, about the replay's place only.
 */
async function cmdLookCapture() {
  const target = args[0];
  if (!target) throw new Error('usage: look-capture <id|all>');
  const gateway = createGateway();
  gateway.setLocalOnly(false);
  for (const id of target === 'all' ? replayIds() : [target]) {
    const spec = JSON.parse(readFileSync(join(REPLAYS_DIR, id, 'replay.json'), 'utf8')) as { title: string; place: string; look?: { km: 5 | 10 | 20 } };
    if (!spec.look) {
      if (target !== 'all') console.log(`${id}: its replay.json asks for no look`);
      continue;
    }
    const f = runReplay(id, GEO).findings[0];
    if (!f?.location) {
      console.log(`${id}: no finding with a place to look at`);
      continue;
    }
    console.log(`${id}: ${f.location.lat}, ${f.location.lon} at ${f.time}, ${spec.look.km} km`);
    await captureLook(gateway, { replayId: id, title: spec.title, placeName: spec.place, place: f.location, at: f.time, km: spec.look.km }, REPLAYS_DIR, (line) => console.log(line));
  }
}

/**
 * Capture the cloud readings stored with a fire replay: NOAA-20's passes
 * over its finding's place in the day before its first hotspots (NASA's
 * catalogue), and Meteosat's hourly scan nearest each, cut around the
 * place. Needs the EUMETSAT sign-in; asks about the replay's place only.
 */
async function cmdCloudCapture() {
  const target = args[0];
  if (!target) throw new Error('usage: cloud-capture <id|all>');
  const gateway = createGateway();
  gateway.setLocalOnly(false);
  for (const id of target === 'all' ? replayIds() : [target]) {
    const spec = JSON.parse(readFileSync(join(REPLAYS_DIR, id, 'replay.json'), 'utf8')) as { title: string; place: string; rule: string };
    if (spec.rule !== 'fire') {
      if (target !== 'all') console.log(`${id}: not a fire replay`);
      continue;
    }
    const f = runReplay(id, GEO).findings[0];
    if (!f?.location) {
      console.log(`${id}: no finding with a place`);
      continue;
    }
    console.log(`${id}: ${f.location.lat}, ${f.location.lon}, first hotspots ${f.time}`);
    await captureCloud(gateway, { replayId: id, title: spec.title, placeName: spec.place, place: f.location, findingTime: f.time }, REPLAYS_DIR, (line) => console.log(line));
  }
}

/** Run one fusion replay, or all, from the files captured for it: nothing is fetched. */
function cmdReplay() {
  const target = args[0];
  if (!target) throw new Error('usage: replay <id|all>');
  for (const id of target === 'all' ? replayIds() : [target]) {
    const r = runReplay(id, GEO);
    console.log(`${id}: ${r.passed ? 'passed' : 'FAILED'} (${r.control ? 'control: expects no finding' : `expects ${(r.expected ?? []).join(' and ')}`})`);
    for (const f of r.findings) {
      console.log(`  finding ${f.headline} · ${f.label} · ${f.time}${f.place ? ` · ${f.place}` : ''}`);
      for (const p of f.pieces) console.log(`    ${p.role} ${p.kind}${p.counted ? '' : ' (not counted)'}: ${p.label}${p.distanceKm !== null ? ` · ${p.distanceKm} km` : ''}${p.baseRate ? ` · ${p.baseRate}` : ''}`);
      for (const n of f.notes) console.log(`    note: ${n}`);
    }
    for (const e of r.examined) {
      console.log(`  ${e.rule}: ${e.anchors} examined, ${e.findings} findings`);
      for (const x of e.reasons) console.log(`    ${x.count} × ${x.text}`);
      for (const w of e.without.slice(0, 8)) console.log(`    · ${w.time} ${w.label}: ${w.reasons.join(' | ')}`);
    }
  }
}

const commands: Record<string, () => unknown> = {
  replay: cmdReplay,
  list: cmdList,
  samples: cmdSamples,
  capture: cmdCapture,
  import: cmdImport,
  'verify-live': cmdVerifyLive,
  check: cmdCheck,
  shapes: cmdShapes,
  'replay-capture': cmdReplayCapture,
  'look-capture': cmdLookCapture,
  'cloud-capture': cmdCloudCapture,
};

const run = command ? commands[command] : undefined;
if (!run) {
  console.error(`usage: cli <${Object.keys(commands).join('|')}> ...`);
  process.exit(2);
}
try {
  await run();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
