import type { ApiAttention, Domain, EvidenceKind } from '@tesserae/core';
import type { GeoLookup } from '../fusion/evidence';
import type { IntelReader } from '../reader';
import type { CodedCountry, InterestMatcher, SoftwareMatcher, StatedPosition } from '../profile';

export interface RuleContext {
  r: IntelReader;
  /** Subjects you watch: highlighted and ranked up. */
  watched: ReadonlySet<string>;
  /** When you last looked. Null on a first visit. */
  since: string | null;
  /**
   * Record something a rule deliberately left out, and why. Shown with the
   * list and the domain's posture, so nothing disappears silently.
   */
  note?: (text: string) => void;
  /** Countries from the basemap, for rules that ask which countries lie near a place. */
  geo?: GeoLookup;
  /** The software you run: yours rank first within their severity. */
  software?: SoftwareMatcher;
  /** Places, countries and satellites you follow: ranked the same way. */
  interests?: InterestMatcher;
}

/**
 * A named, documented rule that raises attention items. Its `method` text is
 * what the Methods page shows, so the rule and its description live together.
 */
export interface Rule {
  id: string;
  domain: Domain;
  title: string;
  /** Plain-language method: what it reads, what it raises and at what severity, and its limits. */
  method: string[];
  sources: string[];
  run(ctx: RuleContext): ApiAttention[];
}

type Draft = Omit<ApiAttention, 'isNew' | 'watched' | 'firstSeen' | 'children' | 'evidenceKinds' | 'yours'> & {
  children?: ApiAttention['children'];
  evidenceKinds?: EvidenceKind[];
  /** The position the source gives for the subject, if any: matched to your places, and to your countries where no code is given. */
  where?: StatedPosition;
  /** The country the source codes the subject to, by its own code. */
  coded?: CodedCountry[];
};

/** Fill in what every attention item carries: novelty, watch state, evidence kinds. */
export function finish(ctx: RuleContext, draft: Draft): ApiAttention {
  const { where, coded, ...d } = draft;
  const children = d.children ?? [];
  const ids = [d.subjectId, ...children.map((c) => c.subjectId)];
  const firstSeen = ids.map((id) => ctx.r.firstNoted(id)).filter((t): t is string => !!t).sort().at(-1) ?? null;
  const kinds = d.evidenceKinds ?? [
    ...new Set(d.reasons.map((reason) => ctx.r.source(reason.basis.sourceId)?.evidenceKind).filter((k): k is EvidenceKind => !!k)),
  ];
  return {
    ...d,
    children,
    evidenceKinds: kinds,
    firstSeen,
    isNew: !!(firstSeen && ctx.since && firstSeen > ctx.since),
    watched: ids.some((id) => ctx.watched.has(id)),
    yours: [
      ...(ctx.software ? ctx.software.matchSubject(ctx.r, d.subjectId) : []),
      ...(ctx.interests && !ctx.interests.empty ? ctx.interests.match({ subjectId: d.subjectId, children, where, coded }, ctx.geo) : []),
    ],
  };
}
