/** The standing rules' matching, on made-up journal entries: only their shape matters here. */
import { describe, expect, it } from 'vitest';
import { ALERT_RULES, matchChange, normaliseWord, wordPattern, type JournalEntry } from '../src';

const entry = (over: Partial<JournalEntry> = {}): JournalEntry => ({
  id: 1,
  at: '2026-12-18T20:00:00.000Z',
  subjectId: 'cve:CVE-2099-0001',
  subjectKind: 'cve',
  subjectLabel: 'Examplesoft Widget Path Traversal Vulnerability',
  domain: 'cyber',
  sourceId: 'cisa-kev',
  mode: 'live',
  field: 'added',
  after: null,
  summary: 'Added to CISA’s exploited list: Examplesoft Widget.',
  significance: 'elevated',
  ...over,
});

const all = new Set(ALERT_RULES.map((r) => r.id));
const ctx = (over: Partial<Parameters<typeof matchChange>[1]> = {}) => ({ on: all, watched: new Map<string, string>(), via: new Map<string, string>(), words: [] as string[], ...over });

describe('words', () => {
  it('keeps a word of 2 to 60 characters, spaces collapsed', () => {
    expect(normaliseWord('  Palo   Alto ')).toBe('Palo Alto');
    expect(normaliseWord('x')).toBeNull();
    expect(normaliseWord('a'.repeat(61))).toBeNull();
  });

  it('matches whole words in any case, never part of one', () => {
    expect(wordPattern('Mitel').test('Mitel MiCollab')).toBe(true);
    expect(wordPattern('Mitel').test('MITEL')).toBe(true);
    expect(wordPattern('Mitel').test('Mitelco')).toBe(false);
    expect(wordPattern('Mitel').test('UniMitel')).toBe(false);
    expect(wordPattern('Palo Alto').test('Palo  Alto Networks PAN-OS')).toBe(true);
    expect(wordPattern('C++').test('a C++ library')).toBe(true);
    expect(wordPattern('Zürich').test('ZÜRICH')).toBe(true);
  });
});

describe('matching a change', () => {
  it('never matches a change recorded from a sample', () => {
    expect(matchChange(entry({ mode: 'sample' }), ctx({ words: ['Examplesoft'] }))).toBeNull();
  });

  it('takes the first rule a change meets, in order', () => {
    const watched = new Map([['cve:CVE-2099-0001', 'Widget bug']]);
    expect(matchChange(entry(), ctx({ watched, words: ['Examplesoft'] }))).toMatchObject({ ruleId: 'watched', groupKey: 'cve:CVE-2099-0001', title: 'Widget bug' });
    expect(matchChange(entry(), ctx({ words: ['examplesoft'] }))).toMatchObject({ ruleId: 'word', groupKey: 'examplesoft', title: 'examplesoft', subjectId: null });
    expect(matchChange(entry(), ctx())).toMatchObject({ ruleId: 'exploited', groupKey: 'all' });
    expect(matchChange(entry(), ctx({ on: new Set(['space-weather']) }))).toBeNull();
  });

  it('reaches a watched item through a record that names it', () => {
    const c = matchChange(entry({ subjectId: 'event:claim-1', sourceId: 'ransomware' }), ctx({ watched: new Map([['domain:example.org', 'example.org']]), via: new Map([['event:claim-1', 'domain:example.org']]) }));
    expect(c).toMatchObject({ ruleId: 'watched', groupKey: 'domain:example.org', subjectId: 'domain:example.org', entry: { subjectId: 'event:claim-1' } });
  });

  it('counts a CVE record as newly exploited only when its assessment turns active', () => {
    expect(matchChange(entry({ sourceId: 'cve-list', field: 'ssvc', after: '"active"' }), ctx())).toMatchObject({ ruleId: 'exploited' });
    expect(matchChange(entry({ sourceId: 'cve-list', field: 'ssvc', after: '"poc"' }), ctx())).toBeNull();
  });

  it('raises space weather only at high significance or more: level 3 and above', () => {
    const swpc = (significance: JournalEntry['significance']) => entry({ sourceId: 'swpc', subjectId: 'spacewx:G', field: 'level', summary: 'G scale rose to G3 (Strong), from G1.', significance });
    expect(matchChange(swpc('high'), ctx())).toMatchObject({ ruleId: 'space-weather' });
    expect(matchChange(swpc('severe'), ctx())).toMatchObject({ ruleId: 'space-weather' });
    expect(matchChange(swpc('elevated'), ctx())).toBeNull();
  });
});
