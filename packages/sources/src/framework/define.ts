import { SourceManifest } from '@tesserae/core';
import type { HostPolicy } from './egress';
import type { Endpoint, JournalNote, NormaliseContext, Normalised, ParseContext, ParseResult, SourceModule, Subject } from './types';

export interface SourceDefinition<R> {
  manifest: SourceManifest;
  endpoints: Endpoint[];
  /** Per-host request policies, from the source's published usage rules. */
  hostPolicies?: Record<string, HostPolicy>;
  parse(endpoint: string, body: Uint8Array, ctx: ParseContext): ParseResult<R>;
  normalise?(endpoint: string, records: R[], ctx: NormaliseContext): Normalised;
  compare?(subject: Subject, before: Record<string, unknown> | null, after: Record<string, unknown>, ctx: NormaliseContext): JournalNote[];
}

export interface DefinedSource<R = unknown> extends SourceModule<R> {
  hostPolicies: Record<string, HostPolicy>;
}

/** Validate a source definition once, at load time, so a bad manifest fails loudly. */
export function defineSource<R>(def: SourceDefinition<R>): DefinedSource<R> {
  const manifest = SourceManifest.parse(def.manifest);
  const names = new Set<string>();
  for (const e of def.endpoints) {
    if (names.has(e.name)) throw new Error(`${manifest.id}: duplicate endpoint "${e.name}"`);
    names.add(e.name);
    if (typeof e.url === 'string') {
      const host = new URL(e.url.replace(/\{[A-Z0-9_]+\}/g, 'x')).hostname;
      if (!manifest.hosts.includes(host)) {
        throw new Error(`${manifest.id}: endpoint "${e.name}" uses ${host}, which the manifest does not list`);
      }
    }
  }
  return {
    manifest,
    endpoints: def.endpoints,
    hostPolicies: def.hostPolicies ?? {},
    parse: def.parse,
    normalise: def.normalise,
    compare: def.compare,
  };
}

/** Error thrown by parsers of sources not yet built against a real capture. */
export class NotCapturedYet extends Error {
  constructor(sourceId: string) {
    super(`${sourceId}: parser not written yet. A real sample must be captured first (see PLAN.md, lessons).`);
    this.name = 'NotCapturedYet';
  }
}

/** True when the source can run: it needs no key, the key is optional, or every key of one of its sets is set. */
export function credentialsPresent(manifest: SourceManifest, env: NodeJS.ProcessEnv = process.env): boolean {
  const { kind, env: names, alternatives = [] } = manifest.auth;
  return kind === 'none' || kind === 'key-optional' || [names, ...alternatives].some((set) => set.every((k) => !!env[k]));
}
