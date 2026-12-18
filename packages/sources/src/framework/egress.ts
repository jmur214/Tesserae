/**
 * The egress gateway: the only code allowed to open an outbound connection.
 *
 * - Allowlist: a source may contact only the hosts its manifest names.
 *   Redirects are followed by hand so every hop is checked.
 * - Rate budget per host, from each source's stated limits.
 * - Halt on error for sources that block clients who retry (CelesTrak).
 * - Investigation guard: a host under investigation can never be contacted,
 *   whichever source asks (PLAN.md, section 3.5).
 * - Local only: lookup services learn what you look up, so one switch stops
 *   them all. It starts on.
 * - Secrets are filled into URLs at the last moment and never appear in
 *   anything returned for storage or logging.
 * - A request that sends a body (a sign-in renewal, a processing job) is
 *   never redirected: a server that moves it elsewhere is refused.
 * - A sign-in that steps through a login page asks for its redirects back
 *   (each next step is a new request, checked again) and carries its own
 *   cookies, held in memory for that sign-in only and never returned.
 */
import { EnvHttpProxyAgent, fetch as undiciFetch, WebSocket as UndiciWebSocket, type Dispatcher } from 'undici';
import type { SourceManifest } from '@tesserae/core';

/** How a WebSocket read ended: stopped by its reader, closed by the server, or at the timeout. */
export interface SocketRead {
  ended: 'stopped' | 'closed' | 'timeout';
  code?: number;
  messages: number;
  /** Characters received (the stream is text). */
  bytes: number;
}

/** The little of a WebSocket the gateway uses; tests pass a fake. */
export interface WebSocketInstance {
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  close(): void;
}
export type WebSocketLike = new (url: string, init: { headers: Record<string, string>; dispatcher?: Dispatcher }) => WebSocketInstance;

export interface HostPolicy {
  /** Minimum gap between requests to this host. */
  minIntervalMs: number;
  /** Hard cap per rolling hour. */
  maxPerHour?: number;
  /** Stop contacting the host after any HTTP error until reset by a person. */
  haltOnHttpError?: boolean;
}

export const DEFAULT_HOST_POLICY: HostPolicy = { minIntervalMs: 1000 };

export type EgressErrorCode =
  | 'host-not-allowed'
  | 'investigated-host'
  | 'local-only'
  | 'rate-limited'
  | 'halted'
  | 'missing-secret'
  | 'http'
  | 'network';

export class EgressError extends Error {
  constructor(
    readonly code: EgressErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'EgressError';
  }
}

export interface EgressResponse {
  status: number;
  contentType: string | null;
  /** The responding server's Date header, as ISO. */
  serverDate: string | null;
  headers: Record<string, string>;
  body: Uint8Array;
  /** The final URL, with secrets replaced by their placeholders. */
  url: string;
  obtainedAt: string;
}

/** What a request may carry beyond the URL. The body is sent and never stored or logged. */
export interface EgressRequest {
  headers?: Record<string, string>;
  accept?: string;
  /** GET unless set. */
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: string;
  /** 'manual': a redirect is answered back (status and location), not followed, whatever the method. */
  redirect?: 'manual';
  /** Cookies for one sign-in: sent to, and taken from, each host it reaches. */
  cookies?: CookieJar;
}

/**
 * The cookies of one sign-in, by host, in memory only. Only name and value
 * are kept: every cookie here is the host's own, and one cleared by the
 * server (an empty value, Max-Age=0, or an expiry in the past) is dropped.
 */
export class CookieJar {
  private readonly byHost = new Map<string, Map<string, string>>();

  header(host: string): string | undefined {
    const jar = this.byHost.get(host.toLowerCase());
    return jar?.size ? [...jar].map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
  }

  take(host: string, setCookies: readonly string[]): void {
    const key = host.toLowerCase();
    const jar = this.byHost.get(key) ?? new Map<string, string>();
    for (const line of setCookies) {
      const [pair = '', ...attrs] = line.split(';');
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const cleared = !value || attrs.some((a) => /^\s*max-age\s*=\s*0*\s*$/i.test(a) || (/^\s*expires\s*=/i.test(a) && Date.parse(a.split('=').slice(1).join('=')) < Date.now()));
      if (cleared) jar.delete(name);
      else jar.set(name, value);
    }
    this.byHost.set(key, jar);
  }

  /** How many cookies are held for a host (for tests). */
  count(host: string): number {
    return this.byHost.get(host.toLowerCase())?.size ?? 0;
  }
}

export interface EgressOptions {
  userAgent?: string;
  /** Override for tests. */
  fetchImpl?: typeof undiciFetch;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Override for tests. */
  webSocketImpl?: WebSocketLike;
}

const DEFAULT_USER_AGENT = 'Mozilla/5.0 (compatible; osint-collector/0.1; receive-only)';
const PLACEHOLDER = /\{([A-Z][A-Z0-9_]*)\}/g;
/** Query parameters that make a redirect URL a short-lived credential (S3, GitHub release assets). */
const SIGNED_QUERY = /[?&][^=&]*(token|key|sig|signature|credential|expires|policy)[^=&]*=/i;

export class EgressGateway {
  private readonly hostSources = new Map<string, Set<string>>();
  private readonly policies = new Map<string, HostPolicy>();
  private readonly history = new Map<string, number[]>();
  private readonly halted = new Map<string, string>();
  private readonly investigated = new Set<string>();
  private readonly lookups = new Set<string>();
  private localOnly = true;
  private readonly dispatcher: Dispatcher | undefined;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof undiciFetch;
  private readonly env: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;
  private readonly webSocketImpl: WebSocketLike | undefined;

  constructor(opts: EgressOptions = {}) {
    this.env = opts.env ?? process.env;
    this.webSocketImpl = opts.webSocketImpl;
    this.userAgent = opts.userAgent ?? this.env.TESSERAE_USER_AGENT ?? DEFAULT_USER_AGENT;
    this.fetchImpl = opts.fetchImpl ?? undiciFetch;
    this.timeoutMs = opts.timeoutMs ?? 90_000;
    const proxied = this.env.HTTPS_PROXY ?? this.env.https_proxy;
    this.dispatcher = proxied ? new EnvHttpProxyAgent() : undefined;
  }

  register(manifest: SourceManifest, policies: Record<string, HostPolicy> = {}): void {
    for (const host of manifest.hosts) {
      const key = host.toLowerCase();
      if (!this.hostSources.has(key)) this.hostSources.set(key, new Set());
      this.hostSources.get(key)!.add(manifest.id);
      const p = policies[host];
      if (p) this.policies.set(key, p);
    }
  }

  allowedHosts(): string[] {
    return [...this.hostSources.keys()].sort();
  }

  /**
   * Mark a source as a lookup service: one asked about a particular
   * indicator, which therefore learns what you are interested in. While
   * local-only is on (the default), none may be contacted.
   */
  markLookup(sourceId: string): void {
    this.lookups.add(sourceId);
  }

  isLookup(sourceId: string): boolean {
    return this.lookups.has(sourceId);
  }

  setLocalOnly(on: boolean): void {
    this.localOnly = on;
  }

  isLocalOnly(): boolean {
    return this.localOnly;
  }

  /** Hosts under investigation now. */
  investigatedHosts(): string[] {
    return [...this.investigated].sort();
  }

  /** Mark a host as under investigation. Nothing may contact it or its subdomains. */
  guardInvestigatedHost(host: string): void {
    this.investigated.add(host.toLowerCase().replace(/\.$/, ''));
  }

  releaseInvestigatedHost(host: string): void {
    this.investigated.delete(host.toLowerCase().replace(/\.$/, ''));
  }

  /** Pause a host, for example one restored from the database after a restart. */
  halt(host: string, reason: string): void {
    this.halted.set(host.toLowerCase(), reason);
  }

  haltedHosts(): { host: string; reason: string }[] {
    return [...this.halted].map(([host, reason]) => ({ host, reason }));
  }

  isHalted(host: string): string | null {
    return this.halted.get(host.toLowerCase()) ?? null;
  }

  resetHalt(host: string): void {
    this.halted.delete(host.toLowerCase());
  }

  /** Check a URL against every rule without contacting anything. */
  check(sourceId: string, url: string): void {
    const host = new URL(url).hostname.toLowerCase();
    for (const h of this.investigated) {
      if (host === h || host.endsWith('.' + h)) {
        throw new EgressError('investigated-host', `Refused: ${host} is under investigation and must never be contacted.`);
      }
    }
    if (this.localOnly && this.lookups.has(sourceId)) {
      throw new EgressError('local-only', `Refused: "${sourceId}" is a lookup service and local-only is on.`);
    }
    const sources = this.hostSources.get(host);
    if (!sources?.has(sourceId)) {
      throw new EgressError('host-not-allowed', `Refused: source "${sourceId}" may not contact ${host}.`);
    }
    const why = this.halted.get(host);
    if (why) throw new EgressError('halted', `Halted: ${host} is paused after an error (${why}). A person must reset it.`);
  }

  /** Fill `{ENV}` placeholders. Returns the request URL and the storable one. */
  fillSecrets(template: string): { request: string; stored: string } {
    const request = template.replace(PLACEHOLDER, (_, name: string) => {
      const v = this.env[name];
      if (!v) throw new EgressError('missing-secret', `This request needs ${name}, which is not set.`);
      return encodeURIComponent(v);
    });
    return { request, stored: template };
  }

  async fetch(sourceId: string, urlTemplate: string, init: EgressRequest = {}): Promise<EgressResponse> {
    const { res, url } = await this.open(sourceId, urlTemplate, init, this.timeoutMs);
    const body = new Uint8Array(await res.arrayBuffer());
    const obtainedAt = new Date().toISOString();
    const headerRecord = this.headersOf(res);
    return {
      status: res.status,
      contentType: res.headers.get('content-type'),
      serverDate: headerRecord.date ? new Date(headerRecord.date).toISOString() : null,
      headers: headerRecord,
      body,
      url,
      obtainedAt,
    };
  }

  /**
   * The same checks, budget and redirect handling as fetch, for a body too
   * large to hold in memory (a day's flight archive is gigabytes). The body
   * is read as it arrives; the timeout covers the whole transfer.
   */
  async stream(
    sourceId: string,
    urlTemplate: string,
    init: Omit<EgressRequest, 'method' | 'body'> & { timeoutMs?: number } = {},
  ): Promise<Omit<EgressResponse, 'body'> & { bytes: number | null; body: AsyncIterable<Uint8Array> }> {
    const { res, host, url } = await this.open(sourceId, urlTemplate, init, init.timeoutMs ?? 30 * 60_000);
    if (!res.body) throw new EgressError('network', `${host} sent no body.`);
    const obtainedAt = new Date().toISOString();
    const headerRecord = this.headersOf(res);
    const length = Number(res.headers.get('content-length'));
    return {
      status: res.status,
      contentType: res.headers.get('content-type'),
      serverDate: headerRecord.date ? new Date(headerRecord.date).toISOString() : null,
      headers: headerRecord,
      body: res.body as AsyncIterable<Uint8Array>,
      bytes: Number.isFinite(length) && length > 0 ? length : null,
      url,
      obtainedAt,
    };
  }

  /** Every request goes through here: rules, budget, then redirects followed by hand so each hop is checked. */
  private async open(sourceId: string, urlTemplate: string, init: EgressRequest, timeoutMs: number): Promise<{ res: Awaited<ReturnType<typeof undiciFetch>>; host: string; url: string }> {
    const method = init.method ?? 'GET';
    const { request, stored } = this.fillSecrets(urlTemplate);
    let current = request;
    let storedCurrent = stored;

    for (let hop = 0; hop < 6; hop++) {
      this.check(sourceId, current);
      const host = new URL(current).hostname.toLowerCase();
      await this.takeBudget(host);

      const headers: Record<string, string> = {
        'user-agent': this.userAgent,
        accept: init.accept ?? '*/*',
        'accept-encoding': 'gzip, br',
      };
      for (const [k, v] of Object.entries(init.headers ?? {})) {
        headers[k.toLowerCase()] = v.replace(PLACEHOLDER, (_, name: string) => {
          const s = this.env[name];
          if (!s) throw new EgressError('missing-secret', `This request needs ${name}, which is not set.`);
          return s;
        });
      }
      const cookie = init.cookies?.header(host);
      if (cookie) headers.cookie = cookie;

      let res: Awaited<ReturnType<typeof undiciFetch>>;
      try {
        res = await this.fetchImpl(current, {
          method,
          headers,
          ...(init.body !== undefined ? { body: init.body } : {}),
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
          ...(this.dispatcher ? { dispatcher: this.dispatcher } : {}),
        });
      } catch (err) {
        throw new EgressError('network', `Could not reach ${host}: ${(err as Error).message}`);
      }
      if (init.cookies) init.cookies.take(host, res.headers.getSetCookie?.() ?? []);

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        // Asked for: the caller takes the next step itself, as a new request checked like any other.
        if (init.redirect === 'manual') return { res, host, url: storedCurrent };
        if (method !== 'GET') {
          await res.body?.cancel();
          throw new EgressError('http', `${host} redirected a ${method} request, which is never followed.`, res.status);
        }
        const next = new URL(res.headers.get('location')!, current).toString();
        await res.body?.cancel();
        current = next;
        // A redirect target is a fresh URL from the server: it carries no placeholders.
        storedCurrent = SIGNED_QUERY.test(new URL(next).search) ? next.split('?')[0] + '?[signed]' : next;
        continue;
      }

      if (res.status >= 400) {
        await res.body?.cancel();
        if (this.policies.get(host)?.haltOnHttpError) {
          this.halted.set(host, `HTTP ${res.status} at ${new Date().toISOString()}`);
        }
        throw new EgressError('http', `${host} answered HTTP ${res.status}.`, res.status);
      }
      return { res, host, url: storedCurrent };
    }
    throw new EgressError('network', 'Too many redirects.');
  }

  /**
   * Read a WebSocket (Bluesky's public post stream) through the same checks
   * and budget as a request. Nothing is ever sent on it: the URL asks for
   * what is wanted. Each message is handed over as it arrives, so a slow
   * reader slows the stream instead of filling memory; the handler returns
   * 'stop' to close it. Resolves when stopped, when the server closes, or at
   * the timeout; a connection that never opens is a network error.
   */
  async socket(sourceId: string, urlTemplate: string, onMessage: (data: string) => 'stop' | void, opts: { timeoutMs?: number } = {}): Promise<SocketRead> {
    const { request } = this.fillSecrets(urlTemplate);
    this.check(sourceId, request);
    const host = new URL(request).hostname.toLowerCase();
    await this.takeBudget(host);
    const Impl = this.webSocketImpl ?? (UndiciWebSocket as unknown as WebSocketLike);
    const timeoutMs = opts.timeoutMs ?? 15 * 60_000;
    return new Promise<SocketRead>((resolve, reject) => {
      let ws: WebSocketInstance;
      try {
        ws = new Impl(request, { headers: { 'user-agent': this.userAgent }, ...(this.dispatcher ? { dispatcher: this.dispatcher } : {}) });
      } catch (err) {
        reject(new EgressError('network', `Could not reach ${host}: ${(err as Error).message}`));
        return;
      }
      let opened = false;
      let messages = 0;
      let bytes = 0;
      let settled = false;
      const end = (r: SocketRead | EgressError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // Already closing.
        }
        if (r instanceof EgressError) reject(r);
        else resolve(r);
      };
      const timer = setTimeout(() => end({ ended: 'timeout', messages, bytes }), timeoutMs);
      ws.onopen = () => {
        opened = true;
      };
      ws.onmessage = (ev) => {
        if (settled) return;
        const data = typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer);
        messages++;
        bytes += data.length;
        let said: 'stop' | void;
        try {
          said = onMessage(data);
        } catch (err) {
          end(new EgressError('network', `${host}: ${(err as Error).message}`));
          return;
        }
        if (said === 'stop') end({ ended: 'stopped', messages, bytes });
      };
      ws.onerror = () => {
        if (!opened) end(new EgressError('network', `Could not open a stream from ${host}.`));
      };
      ws.onclose = (ev) => end({ ended: 'closed', code: ev.code, messages, bytes });
    });
  }

  private headersOf(res: Awaited<ReturnType<typeof undiciFetch>>): Record<string, string> {
    const headerRecord: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      if (!/^(set-cookie|authorization)$/i.test(k)) headerRecord[k] = v;
    });
    return headerRecord;
  }

  private async takeBudget(host: string): Promise<void> {
    const policy = this.policies.get(host) ?? DEFAULT_HOST_POLICY;
    const now = Date.now();
    const times = (this.history.get(host) ?? []).filter((t) => now - t < 3_600_000);
    if (policy.maxPerHour !== undefined && times.length >= policy.maxPerHour) {
      throw new EgressError('rate-limited', `Hourly budget for ${host} is spent (${policy.maxPerHour} per hour).`);
    }
    // The slot is reserved before waiting, so requests made at the same time
    // queue one interval apart instead of all seeing the same last request.
    const last = times.at(-1);
    const slot = last === undefined ? now : Math.max(now, last + policy.minIntervalMs);
    times.push(slot);
    this.history.set(host, times);
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  }
}
