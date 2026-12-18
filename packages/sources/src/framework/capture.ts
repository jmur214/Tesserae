/**
 * Capturing real samples.
 *
 * `captureEndpoint` fetches through the egress gateway and stores the body
 * byte-exact with its capture record. `importCapture` records a response
 * obtained some other way (for example with curl), saying so in its route.
 */
import type { DefinedSource } from './define';
import type { EgressGateway } from './egress';
import { type CaptureMeta, type SampleScope, archiveSample, writeSample } from './samples';
import type { AssembleContext, CveInterest, Endpoint, FetchContext, ParseResult, SecretKeeper } from './types';

export function defaultScope(source: DefinedSource): SampleScope {
  return source.manifest.licence.redistribution === 'bundled' ? 'bundled' : 'local';
}

export function endpointOf(source: DefinedSource, name: string): Endpoint {
  const e = source.endpoints.find((x) => x.name === name);
  if (!e) throw new Error(`${source.manifest.id} has no endpoint "${name}". It has: ${source.endpoints.map((x) => x.name).join(', ')}`);
  return e;
}

const NO_INTEREST: CveInterest = { focus: new Set() };

let keeper: SecretKeeper | undefined;

/** Where sources keep credentials they renew themselves: set once by the server and the command line, from user.db. */
export function useSecretKeeper(k: SecretKeeper | undefined): void {
  keeper = k;
}

export function fetchContext(
  gateway: EgressGateway,
  source: DefinedSource,
  now: Date,
  interest: CveInterest = NO_INTEREST,
  onResponse?: (url: string, body: Uint8Array) => void,
): AssembleContext {
  const fetchBytes = async (url: string) => {
    const body = (await gateway.fetch(source.manifest.id, url)).body;
    onResponse?.(url, body);
    return body;
  };
  return {
    now,
    interest,
    secret: (name) => process.env[name],
    ...(keeper ? { keeper } : {}),
    fetchBytes,
    request: async (url, init) => {
      const r = await gateway.fetch(source.manifest.id, url, init);
      return { status: r.status, headers: r.headers, body: r.body };
    },
    fetchText: async (url) => new TextDecoder().decode(await fetchBytes(url)),
    readSocket: (url, onMessage, opts) => gateway.socket(source.manifest.id, url, onMessage, opts),
    streamBytes: async (url) => {
      const r = await gateway.stream(source.manifest.id, url);
      const lm = r.headers['last-modified'];
      return { body: resuming(gateway, source.manifest.id, url, r.body, r.bytes, r.headers['content-encoding']), bytes: r.bytes, url: r.url, lastModified: lm ? new Date(lm).toISOString() : null };
    },
  };
}

/** How many times one transfer is taken up again after the connection drops. */
const RESUMES = 4;

/**
 * A body of gigabytes that is cut off part-way (a connection reset) is
 * asked for again from the byte reached, when the server stated the length
 * and sent the bytes unencoded. The server must answer with exactly that
 * range of the same length, or the transfer fails as before: bytes are
 * never guessed or repeated.
 */
async function* resuming(
  gateway: EgressGateway,
  sourceId: string,
  url: string,
  first: AsyncIterable<Uint8Array>,
  total: number | null,
  encoding: string | undefined,
): AsyncGenerator<Uint8Array> {
  let got = 0;
  let body = first;
  for (let attempt = 0; ; attempt++) {
    try {
      for await (const chunk of body) {
        got += chunk.length;
        yield chunk;
      }
      return;
    } catch (err) {
      if (total === null || encoding || got >= total || attempt >= RESUMES) throw err;
      const next = await gateway.stream(sourceId, url, { headers: { range: `bytes=${got}-` } });
      const range = next.headers['content-range'] ?? '';
      if (next.status !== 206 || next.headers['content-encoding'] || range !== `bytes ${got}-${total - 1}/${total}`) {
        throw new Error(`${url} was cut off at ${got} of ${total} bytes (${(err as Error).message}), and the server would not send the rest (HTTP ${next.status}, ${range || 'no range'}).`, { cause: err });
      }
      body = next.body;
    }
  }
}

export async function resolveUrl(endpoint: Endpoint, ctx: FetchContext): Promise<string> {
  return typeof endpoint.url === 'string' ? endpoint.url : await endpoint.url(ctx);
}

export interface CaptureOutcome {
  meta: CaptureMeta;
  result: ParseResult;
}

export interface CaptureOptions {
  now?: Date;
  scope?: SampleScope;
  /** CVE IDs other bundled samples mention, kept when a subset is taken. */
  keepCves?: ReadonlySet<string>;
  /** IPv4 addresses other bundled samples list, kept when a subset is taken. */
  keepIps?: ReadonlySet<string>;
  /** Addresses whose whole network a subset keeps. */
  keepNetworksOf?: ReadonlySet<string>;
  /** For endpoints that fetch per vulnerability. Defaults to keepCves for both sets. */
  interest?: CveInterest;
  /**
   * Keep this many earlier captures in history/ before replacing the sample,
   * so a start from samples can record real change between two captures.
   */
  keepPrevious?: number;
  /** Sees each response an assembled endpoint reads, to build test fixtures from. */
  onResponse?: (url: string, body: Uint8Array) => void;
  /** An earlier UTC day for an endpoint that reads by day (see AssembleContext.pastDay). */
  pastDay?: string;
}

export async function captureEndpoint(
  gateway: EgressGateway,
  source: DefinedSource,
  endpointName: string,
  opts: CaptureOptions = {},
): Promise<CaptureOutcome> {
  const endpoint = endpointOf(source, endpointName);
  const now = opts.now ?? new Date();
  const keep = opts.keepCves ?? new Set<string>();
  const ctx = fetchContext(gateway, source, now, opts.interest ?? { focus: keep }, opts.onResponse);
  if (opts.pastDay !== undefined) {
    if (!endpoint.assemble) throw new Error(`${source.manifest.id}/${endpointName} does not read by day: --day does not apply`);
    ctx.pastDay = opts.pastDay;
  }
  if ((opts.scope ?? defaultScope(source)) === 'bundled') ctx.forRepository = true;
  if (endpoint.assemble) {
    const capturedAt = new Date().toISOString();
    const a = await endpoint.assemble(ctx);
    return importCapture(source, endpointName, a.body, {
      url: a.url,
      capturedAt,
      serverDate: null,
      httpStatus: 200,
      contentType: a.contentType ?? 'application/zip',
      lastModified: null,
      route: 'direct',
      notes: a.notes,
      scope: opts.scope,
      keepCves: opts.keepCves,
      keepIps: opts.keepIps,
      keepNetworksOf: opts.keepNetworksOf,
      keepPrevious: opts.keepPrevious,
      pastDay: opts.pastDay,
    });
  }
  const url = await resolveUrl(endpoint, ctx);
  const res = await gateway.fetch(source.manifest.id, url, { headers: endpoint.headers });
  return importCapture(source, endpointName, res.body, {
    url: res.url,
    capturedAt: res.obtainedAt,
    serverDate: res.serverDate,
    httpStatus: res.status,
    contentType: res.contentType,
    lastModified: res.headers['last-modified'] ? new Date(res.headers['last-modified']).toISOString() : null,
    route: 'direct',
    scope: opts.scope,
    keepCves: opts.keepCves,
    keepIps: opts.keepIps,
    keepNetworksOf: opts.keepNetworksOf,
    keepPrevious: opts.keepPrevious,
  });
}

export interface ImportInfo {
  url: string;
  capturedAt: string;
  serverDate: string | null;
  httpStatus: number;
  contentType: string | null;
  lastModified: string | null;
  route: CaptureMeta['route'];
  truncation?: CaptureMeta['truncation'];
  notes?: string;
  scope?: SampleScope;
  keepCves?: ReadonlySet<string>;
  keepIps?: ReadonlySet<string>;
  keepNetworksOf?: ReadonlySet<string>;
  keepPrevious?: number;
  /** The earlier day an endpoint that reads by day was asked for. */
  pastDay?: string;
}

export function importCapture(source: DefinedSource, endpointName: string, received: Uint8Array, info: ImportInfo): CaptureOutcome {
  const endpoint = endpointOf(source, endpointName);
  const scope = info.scope ?? defaultScope(source);
  if (info.route === 'intermediary' && scope === 'bundled') {
    throw new Error('Captures made through an intermediary are not byte-exact and may be stale. They are never bundled.');
  }
  // A body too large to commit is reduced to a recorded subset, bundled samples only.
  let body = received;
  let truncation = info.truncation ?? null;
  if (scope === 'bundled' && endpoint.bundleSubset && !truncation) {
    const sub = endpoint.bundleSubset(received, {
      keepCves: info.keepCves ?? new Set(),
      keepIps: info.keepIps ?? new Set(),
      keepNetworksOf: info.keepNetworksOf ?? new Set(),
    });
    if (sub) {
      body = sub.body;
      truncation = { kept: sub.kept, original: sub.original };
    }
  }
  // Parse first: a capture that does not parse is not stored.
  const result = source.parse(endpointName, body, {
    obtainedAt: new Date(info.capturedAt),
    lastModified: info.lastModified ? new Date(info.lastModified) : null,
  });
  // Only a capture that parsed moves the current sample into history.
  if (info.keepPrevious) archiveSample(scope, source.manifest.id, endpointName, info.keepPrevious);
  const meta = writeSample(
    scope,
    {
      sourceId: source.manifest.id,
      endpoint: endpointName,
      url: info.url,
      capturedAt: info.capturedAt,
      serverDate: info.serverDate,
      httpStatus: info.httpStatus,
      contentType: info.contentType,
      lastModified: info.lastModified,
      route: info.route,
      truncation,
      dataTime: result.dataTime,
      ...(info.pastDay ? { pastDay: info.pastDay } : {}),
      ...(info.notes ? { notes: info.notes } : {}),
    },
    endpoint.sample,
    body,
  );
  return { meta, result };
}
