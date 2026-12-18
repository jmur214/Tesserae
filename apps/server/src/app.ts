import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants as zlib } from 'node:zlib';
import fastifyCompress from '@fastify/compress';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { ApiHealth, ApiMode, ApiSources } from '@tesserae/core';
import { getSource, type DefinedSource, type EgressGateway } from '@tesserae/sources';
import type { Config } from './config';
import type { Stores } from './db';
import { issueNonce, passphraseGate, sameOriginWrites, securityHeaders } from './security';
import type { Repos } from './repos';
import { alertService, type AlertService } from './alerts';
import { briefRoutes } from './routes';
import { describeSource, describeSourceDetail } from './status';

export interface AppDeps {
  config: Config;
  stores: Stores;
  repos: Repos;
  sources: readonly DefinedSource[];
  /** Null when offline: nothing can leave the process. */
  gateway: EgressGateway | null;
  now?: () => Date;
  version?: string;
  /** The standing rules, started; made here when not given. */
  alerts?: AlertService;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, stores, repos, sources, gateway } = deps;
  const now = deps.now ?? (() => new Date());
  const intel = repos.intel;
  const startedAt = now().toISOString();

  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  // Responses only: the basemap and the cell layers are large and repetitive, and a phone gets them in a fraction of the bytes.
  // Request bodies are never decompressed, so the body limit holds. Registered before the static files, as the plugin requires.
  await app.register(fastifyCompress, {
    globalDecompression: false,
    encodings: ['br', 'gzip'],
    brotliOptions: { params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } },
  });
  securityHeaders(app);
  sameOriginWrites(app);
  if (config.passphrase) passphraseGate(app, config.passphrase, stores.user);

  app.get('/api/health', async (): Promise<ApiHealth> => {
    const byMode: Record<ApiMode, number> = { live: 0, cached: 0, sample: 0, none: 0 };
    for (const s of sources) byMode[describeSource(s, intel, gateway, now(), config.offline).mode]++;
    return { ok: true, offline: config.offline, startedAt, version: deps.version ?? '0.1.0', sources: { total: sources.length, byMode } };
  });

  app.get('/api/sources', async (): Promise<ApiSources> => {
    const t = now();
    return {
      generatedAt: t.toISOString(),
      offline: config.offline,
      sources: sources.map((s) => describeSource(s, intel, gateway, t, config.offline)),
    };
  });

  app.get<{ Params: { id: string } }>('/api/sources/:id', async (req, reply) => {
    const source = getSource(req.params.id);
    if (!source || !sources.includes(source)) return reply.code(404).send({ error: 'unknown-source' });
    return describeSourceDetail(source, intel, gateway, now(), config.offline);
  });

  let alerts = deps.alerts;
  if (!alerts) {
    alerts = alertService({ repos, sources, gateway, offline: config.offline, now });
    alerts.start();
  }
  briefRoutes(app, { repos, sources, gateway, config, now, alerts });

  if (existsSync(config.webDist)) {
    // The page is sent by hand so each response carries its own style nonce.
    // Read on each request (it is under 1 KB) so a rebuild never leaves the server pointing at old assets.
    const sendPage = (req: FastifyRequest, reply: FastifyReply) => {
      const page = readFileSync(join(config.webDist, 'index.html'), 'utf8');
      return reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(page.replaceAll('__CSP_NONCE__', issueNonce(req)));
    };
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false, index: false, allowedPath: (path) => path !== '/index.html' });
    app.get('/', sendPage);
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not-found' });
      // A missing script or stylesheet is a 404, never the page in its place.
      if (req.url.startsWith('/assets/')) return reply.code(404).type('text/plain').send('Not found');
      // Client-side routes all load the same page.
      return sendPage(req, reply);
    });
  } else {
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not-found' });
      return reply
        .code(503)
        .type('text/plain')
        .send('The web app is not built. Run "pnpm build", or "pnpm dev" to develop with live reload.');
    });
  }

  return app;
}
