/**
 * Space software watched for vulnerabilities: flight software, ground
 * segment, links and the libraries they rest on.
 *
 * Products are found by identifiers, most reliable first:
 *   1. the source repository (OSV's mapping, or the CVE record naming it);
 *   2. the vendor and product named in the CVE record, compared exactly
 *      after case-folding, using the spellings real records use;
 *   3. keywords, only as a net for manual review, never as a match.
 *
 * Keywords alone would be wrong: "Satellite" is also Red Hat Satellite and
 * "CryptoLib" is also SAP CommonCryptoLib. Both are covered by tests.
 *
 * Repositories and spellings were read from OSV's git records and the CVE
 * records themselves on 2026-12-11.
 */

export type SpaceSegment = 'flight' | 'ground' | 'link' | 'simulation' | 'data';

export interface WatchedProduct {
  id: string;
  name: string;
  owner: string;
  segment: SpaceSegment;
  /** What it is, in a sentence. */
  role: string;
  /** `owner/repo` on github.com, lower case. */
  repos: string[];
  /** Exact [vendor, product] pairs as CVE records spell them, lower case. */
  products: [string, string][];
  /** Review net only. A keyword hit is never a match. */
  keywords: string[];
}

export const SEGMENT_LABEL: Record<SpaceSegment, string> = {
  flight: 'Flight software',
  ground: 'Ground segment',
  link: 'Space link and networking',
  simulation: 'Simulation and planning',
  data: 'Science data',
};

const CFS_APPS = ['cfe', 'cfs', 'osal', 'psp', 'hs', 'lc', 'mm', 'cf', 'sc', 'ds', 'fm', 'hk', 'md', 'cs', 'sch', 'ci_lab', 'to_lab', 'sch_lab', 'sample_app', 'cfs_lib', 'sbn'];

/** When the list was compiled. */
export const SPACE_SOFTWARE_AS_OF = '2026-12-11T00:00:00.000Z';

export const SPACE_SOFTWARE: WatchedProduct[] = [
  {
    id: 'nasa-cfs',
    name: 'NASA core Flight System (cFS)',
    owner: 'NASA',
    segment: 'flight',
    role: 'Flight software framework and applications used on many NASA and commercial spacecraft.',
    repos: CFS_APPS.map((r) => `nasa/${r}`),
    products: [
      ['nasa', 'cfs'],
      ['nasa', 'core flight system limit checker'],
      ['nasa', 'core flight system (cfs) health & safety (hs) application'],
    ],
    keywords: ['core flight system', 'core flight executive'],
  },
  {
    id: 'nasa-cryptolib',
    name: 'NASA CryptoLib',
    owner: 'NASA',
    segment: 'link',
    role: 'Space Data Link Security for telecommand and telemetry, used with cFS.',
    repos: ['nasa/cryptolib'],
    products: [['nasa', 'cryptolib']],
    keywords: ['CryptoLib'],
  },
  {
    id: 'nasa-fprime',
    name: 'NASA F Prime',
    owner: 'NASA JPL',
    segment: 'flight',
    role: 'Flight software framework from JPL, flown on the Mars helicopter and small spacecraft, with its ground data system.',
    repos: ['nasa/fprime', 'nasa/fprime-gds'],
    products: [
      ['nasa', 'fprime'],
      ['nasa', 'fprime-gds'],
    ],
    keywords: ['F Prime', 'F´', 'fprime'],
  },
  {
    id: 'yamcs',
    name: 'Yamcs',
    owner: 'Space Applications Services',
    segment: 'ground',
    role: 'Mission control system for telemetry, commanding and archiving.',
    repos: ['yamcs/yamcs'],
    products: [['yamcs', 'yamcs']],
    keywords: ['Yamcs'],
  },
  {
    id: 'openc3-cosmos',
    name: 'OpenC3 COSMOS',
    owner: 'OpenC3',
    segment: 'ground',
    role: 'Command and control system for spacecraft and test equipment.',
    repos: ['openc3/cosmos', 'ballaerospace/cosmos'],
    products: [['openc3', 'cosmos']],
    keywords: ['OpenC3'],
  },
  {
    id: 'nasa-openmct',
    name: 'NASA Open MCT',
    owner: 'NASA Ames',
    segment: 'ground',
    role: 'Web framework for mission operations displays.',
    repos: ['nasa/openmct'],
    products: [['nasa', 'openmct']],
    keywords: ['Open MCT', 'openmct'],
  },
  {
    id: 'nasa-ait',
    name: 'NASA AMMOS Instrument Toolkit (AIT)',
    owner: 'NASA JPL (AMMOS)',
    segment: 'ground',
    role: 'Ground data system toolkit for instrument and small-mission operations, with its GUI and Deep Space Network interfaces.',
    repos: ['nasa-ammos/ait-core', 'nasa-ammos/ait-gui', 'nasa-ammos/ait-dsn'],
    products: [
      ['nasa-ammos', 'ait-core'],
      ['nasa-ammos', 'ait-gui'],
      ['nasa-ammos', 'ait-dsn'],
    ],
    keywords: ['AIT-Core', 'AIT-GUI', 'AIT-DSN'],
  },
  {
    id: 'nasa-ammos-plandev',
    name: 'NASA AMMOS PlanDev (Aerie)',
    owner: 'NASA JPL (AMMOS)',
    segment: 'simulation',
    role: 'Mission planning, scheduling and sequencing.',
    repos: ['nasa-ammos/plandev', 'nasa-ammos/aerie'],
    products: [['nasa-ammos', 'plandev (sequencing-server)']],
    keywords: ['PlanDev', 'Aerie'],
  },
  {
    id: 'libcsp',
    name: 'Cubesat Space Protocol (libcsp)',
    owner: 'libcsp project',
    segment: 'link',
    role: 'Network protocol library used on many CubeSats.',
    repos: ['libcsp/libcsp'],
    products: [['libcsp', 'libcsp']],
    keywords: ['libcsp', 'Cubesat Space Protocol'],
  },
  {
    id: 'ion-dtn',
    name: 'ION Delay-Tolerant Networking',
    owner: 'NASA JPL',
    segment: 'link',
    role: 'Interplanetary Overlay Network: delay-tolerant networking for space links.',
    repos: ['nasa-jpl/ion-dtn'],
    products: [['nasa-jpl', 'ion-dtn']],
    keywords: ['ION-DTN', 'Interplanetary Overlay Network'],
  },
  {
    id: 'nasa-ammos-bsl',
    name: 'NASA AMMOS Bundle Protocol Security Library (BSL)',
    owner: 'NASA JPL (AMMOS)',
    segment: 'link',
    role: 'Security for delay-tolerant networking bundles.',
    repos: ['nasa-ammos/bsl'],
    products: [['nasa-ammos', 'bsl']],
    keywords: ['Bundle Protocol Security'],
  },
  {
    id: 'esa-sle-api',
    name: 'ESA SLE API for Java',
    owner: 'ESA',
    segment: 'ground',
    role: 'CCSDS Space Link Extension services between ground stations and mission control.',
    repos: ['esa/sleapi-j'],
    products: [['esa', 'sleapi-j']],
    keywords: ['Space Link Extension', 'SLE API'],
  },
  {
    id: 'esa-asn1scc',
    name: 'ESA ASN1SCC',
    owner: 'ESA',
    segment: 'flight',
    role: 'ASN.1 compiler that generates code for embedded and flight software.',
    repos: ['esa/asn1scc'],
    products: [['esa', 'asn1scc']],
    keywords: ['asn1scc'],
  },
  {
    id: 'nasa-trick',
    name: 'NASA Trick',
    owner: 'NASA JSC',
    segment: 'simulation',
    role: 'Simulation environment for spacecraft and mission simulation.',
    repos: ['nasa/trick'],
    products: [['national aeronautics and space administration (nasa)', 'trick simulation environment']],
    keywords: ['Trick Simulation'],
  },
  {
    id: 'cfitsio',
    name: 'CFITSIO',
    owner: 'NASA HEASARC',
    segment: 'data',
    role: 'Library for the FITS data format used across space science missions.',
    repos: ['heasarc/cfitsio'],
    products: [['heasarc', 'cfitsio']],
    keywords: ['CFITSIO'],
  },
];

const BY_REPO = new Map(SPACE_SOFTWARE.flatMap((p) => p.repos.map((r) => [r, p] as const)));
const BY_PRODUCT = new Map(SPACE_SOFTWARE.flatMap((p) => p.products.map(([v, n]) => [`${v}\u0000${n}`, p] as const)));

/** `owner/repo` from a GitHub URL, lower case, or null. Paths into the repository count. */
export function githubRepo(url: string): string | null {
  const m = /^(?:https?:\/\/|git\+https?:\/\/|git:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

export function productByRepo(url: string): WatchedProduct | null {
  const r = githubRepo(url);
  return r ? (BY_REPO.get(r) ?? null) : null;
}

export function productByName(vendor: string | null, product: string | null): WatchedProduct | null {
  if (!vendor || !product) return null;
  return BY_PRODUCT.get(`${vendor.trim().toLowerCase()}\u0000${product.trim().toLowerCase()}`) ?? null;
}

/** Products whose keywords occur in the text. For manual review only. */
export function keywordHits(text: string): WatchedProduct[] {
  const t = text.toLowerCase();
  return SPACE_SOFTWARE.filter((p) => p.keywords.some((k) => new RegExp(`\\b${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t)));
}

export const WATCHED_REPOS: ReadonlySet<string> = new Set(BY_REPO.keys());
