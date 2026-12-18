/**
 * Schemas shared by the collectors, the server and the UI.
 *
 * Kept in one place so a source manifest, an API response and a UI
 * component all agree on what a provenance record or a run looks like.
 */
import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Vocabulary                                                          */
/* ------------------------------------------------------------------ */

export const Domain = z.enum(['cyber', 'geo', 'space']);
export type Domain = z.infer<typeof Domain>;

/** The eight kinds of evidence used to count independent corroboration. */
export const EvidenceKind = z.enum([
  'signals',
  'communications',
  'imagery',
  'signatures',
  'financial',
  'social',
  'published',
  'network',
]);
export type EvidenceKind = z.infer<typeof EvidenceKind>;

export const EVIDENCE_KIND_LABEL: Record<EvidenceKind, string> = {
  signals: 'Signals',
  communications: 'Communications',
  imagery: 'Imagery',
  signatures: 'Physical signatures',
  financial: 'Financial',
  social: 'Social media',
  published: 'Published reporting',
  network: 'Network measurement',
};

/** How the data on a panel was obtained. Shown on every panel. */
export const Mode = z.enum(['live', 'cached', 'sample']);
export type Mode = z.infer<typeof Mode>;

/** Four-step scale shared by posture and item severity. */
export const Severity = z.enum(['routine', 'elevated', 'high', 'severe']);
export type Severity = z.infer<typeof Severity>;

export const SEVERITY_ORDER: Record<Severity, number> = { routine: 0, elevated: 1, high: 2, severe: 3 };

/**
 * How precise a figure is. Drives formatting: an estimate is shown with
 * "≈" and links to its method; an exact figure is shown plainly.
 */
export const Precision = z.enum(['exact', 'measured', 'estimate', 'approximate']);
export type Precision = z.infer<typeof Precision>;

/* ------------------------------------------------------------------ */
/* Source manifests                                                    */
/* ------------------------------------------------------------------ */

export const Redistribution = z.enum([
  /** Terms allow a real sample in this public repository. */
  'bundled',
  /** Terms forbid it, or the data names private people: local captures only. */
  'local-only',
  /** Terms not found or not yet read. Treated as local-only until settled. */
  'to-settle',
]);
export type Redistribution = z.infer<typeof Redistribution>;

export const SourceStatus = z.enum(['live', 'changed', 'degraded', 'dead', 'unverified']);
export type SourceStatus = z.infer<typeof SourceStatus>;

export const StorageClass = z.enum(['reference', 'event', 'stream', 'history', 'derived']);
export type StorageClass = z.infer<typeof StorageClass>;

export const SourceManifest = z.object({
  /** Stable kebab-case ID. Never reused. */
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  name: z.string(),
  provider: z.string(),
  homepage: z.url(),
  description: z.string(),
  domains: z.array(Domain).min(1),
  evidenceKind: EvidenceKind,
  milestone: z.string(),
  status: SourceStatus,
  /** Every host this source may contact. The egress gateway enforces it. */
  hosts: z.array(z.string()).min(1),
  auth: z.object({
    kind: z.enum(['none', 'key-optional', 'key-required', 'account']),
    /** Environment variable holding the key, if any. */
    env: z.array(z.string()).default([]),
    /** Other sets of variables that sign in as well, any one set being enough (a saved token instead of a username and password). */
    alternatives: z.array(z.array(z.string())).optional(),
    note: z.string().optional(),
  }),
  cadence: z.object({
    /** How often the source itself publishes new data. */
    updatesEverySeconds: z.number().positive(),
    /** How often we fetch. Never faster than the source's own policy. */
    fetchEverySeconds: z.number().positive(),
    /** Data older than this (by its own timestamp) is shown as stale. */
    staleAfterSeconds: z.number().positive(),
  }),
  licence: z.object({
    name: z.string(),
    url: z.url().optional(),
    attribution: z.string().optional(),
    redistribution: Redistribution,
    note: z.string().optional(),
  }),
  storageClass: StorageClass,
  /**
   * What the source returns when not told otherwise. Written down because
   * one source in the prototype returned the oldest records by default.
   */
  defaults: z.object({
    order: z.string(),
    pagination: z.string().optional(),
  }),
  /** Known traps, shown on the Sources page and in SOURCES.md. */
  traps: z.array(z.string()).default([]),
  /**
   * Set for a lookup service: one asked about a particular indicator, which
   * therefore learns what you are looking at. Lookups are off while
   * local-only is on, which is the default.
   */
  lookup: z.object({ learns: z.string() }).optional(),
  /**
   * The data's own time is a calendar day, not a moment (a monthly release
   * dated by its events' days). Shown as a date, never with a clock time.
   */
  dataTimeIsDay: z.boolean().optional(),
});
export type SourceManifest = z.infer<typeof SourceManifest>;

/* ------------------------------------------------------------------ */
/* Provenance                                                          */
/* ------------------------------------------------------------------ */

export const Provenance = z.object({
  sourceId: z.string(),
  sourceName: z.string(),
  mode: Mode,
  /** The data's own timestamp, read from the payload. Null when the source gives none. */
  dataTime: z.iso.datetime({ offset: true }).nullable(),
  /** When we obtained it (fetch time for live data, capture time for samples). */
  obtainedAt: z.iso.datetime({ offset: true }),
  stale: z.boolean(),
  licence: z.string(),
  url: z.string().optional(),
  rawSha256: z.string().optional(),
});
export type Provenance = z.infer<typeof Provenance>;

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

export const Entity = z.object({
  id: z.string(),
  kind: z.string(),
  label: z.string(),
  firstSeen: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type Entity = z.infer<typeof Entity>;

/** What one source says about one entity. One per (entity, source). */
export const Claim = z.object({
  entityId: z.string(),
  sourceId: z.string(),
  dataTime: z.iso.datetime({ offset: true }).nullable(),
  body: z.record(z.string(), z.unknown()),
  rawSha256: z.string().optional(),
});
export type Claim = z.infer<typeof Claim>;

export const Link = z.object({
  from: z.string(),
  relation: z.string(),
  to: z.string(),
  sourceId: z.string(),
  dataTime: z.iso.datetime({ offset: true }).nullable(),
});
export type Link = z.infer<typeof Link>;

export const GeoPoint = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) });

export const Event = z.object({
  /** `event:<source>:<source's own event id>` */
  id: z.string(),
  sourceId: z.string(),
  evidenceKind: EvidenceKind,
  domain: Domain,
  time: z.iso.datetime({ offset: true }),
  endTime: z.iso.datetime({ offset: true }).nullable().default(null),
  title: z.string(),
  location: GeoPoint.nullable().default(null),
  entities: z.array(z.string()).default([]),
  body: z.record(z.string(), z.unknown()).default({}),
});
export type Event = z.infer<typeof Event>;

export const Change = z.object({
  entityId: z.string(),
  sourceId: z.string(),
  field: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  firstSeen: z.iso.datetime({ offset: true }),
});
export type Change = z.infer<typeof Change>;

/** One collector run, live or from a sample. The run ledger. */
export const Run = z.object({
  id: z.string(),
  sourceId: z.string(),
  mode: Mode,
  startedAt: z.iso.datetime({ offset: true }),
  finishedAt: z.iso.datetime({ offset: true }),
  ok: z.boolean(),
  recordsIn: z.number().int().nonnegative(),
  recordsOut: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
  /** The source's own count, where it publishes one, for reconciliation. */
  sourceTotal: z.number().int().nonnegative().nullable(),
  dataTime: z.iso.datetime({ offset: true }).nullable(),
  error: z.string().nullable(),
});
export type Run = z.infer<typeof Run>;
