import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ApiHealth, ApiMode, ApiSources } from '@tesserae/core';
import { getSource, type DefinedSource, type EgressGateway } from '@tesserae/sources';
import type { Config } from './config';
import type { Stores } from './db';
import { passphraseGate, securityHeaders } from './security';
import { describeSource, describeSourceDetail } from './status';
import { IntelStore } from './store';

export interface AppDeps {
  config: Config;
  stores: Stores;
  sources: readonly DefinedSource[];
  /** Null when offline: nothing can leave the process. */
  gateway: EgressGateway | null;
  now?: () => Date;
  version?: string;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, stores, sources, gateway } = deps;
  const now = deps.now ?? (() => new Date());
  const intel = new IntelStore(stores.intel);
  const startedAt = now().toISOString();

  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  securityHeaders(app);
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

  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, wildcard: false, index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not-found' });
      // Client-side routes all load the same page.
      return reply.type('text/html').sendFile('index.html');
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
