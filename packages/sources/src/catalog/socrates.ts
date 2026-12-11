/**
 * CelesTrak SOCRATES: close approaches between every active payload and
 * everything else in the public catalogue, seven days ahead, under 5 km.
 *
 * Tesserae's own screening covers chosen primaries against the elements it
 * holds; SOCRATES is the catalogue-wide list and the cross-check, labelled
 * as CelesTrak's. Its MAX_PROB column is kept in the record but never shown
 * as a probability of Tesserae's: collision probability needs covariance
 * data only operators hold.
 */
import { iso, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import type { Subset } from '../framework/types';
import { collect, csv, num, str, text } from '../formats';
import { CREWED_STATIONS, RADIO_IDS } from './radio-list';

export interface SocratesObject {
  noradId: number;
  name: string;
  /** CelesTrak's operational status code, from the bracket after the name. */
  status: string | null;
  /** Days from the element set's epoch to the closest approach, as published (0.001 day). */
  daysSinceEpoch: number;
}

export interface SocratesRecord {
  a: SocratesObject;
  b: SocratesObject;
  /** Time of closest approach, ISO 8601, to the millisecond as published. */
  tca: string;
  rangeKm: number;
  speedKmS: number;
  /** CelesTrak's figure. Kept, never displayed as Tesserae's. */
  maxProbability: number | null;
  dilutionKm: number | null;
}

function object(id: unknown, name: unknown, dse: unknown): SocratesObject | null {
  const noradId = num(id);
  const d = num(dse);
  const n = str(name);
  if (noradId === null || d === null || !n) return null;
  const m = /^(.*?)\s*\[(.)\]$/.exec(n);
  return { noradId, name: m ? m[1]! : n, status: m ? m[2]! : null, daysSinceEpoch: d };
}

function tcaIso(v: unknown): string | null {
  const s = str(v);
  if (!s || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) return null;
  return iso(Date.parse(`${s.replace(' ', 'T')}Z`));
}

/** The element-set epoch implied by a row: TCA less the days since epoch. Good to 0.001 day (86 s). */
export const impliedEpoch = (tca: string, o: SocratesObject) => iso(Date.parse(tca) - o.daysSinceEpoch * 86_400_000);

const KEEP_IDS = new Set([...CREWED_STATIONS.map((s) => s.noradId), ...RADIO_IDS]);
const KEEP_CLOSEST = 400;

/**
 * The full file is about 22 MB and 190,000 rows. The bundled subset keeps,
 * byte-identical and in the original order, the header, the 400 closest
 * approaches (the file is sorted by range) and every row involving a crewed
 * station or a satellite in the pass planner.
 */
export function socratesSubset(body: Uint8Array): Subset | null {
  const lines = text(body).split(/\r?\n/);
  const header = lines[0]!;
  const rows = lines.slice(1).filter((l) => l.length > 0);
  if (rows.length <= KEEP_CLOSEST * 2) return null;
  const kept = rows.filter((l, i) => {
    if (i < KEEP_CLOSEST) return true;
    const cells = l.split(',');
    return KEEP_IDS.has(Number(cells[0])) || KEEP_IDS.has(Number(cells[3]));
  });
  return {
    body: new TextEncoder().encode([header, ...kept].join('\r\n') + '\r\n'),
    kept:
      `${kept.length} of ${rows.length} rows, byte-identical and in the original order: the ${KEEP_CLOSEST} closest approaches, ` +
      `and every row involving a crewed station or a satellite in the pass planner.`,
    original: `${rows.length} rows, ${body.byteLength} bytes`,
  };
}

export const socrates = defineSource<SocratesRecord>({
  manifest: {
    id: 'celestrak-socrates',
    name: 'Close approaches (SOCRATES)',
    provider: 'CelesTrak',
    homepage: 'https://celestrak.org/SOCRATES/',
    description: 'CelesTrak’s screening of every active payload against the public catalogue: approaches under 5 km in the next seven days.',
    domains: ['space'],
    evidenceKind: 'published',
    milestone: 'M3',
    status: 'live',
    hosts: ['celestrak.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 3 * 86_400 },
    licence: {
      name: 'No licence stated; CelesTrak asks for citation.',
      url: 'https://celestrak.org/SOCRATES/socrates-format.php',
      attribution: 'Close-approach screening from CelesTrak SOCRATES (celestrak.org).',
      redistribution: 'bundled',
    },
    storageClass: 'derived',
    defaults: { order: 'By minimum range, smallest first.', pagination: 'None: one 22 MB file per run.' },
    traps: [
      'The file carries no run time. The data time here is the newest element-set epoch it used, worked out from the time of closest approach less the days since epoch, good to about 1.5 minutes.',
      'Object 1 and object 2 are not primary and secondary: either may be the active payload.',
      'Docked vehicles appear as approaches at 0.000 km and 0.000 km/s with the station. They are co-located, not conjunctions.',
      'MAX_PROB is CelesTrak’s maximum probability under assumed sizes and no covariance. It is not shown as a collision probability.',
      'Fetch at most daily; CelesTrak blocks addresses that repeat errors. Connections from some networks reset intermittently.',
    ],
  },
  hostPolicies: { 'celestrak.org': { minIntervalMs: 10_000, maxPerHour: 20, haltOnHttpError: true } },
  endpoints: [
    {
      name: 'min-range',
      description: 'Every approach under 5 km in the next seven days, closest first.',
      url: 'https://celestrak.org/SOCRATES/sort-minRange.csv',
      format: 'csv',
      sample: 'sort-minRange.csv',
      newestWithinSeconds: 4 * 86_400,
      mayContainFuture: true,
      bundleSubset: socratesSubset,
    },
  ],
  parse(_endpoint, body) {
    const { records, rejected } = collect(csv(body).rows, (r) => {
      const a = object(r.NORAD_CAT_ID_1, r.OBJECT_NAME_1, r.DSE_1);
      const b = object(r.NORAD_CAT_ID_2, r.OBJECT_NAME_2, r.DSE_2);
      const tca = tcaIso(r.TCA);
      const range = num(r.TCA_RANGE);
      const speed = num(r.TCA_RELATIVE_SPEED);
      if (!a || !b || !tca || range === null || speed === null) return null;
      return { a, b, tca, rangeKm: range, speedKmS: speed, maxProbability: num(r.MAX_PROB), dilutionKm: num(r.DILUTION) } satisfies SocratesRecord;
    });
    const epochs = records.flatMap((r) => [impliedEpoch(r.tca, r.a), impliedEpoch(r.tca, r.b)]);
    const newest = latest(epochs);
    return { records, rejected, dataTime: newest, newest };
  },
  normalise() {
    // Read from the stored records; approaches are not fused as claims.
    return { entities: [], events: [], links: [] };
  },
});
