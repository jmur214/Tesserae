/**
 * Lists that place an address or a network, all keyless and downloaded
 * whole, then looked up locally:
 *
 *   tor-exits      addresses Tor relays were seen leaving the Tor network
 *                  from, by the Tor Project's own measurement;
 *   spamhaus-drop  ranges and networks Spamhaus says are run by, or were
 *                  taken over by, spam and cyber-crime operations.
 *
 * Neither is asked about any particular address, so nothing learns what is
 * being investigated.
 */
import { cidrRange, isIpv4 } from '@tesserae/core';
import { defineSource } from '../framework/define';
import { collect, ndjson, text } from '../formats';
import type { Rejected } from '../framework/types';

/* ------------------------------------------------------------------ */
/* Tor exits                                                           */
/* ------------------------------------------------------------------ */

export interface TorExit {
  ip: string;
}

export const torExits = defineSource<TorExit>({
  manifest: {
    id: 'tor-exits',
    name: 'Tor exit addresses',
    provider: 'The Tor Project',
    homepage: 'https://metrics.torproject.org/',
    description:
      'Addresses that Tor relays were seen sending traffic out of the Tor network from, by the Tor Project’s own measurement. Traffic from one of these could be from any Tor user.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M4',
    status: 'live',
    hosts: ['check.torproject.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 3_600, fetchEverySeconds: 6 * 3_600, staleAfterSeconds: 2 * 86_400 },
    licence: {
      name: 'CC0 1.0 (Tor Metrics data)',
      url: 'https://metrics.torproject.org/',
      attribution: 'Tor exit list: The Tor Project.',
      redistribution: 'bundled',
      note: 'The bulk list names no licence of its own. The Tor Project publishes the same exit-list measurements on Tor Metrics under a CC0 waiver.',
    },
    storageClass: 'reference',
    defaults: { order: 'No stated order.', pagination: 'None: one file.' },
    traps: [
      'The file carries no dates at all. It is dated by the server’s Last-Modified header.',
      'IPv4 only.',
      'An exit carries traffic for many unrelated Tor users. An address on this list says traffic left Tor there, not who sent it, and Tor exits are expected on blocklists.',
      'Exit addresses come from active measurement, so the list holds addresses whatever the relay’s exit policy says.',
    ],
  },
  endpoints: [
    {
      name: 'exits',
      description: 'Every address seen exiting the Tor network recently.',
      url: 'https://check.torproject.org/torbulkexitlist',
      format: 'text',
      sample: 'torbulkexitlist.txt',
      minRecords: 500,
      newestWithinSeconds: 2 * 86_400,
    },
  ],
  parse(_endpoint, body, ctx) {
    const lines = text(body)
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const { records, rejected } = collect(lines, (l) => (isIpv4(l) ? { ip: l } : null));
    const t = ctx.lastModified ? ctx.lastModified.toISOString() : null;
    return { records, rejected, dataTime: t, newest: t };
  },
});

/* ------------------------------------------------------------------ */
/* Spamhaus DROP                                                       */
/* ------------------------------------------------------------------ */

export interface DropRange {
  kind: 'range';
  cidr: string;
  /** Spamhaus's own record of the listing: SBL256894. */
  sblId: string;
  rir: string | null;
}

export interface DropNetwork {
  kind: 'network';
  asn: number;
  name: string | null;
  cc: string | null;
  rir: string | null;
  /** The domain Spamhaus gives for the network. An indicator: never a link. */
  domain: string | null;
}

export type DropRecord = DropRange | DropNetwork;

interface DropMeta {
  type: 'metadata';
  timestamp?: number;
  records?: number;
  copyright?: string;
}

const isMeta = (v: unknown): v is DropMeta => !!v && typeof v === 'object' && (v as { type?: unknown }).type === 'metadata';

function parseDrop(endpoint: string, body: Uint8Array): { records: DropRecord[]; rejected: Rejected[]; meta: DropMeta | null } {
  const { values, rejected: bad } = ndjson<Record<string, unknown>>(body);
  const meta = (values.find(isMeta) as DropMeta | undefined) ?? null;
  const rows = values.filter((v) => !isMeta(v));
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const { records, rejected } = collect(rows, (v): DropRecord | null => {
    if (endpoint === 'ranges') {
      const cidr = str(v.cidr);
      const sblId = str(v.sblid);
      if (!cidr || !sblId || !cidrRange(cidr)) return null;
      return { kind: 'range', cidr, sblId, rir: str(v.rir) };
    }
    const asn = Number(v.asn);
    if (!Number.isInteger(asn) || asn <= 0) return null;
    return { kind: 'network', asn, name: str(v.asname), cc: str(v.cc)?.toUpperCase() ?? null, rir: str(v.rir), domain: str(v.domain) };
  });
  return { records, rejected: [...bad, ...rejected], meta };
}

export const spamhausDrop = defineSource<DropRecord>({
  manifest: {
    id: 'spamhaus-drop',
    name: 'Spamhaus DROP',
    provider: 'The Spamhaus Project',
    homepage: 'https://www.spamhaus.org/blocklists/do-not-route-or-peer/',
    description:
      'Address ranges and networks that Spamhaus says are leased or taken over by professional spam and cyber-crime operations, with the Spamhaus record for each. Its advice is to drop all their traffic.',
    domains: ['cyber'],
    evidenceKind: 'network',
    milestone: 'M4',
    status: 'live',
    hosts: ['www.spamhaus.org'],
    auth: { kind: 'none', env: [] },
    cadence: { updatesEverySeconds: 86_400, fetchEverySeconds: 12 * 3_600, staleAfterSeconds: 4 * 86_400 },
    licence: {
      name: 'Spamhaus DROP terms: free of charge, with credit',
      url: 'https://www.spamhaus.org/drop/terms/',
      attribution: 'DROP lists © The Spamhaus Project SLU.',
      redistribution: 'bundled',
      note: 'Spamhaus provides DROP free of charge to anyone and asks that, when used in a product, credit is given and the date and © text stay with the file and data. Samples are kept byte-exact with that line. The Spamhaus name is never used in promotion (terms 3.2).',
    },
    storageClass: 'reference',
    defaults: { order: 'By range or network number, ascending.', pagination: 'None: one file per list.' },
    traps: [
      'One JSON object per line, not a JSON array. The last line is metadata: a Unix-seconds timestamp, the record count and the © line.',
      'The IPv4 and IPv6 lists are separate files. Tesserae reads the IPv4 list only, as its network data is IPv4.',
      'Listings are re-evaluated daily. An old copy goes wrong as ranges are reassigned, so a stale list is flagged sooner than most.',
    ],
  },
  endpoints: [
    {
      name: 'ranges',
      description: 'IPv4 ranges on DROP, each with its Spamhaus record (SBL) number and registry.',
      url: 'https://www.spamhaus.org/drop/drop_v4.json',
      format: 'ndjson',
      sample: 'drop_v4.json',
      minRecords: 500,
      newestWithinSeconds: 3 * 86_400,
    },
    {
      name: 'networks',
      description: 'Autonomous systems on ASN-DROP, with the name, country and domain Spamhaus gives.',
      url: 'https://www.spamhaus.org/drop/asndrop.json',
      format: 'ndjson',
      sample: 'asndrop.json',
      minRecords: 100,
      newestWithinSeconds: 3 * 86_400,
    },
  ],
  parse(endpoint, body) {
    const { records, rejected, meta } = parseDrop(endpoint, body);
    const t = meta?.timestamp ? new Date(meta.timestamp * 1000).toISOString() : null;
    return { records, rejected, dataTime: t, newest: t, sourceTotal: typeof meta?.records === 'number' ? meta.records : null };
  },
});
