/**
 * Orbits on the server: the elements held, the globe's compact catalogue,
 * close approaches (CelesTrak's list and Tesserae's own screening),
 * re-entries, and the evidence behind each radio frequency.
 *
 * Passes are not computed here. The receiver's location stays in the
 * browser, which runs the same orbit package.
 */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import {
  CREWED_IDS,
  GP_ENDPOINTS,
  basisOf,
  heldElements,
  ownApproach,
  relevantRows,
  watchedObjects,
  type HeldElements,
  type IntelReader,
} from '@tesserae/analysis';
import type {
  ApiApproachSide,
  ApiApproaches,
  ApiBasis,
  ApiCoLocated,
  ApiDownlink,
  ApiElements,
  ApiFrequencyEvidence,
  ApiMeanElements,
  ApiOrbitCatalog,
  ApiOrbitDetail,
  ApiOwnApproach,
  ApiOwnFigure,
  ApiRadio,
  ApiRadioTarget,
  ApiReentries,
  ApiScreening,
  ApiSocratesApproach,
} from '@tesserae/core';
import { SGP4_ERROR, fromElements, isoMicro, screen, stateAt, type Approach, type Orbit } from '@tesserae/orbit';
import {
  CREWED_STATIONS,
  OWNER_NAMES,
  RADIO_TARGETS,
  RTL_SDR_RANGE,
  impliedEpoch,
  type RadioTarget,
  type SatcatRecord,
  type SatnogsObservation,
  type SatnogsTransmitter,
  type SocratesRecord,
  type TleRecord,
} from '@tesserae/sources';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BASEMAP, DISPUTED } from './countries';
import { NAMES, TOWNS } from './places';
import type { Repos } from './repos';

const DAY_MS = 86_400_000;
export const SCREEN_DAYS = 3;
export const SCREEN_THRESHOLD_KM = 5;
/** Recent re-entries: decay dates in the catalogue this many days before its data time. */
const REENTRY_DAYS = 30;
/** Perigees below this are listed as low orbits. */
const LOW_PERIGEE_KM = 250;

const ownerOf = (code: string | null | undefined) => (code ? { code, name: OWNER_NAMES[code] ?? null } : null);

/** Everything derived from one state of the element and catalogue stores. */
export interface OrbitIndex {
  key: string;
  held: HeldElements;
  satcat: Map<number, SatcatRecord>;
  tle: Map<number, TleRecord>;
  /** When the newest element download was obtained: the screening window starts here. */
  elementsObtained: string | null;
  gp: ApiBasis | null;
  catalog: ApiBasis | null;
  orbit(id: number): Orbit | null;
}

function indexKey(r: IntelReader): string {
  const parts = GP_ENDPOINTS.map((e) => r.endpoint('celestrak-gp', e)?.obtainedAt ?? '-');
  parts.push(r.endpoint('celestrak-satcat', 'satcat')?.obtainedAt ?? '-');
  return parts.join('|');
}

function buildIndex(r: IntelReader, key: string): OrbitIndex {
  const held = heldElements(r);
  const satcat = new Map<number, SatcatRecord>();
  for (const s of r.endpoint<SatcatRecord>('celestrak-satcat', 'satcat')?.records ?? []) satcat.set(s.noradId, s);
  const tle = new Map<number, TleRecord>();
  for (const t of r.endpoint<TleRecord>('celestrak-gp', 'stations-tle')?.records ?? []) tle.set(t.noradId, t);
  const obtained = GP_ENDPOINTS.filter((e) => e !== 'conjunction-objects')
    .map((e) => r.endpoint('celestrak-gp', e)?.obtainedAt)
    .filter((t): t is string => !!t)
    .sort();
  const gpSrc = r.source('celestrak-gp');
  const catSrc = r.source('celestrak-satcat');
  const orbits = new Map<number, Orbit | null>();
  return {
    key,
    held,
    satcat,
    tle,
    elementsObtained: obtained.at(-1) ?? null,
    gp: gpSrc ? basisOf(gpSrc) : null,
    catalog: catSrc ? basisOf(catSrc) : null,
    orbit(id) {
      if (!orbits.has(id)) {
        const e = held.get(id);
        let o: Orbit | null = null;
        if (e) {
          try {
            o = fromElements(e);
          } catch {
            o = null;
          }
        }
        orbits.set(id, o);
      }
      return orbits.get(id)!;
    },
  };
}

const num = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));

export function elementsOf(ix: OrbitIndex, id: number): ApiElements | null {
  const e = ix.held.get(id);
  const o = ix.orbit(id);
  if (!e || !o || !ix.gp) return null;
  const t = ix.tle.get(id);
  const atEpoch = stateAt(o, o.epochMs);
  return {
    noradId: id,
    name: e.name,
    epochText: e.epochText,
    group: e.endpoint,
    perigeeKm: o.perigeeKm,
    apogeeKm: o.apogeeKm,
    periodMin: o.periodMin,
    inclinationDeg: e.inclination,
    eccentricity: e.eccentricity,
    omm: [
      ['OBJECT_NAME', e.name],
      ['OBJECT_ID', e.intlDes ?? ''],
      ['EPOCH', e.epochText],
      ['MEAN_MOTION', num(e.meanMotion)],
      ['ECCENTRICITY', num(e.eccentricity)],
      ['INCLINATION', num(e.inclination)],
      ['RA_OF_ASC_NODE', num(e.raan)],
      ['ARG_OF_PERICENTER', num(e.argPericenter)],
      ['MEAN_ANOMALY', num(e.meanAnomaly)],
      ['EPHEMERIS_TYPE', num(e.ephemerisType)],
      ['CLASSIFICATION_TYPE', e.classification],
      ['NORAD_CAT_ID', String(e.noradId)],
      ['ELEMENT_SET_NO', num(e.elementSetNo)],
      ['REV_AT_EPOCH', num(e.revAtEpoch)],
      ['BSTAR', num(e.bstar)],
      ['MEAN_MOTION_DOT', num(e.meanMotionDot)],
      ['MEAN_MOTION_DDOT', num(e.meanMotionDdot)],
    ],
    tle: t ? [t.line1, t.line2] : null,
    sgp4Error: atEpoch ? null : (SGP4_ERROR[o.satrec.error] ?? `SGP4 error ${o.satrec.error}`),
    basis: { ...ix.gp, dataTime: e.epoch },
  };
}

/* ------------------------------------------------------------------ */
/* Screening                                                           */
/* ------------------------------------------------------------------ */

const SCREEN_METHOD = [
  `Each crewed station, and each satellite you watch, is stepped against every other element set held, once a minute over ${SCREEN_DAYS} days, after a filter that skips objects whose heights never overlap.`,
  'A minimum is found where the range rate turns from closing to opening, then refined by root-finding to under a millisecond. Distances are split into radial, along-track and cross-track.',
  `Approaches under ${SCREEN_THRESHOLD_KM} km are listed. An object that stays within 2 km for the whole first orbit is listed as co-located (docked, berthed or in formation), not as an approach.`,
  'Positions come from SGP4 and public mean elements, which drift by kilometres over a few days. These are screening results, not collision warnings.',
];

function screeningGaps(ix: OrbitIndex): string[] {
  const singles = [...ix.held.values()].filter((e) => e.endpoint === 'conjunction-objects').length;
  return [
    `Screened only against the ${ix.held.size.toLocaleString('en-GB')} element sets held: active satellites${singles ? `, plus ${singles} objects fetched singly because CelesTrak’s list puts them near a station or radio satellite` : ''}. Most debris and spent rocket bodies are not held, so CelesTrak’s list, which covers the whole public catalogue, is the fuller one.`,
    'Manoeuvres are not detected: that needs each object’s element history, and Tesserae holds only what it has collected itself. Space-Track’s history needs an account and is not used yet.',
  ];
}

function sideName(ix: OrbitIndex, id: number): string {
  return ix.held.get(id)?.name ?? ix.satcat.get(id)?.name ?? String(id);
}

function ownFigure(ix: OrbitIndex, a: Approach): ApiOwnFigure {
  return {
    tca: isoMicro(a.tca),
    missKm: a.missKm,
    speedKmS: a.speedKmS,
    radialKm: a.radialKm,
    alongKm: a.alongKm,
    crossKm: a.crossKm,
    epochs: [ix.held.get(a.primary)?.epochText ?? '', ix.held.get(a.secondary)?.epochText ?? ''],
  };
}

export class Screening {
  private key = '';
  private state: ApiScreening | null = null;
  private job: Promise<void> | null = null;

  /** The latest result; starts a run in the background when the elements or the primaries change. */
  get(ix: OrbitIndex, watched: ReadonlySet<number>): ApiScreening {
    const primaries = [...new Set([...CREWED_STATIONS.map((s) => s.noradId), ...[...watched].sort((a, b) => a - b)])].filter((id) => ix.held.has(id));
    const key = `${ix.key}|${primaries.join(',')}`;
    const base = this.base(ix, primaries);
    if (!ix.elementsObtained || !primaries.length) return { ...base, status: 'no-elements', window: null, windowNote: 'No elements are held for the crewed stations.' };
    if (key !== this.key) {
      this.key = key;
      this.state = { ...base, status: 'running' };
      this.job = this.run(key, ix, primaries).catch((e: unknown) => {
        if (this.key === key) this.state = { ...base, status: 'failed', error: e instanceof Error ? e.message : String(e) };
      });
    }
    return this.state!;
  }

  /** For tests and the CLI: wait for the run in progress. */
  async settled(): Promise<void> {
    await this.job;
  }

  private window(ix: OrbitIndex) {
    const from = Date.parse(ix.elementsObtained!);
    return { from, to: from + SCREEN_DAYS * DAY_MS };
  }

  private base(ix: OrbitIndex, primaries: number[]): ApiScreening {
    const w = ix.elementsObtained ? this.window(ix) : null;
    return {
      status: 'waiting',
      window: w ? { from: new Date(w.from).toISOString(), to: new Date(w.to).toISOString() } : null,
      windowNote: w
        ? `From when the elements were obtained, for ${SCREEN_DAYS} days. The window follows the elements, not the clock: further from their epochs the positions are too uncertain to screen at ${SCREEN_THRESHOLD_KM} km.`
        : null,
      thresholdKm: SCREEN_THRESHOLD_KM,
      primaries: primaries.map((id) => ({ noradId: id, name: sideName(ix, id) })),
      held: ix.held.size,
      stepped: 0,
      failed: 0,
      computedAt: null,
      durationMs: null,
      approaches: [],
      coLocated: [],
      basis: ix.gp,
      error: null,
      method: SCREEN_METHOD,
      gaps: screeningGaps(ix),
    };
  }

  private async run(key: string, ix: OrbitIndex, primaries: number[]): Promise<void> {
    const started = Date.now();
    const { from, to } = this.window(ix);
    const all: Orbit[] = [];
    for (const id of ix.held.keys()) {
      const o = ix.orbit(id);
      if (o) all.push(o);
    }
    const approaches: ApiOwnApproach[] = [];
    const coLocated: ApiCoLocated[] = [];
    let stepped = 0;
    const failed = new Set<number>();
    const seen = new Set<string>();
    for (const pid of primaries) {
      const p = ix.orbit(pid)!;
      // A pair of primaries is screened once.
      const others = all.filter((o) => o.noradId !== pid && !seen.has(`${o.noradId}:${pid}`));
      for (const o of others) seen.add(`${pid}:${o.noradId}`);
      for (let i = 0; i < others.length; i += 250) {
        const res = screen(p, others.slice(i, i + 250), from, to, { thresholdKm: SCREEN_THRESHOLD_KM });
        stepped += res.stepped;
        for (const f of res.failed) failed.add(f);
        for (const a of res.approaches) {
          approaches.push({
            ...ownFigure(ix, a),
            key: `${a.primary}:${a.secondary}:${isoMicro(a.tca)}`,
            primary: { noradId: a.primary, name: sideName(ix, a.primary) },
            secondary: { noradId: a.secondary, name: sideName(ix, a.secondary), type: ix.satcat.get(a.secondary)?.objectType ?? null },
            heightKm: a.heightKm,
          });
        }
        for (const c of res.coLocated) {
          coLocated.push({
            primary: { noradId: c.primary, name: sideName(ix, c.primary) },
            secondary: { noradId: c.secondary, name: sideName(ix, c.secondary), type: ix.satcat.get(c.secondary)?.objectType ?? null },
            maxKm: c.maxKm,
            driftKm: c.driftKm,
            catalogueDocked: ix.satcat.get(c.secondary)?.orbitType === 'DOC' && ix.satcat.get(c.secondary)?.orbitCenter === String(c.primary),
          });
        }
        // Yield between chunks so requests are served while this runs.
        await new Promise((r) => setImmediate(r));
        if (this.key !== key) return;
      }
    }
    approaches.sort((a, b) => a.missKm - b.missKm);
    coLocated.sort((a, b) => a.maxKm - b.maxKm);
    this.state = {
      ...this.base(ix, primaries),
      status: 'ready',
      stepped,
      failed: failed.size,
      computedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      approaches,
      coLocated,
    };
  }
}

/* ------------------------------------------------------------------ */
/* CelesTrak's list, read against our own figures                      */
/* ------------------------------------------------------------------ */

function side(ix: OrbitIndex, row: SocratesRecord, s: SocratesRecord['a']): ApiApproachSide {
  return {
    noradId: s.noradId,
    name: s.name,
    status: s.status,
    elementsEpoch: impliedEpoch(row.tca, s),
    type: ix.satcat.get(s.noradId)?.objectType ?? null,
  };
}

function socratesItem(ix: OrbitIndex, row: SocratesRecord, why: ApiSocratesApproach['why'], primary: 'a' | 'b'): ApiSocratesApproach {
  const [p, s] = primary === 'a' ? [row.a, row.b] : [row.b, row.a];
  const pe = ix.held.get(p.noradId);
  const se = ix.held.get(s.noradId);
  let ours: ApiOwnFigure | null = null;
  if (pe && se) {
    const own = ownApproach(pe, se, row.tca);
    if (own) ours = ownFigure(ix, own);
  }
  return {
    key: `${p.noradId}:${s.noradId}:${row.tca}`,
    why,
    a: side(ix, row, p),
    b: side(ix, row, s),
    tca: row.tca,
    rangeKm: row.rangeKm,
    speedKmS: row.speedKmS,
    ours,
    oursMissing: [pe ? null : p.noradId, se ? null : s.noradId].filter((x): x is number => x !== null),
  };
}

/* ------------------------------------------------------------------ */
/* Radio evidence                                                      */
/* ------------------------------------------------------------------ */

const near = (a: number | null, b: number, tolHz = 5_000) => a !== null && Math.abs(a - b) <= tolHz;

function downlinkOf(
  d: RadioTarget['downlinks'][number],
  tx: SatnogsTransmitter[],
  obs: SatnogsObservation[],
): ApiDownlink {
  // The operator's newest dated statement speaks first; undated ones follow.
  const statements = [...d.operator].sort((a, b) => (b.statedOn ?? '').localeCompare(a.statedOn ?? ''));
  const evidence: ApiFrequencyEvidence[] = statements.map((o) => ({
    kind: 'operator',
    by: o.by,
    url: o.url,
    said: o.said,
    date: o.statedOn,
    checkedOn: o.checkedOn,
    inUse: o.inUse,
  }));
  const heard = obs.filter((o) => (d.highHz ? o.downlinkHz !== null && o.downlinkHz >= d.hz - 5_000 && o.downlinkHz <= d.highHz + 5_000 : near(o.downlinkHz, d.hz)));
  if (heard.length) {
    const latest = heard.map((o) => o.end).sort().at(-1)!;
    evidence.push({
      kind: 'heard',
      by: 'SatNOGS volunteer stations',
      url: `https://network.satnogs.org/observations/?norad=${heard[0]!.noradId}`,
      said: `${heard.length} receptions vetted as good in the observations read, from ${new Set(heard.map((o) => o.station)).size} stations.`,
      date: latest,
      checkedOn: null,
      inUse: true,
    });
  }
  for (const t of tx.filter((t) => (d.highHz ? near(t.downlinkLowHz, d.hz, 20_000) : near(t.downlinkLowHz, d.hz)))) {
    evidence.push({
      kind: 'listed',
      by: 'SatNOGS database',
      url: `https://db.satnogs.org/satellite/${t.noradId}`,
      said: `${t.description}: ${t.alive ? 'alive' : 'not alive'}, status ${t.status}${t.mode ? `, ${t.mode}` : ''}.`,
      date: t.updated,
      checkedOn: null,
      inUse: t.alive && t.status === 'active',
    });
  }
  const top = evidence[0];
  return {
    hz: d.hz,
    highHz: d.highHz ?? null,
    mode: d.mode,
    use: d.use,
    rank: top?.kind ?? 'listed',
    inUse: top?.inUse ?? null,
    inRtlSdrRange: d.hz >= RTL_SDR_RANGE.lowHz && (d.highHz ?? d.hz) <= RTL_SDR_RANGE.highHz,
    evidence,
  };
}

export function radioTarget(r: IntelReader, ix: OrbitIndex, t: RadioTarget): ApiRadioTarget {
  const tx = (r.endpoint<SatnogsTransmitter>('satnogs-db', 'transmitters')?.records ?? []).filter((x) => x.noradId === t.noradId);
  const obs = (r.endpoint<SatnogsObservation>('satnogs-network', 'observations')?.records ?? []).filter((x) => x.noradId === t.noradId);
  return {
    noradId: t.noradId,
    name: t.name,
    geostationary: t.geostationary,
    antenna: t.antenna,
    downlinks: t.downlinks.map((d) => downlinkOf(d, tx, obs)),
    heard: obs.length ? { count: obs.length, latest: obs.map((o) => o.end).sort().at(-1) ?? null, stations: new Set(obs.map((o) => o.station)).size } : null,
    elementsHeld: ix.held.has(t.noradId),
    mean: meanOf(ix.held.get(t.noradId)),
  };
}

/** The held element set, without the bookkeeping fields: what the browser needs to predict passes. */
function meanOf(e: ReturnType<HeldElements['get']>): ApiMeanElements | null {
  if (!e) return null;
  const { noradId, name, intlDes, epoch, epochText, meanMotion, eccentricity, inclination, raan, argPericenter, meanAnomaly, bstar, meanMotionDot, meanMotionDdot, elementSetNo, revAtEpoch } = e;
  return { noradId, name, intlDes, epoch, epochText, meanMotion, eccentricity, inclination, raan, argPericenter, meanAnomaly, bstar, meanMotionDot, meanMotionDdot, elementSetNo, revAtEpoch };
}

/* ------------------------------------------------------------------ */
/* The service and its routes                                          */
/* ------------------------------------------------------------------ */

const CATALOG_FIELDS = ['noradId', 'name', 'epoch', 'meanMotion', 'eccentricity', 'inclination', 'raan', 'argPericenter', 'meanAnomaly', 'bstar', 'meanMotionDot', 'meanMotionDdot', 'type', 'owner', 'group'];

export class OrbitService {
  private ix: OrbitIndex | null = null;
  readonly screening = new Screening();
  private catalogCache: { key: string; json: Buffer; gz: Buffer } | null = null;
  private socCache: { key: string; items: ApiSocratesApproach[] } | null = null;

  constructor(private readonly repos: Repos) {}

  index(r: IntelReader): OrbitIndex {
    const key = indexKey(r);
    if (!this.ix || this.ix.key !== key) this.ix = buildIndex(r, key);
    return this.ix;
  }

  catalog(r: IntelReader): { json: Buffer; gz: Buffer } {
    const ix = this.index(r);
    const watched = [...watchedObjects(this.repos.user.watchedIds())].filter((id) => ix.held.has(id));
    const key = `${ix.key}|${watched.join(',')}`;
    if (this.catalogCache?.key !== key) {
      const rows = [...ix.held.values()]
        .sort((a, b) => a.noradId - b.noradId)
        .map((e) => {
          const s = ix.satcat.get(e.noradId);
          return [e.noradId, e.name, e.epochText, e.meanMotion, e.eccentricity, e.inclination, e.raan, e.argPericenter, e.meanAnomaly, e.bstar, e.meanMotionDot, e.meanMotionDdot, s?.objectType ?? null, s?.owner ?? null, e.endpoint];
        });
      const body: ApiOrbitCatalog = {
        basis: ix.gp,
        catalogBasis: ix.catalog,
        count: rows.length,
        fields: CATALOG_FIELDS,
        rows,
        crewed: CREWED_STATIONS.map((s) => s.noradId).filter((id) => ix.held.has(id)),
        radio: RADIO_TARGETS.map((t) => t.noradId).filter((id) => ix.held.has(id)),
        watched,
        elementsObtained: ix.elementsObtained,
        owners: Object.fromEntries([...new Set(rows.map((r) => r[13]).filter((c): c is string => typeof c === 'string'))].sort().map((c) => [c, OWNER_NAMES[c] ?? c])),
        notHeld:
          'Active satellites only, plus a few objects fetched singly because they come close to a station or radio satellite. Most debris and spent rocket bodies are not held.',
      };
      const json = Buffer.from(JSON.stringify(body));
      this.catalogCache = { key, json, gz: gzipSync(json) };
    }
    return this.catalogCache;
  }

  /** CelesTrak's rows that matter here, each with our own figure. Cached per data state. */
  socrates(r: IntelReader): ApiSocratesApproach[] {
    const ix = this.index(r);
    const soc = r.endpoint<SocratesRecord>('celestrak-socrates', 'min-range');
    if (!soc) return [];
    const watched = watchedObjects(this.repos.user.watchedIds());
    const key = `${ix.key}|${soc.obtainedAt}|${[...watched].join(',')}`;
    if (this.socCache?.key !== key) {
      const relevant = relevantRows(soc.records, watched).map((x) => socratesItem(ix, x, x.why, x.primary));
      const closest = [...soc.records]
        .sort((a, b) => a.rangeKm - b.rangeKm)
        .slice(0, 25)
        .map((row) => socratesItem(ix, row, 'closest', 'a'));
      const seen = new Set(relevant.map((x) => x.key));
      this.socCache = { key, items: [...relevant, ...closest.filter((x) => !seen.has(x.key))] };
    }
    return this.socCache.items;
  }

  approaches(r: IntelReader): ApiApproaches {
    const ix = this.index(r);
    const src = r.source('celestrak-socrates');
    const soc = r.endpoint<SocratesRecord>('celestrak-socrates', 'min-range');
    const tcas = soc?.records.map((x) => x.tca).sort() ?? [];
    return {
      socrates:
        src && soc
          ? {
              basis: basisOf(src, { dataTime: soc.dataTime }),
              window: tcas.length ? { from: tcas[0]!, to: tcas.at(-1)! } : null,
              rows: soc.records.length,
              subset: soc.mode === 'sample' ? this.subsetNote() : null,
              items: this.socrates(r),
            }
          : null,
      screening: this.screening.get(ix, watchedObjects(this.repos.user.watchedIds())),
    };
  }

  private subsetNote(): string | null {
    const st = this.repos.intel.state('celestrak-socrates', 'min-range');
    return st ? 'The bundled sample keeps the 400 closest approaches and every row involving a crewed station or a radio satellite, from the full list.' : null;
  }

  reentries(r: IntelReader): ApiReentries {
    const ix = this.index(r);
    const cat = r.endpoint<SatcatRecord>('celestrak-satcat', 'satcat');
    const to = cat?.dataTime ?? null;
    const from = to ? new Date(Date.parse(to) - REENTRY_DAYS * DAY_MS).toISOString() : null;
    const recent =
      cat && from && to
        ? cat.records
            .filter((s) => s.decayDate && s.decayDate >= from.slice(0, 10) && s.decayDate <= to.slice(0, 10))
            .sort((a, b) => b.decayDate!.localeCompare(a.decayDate!) || a.noradId - b.noradId)
            .map((s) => ({ noradId: s.noradId, name: s.name, type: s.objectType, owner: ownerOf(s.owner), launchDate: s.launchDate, decayDate: s.decayDate! }))
        : [];
    const low = [...ix.held.keys()]
      .map((id) => ({ id, o: ix.orbit(id) }))
      .filter((x): x is { id: number; o: Orbit } => !!x.o && x.o.perigeeKm < LOW_PERIGEE_KM && x.o.perigeeKm > -100)
      .sort((a, b) => a.o.perigeeKm - b.o.perigeeKm)
      .slice(0, 30)
      .map(({ id, o }) => ({ noradId: id, name: sideName(ix, id), type: ix.satcat.get(id)?.objectType ?? null, perigeeKm: o.perigeeKm, apogeeKm: o.apogeeKm, epochText: ix.held.get(id)!.epochText }));
    return {
      basis: ix.catalog ? { ...ix.catalog, dataTime: to } : null,
      window: from && to ? { from, to } : null,
      recent,
      elementsBasis: ix.gp,
      low,
      lowNote: `Held objects with a mean perigee under ${LOW_PERIGEE_KM} km at their epoch. Orbits this low lose height quickly, but the rate depends on solar activity and the object’s shape, so no re-entry date is estimated here.`,
    };
  }

  radio(r: IntelReader): ApiRadio {
    const ix = this.index(r);
    const bases = ['satnogs-db', 'satnogs-network', 'celestrak-gp']
      .map((id) => r.source(id))
      .filter((s): s is NonNullable<typeof s> => !!s)
      .map((s) => basisOf(s));
    return {
      targets: RADIO_TARGETS.map((t) => radioTarget(r, ix, t)),
      elementsObtained: ix.elementsObtained,
      rtlSdr: RTL_SDR_RANGE,
      bases,
      notes: [
        'Frequencies are ranked by their strongest evidence: what the operator says, then recent receptions by SatNOGS volunteer stations, then the crowd-edited SatNOGS database.',
        'Antenna notes are Tesserae’s suggestions, not the operator’s.',
        'Receive only: nothing here transmits, and an RTL-SDR cannot.',
      ],
    };
  }

  /** The orbit section of a satellite's detail panel. */
  detail(r: IntelReader, id: string): ApiOrbitDetail | null {
    const m = /^sat:(\d+)$/.exec(id);
    if (!m) return null;
    const n = Number(m[1]);
    const ix = this.index(r);
    const s = ix.satcat.get(n);
    const elements = elementsOf(ix, n);
    const target = RADIO_TARGETS.find((t) => t.noradId === n);
    const screening = this.screening.get(ix, watchedObjects(this.repos.user.watchedIds()));
    return {
      elements,
      noElements: elements
        ? null
        : s?.decayDate
          ? `Re-entered on ${s.decayDate}, by the catalogue.`
          : 'Not in any group of elements Tesserae downloads (it holds active satellites only).',
      owner: ownerOf(s?.owner),
      radio: target ? radioTarget(r, ix, target) : null,
      approaches: this.socrates(r).filter((x) => x.a.noradId === n || x.b.noradId === n),
      own: screening.approaches.filter((x) => x.primary.noradId === n || x.secondary.noradId === n),
      coLocated: screening.coLocated.filter((x) => x.primary.noradId === n || x.secondary.noradId === n),
    };
  }
}

function sendJson(req: FastifyRequest, reply: FastifyReply, body: { json: Buffer; gz: Buffer }) {
  reply.type('application/json; charset=utf-8').header('vary', 'accept-encoding');
  if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) return reply.header('content-encoding', 'gzip').send(body.gz);
  return reply.send(body.json);
}

let basemap: { json: Buffer; gz: Buffer } | null = null;
let disputed: { json: Buffer; gz: Buffer } | null = null;

export function orbitRoutes(app: FastifyInstance, deps: { service: OrbitService; reader: (t?: Date) => IntelReader }): void {
  const { service, reader } = deps;
  // The bundled Natural Earth countries, for the globe's land. Public domain; read once.
  app.get('/api/basemap/countries', async (req, reply) => {
    if (!basemap) {
      const json = readFileSync(BASEMAP);
      basemap = { json, gz: gzipSync(json) };
    }
    reply.header('cache-control', 'public, max-age=86400');
    return sendJson(req, reply, basemap);
  });
  // Natural Earth's breakaway and disputed areas, each with its own note, so maps draw them as disputed.
  app.get('/api/basemap/disputed', async (req, reply) => {
    if (!disputed) {
      const json = readFileSync(DISPUTED);
      disputed = { json, gz: gzipSync(json) };
    }
    reply.header('cache-control', 'public, max-age=86400');
    return sendJson(req, reply, disputed);
  });
  // Natural Earth's names for the map: countries and seas at once, towns only once the map is zoomed in.
  for (const [name, file] of [
    ['names', NAMES],
    ['towns', TOWNS],
  ] as const) {
    let body: { json: Buffer; gz: Buffer } | null = null;
    app.get(`/api/basemap/${name}`, async (req, reply) => {
      if (!body) {
        const json = readFileSync(file);
        body = { json, gz: gzipSync(json) };
      }
      reply.header('cache-control', 'public, max-age=86400');
      return sendJson(req, reply, body);
    });
  }
  app.get('/api/orbit/catalog', async (req, reply) => sendJson(req, reply, service.catalog(reader())));
  app.get('/api/orbit/approaches', async (): Promise<ApiApproaches> => service.approaches(reader()));
  app.get('/api/orbit/reentries', async (): Promise<ApiReentries> => service.reentries(reader()));
  app.get('/api/orbit/radio', async (): Promise<ApiRadio> => service.radio(reader()));
}

/** Crewed-station IDs, for callers that rank by them. */
export const CREWED = CREWED_IDS;
