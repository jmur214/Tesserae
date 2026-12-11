/**
 * SatNOGS: a crowd-edited database of satellite transmitters, and a network
 * of volunteer ground stations whose observations show what is being heard.
 *
 * Neither is the operator. The database's `alive` and `status` fields can be
 * years stale, so it is never the only evidence that a satellite transmits;
 * a recent "good" observation on the network is stronger evidence, and the
 * operator's own dated status stronger still (see radio-list.ts).
 */
import { entityId, latest } from '@tesserae/core';
import { defineSource } from '../framework/define';
import type { AssembleContext, Assembled } from '../framework/types';
import { collect, json, num, str, unzip, zip } from '../formats';
import { RADIO_IDS } from './radio-list';

export interface SatnogsTransmitter {
  uuid: string;
  noradId: number;
  description: string;
  alive: boolean;
  status: string;
  type: string | null;
  downlinkLowHz: number | null;
  downlinkHighHz: number | null;
  mode: string | null;
  baud: number | null;
  /** When the entry was last edited: the entry's own date, not a sign the transmitter works. */
  updated: string | null;
  citation: string | null;
}

export interface SatnogsObservation {
  id: number;
  noradId: number;
  start: string;
  end: string;
  status: string;
  transmitterUuid: string | null;
  transmitterDescription: string | null;
  downlinkHz: number | null;
  mode: string | null;
  /** The volunteer station's public name. Its position is in the raw record but not read. */
  station: string | null;
  maxElevationDeg: number | null;
}

const LICENCE = {
  name: 'CC BY-SA 4.0',
  url: 'https://creativecommons.org/licenses/by-sa/4.0/',
  attribution: 'Data from the SatNOGS project of the Libre Space Foundation, CC BY-SA 4.0.',
  redistribution: 'bundled' as const,
};

async function perSatellite(ctx: AssembleContext, urlOf: (id: number) => string, base: string, what: string): Promise<Assembled> {
  const files: Record<string, Uint8Array> = {};
  for (const id of RADIO_IDS) files[`${id}.json`] = await ctx.fetchBytes(urlOf(id));
  return {
    body: zip(files),
    url: base,
    notes: `${Object.keys(files).length} ${what}, one request per satellite in the pass planner, byte-exact; the zip container is ours.`,
  };
}

const files = (body: Uint8Array) => Object.entries(unzip(body)).filter(([n]) => n.endsWith('.json'));

export const satnogsDb = defineSource<SatnogsTransmitter>({
  manifest: {
    id: 'satnogs-db',
    name: 'SatNOGS transmitter database',
    provider: 'Libre Space Foundation',
    homepage: 'https://db.satnogs.org/',
    description: 'Crowd-edited list of satellite transmitters and frequencies. Used as the weakest of three kinds of evidence about what a satellite transmits.',
    domains: ['space'],
    evidenceKind: 'published',
    milestone: 'M3',
    status: 'live',
    hosts: ['db.satnogs.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 86_400, staleAfterSeconds: 14 * 86_400 },
    licence: LICENCE,
    storageClass: 'reference',
    defaults: { order: 'By entry edit time, oldest first.', pagination: 'None for one satellite.' },
    traps: [
      '`alive` and `status` are edited by volunteers and can be years out of date: ISS packet on 145.825 MHz is still listed as active from an edit in 2019, after ARISS moved it to 437.825 MHz.',
      'The filter is `satellite__norad_cat_id`. The network API uses `norad_cat_id`; each silently ignores the other’s name and returns unfiltered rows.',
      'Frequencies are integers in hertz.',
    ],
  },
  endpoints: [
    {
      name: 'transmitters',
      description: 'Transmitters for each satellite in the pass planner.',
      url: 'https://db.satnogs.org/api/transmitters/',
      format: 'zip',
      sample: 'transmitters.zip',
      newestWithinSeconds: 3_650 * 86_400,
      assemble: (ctx) =>
        perSatellite(ctx, (id) => `https://db.satnogs.org/api/transmitters/?satellite__norad_cat_id=${id}&format=json`, 'https://db.satnogs.org/api/transmitters/', 'transmitter lists'),
    },
  ],
  parse(_endpoint, body) {
    const rows = files(body).flatMap(([, b]) => json<Record<string, unknown>[]>(b));
    const { records, rejected } = collect(rows, (r) => {
      const uuid = str(r.uuid);
      const noradId = num(r.norad_cat_id);
      if (!uuid || noradId === null) return null;
      return {
        uuid,
        noradId,
        description: str(r.description) ?? '',
        alive: r.alive === true,
        status: str(r.status) ?? 'unknown',
        type: str(r.type),
        downlinkLowHz: num(r.downlink_low),
        downlinkHighHz: num(r.downlink_high),
        mode: str(r.mode),
        baud: num(r.baud),
        updated: str(r.updated),
        citation: str(r.citation),
      } satisfies SatnogsTransmitter;
    });
    const newest = latest(records.map((r) => r.updated));
    return { records, rejected, dataTime: newest, newest };
  },
  normalise(_endpoint, records, ctx) {
    const bySat = new Map<number, SatnogsTransmitter[]>();
    for (const r of records) bySat.set(r.noradId, [...(bySat.get(r.noradId) ?? []), r]);
    return {
      entities: [...bySat].map(([id, list]) => ({
        id: entityId('sat', String(id)),
        kind: 'sat',
        label: String(id),
        labelRank: 1 as const,
        dataTime: latest(list.map((t) => t.updated)) ?? ctx.dataTime,
        body: { transmitters: list.length, listedActive: list.filter((t) => t.status === 'active' && t.alive).length },
      })),
      events: [],
      links: [],
    };
  },
});

export const satnogsNetwork = defineSource<SatnogsObservation>({
  manifest: {
    id: 'satnogs-network',
    name: 'SatNOGS observations',
    provider: 'Libre Space Foundation',
    homepage: 'https://network.satnogs.org/',
    description: 'Recent observations by volunteer ground stations that were vetted as good: evidence a satellite is being heard on a frequency.',
    domains: ['space'],
    evidenceKind: 'signals',
    milestone: 'M3',
    status: 'live',
    hosts: ['network.satnogs.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 3 * 86_400 },
    licence: LICENCE,
    storageClass: 'reference',
    defaults: { order: 'Newest first.', pagination: '25 per page, by cursor in the Link header. Only the first page is read.' },
    traps: [
      'The filter is `norad_cat_id`; the database’s `satellite__norad_cat_id` is silently ignored here and returns every satellite.',
      'Keyless access allows about 60 requests an hour.',
      '"Good" is set by the station owner or an automatic check; it means a signal was seen, not that it was decoded.',
      'Each observation carries the volunteer station’s position. Tesserae reads only the public station name.',
    ],
  },
  endpoints: [
    {
      name: 'observations',
      description: 'The newest 25 good observations of each satellite in the pass planner.',
      url: 'https://network.satnogs.org/api/observations/',
      format: 'zip',
      sample: 'observations.zip',
      newestWithinSeconds: 30 * 86_400,
      assemble: (ctx) =>
        perSatellite(
          ctx,
          (id) => `https://network.satnogs.org/api/observations/?norad_cat_id=${id}&status=good&format=json`,
          'https://network.satnogs.org/api/observations/',
          'observation pages',
        ),
    },
  ],
  parse(_endpoint, body) {
    const rows = files(body).flatMap(([, b]) => json<Record<string, unknown>[]>(b));
    const { records, rejected } = collect(rows, (r) => {
      const id = num(r.id);
      const noradId = num(r.norad_cat_id);
      const start = str(r.start);
      if (id === null || noradId === null || !start) return null;
      return {
        id,
        noradId,
        start,
        end: str(r.end) ?? start,
        status: str(r.status) ?? 'unknown',
        transmitterUuid: str(r.transmitter_uuid) ?? str(r.transmitter),
        transmitterDescription: str(r.transmitter_description),
        downlinkHz: num(r.transmitter_downlink_low),
        mode: str(r.transmitter_mode),
        station: str(r.station_name),
        maxElevationDeg: num(r.max_altitude),
      } satisfies SatnogsObservation;
    });
    const newest = latest(records.map((r) => r.end));
    return { records, rejected, dataTime: newest, newest };
  },
  normalise() {
    // Read from the stored records by the pass planner; no fused claims.
    return { entities: [], events: [], links: [] };
  },
});
