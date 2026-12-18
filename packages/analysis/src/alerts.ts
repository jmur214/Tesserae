/**
 * Standing rules: what in the change journal, or among the fusion findings,
 * is worth an alert. Pure matching only; the server keeps the alerts.
 *
 * A rule reads only changes recorded from a live fetch: a stored sample
 * never raises an alert. A change goes to the first rule it meets, in the
 * order below, so it never shows twice.
 */
import { EVIDENCE_KIND_LABEL, type ApiAlertRuleId, type ApiFinding, type Severity } from '@tesserae/core';
import type { JournalEntry } from './reader';
import { list } from './text';

export interface AlertRuleDef {
  id: ApiAlertRuleId;
  version: number;
  title: string;
  fires: string;
  method: string[];
  onByDefault: boolean;
  why: string;
}

/** An alert holds what one rule found for one thing within this long of its first entry. */
export const ALERT_GROUP_HOURS = 6;

export const ALERT_RULES: readonly AlertRuleDef[] = [
  {
    id: 'watched',
    version: 1,
    title: 'Something you watch',
    fires: 'A change to an item you watch, or a change that names it.',
    method: [
      'Fires on a change recorded about an item you watch, and on one that names it without being about it: a leak site’s claim naming your domain, or a breach of it.',
      'One alert per watched item within six hours.',
    ],
    onByDefault: true,
    why: 'On: you chose these items yourself.',
  },
  {
    id: 'word',
    version: 1,
    title: 'A word you watch',
    fires: 'A change whose item or summary holds a word you watch, as a whole word, in any case.',
    method: [
      'A word matches as a whole word or phrase, in any case: “Mitel” matches “Mitel MiCollab” but not “Mitelco”. Words of two to 60 characters.',
      'A word only brings a change to your attention. It never joins records: two things with the same name are not taken to be one.',
      'One alert per word within six hours.',
    ],
    onByDefault: true,
    why: 'On: it fires once you add a word.',
  },
  {
    id: 'exploited',
    version: 1,
    title: 'Newly exploited',
    fires: 'Every addition to CISA’s list of exploited vulnerabilities, and every CVE record CISA newly assesses as actively exploited.',
    method: [
      'Reads additions to CISA’s Known Exploited Vulnerabilities list, and CVE records whose CISA assessment (SSVC) turns to active exploitation.',
      'One alert within six hours, whatever the vendor.',
    ],
    onByDefault: false,
    why: 'Off: CISA added 38 entries to its list between 10 and 18 December 2026, about five a day. Watching a vendor’s name is the narrow form.',
  },
  {
    id: 'space-weather',
    version: 1,
    title: 'Space weather warning',
    fires: 'A NOAA scale rising to level 3 or more (G3, S3 or R3), or a NOAA alert at that level.',
    method: [
      'Reads the changes in NOAA’s Space Weather Prediction Center data noted at high significance or more: a scale rising to level 3 or above, or an alert, warning or watch NOAA issues at that level.',
      'One alert within six hours.',
    ],
    onByDefault: true,
    why: 'On: level 3 is where NOAA’s scales begin to call an event strong.',
  },
  {
    id: 'finding',
    version: 1,
    title: 'A finding',
    fires: 'A new fusion finding made from live data, with the kinds of evidence behind it.',
    method: [
      'Fires once for each new finding the fusion rules make. A finding with a stored sample among its counted evidence never fires.',
      'A finding whose newest evidence was obtained before the rules first started is taken as known and never fires.',
    ],
    onByDefault: true,
    why: 'On: a finding needs two independent kinds of evidence, so there are few.',
  },
];

export const ALERT_METHOD: readonly string[] = [
  'The rules read the change journal: what a newer reading of a source changed from the one before it. Only changes from a live fetch count. A stored sample never raises an alert.',
  'They read it after each collection. A change goes to the first rule it meets, in the order listed, so it never shows twice.',
  'An alert holds what one rule found for one thing within six hours of its first entry: CISA’s eight additions naming Mitel on 18 December 2026 make one alert with eight entries for a watch on “Mitel”. A match after six hours starts a new alert. A new entry marks a read alert unread again.',
  'The first live reading after a stored sample is compared with the sample, so it can bring changes made since the sample was captured. Each entry shows when its data was obtained.',
  'Changes recorded before the rules first started never alert. If the collected data is rebuilt, the rules start again from its newest change.',
  'Alerts show in the app only. A message by webhook or email waits for an address and a sign-in from you.',
];

export interface AlertEntryDraft {
  key: string;
  at: string;
  subjectId: string;
  label: string;
  summary: string;
  significance: Severity;
  sourceId: string;
}

/** What a rule found: the entry, and which alert it belongs to. */
export interface AlertCandidate {
  ruleId: ApiAlertRuleId;
  /** One alert per rule and group within six hours: the watched item, the word, the finding. */
  groupKey: string;
  title: string;
  subjectId: string | null;
  entry: AlertEntryDraft;
}

export interface ChangeMatchContext {
  on: ReadonlySet<ApiAlertRuleId>;
  /** Watched items: ID to the label they were watched under. */
  watched: ReadonlyMap<string, string>;
  /** Records that name a watched item without being about it: their ID to the watched item's. */
  via: ReadonlyMap<string, string>;
  words: readonly string[];
}

/** A word as kept: spaces collapsed, 2 to 60 characters. Null when it cannot be one. */
export function normaliseWord(raw: string): string | null {
  const w = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  return w.length >= 2 && w.length <= 60 ? w : null;
}

const patterns = new Map<string, RegExp>();

/** A whole-word, any-case match: letters and digits on either side end it. */
export function wordPattern(word: string): RegExp {
  let re = patterns.get(word);
  if (!re) {
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
    re = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'iu');
    patterns.set(word, re);
  }
  return re;
}

const isExploited = (j: JournalEntry) => (j.sourceId === 'cisa-kev' && j.field === 'added') || (j.sourceId === 'cve-list' && j.field === 'ssvc' && j.after === '"active"');

const isSpaceWeather = (j: JournalEntry) => j.sourceId === 'swpc' && (j.significance === 'high' || j.significance === 'severe');

/** The rule a change meets first, or null. Changes from samples meet none. */
export function matchChange(j: JournalEntry, ctx: ChangeMatchContext): AlertCandidate | null {
  if (j.mode !== 'live') return null;
  const entry: AlertEntryDraft = {
    key: `journal:${j.id}`,
    at: j.at,
    subjectId: j.subjectId,
    label: j.subjectLabel,
    summary: j.summary,
    significance: j.significance,
    sourceId: j.sourceId,
  };
  if (ctx.on.has('watched')) {
    const w = ctx.watched.has(j.subjectId) ? j.subjectId : ctx.via.get(j.subjectId);
    if (w) return { ruleId: 'watched', groupKey: w, title: ctx.watched.get(w) ?? w, subjectId: w, entry };
  }
  if (ctx.on.has('word')) {
    const text = `${j.subjectLabel}\n${j.summary}`;
    const word = ctx.words.find((x) => wordPattern(x).test(text));
    if (word) return { ruleId: 'word', groupKey: word.toLowerCase(), title: word, subjectId: null, entry };
  }
  if (ctx.on.has('exploited') && isExploited(j)) return { ruleId: 'exploited', groupKey: 'all', title: 'Newly exploited vulnerabilities', subjectId: null, entry };
  if (ctx.on.has('space-weather') && isSpaceWeather(j)) return { ruleId: 'space-weather', groupKey: 'all', title: 'Space weather', subjectId: null, entry };
  return null;
}

/** A finding as an alert entry: only when every piece of evidence it counts came from live data. */
export function matchFinding(f: ApiFinding): AlertCandidate | null {
  const counted = f.pieces.filter((p) => p.counted);
  if (!counted.length || counted.some((p) => p.basis.mode === 'sample' || p.basis.mode === 'none')) return null;
  const anchor = f.pieces.find((p) => p.role === 'anchor') ?? counted[0]!;
  const at =
    counted
      .map((p) => p.basis.obtainedAt)
      .filter((t): t is string => !!t)
      .sort()
      .at(-1) ?? f.time;
  return {
    ruleId: 'finding',
    groupKey: f.id,
    title: f.headline,
    subjectId: f.id,
    entry: {
      key: `finding:${f.id}`,
      at,
      subjectId: f.id,
      label: f.headline,
      summary: `${f.label}, from ${list(f.kinds.map((k) => EVIDENCE_KIND_LABEL[k].toLowerCase()))}.`,
      significance: f.corroboration === 'well-corroborated' ? 'high' : 'elevated',
      sourceId: anchor.basis.sourceId,
    },
  };
}
