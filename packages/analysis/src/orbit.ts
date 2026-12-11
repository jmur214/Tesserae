/**
 * Space objects: the elements Tesserae holds, CelesTrak's close-approach
 * list read against them, and the attention rule for crewed stations.
 *
 * Two answers to one question are shown side by side, never merged:
 * CelesTrak's SOCRATES figure and Tesserae's own computation from the
 * elements it holds. They differ because they start from different element
 * sets, and the difference is itself a measure of the uncertainty.
 */
import type { ApiAttention } from '@tesserae/core';
import { fromElements, isoMicro, screen, type Approach } from '@tesserae/orbit';
import { CONJUNCTION_OBJECTS_MAX, CREWED_STATIONS, RADIO_IDS, impliedEpoch, type OmmRecord, type SocratesRecord } from '@tesserae/sources';
import { basisOf, type IntelReader } from './reader';
import { DAY, day } from './text';
import { finish, type Rule } from './rules/types';

/** Group downloads first; single-object requests fill the gaps. */
export const GP_ENDPOINTS = ['stations', 'amateur', 'weather', 'active', 'conjunction-objects'] as const;

export const CREWED_IDS: ReadonlySet<number> = new Set(CREWED_STATIONS.map((s) => s.noradId));
export const RADIO_ID_SET: ReadonlySet<number> = new Set(RADIO_IDS);

export type HeldElements = Map<number, OmmRecord & { endpoint: string }>;

/** Every element set held, one per object: the newest epoch wins when two groups carry it. */
export function heldElements(r: IntelReader): HeldElements {
  const out: HeldElements = new Map();
  for (const ep of GP_ENDPOINTS) {
    const st = r.endpoint<OmmRecord>('celestrak-gp', ep);
    if (!st) continue;
    for (const rec of st.records) {
      const have = out.get(rec.noradId);
      if (!have || rec.epoch > have.epoch) out.set(rec.noradId, { ...rec, endpoint: ep });
    }
  }
  return out;
}

/** Catalogue numbers in watched subjects ("sat:25544"). */
export function watchedObjects(watched: ReadonlySet<string>): Set<number> {
  const out = new Set<number>();
  for (const id of watched) {
    const m = /^sat:(\d+)$/.exec(id);
    if (m) out.add(Number(m[1]));
  }
  return out;
}

export type ApproachWhy = 'crewed' | 'watched' | 'radio' | 'closest';
const WHY_RANK: Record<ApproachWhy, number> = { crewed: 0, watched: 1, radio: 2, closest: 3 };

/** Why a SOCRATES row matters here, and which side is "ours". */
export function whyRow(row: SocratesRecord, watched: ReadonlySet<number>): { why: ApproachWhy; primary: 'a' | 'b' } {
  for (const [why, set] of [
    ['crewed', CREWED_IDS],
    ['watched', watched],
    ['radio', RADIO_ID_SET],
  ] as const) {
    if (set.has(row.a.noradId)) return { why, primary: 'a' };
    if (set.has(row.b.noradId)) return { why, primary: 'b' };
  }
  return { why: 'closest', primary: 'a' };
}

/** Rows involving our primaries, most important first, then by range. */
export function relevantRows(rows: readonly SocratesRecord[], watched: ReadonlySet<number>): (SocratesRecord & { why: ApproachWhy; primary: 'a' | 'b' })[] {
  return rows
    .map((row) => ({ ...row, ...whyRow(row, watched) }))
    .filter((x) => x.why !== 'closest')
    .sort((x, y) => WHY_RANK[x.why] - WHY_RANK[y.why] || x.rangeKm - y.rangeKm);
}

/**
 * Objects worth a single request each: the other side of every close
 * approach to a crewed station, a watched object or a radio satellite, when
 * no group download carries its elements.
 */
export function conjunctionObjectsWanted(r: IntelReader, watched: ReadonlySet<string>): number[] {
  const soc = r.endpoint<SocratesRecord>('celestrak-socrates', 'min-range');
  if (!soc) return [];
  const held = new Set<number>();
  for (const ep of GP_ENDPOINTS) {
    if (ep === 'conjunction-objects') continue;
    for (const rec of r.endpoint<OmmRecord>('celestrak-gp', ep)?.records ?? []) held.add(rec.noradId);
  }
  const out: number[] = [];
  for (const row of relevantRows(soc.records, watchedObjects(watched))) {
    const other = row.primary === 'a' ? row.b.noradId : row.a.noradId;
    if (!held.has(other) && !out.includes(other)) out.push(other);
    if (out.length >= CONJUNCTION_OBJECTS_MAX) break;
  }
  return out;
}

/**
 * Tesserae's own closest approach for a pair near a given time, from the
 * elements it holds. Searches 15 minutes either side and takes the minimum
 * nearest that time.
 */
export function ownApproach(a: OmmRecord, b: OmmRecord, nearIso: string): Approach | null {
  const t = Date.parse(nearIso);
  const res = screen(fromElements(a), [fromElements(b)], t - 15 * 60_000, t + 15 * 60_000, { thresholdKm: 100, bandMarginKm: 100 });
  return res.approaches.sort((x, y) => Math.abs(x.tca - t) - Math.abs(y.tca - t))[0] ?? null;
}

/** Kilometres, rounded to what public elements can support days ahead. */
export const kmText = (km: number) => (km < 10 ? km.toFixed(1) : km.toFixed(0));
const hm = (iso: string) => `${iso.slice(11, 16)} UTC`;
const daysText = (d: number) => `${d.toFixed(1)} days`;

const CREWED_NAME = new Map(CREWED_STATIONS.map((s) => [s.noradId, s.name]));
/** Under this range, a predicted approach to a crewed station is raised. */
export const CREWED_RAISE_KM = 1;

/** Close approaches to the crewed stations, from CelesTrak, checked against our own computation. */
export const crewedApproaches: Rule = {
  id: 'crewed-approaches',
  domain: 'space',
  title: 'Close approaches to crewed stations',
  sources: ['celestrak-socrates', 'celestrak-gp'],
  method: [
    `Reads CelesTrak’s SOCRATES list of predicted close approaches. Raises one under ${CREWED_RAISE_KM} km involving a crewed station, with its closest approach still ahead when the list was obtained, as elevated.`,
    'Each is checked against Tesserae’s own computation from the newest elements it holds for both objects. Both figures are shown; they differ because they start from different element sets.',
    'Public elements drift by kilometres over a few days, so this is a screening result, not a collision warning. Station operators decide on manoeuvres with better data and covariance that is not public. SOCRATES’s probability column is not shown.',
  ],
  run(ctx) {
    const src = ctx.r.source('celestrak-socrates');
    const soc = ctx.r.endpoint<SocratesRecord>('celestrak-socrates', 'min-range');
    if (!src || !soc) return [];
    const gp = ctx.r.source('celestrak-gp');
    const held = heldElements(ctx.r);
    const from = Date.parse(soc.obtainedAt);
    return soc.records
      .filter((row) => (CREWED_IDS.has(row.a.noradId) || CREWED_IDS.has(row.b.noradId)) && row.rangeKm < CREWED_RAISE_KM)
      .filter((row) => Date.parse(row.tca) >= from && Date.parse(row.tca) - from <= 8 * DAY * 1000)
      .map((row): ApiAttention => {
        const [st, other] = CREWED_IDS.has(row.a.noradId) ? [row.a, row.b] : [row.b, row.a];
        const station = CREWED_NAME.get(st.noradId) ?? st.name;
        const reasons: ApiAttention['reasons'] = [
          {
            text:
              `CelesTrak predicts closest approach at ${hm(row.tca)} on ${day(row.tca)}: ${kmText(row.rangeKm)} km at ${row.speedKmS.toFixed(1)} km/s, ` +
              `from element sets ${daysText(st.daysSinceEpoch)} and ${daysText(other.daysSinceEpoch)} older than that moment.`,
            basis: basisOf(src, { dataTime: soc.dataTime }),
          },
        ];
        const a = held.get(st.noradId);
        const b = held.get(other.noradId);
        if (gp && a && b) {
          const own = ownApproach(a, b, row.tca);
          const newer = [a, b].every((x, i) => Date.parse(x.epoch) > Date.parse(impliedEpoch(row.tca, i === 0 ? st : other)) + 3_600_000);
          reasons.push({
            text: own
              ? `Tesserae’s own computation from ${newer ? 'newer ' : ''}elements (epochs ${day(a.epoch)} ${hm(a.epoch)} and ${day(b.epoch)} ${hm(b.epoch)}): ` +
                `${kmText(own.missKm)} km at ${isoMicro(own.tca).slice(11, 19)} UTC.`
              : `Tesserae’s own computation from the elements it holds finds no approach within 100 km of that time.`,
            basis: basisOf(gp, { dataTime: [a.epoch, b.epoch].sort()[0]! }),
          });
        } else if (gp) {
          const missing = [a ? null : st, b ? null : other].filter((x) => !!x).map((x) => `${x!.name} (${x!.noradId})`);
          reasons.push({ text: `Tesserae holds no elements for ${missing.join(' or ')}, so it cannot check this itself.`, basis: basisOf(gp) });
        }
        return finish(ctx, {
          key: `crewed-approaches:${st.noradId}:${other.noradId}:${row.tca}`,
          subjectId: `sat:${st.noradId}`,
          domain: 'space',
          severity: 'elevated',
          headline: `${station}: ${other.name} (${other.noradId}) predicted to pass ${kmText(row.rangeKm)} km away on ${day(row.tca)}`,
          reasons,
          time: row.tca,
          rule: 'crewed-approaches',
          children: [{ subjectId: `sat:${other.noradId}`, label: other.name, detail: `Catalogue number ${other.noradId}`, time: row.tca }],
        });
      });
  },
};
