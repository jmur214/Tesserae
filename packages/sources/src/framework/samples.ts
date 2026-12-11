/**
 * Captured samples of real source data.
 *
 * Two homes:
 * - bundled: `packages/sources/samples/<source>/`, committed, only for
 *   sources whose terms allow redistribution.
 * - local: `local-samples/<source>/` at the repo root, git-ignored, for
 *   everything else. Captured on the user's own machine.
 *
 * Each sample file sits next to a `.capture.json` record saying where it
 * came from, when, by which route, its hash, and anything removed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(here, '../../../..');
export const BUNDLED_SAMPLES_DIR = resolve(here, '../../samples');
export const SHAPE_FIXTURES_DIR = resolve(here, '../../test/fixtures');

export function localSamplesDir(): string {
  return process.env.TESSERAE_LOCAL_SAMPLES ?? join(REPO_ROOT, 'local-samples');
}

export const CaptureMeta = z.object({
  schema: z.literal(1),
  sourceId: z.string(),
  endpoint: z.string(),
  /** The request made, with any key replaced by its placeholder. */
  url: z.string(),
  capturedAt: z.iso.datetime({ offset: true }),
  /** The responding server's own clock, from its Date header. */
  serverDate: z.iso.datetime({ offset: true }).nullable(),
  httpStatus: z.number().int(),
  contentType: z.string().nullable(),
  /** The server's Last-Modified header: for files that state no time of their own. */
  lastModified: z.iso.datetime({ offset: true }).nullable().default(null),
  /**
   * direct: from the source itself. mirror: from a copy the source or a
   * known party maintains (for example a GitHub mirror). intermediary:
   * through a fetch service; never byte-exact, never committed.
   */
  route: z.enum(['direct', 'mirror', 'intermediary']),
  /** File name as stored, including `.gz` if compressed for storage. */
  file: z.string(),
  storedEncoding: z.enum(['identity', 'gzip']),
  /** Hash and size of the decoded body, exactly as the source sent it. */
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.number().int().nonnegative(),
  /** Null when nothing was removed. Otherwise what was kept, and from what. */
  truncation: z
    .object({
      kept: z.string(),
      original: z.string(),
    })
    .nullable(),
  /** The data's own time, as the parser read it at capture. */
  dataTime: z.iso.datetime({ offset: true }).nullable(),
  notes: z.string().optional(),
});
export type CaptureMeta = z.infer<typeof CaptureMeta>;

export type SampleScope = 'bundled' | 'local';

export interface Sample {
  scope: SampleScope;
  meta: CaptureMeta;
  /** Decoded bytes, exactly as the source sent them (or the recorded subset). */
  body: Uint8Array;
  path: string;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function dirFor(scope: SampleScope, sourceId: string): string {
  return join(scope === 'bundled' ? BUNDLED_SAMPLES_DIR : localSamplesDir(), sourceId);
}

/** List capture records for a source, in both homes. Local wins on a clash. */
export function listSamples(sourceId: string): { scope: SampleScope; meta: CaptureMeta; path: string }[] {
  const found = new Map<string, { scope: SampleScope; meta: CaptureMeta; path: string }>();
  for (const scope of ['bundled', 'local'] as const) {
    const dir = dirFor(scope, sourceId);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.capture.json')) continue;
      const meta = CaptureMeta.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      found.set(meta.endpoint, { scope, meta, path: join(dir, meta.file) });
    }
  }
  return [...found.values()];
}

export function loadSample(sourceId: string, endpoint: string): Sample | null {
  const entry = listSamples(sourceId).find((s) => s.meta.endpoint === endpoint);
  if (!entry) return null;
  const stored = readFileSync(entry.path);
  const body = entry.meta.storedEncoding === 'gzip' ? gunzipSync(stored) : stored;
  const actual = sha256(body);
  if (actual !== entry.meta.sha256) {
    throw new Error(
      `Sample ${sourceId}/${endpoint} does not match its recorded hash (expected ${entry.meta.sha256}, got ${actual}). ` +
        'Samples are byte-exact: something rewrote this file.',
    );
  }
  return { scope: entry.scope, meta: entry.meta, body: new Uint8Array(body), path: entry.path };
}

/** Bodies above this size are stored gzip-compressed. Hash and size refer to the decoded body. */
const GZIP_ABOVE_BYTES = 512 * 1024;

export function writeSample(
  scope: SampleScope,
  meta: Omit<CaptureMeta, 'file' | 'storedEncoding' | 'sha256' | 'bytes' | 'schema'>,
  sampleName: string,
  body: Uint8Array,
): CaptureMeta {
  const dir = dirFor(scope, meta.sourceId);
  mkdirSync(dir, { recursive: true });
  const gzip = body.byteLength > GZIP_ABOVE_BYTES;
  const file = gzip ? `${sampleName}.gz` : sampleName;
  const full: CaptureMeta = CaptureMeta.parse({
    schema: 1,
    ...meta,
    file,
    storedEncoding: gzip ? 'gzip' : 'identity',
    sha256: sha256(body),
    bytes: body.byteLength,
  });
  // Remove the other variant, so a re-capture never leaves an orphan behind.
  rmSync(join(dir, gzip ? sampleName : `${sampleName}.gz`), { force: true });
  writeFileSync(join(dir, file), gzip ? gzipSync(body, { level: 9 }) : body);
  writeFileSync(join(dir, `${sampleName}.capture.json`), JSON.stringify(full, null, 2) + '\n');
  return full;
}

/** Shape fixtures stand in for local-only samples in tests. See shape.ts. */
export function loadShapeFixture(sourceId: string, endpoint: string): Uint8Array | null {
  const dir = join(SHAPE_FIXTURES_DIR, sourceId);
  if (!existsSync(dir)) return null;
  const f = readdirSync(dir).find((n) => n.startsWith(endpoint + '.') && n.includes('.shape'));
  if (!f) return null;
  const stored = readFileSync(join(dir, f));
  return new Uint8Array(f.endsWith('.gz') ? gunzipSync(stored) : stored);
}
