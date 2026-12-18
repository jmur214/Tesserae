/**
 * Vulnerability urgency: a tier with reasons, not a score.
 *
 *   Exploited   on CISA's exploited list, or CISA assesses exploitation as active
 *   Weaponised  exploit code in a maintained framework (Metasploit) or index
 *               (nuclei), and EPSS of 1% or more, or EPSS not available
 *   Likely      EPSS of 50% or more, or EPSS at least tripled in 30 days to
 *               10% or more, under one model
 *   Watch       CVSS 9.0 or more, reachable over the network with no
 *               privileges and no user action, from a vendor with entries on
 *               CISA's exploited list
 *   Routine     none of the above, with enough data to say so
 *   Not assessed none of the above, and no severity score or no EPSS score
 *               in the data held, so the lower tiers cannot be ruled out
 *
 * Every reason names its source and grade. Severity alone never decides a
 * tier above Watch, and an estimate never decides Exploited.
 */
import type {
  ApiBasis,
  ApiEpssHistory,
  ApiSpaceMatch,
  ApiTier,
  ApiTierInfo,
  ApiVulnDetail,
  ApiVulnFacts,
  ApiVulnReason,
  ApiVulnSummary,
} from '@tesserae/core';
import { compareCveIds } from '@tesserae/core';
import {
  EPSS_MODEL_BREAKS,
  SPACE_SOFTWARE,
  formatProbability,
  githubRepo,
  keywordHits,
  productByName,
  productByRepo,
  type CveRecord,
  type CvssScore,
  type EpssPoint,
  type EpssRecord,
  type KevRecord,
  type MsfModule,
  type NucleiTemplate,
  type NvdRecord,
  type OsvRecord,
} from '@tesserae/sources';
import { NO_SOFTWARE, softwareKeys, type SoftwareKey, type SoftwareMatcher } from './profile';
import { basisOf, type Claim, type IntelReader, type SourceInfo } from './reader';
import { firstSentence, type EpssBody } from './rules/cyber';
import { day, list, plural } from './text';

export const TIER_ORDER: ApiTier[] = ['exploited', 'weaponised', 'likely', 'watch', 'not-assessed', 'routine'];

export const TIER_LABEL: Record<ApiTier, string> = {
  exploited: 'Exploited',
  weaponised: 'Weaponised',
  likely: 'Likely',
  watch: 'Watch',
  routine: 'Routine',
  'not-assessed': 'Not assessed',
};

export const TIER_RULE: Record<ApiTier, string> = {
  exploited: 'On CISA’s exploited list, or CISA assesses exploitation as active.',
  weaponised: 'Exploit code in a maintained framework (Metasploit) or index (nuclei), with EPSS of 1% or more.',
  likely: 'EPSS of 50% or more, or EPSS at least tripled in 30 days to 10% or more under one model.',
  watch: 'CVSS 9.0 or more, reachable over the network with no privileges and no user action, from a vendor on CISA’s exploited list.',
  'not-assessed': 'None of the above, and no severity score or no EPSS score in the data held, so the tiers below cannot be ruled out.',
  routine: 'None of the above, with enough data to say so.',
};

/** The thresholds, stated once and shown on the Methods page. */
export const THRESHOLDS = {
  weaponisedMinEpss: 0.01,
  likelyEpss: 0.5,
  risingMinEpss: 0.1,
  risingFactor: 3,
  risingMinRise: 0.05,
  watchMinCvss: 9,
} as const;

export const VULN_METHOD: string[] = [
  'Every vulnerability any source mentions is placed in exactly one tier, the highest whose entry condition it meets. Each tier is a named rule, not a score.',
  'Evidence is graded. A listing on CISA’s exploited list is confirmed exploitation. A Metasploit exploit module counts for more than a nuclei template, which counts for more than repositories that say they hold a proof of concept: that list is automatic and includes scanners, write-ups and fakes, so it never sets a tier.',
  'An auxiliary Metasploit module (a scanner or information-gathering tool) is not an exploit and does not count as weaponised.',
  'EPSS is a model estimate. A score change across a model change (EPSS moved to a new model on 2026-06-15 and every score shifted) is not counted as a rise.',
  '"From a vendor on CISA’s exploited list" stands in for "widely deployed", which no source states. Vendor names are compared exactly, after case-folding, so a different spelling of the same vendor is missed.',
  'Within a tier, vulnerabilities in software you run come first (see What’s yours), then known ransomware use, then the most recent listing, assessment or publication, then EPSS.',
  'Space software is matched by identifiers, most reliable first: the repository OSV maps the record to, the repository the CVE record names, a link into that repository among the record’s references, and the exact vendor and product the record names. A product’s name in the text is never a match on its own: “Satellite” is also Red Hat Satellite and “CryptoLib” is also SAP CommonCryptoLib. Such mentions are listed for review only.',
  'Records are fetched one by one for the pinned test cases, space software, the Weaponised and Watch tiers and the 100 Likely vulnerabilities with the highest EPSS. The rest of the Likely tier is often known from its EPSS score alone, and says so.',
  'Absence is stated, not assumed. "No EPSS score in the data held" can mean EPSS has not scored it yet or, for a stored sample, that the sample does not include it.',
];

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

interface MsfBody {
  modules: Omit<MsfModule, 'cves'>[];
}
interface NucleiBody {
  templates: Omit<NucleiTemplate, 'cveId'>[];
}
interface PocBody {
  repoCount: number;
  repos: string[];
}

/** Every source's view of one CVE, as held. */
interface Inputs {
  cveId: string;
  cve: Claim<CveRecord> | null;
  kev: Claim<KevRecord> | null;
  epss: Claim<EpssBody> | null;
  epssMonthAgo: EpssRecord | null;
  nvd: Claim<NvdRecord> | null;
  msf: Claim<MsfBody> | null;
  nuclei: Claim<NucleiBody> | null;
  poc: Claim<PocBody> | null;
  osv: Claim<OsvRecord> | null;
}

interface Context {
  src: (id: string) => SourceInfo | null;
  kevVendors: Map<string, number>;
  monthAgoDate: string | null;
}

const reason = (text: string, grade: ApiVulnReason['grade'], basis: ApiBasis): ApiVulnReason => ({ text, grade, basis });

function basisFor(ctx: Context, sourceId: string, dataTime?: string | null): ApiBasis | null {
  const s = ctx.src(sourceId);
  return s ? basisOf(s, dataTime === undefined ? undefined : { dataTime }) : null;
}

/** The highest score in the CVE record, or NVD's own when the record has none. */
function bestCvss(i: Inputs): { score: CvssScore; sourceId: string } | null {
  const fromRecord = (i.cve?.body.cvss ?? []).reduce<CvssScore | null>((b, c) => (!b || c.baseScore > b.baseScore ? c : b), null);
  if (fromRecord) return { score: fromRecord, sourceId: 'cve-list' };
  const nvd = (i.nvd?.body.scores ?? []).reduce<CvssScore | null>(
    (b, c) => (!b || c.baseScore > b.baseScore ? { version: c.version as CvssScore['version'], baseScore: c.baseScore, severity: c.severity, vector: c.vector, source: c.source } : b),
    null,
  );
  return nvd ? { score: nvd, sourceId: 'nvd' } : null;
}

/** Network-reachable, no privileges, no user action, in any CVSS version. */
export function openToTheNetwork(vector: string | null): boolean {
  if (!vector) return false;
  const v = Object.fromEntries(vector.split('/').map((p) => p.split(':') as [string, string]));
  if (v.AV !== 'N') return false;
  if (vector.startsWith('CVSS:')) return v.PR === 'N' && v.UI === 'N';
  return v.Au === 'N'; // CVSS 2: no user-interaction metric
}

function vendorOf(i: Inputs): { vendor: string | null; product: string | null } {
  const a = i.cve?.body.affected.find((x) => x.vendor && x.vendor.toLowerCase() !== 'n/a' && x.product && x.product.toLowerCase() !== 'n/a');
  if (a) return { vendor: a.vendor, product: a.product };
  if (i.kev) return { vendor: i.kev.body.vendor, product: i.kev.body.product };
  const cpe = i.nvd?.body.cpes[0];
  if (cpe) {
    const [v, p] = cpe.split(':');
    return { vendor: v ?? null, product: p ?? null };
  }
  const space = i.osv?.body.products[0];
  const w = space ? SPACE_SOFTWARE.find((x) => x.id === space) : null;
  return w ? { vendor: w.owner, product: w.name } : { vendor: null, product: null };
}

/**
 * The same order the fused model ranks labels in: CISA's name, then the
 * title in the CVE record, then the record's first sentence.
 */
function titleOf(i: Inputs): string {
  const c = i.cve?.body;
  if (i.kev?.body.name) return i.kev.body.name;
  if (c?.title) return c.title;
  if (c?.description) return firstSentence(c.description);
  const t = i.nuclei?.body.templates[0]?.name ?? i.msf?.body.modules[0]?.name ?? i.osv?.body.summary;
  return t ? firstSentence(t) : NO_DESCRIPTION;
}

export const NO_DESCRIPTION = 'No description in the data held';

/** "higher than 94% of scored vulnerabilities", never "higher than 100%". */
export function percentileText(p: number): string {
  if (p >= 0.99) return 'in the top 1% of scored vulnerabilities';
  return `higher than ${Math.floor(p * 100)}% of scored vulnerabilities`;
}

function epssChange(i: Inputs, ctx: Context): { change: number; comparable: boolean } | null {
  if (!i.epss || !i.epssMonthAgo || !ctx.monthAgoDate) return null;
  const from = ctx.monthAgoDate.slice(0, 10);
  const to = (i.epss.body.scoreDate ?? i.epss.dataTime ?? '').slice(0, 10);
  const crossed = EPSS_MODEL_BREAKS.some((b) => b.date > from && b.date <= to);
  return { change: i.epss.body.epss - i.epssMonthAgo.epss, comparable: !crossed };
}

/* ------------------------------------------------------------------ */
/* Space-software matching                                             */
/* ------------------------------------------------------------------ */

export function spaceMatches(i: Inputs, ctx: Context): ApiSpaceMatch[] {
  const out: ApiSpaceMatch[] = [];
  const add = (productId: string, key: ApiSpaceMatch['key'], keyLabel: string, basis: ApiBasis | null) => {
    const p = SPACE_SOFTWARE.find((x) => x.id === productId);
    if (!p || !basis || out.some((m) => m.productId === productId && m.key === key)) return;
    out.push({ productId, product: p.name, key, keyLabel, basis });
  };
  for (const pid of i.osv?.body.products ?? []) add(pid, 'osv-repo', `OSV maps it to the repository ${i.osv!.body.repos.join(', ')}`, basisFor(ctx, 'osv', i.osv!.dataTime));
  const rec = i.cve?.body;
  if (rec) {
    const b = basisFor(ctx, 'cve-list', i.cve!.dataTime);
    for (const a of rec.affected) {
      const byRepo = a.repo ? productByRepo(a.repo) : null;
      if (byRepo) add(byRepo.id, 'record-repo', `The CVE record names the repository ${githubRepo(a.repo!)}`, b);
      const byName = productByName(a.vendor, a.product);
      if (byName) add(byName.id, 'record-product', `The CVE record names vendor “${a.vendor}” and product “${a.product}”`, b);
    }
    for (const url of rec.references) {
      const p = productByRepo(url);
      if (p) add(p.id, 'record-link', `The CVE record links into the repository ${githubRepo(url)}`, b);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Assessment                                                          */
/* ------------------------------------------------------------------ */

export interface Assessed {
  summary: ApiVulnSummary;
  context: ApiVulnReason[];
  spaceMatches: ApiSpaceMatch[];
  review: { productId: string; product: string }[];
  /** Every identifier the records give for the software it is in, for matching your profile. */
  software: SoftwareKey[];
  /** Sort keys. */
  ransomware: boolean;
  epss: number;
}

function assess(i: Inputs, ctx: Context): Assessed {
  const tierReasons: Partial<Record<ApiTier, ApiVulnReason[]>> = {};
  const context: ApiVulnReason[] = [];
  const gaps: string[] = [];
  const push = (tier: ApiTier, r: ApiVulnReason | null) => {
    if (r) (tierReasons[tier] ??= []).push(r);
  };

  // Exploited -------------------------------------------------------
  const kev = i.kev?.body ?? null;
  if (kev) {
    const b = basisFor(ctx, 'cisa-kev', i.kev!.dataTime);
    push(
      'exploited',
      b && reason(`On CISA’s Known Exploited Vulnerabilities list since ${day(kev.dateAdded)} ${kev.dateAdded.slice(0, 4)}${kev.ransomwareUse === 'known' ? ', with known ransomware use' : ''}.`, 'confirmed', b),
    );
  }
  const ssvc = i.cve?.body.ssvc ?? null;
  const cveBasis = i.cve ? basisFor(ctx, 'cve-list', i.cve.dataTime) : null;
  if (ssvc && cveBasis) {
    const when = ssvc.assessedAt ? ` (${day(ssvc.assessedAt)} ${ssvc.assessedAt.slice(0, 4)})` : '';
    const text = `CISA’s assessment${when}: exploitation ${ssvc.exploitation}, automatable ${ssvc.automatable}, technical impact ${ssvc.technicalImpact}.`;
    if (ssvc.exploitation === 'active') push('exploited', reason(text, 'assessed', { ...cveBasis, dataTime: ssvc.assessedAt ?? cveBasis.dataTime }));
    else context.push(reason(text, 'assessed', { ...cveBasis, dataTime: ssvc.assessedAt ?? cveBasis.dataTime }));
  } else if (i.cve) {
    gaps.push('CISA has not assessed it: the CVE record carries no SSVC assessment.');
  } else {
    gaps.push('No CVE record in the data held.');
  }

  // Exploit evidence ------------------------------------------------
  const exploits = (i.msf?.body.modules ?? []).filter((m) => m.type === 'exploit');
  const auxiliary = (i.msf?.body.modules ?? []).filter((m) => m.type !== 'exploit');
  const templates = i.nuclei?.body.templates ?? [];
  const epss = i.epss?.body.epss ?? null;
  const evidence: ApiVulnReason[] = [];
  if (exploits.length) {
    const best = [...exploits].sort((a, b) => b.rank - a.rank)[0]!;
    const auth = exploits.every((m) => m.postAuth) ? ' Metasploit marks it as needing an authenticated session on the target.' : '';
    const b = basisFor(ctx, 'metasploit', i.msf!.dataTime);
    if (b) evidence.push(reason(`Metasploit has ${plural(exploits.length, 'exploit module')} for it, ranked ${best.rankLabel}: “${best.name}”.${auth}`, 'framework', b));
  }
  if (templates.length) {
    const b = basisFor(ctx, 'nuclei-templates', null);
    if (b) evidence.push(reason(`nuclei has a template that checks for it: “${templates[0]!.name}”.`, 'scanner', b));
  }
  const weaponisedByEpss = epss === null || epss >= THRESHOLDS.weaponisedMinEpss;
  if (evidence.length && weaponisedByEpss) {
    for (const e of evidence) push('weaponised', e);
    if (epss === null) gaps.push('EPSS has not scored it in the data held, so the 1% condition for “weaponised” could not be checked.');
  } else {
    context.push(...evidence);
    if (evidence.length) gaps.push(`Exploit code exists, but EPSS is below ${formatProbability(THRESHOLDS.weaponisedMinEpss)}, so it is not counted as weaponised.`);
  }
  if (auxiliary.length) {
    const b = basisFor(ctx, 'metasploit', i.msf!.dataTime);
    if (b) context.push(reason(`Metasploit has ${plural(auxiliary.length, 'auxiliary module')} (scanning or information gathering, not exploitation): “${auxiliary[0]!.name}”.`, 'context', b));
  }
  if (i.poc && i.poc.body.repoCount > 0) {
    const b = basisFor(ctx, 'poc-in-github', null);
    if (b)
      context.push(
        reason(
          `${plural(i.poc.body.repoCount, 'public GitHub repository says it holds', 'public GitHub repositories say they hold')} a proof of concept. Unverified: this list includes scanners, write-ups and fakes.`,
          'public',
          b,
        ),
      );
  }

  // Likely ----------------------------------------------------------
  const move = epssChange(i, ctx);
  if (i.epss && epss !== null) {
    const b = basisFor(ctx, 'epss', i.epss.body.scoreDate ?? i.epss.dataTime);
    const level = `EPSS puts the probability of exploitation activity in the next 30 days at ${formatProbability(epss)} (${percentileText(i.epss.body.percentile)}).`;
    const rising =
      move && move.comparable && epss >= THRESHOLDS.risingMinEpss && i.epssMonthAgo && epss >= THRESHOLDS.risingFactor * i.epssMonthAgo.epss && move.change >= THRESHOLDS.risingMinRise;
    if (b && epss >= THRESHOLDS.likelyEpss) push('likely', reason(level, 'estimate', b));
    else if (b && rising) push('likely', reason(`EPSS rose from ${formatProbability(i.epssMonthAgo!.epss)} to ${formatProbability(epss)} in 30 days, under the same model.`, 'estimate', b));
    else if (b) context.push(reason(level, 'estimate', b));
    if (move && !move.comparable) gaps.push('EPSS changed model in the last 30 days, so its movement is not comparable.');
  } else {
    gaps.push('No EPSS score in the data held.');
  }

  // Watch -----------------------------------------------------------
  const best = bestCvss(i);
  const vp = vendorOf(i);
  if (best) {
    const s = best.score;
    const b = basisFor(ctx, best.sourceId, best.sourceId === 'cve-list' ? i.cve!.dataTime : i.nvd!.dataTime);
    const text = `CVSS ${s.baseScore.toFixed(1)}${s.severity ? ` (${s.severity.toLowerCase()})` : ''}, scored by ${s.source}${openToTheNetwork(s.vector) ? ': reachable over the network, no privileges or user action needed' : ''}.`;
    const vendorKey = vp.vendor?.trim().toLowerCase() ?? '';
    const listed = ctx.kevVendors.get(vendorKey) ?? 0;
    if (b && s.baseScore >= THRESHOLDS.watchMinCvss && openToTheNetwork(s.vector) && listed > 0) {
      push('watch', reason(text, 'score', b));
      const kb = basisFor(ctx, 'cisa-kev');
      if (kb) push('watch', reason(`${vp.vendor} has ${plural(listed, 'entry', 'entries')} on CISA’s exploited list, taken here as a sign of wide deployment.`, 'context', kb));
    } else if (b) {
      context.push(reason(text, 'score', b));
    }
  } else {
    gaps.push('No severity score in the data held: the CVE record has none and NVD has not scored it.');
  }

  // NVD status and other context --------------------------------------
  if (i.nvd) {
    const b = basisFor(ctx, 'nvd', i.nvd.dataTime);
    const st = i.nvd.body.vulnStatus;
    if (st === 'Deferred') gaps.push('NVD has deferred it: under NIST’s 2026 policy it will not be analysed.');
    else if (/^(Awaiting Analysis|Received|Undergoing Analysis)$/.test(st)) gaps.push(`NVD has not finished analysing it (status: ${st}).`);
    const cpes = i.nvd.body.cpes;
    if (b && cpes.length) context.push(reason(`NVD product identifiers: ${list(cpes.length > 4 ? [...cpes.slice(0, 4), `${cpes.length - 4} more`] : cpes)}.`, 'context', b));
  }

  // Tier --------------------------------------------------------------
  let tier: ApiTier = 'routine';
  for (const t of ['exploited', 'weaponised', 'likely', 'watch'] as ApiTier[]) {
    if (tierReasons[t]?.length) {
      tier = t;
      break;
    }
  }
  if (tier === 'routine' && (!best || epss === null)) tier = 'not-assessed';
  // Reasons from lower tiers are context for a higher one.
  for (const t of ['exploited', 'weaponised', 'likely', 'watch'] as ApiTier[]) if (t !== tier) context.unshift(...(tierReasons[t] ?? []));

  const matches = spaceMatches(i, ctx);
  const text = [i.cve?.body.title, i.cve?.body.description, kev?.name].filter(Boolean).join(' ');
  const review = matches.length ? [] : keywordHits(text).map((p) => ({ productId: p.id, product: p.name }));

  const exploitGrade: ApiVulnFacts['exploit'] = exploits.length ? 'framework' : templates.length ? 'scanner' : i.poc?.body.repoCount ? 'public' : null;
  const published = i.cve?.body.published ?? i.nvd?.body.published ?? null;
  const time =
    tier === 'exploited'
      ? (kev?.dateAdded ?? ssvc?.assessedAt ?? published)
      : (published ?? exploits[0]?.disclosureDate ?? null);

  const summary: ApiVulnSummary = {
    id: `cve:${i.cveId}`,
    cveId: i.cveId,
    title: titleOf(i),
    vendor: vp.vendor,
    product: vp.product,
    tier,
    reasons: tierReasons[tier] ?? [],
    gaps,
    facts: {
      kevAdded: kev?.dateAdded ?? null,
      ransomware: kev?.ransomwareUse === 'known',
      epss,
      epssChange: move?.comparable ? move.change : null,
      cvss: best?.score.baseScore ?? null,
      exploit: exploitGrade,
      published,
    },
    space: [...new Map(matches.map((m) => [m.productId, { productId: m.productId, product: m.product }])).values()],
    time,
    yours: [],
  };
  const software = softwareKeys({ cve: i.cve?.body, kev: i.kev?.body, nvd: i.nvd?.body, osv: i.osv?.body });
  return { summary, context, spaceMatches: matches, review, software, ransomware: summary.facts.ransomware, epss: epss ?? -1 };
}

/* ------------------------------------------------------------------ */
/* The index                                                           */
/* ------------------------------------------------------------------ */

export interface VulnIndex {
  list: Assessed[];
  byId: Map<string, Assessed>;
  tiers: ApiTierInfo[];
  sources: ApiBasis[];
  ctx: Context;
  r: IntelReader;
}

export const VULN_SOURCES = ['cisa-kev', 'cve-list', 'epss', 'nvd', 'metasploit', 'nuclei-templates', 'poc-in-github', 'osv'] as const;

function byEntity<T>(claims: Claim<T>[]): Map<string, Claim<T>> {
  return new Map(claims.map((c) => [c.entityId, c]));
}

/**
 * Assess every vulnerability a source mentions. EPSS alone adds only those
 * it scores high enough to matter: the rest would be routine with nothing
 * else known about them.
 */
export function buildVulnIndex(r: IntelReader): VulnIndex {
  const cve = byEntity(r.claims<CveRecord>('cve-list'));
  const kev = byEntity(r.claims<KevRecord>('cisa-kev'));
  const epssAll = r.claims<EpssBody>('epss');
  const epss = byEntity(epssAll);
  const nvd = byEntity(r.claims<NvdRecord>('nvd'));
  const msf = byEntity(r.claims<MsfBody>('metasploit'));
  const nuclei = byEntity(r.claims<NucleiBody>('nuclei-templates'));
  const poc = byEntity(r.claims<PocBody>('poc-in-github'));
  const osv = byEntity(r.claims<OsvRecord>('osv'));
  const monthAgo = r.endpoint<EpssRecord>('epss', 'month-ago');
  const monthAgoBy = new Map((monthAgo?.records ?? []).map((x) => [x.cveId, x]));

  const kevVendors = new Map<string, number>();
  for (const k of kev.values()) {
    const v = k.body.vendor.trim().toLowerCase();
    kevVendors.set(v, (kevVendors.get(v) ?? 0) + 1);
  }
  const ctx: Context = { src: (id) => r.source(id), kevVendors, monthAgoDate: monthAgo?.dataTime ?? null };

  const ids = new Set<string>();
  for (const m of [cve, kev, nvd, msf, nuclei, poc, osv]) for (const id of m.keys()) ids.add(id);
  for (const e of epssAll) if (e.body.epss >= THRESHOLDS.risingMinEpss) ids.add(e.entityId);

  const list: Assessed[] = [];
  for (const id of ids) {
    if (!id.startsWith('cve:')) continue;
    const cveId = id.slice(4);
    // A rejected record is not a vulnerability.
    if (cve.get(id)?.body.state === 'REJECTED') continue;
    list.push(
      assess(
        {
          cveId,
          cve: cve.get(id) ?? null,
          kev: kev.get(id) ?? null,
          epss: epss.get(id) ?? null,
          epssMonthAgo: monthAgoBy.get(cveId) ?? null,
          nvd: nvd.get(id) ?? null,
          msf: msf.get(id) ?? null,
          nuclei: nuclei.get(id) ?? null,
          poc: poc.get(id) ?? null,
          osv: osv.get(id) ?? null,
        },
        ctx,
      ),
    );
  }
  list.sort(compareAssessed);
  const counts = new Map<ApiTier, number>();
  for (const a of list) counts.set(a.summary.tier, (counts.get(a.summary.tier) ?? 0) + 1);
  return {
    list,
    byId: new Map(list.map((a) => [a.summary.id, a])),
    tiers: TIER_ORDER.map((t) => ({ tier: t, label: TIER_LABEL[t], rule: TIER_RULE[t], count: counts.get(t) ?? 0 })),
    sources: VULN_SOURCES.map((s) => r.source(s)).filter((s): s is SourceInfo => !!s).map((s) => basisOf(s)),
    ctx,
    r,
  };
}

/**
 * Your software first within each tier, the rest in their order; each
 * summary says which of your entries its records name. The tier never changes.
 */
export function withYours(items: Assessed[], m: SoftwareMatcher): Assessed[] {
  if (m.empty) return items;
  const marked = items.map((a) => {
    const yours = m.match(a.software);
    return yours.length ? { ...a, summary: { ...a.summary, yours } } : a;
  });
  const tier = (a: Assessed) => TIER_ORDER.indexOf(a.summary.tier);
  // Array.prototype.sort is stable, so the order within "yours" and "not yours" is kept.
  return marked.sort((a, b) => tier(a) - tier(b) || Number(b.summary.yours.length > 0) - Number(a.summary.yours.length > 0));
}

/** Tier, then ransomware use, then most recent, then EPSS, then the newer ID. */
export function compareAssessed(a: Assessed, b: Assessed): number {
  const t = TIER_ORDER.indexOf(a.summary.tier) - TIER_ORDER.indexOf(b.summary.tier);
  if (t) return t;
  if (a.ransomware !== b.ransomware) return a.ransomware ? -1 : 1;
  const time = (b.summary.time ?? '').localeCompare(a.summary.time ?? '');
  if (time) return time;
  if (a.epss !== b.epss) return b.epss - a.epss;
  return compareCveIds(b.summary.cveId, a.summary.cveId);
}

/** The full assessment of one vulnerability, for the detail panel. */
export function vulnDetail(index: VulnIndex, id: string, m: SoftwareMatcher = NO_SOFTWARE): ApiVulnDetail | null {
  const a = index.byId.get(id);
  if (!a) return null;
  return { ...a.summary, yours: m.match(a.software), context: a.context, epssHistory: epssHistory(index.r, a.summary.cveId), spaceMatches: a.spaceMatches, review: a.review };
}

/** EPSS over time, from the history endpoint and today's score, with model changes marked. */
export function epssHistory(r: IntelReader, cveId: string): ApiEpssHistory | null {
  const h = r.endpoint<EpssPoint>('epss', 'history');
  const src = r.source('epss');
  if (!h || !src) return null;
  const points = h.records
    .filter((p) => p.cveId === cveId)
    .map((p) => ({ at: p.scoreDate, epss: p.epss, percentile: p.percentile, model: p.model }))
    .sort((x, y) => x.at.localeCompare(y.at));
  if (points.length < 2) return null;
  const breaks: ApiEpssHistory['breaks'] = [];
  for (let k = 1; k < points.length; k++) {
    const prev = points[k - 1]!;
    const cur = points[k]!;
    if (prev.model !== cur.model) {
      const known = EPSS_MODEL_BREAKS.find((b) => b.model === cur.model);
      breaks.push({ at: cur.at, from: prev.model, to: cur.model, note: known?.note ?? 'The EPSS model changed: scores before and after are not comparable.' });
    }
  }
  return { points, breaks, basis: basisOf(src, { dataTime: h.dataTime }) };
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export interface VulnFilter {
  tier?: ApiTier;
  vendor?: string;
  product?: string;
  q?: string;
  space?: boolean;
  /** Only those listed, assessed or published within this many days. */
  days?: number;
}

export function filterVulns(index: VulnIndex, f: VulnFilter, now: Date): Assessed[] {
  const q = f.q?.trim().toLowerCase();
  const since = f.days ? new Date(now.getTime() - f.days * 86_400_000).toISOString() : null;
  return index.list.filter((a) => {
    const s = a.summary;
    if (f.tier && s.tier !== f.tier) return false;
    if (f.vendor && s.vendor?.trim().toLowerCase() !== f.vendor) return false;
    if (f.product && s.product?.trim().toLowerCase() !== f.product) return false;
    if (f.space && !s.space.length) return false;
    if (since && (s.time ?? '') < since) return false;
    if (q && !`${s.cveId} ${s.title} ${s.vendor ?? ''} ${s.product ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export function tierCounts(items: Assessed[]): Partial<Record<ApiTier, number>> {
  const out: Partial<Record<ApiTier, number>> = {};
  for (const a of items) out[a.summary.tier] = (out[a.summary.tier] ?? 0) + 1;
  return out;
}

/** Vendors, grouped by the name as written (case-folded). Spellings are not merged. */
export function vendors(index: VulnIndex): { key: string; name: string; items: Assessed[] }[] {
  const groups = new Map<string, { names: Map<string, number>; items: Assessed[] }>();
  for (const a of index.list) {
    const v = a.summary.vendor?.trim();
    if (!v) continue;
    const key = v.toLowerCase();
    const g = groups.get(key) ?? { names: new Map<string, number>(), items: [] as Assessed[] };
    g.names.set(v, (g.names.get(v) ?? 0) + 1);
    g.items.push(a);
    groups.set(key, g);
  }
  return [...groups].map(([key, g]) => ({ key, name: [...g.names].sort((x, y) => y[1] - x[1])[0]![0], items: g.items }));
}

/** What moved recently: listings, assessments, new exploit modules, sharp EPSS rises, news. */
export function trending(index: VulnIndex, now: Date, days = 7): { a: Assessed; moved: string; at: string; basis: ApiBasis }[] {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const out: { a: Assessed; moved: string; at: string; basis: ApiBasis }[] = [];
  const r = index.r;
  for (const a of index.list) {
    const s = a.summary;
    const kevR = s.reasons.concat(a.context).find((x) => x.grade === 'confirmed');
    if (s.facts.kevAdded && s.facts.kevAdded >= since && kevR) out.push({ a, moved: `Added to CISA’s exploited list on ${day(s.facts.kevAdded)}.`, at: s.facts.kevAdded, basis: kevR.basis });
    const rise = s.reasons.find((x) => x.grade === 'estimate' && x.text.startsWith('EPSS rose'));
    if (rise) out.push({ a, moved: rise.text, at: rise.basis.dataTime ?? now.toISOString(), basis: rise.basis });
  }
  // News: two or more publishers in the window.
  for (const a of index.list) {
    const mentions = r.linksTo(a.summary.id, 'mentions');
    const publishers = [...new Set(mentions.map((m) => m.sourceId))];
    if (publishers.length < 2) continue;
    const src = r.source(publishers[0]!);
    const times = publishers.map((p) => r.source(p)?.dataTime).filter((t): t is string => !!t && t >= since);
    if (!src || !times.length) continue;
    out.push({ a, moved: `Reported by ${plural(publishers.length, 'news source')}: ${list(publishers.map((p) => r.source(p)?.provider ?? p).slice(0, 3))}.`, at: times.sort().at(-1)!, basis: basisOf(src) });
  }
  const seen = new Set<string>();
  return out
    .sort((x, y) => y.at.localeCompare(x.at) || compareAssessed(x.a, y.a))
    .filter((t) => {
      const k = `${t.a.summary.id}|${t.moved.slice(0, 12)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** How many of the Likely tier, highest EPSS first, get their records fetched. */
export const LIKELY_RECORDS = 100;

/**
 * The CVEs worth a request each to the per-record endpoints (the CVE List
 * and the NVD mirror): the pinned cases, space software, the Weaponised
 * tier, and the head of the Likely tier, which EPSS alone would otherwise
 * leave without a description. Exploited items carry CISA's own text.
 */
export function recordsWanted(index: VulnIndex, pinned: Iterable<string>): Set<string> {
  const out = new Set<string>(pinned);
  for (const a of index.list) {
    if (a.summary.space.length || a.summary.tier === 'weaponised' || a.summary.tier === 'watch') out.add(a.summary.cveId);
  }
  index.list
    .filter((a) => a.summary.tier === 'likely')
    .sort((x, y) => y.epss - x.epss || compareCveIds(y.summary.cveId, x.summary.cveId))
    .slice(0, LIKELY_RECORDS)
    .forEach((a) => out.add(a.summary.cveId));
  return out;
}
