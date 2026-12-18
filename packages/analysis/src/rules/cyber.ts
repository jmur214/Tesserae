/**
 * Cyber attention rules for M1: what was newly confirmed as exploited, and
 * what CISA assesses as exploited before it reaches the list.
 */
import type { ApiAttention, ApiReason, Severity } from '@tesserae/core';
import type { CveRecord, KevRecord } from '@tesserae/sources';
import { formatProbability } from '@tesserae/sources';
import { basisOf, type IntelReader } from '../reader';
import { DAY, ageSeconds, day, list, plural } from '../text';
import { finish, type Rule } from './types';

export interface EpssBody {
  epss: number;
  percentile: number;
  scoreDate: string | null;
}

/** The first sentence of a description: the rest is in the detail panel. */
export function firstSentence(text: string): string {
  const m = /^(.{20,}?[.!?])(\s|$)/.exec(text.trim());
  return m ? m[1]! : text.trim();
}

const topCvss = (r: CveRecord) => r.cvss.reduce<CveRecord['cvss'][number] | null>((best, c) => (!best || c.baseScore > best.baseScore ? c : best), null);

/** Everything the other sources say about one CVE, as reasons. */
export function cveContext(r: IntelReader, cveEntity: string, opts: { skipKev?: boolean } = {}): { reasons: ApiReason[]; critical: boolean; automatable: boolean } {
  const reasons: ApiReason[] = [];
  let critical = false;
  let automatable = false;

  const cve = r.claim<CveRecord>(cveEntity, 'cve-list');
  const cveSrc = r.source('cve-list');
  if (cve && cveSrc) {
    const top = topCvss(cve.body);
    if (top) {
      critical = top.baseScore >= 9;
      reasons.push({
        text: `CVSS ${top.baseScore.toFixed(1)}${top.severity ? ` (${top.severity.toLowerCase()})` : ''}, scored by ${top.source}.`,
        basis: basisOf(cveSrc, { dataTime: cve.dataTime }),
      });
    }
    const ssvc = cve.body.ssvc;
    if (ssvc) {
      automatable = ssvc.automatable === 'yes';
      reasons.push({
        text: `CISA’s assessment: exploitation ${ssvc.exploitation}, automatable ${ssvc.automatable}, technical impact ${ssvc.technicalImpact}.`,
        basis: basisOf(cveSrc, { dataTime: ssvc.assessedAt ?? cve.dataTime }),
      });
    }
  }

  const ep = r.claim<EpssBody>(cveEntity, 'epss');
  const epSrc = r.source('epss');
  if (ep && epSrc) {
    reasons.push({
      text: `EPSS estimates ${formatProbability(ep.body.epss)} probability of exploitation activity in the next 30 days (higher than ${Math.floor(ep.body.percentile * 100)}% of scored CVEs).`,
      basis: basisOf(epSrc, { dataTime: ep.dataTime }),
    });
  }

  const advisories = r.linksTo(cveEntity, 'covers').filter((l) => l.sourceId === 'cisa-csaf');
  const csafSrc = r.source('cisa-csaf');
  if (advisories.length && csafSrc) {
    const ids = advisories.map((a) => a.fromId.slice('advisory:'.length));
    reasons.push({ text: `Covered by CISA industrial-control ${ids.length === 1 ? 'advisory' : 'advisories'} ${list(ids.slice(0, 3))}.`, basis: basisOf(csafSrc) });
  }

  const mentions = r.linksTo(cveEntity, 'mentions');
  const publishers = [...new Set(mentions.map((m) => m.sourceId))];
  if (publishers.length) {
    const first = r.source(publishers[0]!)!;
    const names = publishers.map((p) => r.source(p)?.provider ?? p);
    reasons.push({ text: `Reported by ${list(names.slice(0, 4))}${names.length > 4 ? ` and ${names.length - 4} more` : ''}.`, basis: basisOf(first) });
  }

  if (!opts.skipKev) {
    const kev = r.claim<KevRecord>(cveEntity, 'cisa-kev');
    const kevSrc = r.source('cisa-kev');
    if (kev && kevSrc) reasons.push({ text: `On CISA’s exploited list since ${day(kev.body.dateAdded)}.`, basis: basisOf(kevSrc, { dataTime: kev.dataTime }) });
  }
  return { reasons, critical, automatable };
}

/** Additions to CISA's Known Exploited Vulnerabilities list. */
export const kevAdditions: Rule = {
  id: 'kev-additions',
  domain: 'cyber',
  title: 'Newly confirmed exploited vulnerabilities',
  sources: ['cisa-kev', 'cve-list', 'epss', 'cisa-csaf'],
  method: [
    'Reads CISA’s Known Exploited Vulnerabilities list. A vulnerability is on it only when CISA has evidence of exploitation in the wild.',
    'Raises each addition in the 7 days before the list was obtained. High when CISA lists known ransomware use, or when the CVE record scores it critical (CVSS 9.0 or more) and CISA assesses it as automatable. Elevated otherwise.',
    'High additions are listed one by one; the rest are grouped, except one in software you run, which is listed on its own at the same severity. Ransomware use “Unknown” means not known, not “no”.',
    'Severity is never set by CVSS alone, and EPSS (an estimate) only adds context.',
  ],
  run(ctx) {
    const kevSrc = ctx.r.source('cisa-kev');
    const kev = ctx.r.endpoint<KevRecord>('cisa-kev', 'catalog');
    if (!kevSrc || !kev) return [];
    const recent = kev.records
      .filter((k) => ageSeconds(k.dateAdded, kev.obtainedAt) <= 7 * DAY)
      .sort((a, b) => b.dateAdded.localeCompare(a.dateAdded) || a.cveId.localeCompare(b.cveId));
    const out: ApiAttention[] = [];
    const grouped: KevRecord[] = [];
    for (const k of recent) {
      const id = `cve:${k.cveId}`;
      const c = cveContext(ctx.r, id, { skipKev: true });
      const ransomware = k.ransomwareUse === 'known';
      const severity: Severity = ransomware || (c.critical && c.automatable) ? 'high' : 'elevated';
      const yours = severity !== 'high' && !!ctx.software?.matchSubject(ctx.r, id).length;
      if (severity !== 'high' && !yours) {
        grouped.push(k);
        continue;
      }
      const why = ransomware ? 'known ransomware use' : severity === 'high' ? 'critical and automatable' : 'in software you run';
      out.push(
        finish(ctx, {
          key: `kev-additions:${k.cveId}`,
          subjectId: id,
          domain: 'cyber',
          severity,
          headline: `${k.vendor} ${k.product}: ${k.cveId} added to CISA’s exploited list on ${day(k.dateAdded)}, ${why}`,
          reasons: [
            {
              text: `Added ${day(k.dateAdded)}${ransomware ? ', with known ransomware use' : ''}. ${firstSentence(k.shortDescription)}`.trim(),
              basis: basisOf(kevSrc, { dataTime: kev.dataTime }),
            },
            ...c.reasons,
          ],
          time: k.dateAdded,
          rule: 'kev-additions',
        }),
      );
    }
    if (grouped.length) {
      const newest = grouped[0]!;
      out.push(
        finish(ctx, {
          key: 'kev-additions:group',
          subjectId: 'source:cisa-kev',
          domain: 'cyber',
          severity: 'elevated',
          headline: `${plural(grouped.length, 'more vulnerability', 'more vulnerabilities')} added to CISA’s exploited list in 7 days`,
          reasons: [
            {
              text: `Most recent: ${newest.vendor} ${newest.product} (${newest.cveId}), ${day(newest.dateAdded)}. None has known ransomware use, and none is both critical and automatable in the data held.`,
              basis: basisOf(kevSrc, { dataTime: kev.dataTime }),
            },
          ],
          time: newest.dateAdded,
          rule: 'kev-additions',
          children: grouped.map((k) => ({ subjectId: `cve:${k.cveId}`, label: `${k.cveId} · ${k.vendor} ${k.product}`, detail: k.name, time: k.dateAdded })),
        }),
      );
    }
    return out;
  },
};

/** CISA assesses active exploitation in the CVE record before the vulnerability reaches its list. */
export const cisaAssessedExploited: Rule = {
  id: 'cisa-assessed-exploited',
  domain: 'cyber',
  title: 'Assessed as exploited, not yet listed',
  sources: ['cve-list', 'cisa-kev'],
  method: [
    'Reads CISA’s assessment (SSVC) inside each CVE record. Raises a record CISA marks “exploitation: active” that is not on the Known Exploited Vulnerabilities list, when the assessment is less than 14 days old.',
    'Elevated. The assessment and the list are run by different teams; the gap often closes within days.',
  ],
  run(ctx) {
    const src = ctx.r.source('cve-list');
    const cve = ctx.r.endpoint<CveRecord>('cve-list', 'delta');
    if (!src || !cve) return [];
    return ctx.r
      .claims<CveRecord>('cve-list')
      .filter((c) => c.body.ssvc?.exploitation === 'active' && !ctx.r.claim(c.entityId, 'cisa-kev'))
      .filter((c) => ageSeconds(c.body.ssvc?.assessedAt ?? c.body.updated, cve.obtainedAt) <= 14 * DAY)
      .map((c) => {
        const ctxReasons = cveContext(ctx.r, c.entityId);
        const product = c.body.affected.find((a) => a.vendor && a.vendor !== 'n/a');
        return finish(ctx, {
          key: `cisa-assessed-exploited:${c.body.cveId}`,
          subjectId: c.entityId,
          domain: 'cyber',
          severity: 'elevated',
          headline: `${product ? `${product.vendor} ${product.product ?? ''}`.trim() + ': ' : ''}CISA assesses ${c.body.cveId} as actively exploited; not on its exploited list yet`,
          reasons: ctxReasons.reasons,
          time: c.body.ssvc?.assessedAt ?? c.body.updated,
          rule: 'cisa-assessed-exploited',
        });
      });
  },
};

export const CYBER_RULES: Rule[] = [kevAdditions, cisaAssessedExploited];
