/**
 * Which names are looked for in headlines, and how a headline is matched.
 * The gazetteer here is hand-made, shaped after names in the real ATT&CK and
 * MISP samples and headlines in the real feed samples; the whole pipeline is
 * tested on the samples in apps/server/test/threat.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { EVERYDAY_PHRASES, nameForm, namesIn, type Gazetteer } from '../src';
import plainNames from '../src/gazetteer/plain-names.json' with { type: 'json' };

function gazetteer(names: string[]): Gazetteer {
  const g: Gazetteer = { names: new Map(), byFirst: new Map(), leftOut: { 'common-word': 0, unchecked: 0, short: 0, phrase: 0 } };
  for (const n of names) {
    g.names.set(n, [{ id: `test:${n}`, officialId: n, label: n, kind: 'Test' }]);
    const first = n.split(/[^\p{L}\p{N}]+/u).find(Boolean)!;
    g.byFirst.set(first, [...(g.byFirst.get(first) ?? []), n]);
  }
  return g;
}

describe('which names are looked for', () => {
  it('leaves out everyday words, everyday phrases and names under four characters', () => {
    // Play is a ransomware group and also "Plug and Play"; Chaos and Havoc are words first.
    expect(['Play', 'Chaos', 'Havoc', 'CASTLE', 'Patchwork'].map(nameForm)).toEqual(['common-word', 'common-word', 'common-word', 'common-word', 'common-word']);
    expect(['Tor', 'Net', 'cmd', 'UPS'].map(nameForm)).toEqual(['short', 'short', 'short', 'short']);
    expect(nameForm('Outer Space')).toBe('phrase');
    expect([...EVERYDAY_PHRASES].every((p) => p.includes(' '))).toBe(true);
  });

  it('looks for rare one-word names, and names distinctive by form', () => {
    expect(['Qilin', 'Sandworm', 'Kimsuky', 'Mimikatz', 'Asnarök'].map(nameForm)).toEqual(['rare-word', 'rare-word', 'rare-word', 'rare-word', 'rare-word']);
    expect(['APT28', 'UAT-10147', 'LockBit', 'ShinyHunters', 'Cobalt Strike', 'Fancy Bear'].map(nameForm)).toEqual(Array(6).fill('distinct'));
  });

  it('does not look for a one-word name the check has not seen', () => {
    expect(nameForm('Zorblaxian')).toBe('unchecked');
  });

  it('keeps the checked word lists apart and lower-cased', () => {
    const rare = new Set(plainNames.rare);
    expect(plainNames.common.filter((w) => rare.has(w))).toEqual([]);
    expect([...plainNames.rare, ...plainNames.common].every((w) => w === w.toLowerCase())).toBe(true);
  });
});

describe('matching a headline', () => {
  const g = gazetteer(['Cobalt', 'Cobalt Strike', 'ARMORY CASTLE', 'Qilin', 'UAT-10147', 'BADNEWS']);

  it('lets the longer of two overlapping names win', () => {
    expect(namesIn('Fortra Revokes All Current Cobalt Strike License Keys After Reported AI-Driven Cyberattack', g)).toEqual(['Cobalt Strike']);
    expect(namesIn('ARMORY CASTLE Exploits vSphere', g)).toEqual(['ARMORY CASTLE']);
  });

  it('matches whole words in exact case only', () => {
    expect(namesIn('Who Runs the Ransomware Group Qilin?', g)).toEqual(['Qilin']);
    expect(namesIn('Reconstructing UAT-10147’s observed operational attack chain', g)).toEqual(['UAT-10147']);
    expect(namesIn('Qilinware and QILIN are not the same word', g)).toEqual([]);
    expect(namesIn('Patchwork Hackers Target 123 Organizations Using BADNEWS Backdoor', g)).toEqual(['BADNEWS']);
  });

  it('lists each name once, in headline order', () => {
    expect(namesIn('Qilin and Cobalt Strike: Qilin again', g)).toEqual(['Qilin', 'Cobalt Strike']);
  });
});
