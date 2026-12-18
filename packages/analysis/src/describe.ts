/**
 * What each source says, as labelled facts for the detail panel. One
 * function per source, so a fact is always attributed to the source that
 * stated it, and an unknown is shown as unknown.
 */
import type { ApiFact } from '@tesserae/core';
import { defang } from '@tesserae/core';
import type { CsafAdvisory, CveRecord, KevRecord, LaunchRecord, MsfModule, NucleiTemplate, NvdRecord, OmmRecord, OsvRecord, SatcatRecord } from '@tesserae/sources';
import { SPACE_SOFTWARE, TFR_TYPE_LABEL, WARNING_CATEGORY_LABEL, formatProbability, regionName, tfrPlace, type WarningCategory } from '@tesserae/sources';
import { DATE_PRECISION, VIOLENCE_TYPE_LABEL, WHERE_PRECISION, conflictName, sideName, statusText, type UcdpEvent } from '@tesserae/sources';
import { releaseMonth, whenText } from './map-violence';

type Body = Record<string, unknown>;

export const KIND_LABEL: Record<string, string> = {
  cve: 'Vulnerability',
  product: 'Space software',
  sat: 'Satellite or object',
  launch: 'Launch',
  advisory: 'Industrial-control advisory',
  spacewx: 'Space weather scale',
  country: 'Country',
  earthquake: 'Earthquake',
  'seismic-other': 'Seismic event, not an earthquake',
  'nav-warning': 'Navigational warning',
  'organised-violence': 'Conflict event (UCDP)',
  'airspace-restriction': 'Airspace restriction',
  hazard: 'Disaster alert',
  outage: 'Internet outage',
  alert: 'Space weather message',
  report: 'Report',
  conflict: 'News-coded event',
  source: 'Source',
  attack: 'ATT&CK object',
  actor: 'Threat actor (MISP)',
  sparta: 'Space attack technique (SPARTA)',
  ip: 'IP address',
  domain: 'Domain',
  url: 'URL',
  hash: 'File hash',
  asn: 'Network',
  cidr: 'Address range',
  breach: 'Data breach',
  listing: 'Sanctions listing',
  company: 'Company (LEI)',
  vessel: 'Ship',
  wallet: 'Digital-currency address',
};

/** Each sanctions list's own page, by source. */
export const SANCTION_PAGE: Record<string, string> = {
  'ofac-sdn': 'https://sanctionslist.ofac.treas.gov/',
  'uk-sanctions': 'https://www.gov.uk/government/publications/the-uk-sanctions-list',
  'eu-sanctions': 'https://data.europa.eu/data/datasets/consolidated-list-of-persons-groups-and-entities-subject-to-eu-financial-sanctions',
  'un-sanctions': 'https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list',
  'eu-ships': 'https://eur-lex.europa.eu/eli/reg/2014/833/oj',
};
const ORIGIN_TEXT: Record<string, string> = { UK: 'The UK', UN: 'The UN; the UK implements it', 'UK|UN': 'The UK and the UN' };
const SUBJECT_TEXT: Record<string, string> = { individual: 'A person', entity: 'An entity', vessel: 'A ship', aircraft: 'An aircraft' };

function sanctionFacts(sourceId: string, body: Body): { facts: ApiFact[]; url: string | null } {
  const list = (v: unknown) => (Array.isArray(v) && v.length ? (v as string[]) : null);
  const legal = body.legalAct as { title: string; url: string | null; date: string | null } | null;
  const wallets = Array.isArray(body.wallets) ? (body.wallets as { currency: string; address: string }[]) : [];
  const uk = sourceId === 'uk-sanctions';
  const un = sourceId === 'un-sanctions';
  // The EU's list of ships: an entry of Annex XLII, which gives a name, an IMO number, the grounds and the date it applies from.
  const ships = sourceId === 'eu-ships';
  return {
    url: legal?.url ?? SANCTION_PAGE[sourceId] ?? null,
    facts: [
      f(un ? 'UN reference' : ships ? 'Entry in Annex XLII' : 'Entry', body.listId as string, 'mono'),
      f('Listed as', SUBJECT_TEXT[String(body.subject)] ?? null),
      f(uk || un ? 'Regime' : ships ? 'Legal basis' : 'Programmes', list(body.programmes), 'list'),
      f(ships ? 'Applies from' : 'Listed on', body.designated as string | null, 'date', { missing: sourceId === 'ofac-sdn' ? 'Not given: OFAC dates the file, not its entries' : 'Not given' }),
      ...(uk || un ? [f('Last changed', body.updated as string | null, 'date', un ? { missing: 'Not amended since listing' } : {})] : []),
      ...(ships ? [] : [f('Countries the list gives', list(body.countries), 'list', { missing: 'None given' })]),
      ...(un || ships ? [] : [f('UN reference', body.unRef as string | null, 'mono', { missing: 'None stated' })]),
      f('IMO ship numbers', list(body.imo), 'list', { missing: 'None given' }),
      ...(Array.isArray(body.companyImo) && body.companyImo.length ? [f('IMO company numbers', list(body.companyImo), 'list', { note: 'IMO numbers owners and managers too. These are not joined to any ship.' })] : []),
      ...(wallets.length ? [f('Digital-currency addresses', wallets.map((w) => `${w.currency} ${w.address}`), 'list')] : []),
      ...(Array.isArray(body.websites) && body.websites.length ? [f('Websites named', (body.websites as string[]).map(defang), 'list', { note: 'Never contacted.' })] : []),
      ...(body.measures ? [f('Measures', body.measures as string)] : []),
      ...(uk ? [f('Designated by', ORIGIN_TEXT[String(body.origin)] ?? (body.origin as string | null))] : []),
      ...(legal ? [f('Legal act', `${legal.title}${legal.date ? `, ${legal.date}` : ''}`)] : []),
      f('Other names', list(body.aliases), 'list', { missing: 'None given' }),
      ...(body.reason ? [f(uk ? 'Statement of reasons' : un ? 'Other information' : ships ? 'Grounds' : 'Remark', body.reason as string, 'paragraph')] : []),
    ],
  };
}

const ATTACK_TYPE_LABEL: Record<string, string> = {
  group: 'Group',
  campaign: 'Campaign',
  malware: 'Malware',
  tool: 'Tool',
  technique: 'Technique',
  tactic: 'Tactic',
};

/** "Group (ATT&CK)", "Technique (ATT&CK)": the kind label for an ATT&CK object, from its type. */
export function attackKindLabel(type: unknown): string {
  return `${ATTACK_TYPE_LABEL[String(type)] ?? 'Object'} (ATT&CK)`;
}

const f = (label: string, value: ApiFact['value'] | undefined, format: ApiFact['format'] = 'text', extra: Partial<ApiFact> = {}): ApiFact => ({
  label,
  value: value === undefined || value === '' ? null : value,
  format,
  ...extra,
});

const OBJECT_TYPE: Record<string, string> = { PAY: 'Payload', 'R/B': 'Rocket body', DEB: 'Debris', UNK: 'Unknown' };
const OPS_STATUS: Record<string, string> = {
  '+': 'Operational',
  '-': 'Not operational',
  P: 'Partially operational',
  B: 'Backup',
  S: 'Spare',
  X: 'Extended mission',
  D: 'Decayed',
  '?': 'Unknown',
};

/** Facts one source states about an entity, and the record's address at the source. */
export function statementFacts(sourceId: string, body: Body): { facts: ApiFact[]; url: string | null } {
  switch (sourceId) {
    case 'cisa-kev': {
      const k = body as unknown as KevRecord;
      return {
        url: `https://www.cve.org/CVERecord?id=${k.cveId}`,
        facts: [
          f('Name', k.name),
          f('Vendor and product', `${k.vendor} ${k.product}`),
          f('Added to the list', k.dateAdded, 'date'),
          f('US federal remediation deadline', k.dueDate, 'date'),
          f('Ransomware use', k.ransomwareUse === 'known' ? 'Known' : 'Not known', 'text', {
            note: k.ransomwareUse === 'known' ? undefined : 'CISA writes “Unknown”: not known, which is not the same as “no”.',
          }),
          f('Summary', k.shortDescription, 'paragraph'),
          f('Required action', k.requiredAction, 'paragraph'),
          f('Weakness', k.cwes.length ? k.cwes : null, 'list'),
        ],
      };
    }
    case 'cve-list': {
      const c = body as unknown as CveRecord & { referenceCount?: number };
      const scores = c.cvss.map((s) => `${s.baseScore.toFixed(1)}${s.severity ? ` ${s.severity.toLowerCase()}` : ''} (CVSS ${s.version}, ${s.source})`);
      const affected = c.affected
        .map((a) => [a.vendor, a.product].filter((x) => x && x !== 'n/a').join(' ') || a.repo || a.packageName)
        .filter((x): x is string => !!x);
      return {
        url: `https://www.cve.org/CVERecord?id=${c.cveId}`,
        facts: [
          f('Title', c.title),
          f('State', c.state === 'PUBLISHED' ? 'Published' : c.state),
          f('Assigned by', c.assigner),
          f('Published', c.published, 'time'),
          f('Last updated', c.updated, 'time'),
          f('Severity scores', scores.length ? scores : null, 'list', { missing: 'Not scored in the record' }),
          f('CISA assessment', c.ssvc ? `Exploitation ${c.ssvc.exploitation}, automatable ${c.ssvc.automatable}, technical impact ${c.ssvc.technicalImpact}` : null, 'text', {
            missing: 'Not assessed yet',
          }),
          f('Affected', affected.length ? [...new Set(affected)].slice(0, 12) : null, 'list'),
          f('Weakness', c.cwes.length ? c.cwes : null, 'list'),
          f('Description', c.description, 'paragraph'),
          f('References', c.referenceCount ?? c.references.length, 'number'),
        ],
      };
    }
    case 'epss':
      return {
        url: null,
        facts: [
          f('Exploitation probability, next 30 days', typeof body.epss === 'number' ? formatProbability(body.epss) : null, 'text', {
            precision: 'estimate',
            note: 'A model estimate, not an observation.',
          }),
          f('Percentile among scored CVEs', typeof body.percentile === 'number' ? Math.floor(body.percentile * 1000) / 10 : null, 'number', { unit: '%', digits: 1 }),
          f('Score date', body.scoreDate as string | null, 'date'),
        ],
      };
    case 'nvd': {
      const n = body as unknown as NvdRecord;
      const scores = n.scores.map((s) => `${s.baseScore.toFixed(1)}${s.severity ? ` ${s.severity.toLowerCase()}` : ''} (CVSS ${s.version}, ${s.source}${s.primary ? '' : ', secondary'})`);
      return {
        url: `https://nvd.nist.gov/vuln/detail/${n.cveId}`,
        facts: [
          f('NVD status', n.vulnStatus, 'text', {
            note: n.vulnStatus === 'Deferred' ? 'NIST will not analyse it under its 2026 policy.' : undefined,
          }),
          f('Severity scores', scores.length ? scores : null, 'list', { missing: 'Not scored by NVD' }),
          f('Products (CPE vendor:product)', n.cpes.length ? n.cpes.slice(0, 12) : null, 'list', {
            note: n.cpes.length > 12 ? `${n.cpes.length - 12} more not shown.` : undefined,
          }),
          f('Weakness', n.cwes.length ? n.cwes : null, 'list'),
          f('Added to CISA’s exploited list', n.cisaExploitAdd, 'date'),
          f('Last modified at NVD', n.lastModified, 'time'),
        ],
      };
    }
    case 'metasploit': {
      const mods = (body.modules as Omit<MsfModule, 'cves'>[] | undefined) ?? [];
      const exploits = mods.filter((m) => m.type === 'exploit').map((m) => `${m.name} (${m.rankLabel}${m.postAuth ? ', needs authentication' : ''})`);
      const others = mods.filter((m) => m.type !== 'exploit').map((m) => `${m.name} (${m.type})`);
      return {
        url: mods[0] ? `https://www.rapid7.com/db/modules/${mods[0].fullname}/` : null,
        facts: [
          f('Exploit modules', exploits.length ? exploits : null, 'list', { missing: 'None' }),
          f('Other modules', others.length ? others : null, 'list', { missing: 'None' }),
          f('Disclosed', mods.map((m) => m.disclosureDate).filter((d): d is string => !!d).sort()[0] ?? null, 'date'),
          f('Module last changed', mods.map((m) => m.modTime).filter((d): d is string => !!d).sort().at(-1) ?? null, 'time'),
        ],
      };
    }
    case 'nuclei-templates': {
      const ts = (body.templates as Omit<NucleiTemplate, 'cveId'>[] | undefined) ?? [];
      const t = ts[0];
      return {
        url: t ? `https://github.com/projectdiscovery/nuclei-templates/blob/main/${t.path}` : null,
        facts: [
          f('Template', t?.name ?? null),
          f('Severity the template gives', t?.severity ?? null),
          f('CVSS the template gives', t?.cvss ?? null, 'number', { digits: 1 }),
          f('Path', t?.path ?? null),
        ],
      };
    }
    case 'poc-in-github': {
      const repos = (body.repos as string[] | undefined) ?? [];
      const count = typeof body.repoCount === 'number' ? body.repoCount : repos.length;
      return {
        url: repos[0] ? `https://github.com/${repos[0]}` : null,
        facts: [
          f('Repositories listed', count, 'number', { note: 'Found automatically and not verified: scanners, write-ups and fakes are listed too.' }),
          f('First listed', repos.length ? repos.slice(0, 8) : null, 'list', { note: count > 8 ? `${count - 8} more not shown.` : undefined }),
        ],
      };
    }
    case 'osv': {
      const o = body as unknown as OsvRecord;
      const names = o.products.map((id) => SPACE_SOFTWARE.find((p) => p.id === id)?.name ?? id);
      return {
        url: `https://osv.dev/vulnerability/${o.osvId}`,
        facts: [
          f('OSV record', o.osvId),
          f('Repositories', o.repos.length ? o.repos : null, 'list'),
          f('Watched space software', names.length ? names : null, 'list'),
          f('Summary', o.summary, 'paragraph'),
          f('Converted from', o.generatedFrom),
          f('Last modified at OSV', o.modified, 'time'),
        ],
      };
    }
    case 'cisa-csaf': {
      const a = body as unknown as CsafAdvisory;
      return {
        url: a.url,
        facts: [
          f('Title', a.title),
          f('Released', a.released, 'date'),
          f('Revised', a.updated, 'time'),
          f('Vendors', a.vendors.length ? a.vendors : null, 'list'),
          f('Highest CVSS', a.maxCvss, 'number', { digits: 1 }),
          f('Vulnerabilities', a.cves.length ? a.cves : null, 'list'),
        ],
      };
    }
    case 'celestrak-satcat': {
      const s = body as unknown as SatcatRecord;
      return {
        url: `https://celestrak.org/satcat/table-satcat.php?CATNR=${s.noradId}`,
        facts: [
          f('Catalogue number', String(s.noradId), 'mono'),
          f('International designator', s.intlDes, 'mono'),
          f('Type', OBJECT_TYPE[s.objectType] ?? s.objectType),
          f('Status', s.opsStatus ? (OPS_STATUS[s.opsStatus] ?? s.opsStatus) : null, 'text', { missing: 'Not recorded' }),
          f('Owner (CelesTrak code)', s.owner, 'mono'),
          f('Launched', s.launchDate, 'date'),
          f('Launch site (code)', s.launchSite, 'mono'),
          f('Re-entered', s.decayDate, 'date', { missing: 'In orbit' }),
          f('Period', s.periodMin, 'number', { unit: 'min', digits: 1 }),
          f('Inclination', s.inclination, 'number', { unit: '°', digits: 1 }),
          f('Apogee', s.apogeeKm, 'number', { unit: 'km', digits: 0 }),
          f('Perigee', s.perigeeKm, 'number', { unit: 'km', digits: 0 }),
          f('Radar cross-section', s.rcs, 'number', { unit: 'm²', digits: 2, missing: 'Not published' }),
        ],
      };
    }
    case 'celestrak-gp': {
      const o = body as unknown as OmmRecord;
      return {
        url: `https://celestrak.org/NORAD/elements/gp.php?CATNR=${o.noradId}&FORMAT=json`,
        facts: [
          f('Element set epoch', o.epoch, 'time'),
          f('Mean motion', o.meanMotion, 'number', { unit: 'rev/day', digits: 8 }),
          f('Eccentricity', o.eccentricity, 'number', { digits: 7 }),
          f('Inclination', o.inclination, 'number', { unit: '°', digits: 4 }),
          f('Right ascension of ascending node', o.raan, 'number', { unit: '°', digits: 4 }),
          f('Argument of perigee', o.argPericenter, 'number', { unit: '°', digits: 4 }),
          f('Mean anomaly', o.meanAnomaly, 'number', { unit: '°', digits: 4 }),
          f('Drag term (B*)', o.bstar, 'mono'),
          f('Element set number', o.elementSetNo, 'number', { digits: 0 }),
        ],
      };
    }
    case 'launch-library': {
      const l = body as unknown as LaunchRecord;
      return {
        url: `https://ll.thespacedevs.com/2.3.0/launches/${l.id}/`,
        facts: [
          f('Status', l.status.name),
          f('No earlier than', l.net, 'time', { note: l.netPrecision ? `Precise to the ${l.netPrecision.toLowerCase()}.` : undefined }),
          f('Window opens', l.windowStart, 'time'),
          f('Window closes', l.windowEnd, 'time'),
          f('Provider', l.provider),
          f('Rocket', l.rocket),
          f('Mission', l.mission.name),
          f('Mission type', l.mission.type),
          f('Target orbit', l.mission.orbit),
          f('Pad', [l.pad.name, l.pad.location].filter(Boolean).join(', ') || null),
          f('About the mission', l.mission.description, 'paragraph'),
          f('Last updated by the source', l.lastUpdated, 'time'),
        ],
      };
    }
    case 'swpc': {
      const level = body.level as number | null;
      const forecast = (body.forecast as { date: string; level?: number | null; minorProb?: number | null; majorProb?: number | null; prob?: number | null }[]) ?? [];
      const scale = String(body.scale ?? '');
      const lines = forecast.map((d) =>
        scale === 'G'
          ? `${d.date.slice(0, 10)}: G${d.level ?? '?'}`
          : scale === 'R'
            ? `${d.date.slice(0, 10)}: R1–R2 ${d.minorProb ?? '?'}%, R3+ ${d.majorProb ?? '?'}%`
            : `${d.date.slice(0, 10)}: S1+ ${d.prob ?? '?'}%`,
      );
      return {
        url: 'https://www.swpc.noaa.gov/noaa-scales-explanation',
        facts: [
          f('Level now', level === null ? null : `${scale}${level}${body.text && body.text !== 'none' ? ` (${String(body.text)})` : ''}`),
          f('Observed', body.observedAt as string, 'time'),
          f('Yesterday’s maximum', body.yesterday === null || body.yesterday === undefined ? null : `${scale}${String(body.yesterday)}`),
          f('Forecast', lines.length ? lines : null, 'list', { precision: 'estimate' }),
        ],
      };
    }
    case 'mitre-attack': {
      const status = body.revoked
        ? `Revoked${body.revokedBy ? `: replaced by ${String(body.revokedBy)}` : ''}`
        : body.deprecated
          ? 'Deprecated, with no successor'
          : 'Current';
      const list = (v: unknown) => (Array.isArray(v) && v.length ? (v as string[]) : null);
      return {
        url: (body.url as string | null) ?? null,
        facts: [
          f('Type', ATTACK_TYPE_LABEL[String(body.type)] ?? String(body.type)),
          f('Status', status),
          f('Other names', list(body.aliases), 'list', { missing: 'None given' }),
          ...(body.type === 'technique' ? [f('Tactics', list(body.tactics), 'list'), f('Platforms', list(body.platforms), 'list')] : []),
          ...(body.type === 'campaign'
            ? [
                f('First seen, as ATT&CK states it', body.firstSeen as string | null, 'date'),
                f('Last seen, as ATT&CK states it', body.lastSeen as string | null, 'date'),
              ]
            : []),
          f('First published', body.created as string | null, 'date'),
          f('Last changed', body.modified as string | null, 'date'),
          f('Description', body.description as string, 'paragraph'),
        ],
      };
    }
    case 'misp-galaxy': {
      const list = (v: unknown) => (Array.isArray(v) && v.length ? (v as string[]) : null);
      if ('kind' in body) {
        const kind = { technique: 'Technique', 'sub-technique': 'Sub-technique', threat: 'Threat' }[String(body.kind)] ?? String(body.kind);
        const refs = list(body.refs);
        return {
          url: refs?.find((u) => u.includes('sparta.aerospace.org')) ?? null,
          facts: [
            f('Kind', kind),
            f('Tactics', list(body.tactics), 'list', { missing: 'None stated' }),
            f('Parent', body.parent as string | null, 'mono', { missing: 'None' }),
            f('Description', body.description as string, 'paragraph'),
          ],
        };
      }
      return {
        url: null,
        facts: [
          f('Other names', list(body.synonyms), 'list', { missing: 'None given' }),
          f('Said to operate from', body.country as string | null, 'text', { missing: 'Not stated', note: 'MISP’s statement, as a country code.' }),
          f('Suspected state sponsor', body.sponsor as string | null, 'text', { missing: 'Not stated', note: 'From the Council on Foreign Relations’ tracker, as MISP copies it.' }),
          f('Attribution confidence', body.confidence as number | null, 'number', { unit: '%', digits: 0, missing: 'Not stated', note: 'MISP’s own figure, where given.' }),
          f('Victims', list(body.victims), 'list', { missing: 'Not stated' }),
          f('Sectors targeted', list(body.sectors), 'list', { missing: 'Not stated' }),
          f('Notable incident', body.incident as string | null),
          f('References', Array.isArray(body.refs) ? body.refs.length : null, 'number', { digits: 0 }),
          f('Description', (body.description as string) || null, 'paragraph', { missing: 'None given' }),
        ],
      };
    }
    case 'ofac-sdn':
    case 'uk-sanctions':
    case 'eu-sanctions':
    case 'un-sanctions':
    case 'eu-ships':
      return sanctionFacts(sourceId, body);
    case 'c2intel-feeds':
      return {
        url: 'https://github.com/drb-ra/C2IntelFeeds',
        facts: [
          f('Listed as', body.label as string),
          f('Software, as Tesserae maps the label', body.familyName as string | null, 'text', {
            missing: 'Not mapped',
            note: body.family ? `ATT&CK ${String(body.family)}, through Tesserae’s mapping table (Methods).` : undefined,
          }),
          f('Path seen', body.path as string | null, 'mono'),
          f('Address given for it', typeof body.ip === 'string' ? defang(body.ip) : null, 'mono', { missing: 'Not given' }),
          f('Window', 'Seen in the past 30 days; the list gives no dates per entry'),
        ],
      };
    default:
      return { url: null, facts: Object.entries(body).slice(0, 12).map(([k, v]) => f(k, typeof v === 'object' ? JSON.stringify(v) : (v as string | number | null))) };
  }
}

/** Facts an event's source states, and its address at the source. */
/**
 * What a source says about one stored event. `when` replaces the event's
 * time in the heading when a time of day would claim too much (a range of
 * days); `placeNote` says when the position stands for a wider area.
 */
export function eventFacts(
  sourceId: string,
  type: string,
  ev: { time: string; endTime: string | null; body: Body },
): { facts: ApiFact[]; url: string | null; when?: string; placeNote?: string } {
  const b = ev.body;
  switch (type) {
    case 'earthquake':
    case 'seismic-other':
      return {
        url: (b.url as string) ?? null,
        facts: [
          ...(type === 'seismic-other' ? [f('Type', b.eventType as string | null, 'text', { note: 'As USGS types it. Most explosions it records are blasting at mines.' })] : []),
          f('Magnitude', b.magnitude as number | null, 'number', { digits: 1, note: b.magnitudeType ? `Type ${String(b.magnitudeType)}.` : undefined }),
          f('Origin time', ev.time, 'time'),
          f('Where', b.place as string | null),
          f('Depth', b.depthKm as number | null, 'number', { unit: 'km', digits: 0 }),
          f('PAGER impact alert', b.pagerAlert as string | null, 'text', { missing: 'None issued' }),
          f('Oceanic large-event flag', b.tsunamiFlag ? 'Set' : 'Not set', 'text', { note: 'USGS sets this for large oceanic events. It is not a tsunami warning.' }),
          f('Review status', b.reviewStatus as string | null),
          f('Updated by USGS', b.updated as string | null, 'time'),
        ],
      };
    case 'hazard':
      return {
        url: (b.url as string) ?? null,
        facts: [
          f('Hazard', b.hazard as string),
          f('Alert level', b.alertLevel as string),
          f('Severity, as GDACS states it', b.severity as string | null),
          f('Countries', b.countries as string | null),
          f('From', ev.time, 'time'),
          f('To', ev.endTime, 'time'),
          f('Current', b.isCurrent ? 'Yes' : 'No'),
          f('Updated by GDACS', b.modified as string | null, 'time'),
        ],
      };
    case 'outage':
      return {
        url: 'https://ioda.inetintel.cc.gatech.edu/',
        facts: [
          f('Where', b.place as string),
          f('Signal', b.signal as string),
          f('Began', ev.time, 'time'),
          f('Ended', ev.endTime, 'time', { missing: 'Under way when last seen' }),
          f('Last seen', b.lastSeen as string, 'time'),
          f('IODA score', b.score as number | null, 'number', { digits: 0, note: 'IODA’s own magnitude score. Scores are not comparable across signals.' }),
        ],
      };
    case 'alert':
      return {
        url: 'https://www.swpc.noaa.gov/products/alerts-watches-and-warnings',
        facts: [
          f('Issued', ev.time, 'time'),
          f('Message code', b.code as string | null, 'mono'),
          f('NOAA scale', b.noaaScale as string | null, 'text', { missing: 'None stated' }),
          f('Message', b.message as string, 'paragraph'),
        ],
      };
    case 'report':
      return {
        url: (b.url as string) ?? null,
        facts: [
          f('Publisher', b.publisher as string),
          f('Published', b.dated ? ev.time : null, 'time', { missing: 'Not dated by the feed' }),
          f('Categories', (b.categories as string[])?.length ? (b.categories as string[]) : null, 'list'),
        ],
      };
    case 'nav-warning': {
      const shapes = (b.shapes as { kind: string }[] | undefined) ?? [];
      return {
        url: 'https://msi.nga.mil/NavWarnings',
        facts: [
          f('Warning', b.id as string),
          f('About', WARNING_CATEGORY_LABEL[b.category as WarningCategory] ?? null, 'text', { note: 'From the warning’s own words.' }),
          f('Where', ((b.regions as string[]) ?? []).map(regionName), 'list', { missing: 'No area named' }),
          f('Issued', b.issued as string | null, 'time', { missing: 'Not stated: an older message with no date-time group' }),
          f('To be cancelled', b.cancelAt as string | null, 'time', { missing: 'Not stated: in force until NGA cancels it' }),
          f('Replaces', (b.cancels as string[])?.length ? (b.cancels as string[]) : null, 'list', { missing: 'None stated' }),
          f('Shapes read from the text', shapes.length, 'number', {
            digits: 0,
            note: shapes.length ? 'Read by Tesserae from the coordinates the warning writes; the map shows each beside its words.' : 'No position in a form Tesserae reads.',
          }),
          f('In force as of', b.inForceAsOf as string, 'time', { note: 'The time NGA’s in-force file states.' }),
          f('Warning text', b.text as string, 'verbatim', { note: 'As NGA wrote it.' }),
        ],
      };
    }
    case 'airspace-restriction': {
      const areas = (b.areas as { name: string | null; floor: string | null; ceiling: string | null }[] | undefined) ?? [];
      return {
        url: (b.url as string) ?? null,
        facts: [
          f('NOTAM', b.notamId as string),
          f('Type', TFR_TYPE_LABEL[b.type as string] ?? (b.type as string)),
          f('Place', tfrPlace({ title: (b.title as string) ?? '', city: (b.city as string) ?? null, state: (b.state as string) ?? null })),
          f('In force from', b.effective as string | null, 'time', { missing: 'On issue' }),
          f('Until', b.expires as string | null, 'time', { missing: 'Until further notice' }),
          f('Issued', b.issued as string | null, 'time'),
          f('Issued under', b.cfr ? (/^\d/.test(b.cfr as string) ? `14 CFR ${String(b.cfr)}` : (b.cfr as string)) : null),
          f('Altitudes', areas.map((a) => `${a.name ? `${a.name}: ` : ''}${a.floor ?? '?'} to ${a.ceiling ?? '?'}`), 'list', { missing: 'Not stated' }),
          f('The FAA’s own name for it', b.name as string | null, 'text', { missing: 'None given' }),
          f('NOTAM text', b.text as string | null, 'verbatim', { missing: 'The detail file was not read', note: 'As the FAA wrote it.' }),
        ],
      };
    }
    case 'organised-violence': {
      const e = b as unknown as UcdpEvent;
      const range = e.dateStart === e.dateEnd ? null : whenText(e);
      const unnested = e.best > e.high || e.low > e.best;
      const month = releaseMonth(e.release);
      const count = (v: number) => v.toLocaleString('en-GB');
      return {
        url: 'https://ucdp.uu.se/downloads/#candidate',
        when: whenText(e),
        placeNote: e.wherePrec === 6 ? 'a point standing for the whole country' : e.wherePrec >= 3 && e.wherePrec <= 5 ? 'a point standing for a wider area' : undefined,
        facts: [
          f('Type of violence', VIOLENCE_TYPE_LABEL[e.type] ?? null),
          f('Conflict', conflictName(e.conflict), 'text', {
            note: /XXX\d/.test(e.conflict) ? `UCDP has not identified the group: it writes ${e.conflict}, a code for the country.` : undefined,
          }),
          f('Sides', [sideName(e.sideA), sideName(e.sideB)], 'list'),
          f('Deaths, best estimate', e.best, 'number', {
            digits: 0,
            note: `UCDP’s low ${count(e.low)}, high ${count(e.high)}.${unnested ? ' These do not nest as UCDP defines them; shown as published.' : ''}`,
          }),
          f(
            'Deaths by side, best estimate',
            [
              `${sideName(e.sideA)}: ${count(e.deaths.sideA)}`,
              ...(e.type === 3 ? [] : [`${sideName(e.sideB)}: ${count(e.deaths.sideB)}`]),
              `Civilians: ${count(e.deaths.civilians)}`,
              `Unknown: ${count(e.deaths.unknown)}`,
            ],
            'list',
          ),
          f('Place', e.wherePrec === 6 ? e.country : [e.place, e.adm2, e.adm1, e.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', '), 'text', {
            note: WHERE_PRECISION[e.wherePrec],
          }),
          f('As the source describes the place', e.placeNote, 'text', { missing: 'Not given' }),
          range ? f('Between', range) : f('On', e.dateStart, 'date'),
          f('Date known to', DATE_PRECISION[e.datePrec] ?? null),
          f('UCDP’s status', statusText(e.status), 'text', { note: e.status === 'Clear' ? 'Candidate events are preliminary until UCDP’s yearly dataset.' : `As written: “${e.status}”.` }),
          f('Reporting', e.clarity === 2 ? 'A total the source gave for several incidents, which UCDP could not separate' : 'The source describes this incident'),
          f('Sources', e.outlets.length ? e.outlets : null, 'list', { note: `${e.sources} source ${e.sources === 1 ? 'item' : 'items'} by UCDP’s count.` }),
          f('Headlines', e.headlines, 'verbatim', { missing: 'None given', note: 'As UCDP recorded them.' }),
          f('Release', `UCDP Candidate ${e.release}${month ? ` (${month})` : ''}`),
          f('UCDP event ID', e.id, 'mono'),
        ],
      };
    }
    case 'conflict':
      return {
        url: (b.url as string) ?? null,
        facts: [
          f('Action, as coded', b.action as string | null, 'text', { note: `CAMEO code ${String(b.eventCode)}. Machine-coded from news text.` }),
          f('Actors', [b.actor1, b.actor2].filter(Boolean) as string[], 'list', { missing: 'Not identified' }),
          f('Where, as coded', b.place as string | null, 'text', { note: b.geoPrecision ? `Placed at ${String(b.geoPrecision)} level.` : undefined }),
          f('Processed by GDELT', ev.time, 'time'),
          f('Said to have happened on', b.eventDate as string | null, 'date'),
          f('Articles', b.articles as number | null, 'number', { digits: 0 }),
          f('Sources', b.sources as number | null, 'number', { digits: 0 }),
        ],
      };
    default:
      return { url: null, facts: [] };
  }
}
