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
  /**
   * Set when an endpoint that reads one UTC day was asked for an earlier
   * day, to build history: the capture holds that day as the source served
   * it at capture time. Recency is judged against the end of this day.
   */
  pastDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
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
  return readVerified(entry.scope, entry.meta, entry.path);
}

/**
 * Earlier captures of an endpoint, oldest first. They live in a `history/`
 * folder beside the current sample, named `<sample>@<capture time>`, and are
 * loaded before it so the change journal records what really changed
 * between two real captures.
 */
export function loadSampleHistory(sourceId: string, endpoint: string): Sample[] {
  const out: Sample[] = [];
  for (const scope of ['bundled', 'local'] as const) {
    const dir = join(dirFor(scope, sourceId), 'history');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.capture.json')) continue;
      const meta = CaptureMeta.parse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
      if (meta.endpoint !== endpoint) continue;
      out.push(readVerified(scope, meta, join(dir, meta.file)));
    }
  }
  return out.sort((a, b) => a.meta.capturedAt.localeCompare(b.meta.capturedAt));
}

function readVerified(scope: SampleScope, meta: CaptureMeta, path: string): Sample {
  const stored = readFileSync(path);
  const body = meta.storedEncoding === 'gzip' ? gunzipSync(stored) : stored;
  const actual = sha256(body);
  if (actual !== meta.sha256) {
    throw new Error(
      `Sample ${meta.sourceId}/${meta.endpoint} (${path}) does not match its recorded hash (expected ${meta.sha256}, got ${actual}). ` +
        'Samples are byte-exact: something rewrote this file.',
    );
  }
  return { scope, meta, body: new Uint8Array(body), path };
}

/**
 * Move an endpoint's current sample into its history folder before a new
 * capture replaces it. Keeps at most `keep` earlier captures.
 */
export function archiveSample(scope: SampleScope, sourceId: string, endpoint: string, keep = 1): string | null {
  const dir = dirFor(scope, sourceId);
  if (!existsSync(dir)) return null;
  const recordFile = readdirSync(dir).find((f) => {
    if (!f.endsWith('.capture.json')) return false;
    return CaptureMeta.parse(JSON.parse(readFileSync(join(dir, f), 'utf8'))).endpoint === endpoint;
  });
  if (!recordFile) return null;
  const meta = CaptureMeta.parse(JSON.parse(readFileSync(join(dir, recordFile), 'utf8')));
  const hist = join(dir, 'history');
  mkdirSync(hist, { recursive: true });
  const stamp = meta.capturedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const sampleName = recordFile.slice(0, -'.capture.json'.length);
  const file = `${sampleName}@${stamp}${meta.storedEncoding === 'gzip' ? '.gz' : ''}`;
  writeFileSync(join(hist, file), readFileSync(join(dir, meta.file)));
  writeFileSync(join(hist, `${sampleName}@${stamp}.capture.json`), JSON.stringify({ ...meta, file }, null, 2) + '\n');
  // Trim to the newest `keep` earlier captures of this endpoint.
  const older = readdirSync(hist)
    .filter((f) => f.endsWith('.capture.json'))
    .map((f) => ({ f, meta: CaptureMeta.parse(JSON.parse(readFileSync(join(hist, f), 'utf8'))) }))
    .filter((x) => x.meta.endpoint === endpoint)
    .sort((a, b) => b.meta.capturedAt.localeCompare(a.meta.capturedAt));
  for (const x of older.slice(keep)) {
    rmSync(join(hist, x.f), { force: true });
    rmSync(join(hist, x.meta.file), { force: true });
  }
  return join(hist, file);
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
