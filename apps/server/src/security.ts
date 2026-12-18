/**
 * The page may load only from its own origin, and when the app listens
 * beyond loopback every API call needs a session made with the passphrase.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db';

/**
 * Nothing loads from any other origin: no fonts, map tiles, scripts or
 * analytics. Workers come from blob: because the map library starts them so.
 * The page itself gets a fresh nonce on every response, so the one <style>
 * element the dialog library writes (its scroll lock) is allowed and
 * nothing else inline is.
 */
export function contentSecurityPolicy(nonce?: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    nonce ? `style-src 'self' 'nonce-${nonce}'` : "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export const CONTENT_SECURITY_POLICY = contentSecurityPolicy();

const nonces = new WeakMap<FastifyRequest, string>();

/** A nonce for this response only. Never reused, never cached. */
export function issueNonce(req: FastifyRequest): string {
  const n = randomBytes(18).toString('base64');
  nonces.set(req, n);
  return n;
}

const policies = new WeakMap<FastifyRequest, string>();

/**
 * An exported page: nothing may load at all, its one style element carries
 * this response's nonce, and only this app's own pages may frame it (to print it).
 */
export function exportPolicy(req: FastifyRequest): string {
  const n = randomBytes(18).toString('base64');
  policies.set(req, ["default-src 'none'", `style-src 'nonce-${n}'`, "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'"].join('; '));
  return n;
}

export function securityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (req, reply) => {
    reply.header('content-security-policy', policies.get(req) ?? contentSecurityPolicy(nonces.get(req)));
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('cross-origin-resource-policy', 'same-origin');
    // Geolocation only for this app's own pages: the pass planner can ask the device where the receiver is, and the answer stays in the browser.
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()');
  });
}

/**
 * Requests that change something must come from this app's own pages.
 * Browsers say where a request came from (Sec-Fetch-Site, Origin); another
 * site's page could otherwise send a plain POST to a server on loopback.
 * Tools that send neither header, such as curl, are not browsers and pass.
 */
export function sameOriginWrites(app: FastifyInstance): void {
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const site = req.headers['sec-fetch-site'];
    const origin = req.headers.origin;
    const hostOf = (o: string) => {
      try {
        return new URL(o).host;
      } catch {
        return null;
      }
    };
    // Host only, not scheme: behind a TLS proxy the server itself sees plain HTTP.
    const crossSite = (site !== undefined && site !== 'same-origin' && site !== 'none') || (origin !== undefined && hostOf(origin) !== req.headers.host);
    if (crossSite) return reply.code(403).send({ error: 'cross-site-request', message: 'Changes are accepted only from this app’s own pages.' });
  });
}

const COOKIE = 'tesserae_session';
const SESSION_DAYS = 30;

function sessionKey(user: DB): Buffer {
  const row = user.prepare("SELECT value FROM settings WHERE key = 'session_key'").get() as { value: string } | undefined;
  if (row) return Buffer.from(row.value, 'hex');
  const key = randomBytes(32);
  user.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('session_key', ?, ?)").run(key.toString('hex'), new Date().toISOString());
  return key;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

function readCookie(req: FastifyRequest, name: string): string | null {
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Require a passphrase session for the API. Health stays open so a monitor can see the app is up. */
export function passphraseGate(app: FastifyInstance, passphrase: string, user: DB): void {
  const key = sessionKey(user);
  const sign = (issued: string) => createHmac('sha256', key).update(`session:${issued}`).digest('hex');
  const failures: number[] = [];

  const valid = (req: FastifyRequest): boolean => {
    const token = readCookie(req, COOKIE);
    if (!token) return false;
    const [issued, mac] = token.split('.');
    if (!issued || !mac) return false;
    const expected = sign(issued);
    if (mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return false;
    return Date.now() - Number(issued) < SESSION_DAYS * 86_400_000;
  };

  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.url === '/api/health' || req.url === '/api/session') return;
    if (!valid(req)) return reply.code(401).send({ error: 'passphrase-required' });
  });

  app.post<{ Body: { passphrase?: unknown } }>('/api/session', async (req, reply) => {
    const now = Date.now();
    while (failures.length && now - failures[0]! > 15 * 60_000) failures.shift();
    if (failures.length >= 10) return reply.code(429).send({ error: 'too-many-attempts' });
    const given = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
    if (!timingSafeEqual(digest(given), digest(passphrase))) {
      failures.push(now);
      return reply.code(401).send({ error: 'wrong-passphrase' });
    }
    const issued = String(now);
    reply.header(
      'set-cookie',
      `${COOKIE}=${issued}.${sign(issued)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86_400}`,
    );
    return { ok: true };
  });
}
