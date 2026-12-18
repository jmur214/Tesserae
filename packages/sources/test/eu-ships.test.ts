/**
 * The EU's list of ships (Annex XLII of Regulation 833/2014): the captured
 * consolidated text and the act of 17 December 2026 read through the parser,
 * and each way an act writes its changes, in the acts' own markup.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isValidImo } from '@tesserae/core';
import { describe, expect, it } from 'vitest';
import { actAnnex, applyChanges, changesIn, consolidatedAnnex, entriesIn, euDate, euShips, readEuShips } from '../src/catalog/eu-ships';

const SAMPLE = resolve(__dirname, '../samples/eu-ships/list.zip');
const body = () => new Uint8Array(readFileSync(SAMPLE));

/** An entry row in the acts' markup. */
const entry = (n: string, name: string, imo: string, grounds: string, date: string) =>
  `<tr><td valign="top"><p class="oj-tbl-txt">${n}</p></td><td valign="top"><p class="oj-tbl-txt">${name}</p></td><td valign="top"><p class="oj-tbl-txt">${imo}</p></td><td valign="top"><p class="oj-tbl-txt">${grounds}</p></td><td valign="top"><p class="oj-tbl-txt">${date}</p></td></tr>`;
const step = (n: string, words: string) => `<table><tbody><tr><td valign="top"><p class="oj-normal">${n}</p></td><td valign="top"><p class="oj-normal">${words}</p></td></tr></tbody></table>`;
const annex = (roman: string, ...parts: string[]) =>
  `<div class="eli-container" id="anx_${roman}"><p class="oj-doc-ti">ANNEX&#160;${roman}</p><p class="oj-normal">Annex&#160;XLII to Regulation (EU)&#160;No&#160;833/2014 is amended as follows:</p>${parts.join('')}</div><hr class="oj-doc-sep"/><div id="footnotes">entries 1 and 2 are deleted</div>`;
const B = 'Article 3s(2), point (b): transport crude oil or petroleum products';
/** The part of an act that changes Annex XLII, as the source cuts it. */
const part = (act: string) => actAnnex(act).part!;

describe('EU list of ships: the captured texts', () => {
  const l = readEuShips(body());

  it('reads the consolidated text of 27 November 2026, then the act of 17 December, which deletes 11 entries and adds 74', () => {
    expect(l.read.consolidated).toMatchObject({ celex: '02014R0833-20261127', date: '2026-11-27', bytes: 10_369_726 });
    expect(l.changes).toEqual([{ celex: '32026R2846', date: '2026-12-17', deleted: 11, added: 74, unread: [] }]);
    // 32026R2632 of 25 November amends the regulation but not Annex XLII.
    expect(l.read.acts.map((a) => [a.celex, a.kept !== null, a.says])).toEqual([
      ['32026R2632', false, false],
      ['32026R2846', true, true],
    ]);
    // 674 entries in the consolidated text: entry 648 is written without its full stop.
    expect(l.entries).toBe(674 - 11 + 74);
    // MIKHAIL ULYANOV and SANRAYZ are each listed twice.
    expect(l.records).toHaveLength(l.entries - 2);
  });

  it('gives each ship once, by a valid IMO number, listed from the date its entry applies', () => {
    expect(l.records.every((r) => r.imo.length === 1 && isValidImo(r.imo[0]!) && r.subject === 'vessel' && /^\d{4}-\d{2}-\d{2}$/.test(r.designated ?? ''))).toBe(true);
    expect(new Set(l.records.map((r) => r.imo[0])).size).toBe(l.records.length);
    expect(l.records.some((r) => /[▼‘’]/.test(r.name) || /[‘’]$/.test(r.designated ?? ''))).toBe(false);
  });

  it('names ANATOLY KOLODKIN and Eventin from 25 February 2025, and TAVIAN by its real number from 24 July 2026', () => {
    const by = (imo: string) => l.records.find((r) => r.imo[0] === imo);
    expect(by('9610808')).toMatchObject({ name: 'Anatoly Kolodkin', listId: '147', designated: '2025-02-25' });
    expect(by('9308065')).toMatchObject({ name: 'Eventin', designated: '2025-02-25' });
    expect(by('9147447')).toMatchObject({ name: 'TAVIAN', listId: '692', designated: '2026-07-24' });
    expect(by('9147447')!.legalAct!.url).toBe('https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:02014R0833-20261127');
    // Boracay sailed as Kiwala when it was listed.
    expect(by('9332810')).toMatchObject({ name: 'Kiwala' });
    // Yi Peng 3 is on no EU list.
    expect(by('9224984')).toBeUndefined();
  });

  it('adds the ships of 17 December from the act, applying from 18 December, and drops the entries it deletes', () => {
    const mishell = l.records.find((r) => r.listId === '693')!;
    expect(mishell).toMatchObject({ name: 'MISHELL', imo: ['9332315'], designated: '2026-12-18' });
    expect(mishell.legalAct).toMatchObject({ title: 'Council Regulation (EU) 2026/2846, Annex XLII entry 693', url: 'https://eur-lex.europa.eu/eli/reg/2026/2846/oj', date: '2026-12-17' });
    expect(mishell.reason).toMatch(/^Article 3s\(2\), point \(i\): carry out ship-to-ship transfers/);
    for (const n of ['20', '181', '261', '262', '420', '497', '513', '522', '526', '671', '677']) expect(l.records.some((r) => r.listId === n)).toBe(false);
  });

  it('shows a ship listed twice once, from the earlier date, and says so', () => {
    const u = l.records.filter((r) => r.imo[0] === '9333670');
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({ name: 'MIKHAIL ULYANOV', listId: '586', designated: '2025-12-19' });
    expect(u[0]!.reason).toContain('Listed 2 times, as entries 586 and 616; the first applies from 19 Dec 2025.');
  });

  it('keeps former names the law gives as other names', () => {
    const k = l.records.find((r) => r.name.startsWith('Kavya'))!;
    expect(k.name).toBe('Kavya (formerly Hana)');
    expect(k.aliases).toEqual(['Hana']);
  });

  it('parses through the source, dated when read', () => {
    const res = euShips.parse('list', body(), { obtainedAt: new Date('2026-12-18T04:06:35Z'), lastModified: null });
    expect(res.dataTime).toBe(l.read.readAt);
    expect(res.newest).toBe('2026-12-18T00:00:00.000Z');
    expect(res.records).toHaveLength(l.records.length);
  });
});

describe('EU list of ships: how acts write their changes', () => {
  it('reads deletions, replacements and additions, numbered (1) or 1., with quotation marks stripped', () => {
    const a = changesIn(
      part(
        annex(
        'VI',
        step('(1)', 'entries 20, 181 and 677 are deleted;'),
        step('(2)', `entry 629 is replaced by the following:<table><tbody>${entry('Vessel name', '', 'IMO number', 'Grounds', 'Date')}${entry('‘629.', 'STORMBRINGER (ex KRITI VIGOR)', '9290397', B, '24.4.2026’;')}</tbody></table>`),
        step('(3)', `the following entries are added:<table><tbody>${entry('‘693.', 'MISHELL', '9332315', 'Article 3s(2), point (i): carry out ship-to-ship transfers', '18.12.2026')}${entry('694.', 'NJORD', '9241102', `${B}. Article 3s(2), point (i): transfers`, '18.12.2026’.')}</tbody></table>`),
        ),
      ),
      '32026R9999',
    );
    expect(a.deleted).toEqual([20, 181, 677]);
    expect(a.replaced).toEqual([629]);
    expect(a.added.map((e) => [e.n, e.name, e.imo, e.points, e.applies])).toEqual([
      [629, 'STORMBRINGER (ex KRITI VIGOR)', '9290397', ['b'], '2026-04-24'],
      [693, 'MISHELL', '9332315', ['i'], '2026-12-18'],
      [694, 'NJORD', '9241102', ['b', 'i'], '2026-12-18'],
    ]);
    expect(a.unread).toEqual([]);
    const b = changesIn(part(annex('XII', step('1.', 'Entries 14, 15, 260 and 329 are deleted;'), step('2.', 'the following entries are added:'))), 'x');
    expect(b.deleted).toEqual([14, 15, 260, 329]);
  });

  it('reports a change in a form it does not read, and applies nothing for it', () => {
    const a = changesIn(part(annex('VI', step('(1)', 'in entry 45, the IMO number is replaced by ‘9000001’;'))), 'x');
    expect(a.unread).toEqual(['in entry 45, the IMO number is replaced by ‘9000001’']);
    expect([a.deleted, a.replaced, a.added]).toEqual([[], [], []]);
  });

  it('finds the annex that changes Annex XLII, not one that changes another annex, and cuts it at the end of the act', () => {
    const other = '<div class="eli-container" id="anx_V"><p>ANNEX V</p><p>Annex XXXVII to Regulation (EU) No 833/2014 is amended as follows:</p></div>';
    const body = `<p>(29) Annex&#160;XLII is amended in accordance with Annex VI to this Regulation;</p>${other}${annex('VI', step('(1)', 'entry 5 is deleted;'))}`;
    const { part, says } = actAnnex(body);
    expect(says).toBe(true);
    expect(part).toContain('id="anx_VI"');
    expect(part).not.toContain('footnotes');
    expect(actAnnex(other)).toEqual({ part: null, says: false });
  });

  it('applies acts in date order by entry number: an act already in the consolidated text changes nothing', () => {
    const base = entriesIn(`<div id="anx_XLII"><table>${entry('1.', 'A', '9179842', B, '25.6.2024')}${entry('2.', 'B', '8517839', B, '25.6.2024')}</table></div>`, 'c');
    const act = { deleted: [2], replaced: [], added: entriesIn(`<table>${entry('3.', 'C', '9915090', B, '18.12.2026')}</table>`, 'a'), whole: false, unread: [] };
    const once = applyChanges(base, [act]);
    expect([...once.keys()]).toEqual([1, 3]);
    expect([...applyChanges([...once.values()], [act]).keys()]).toEqual([1, 3]);
  });

  it('cuts Annex XLII of a consolidated text from its division to the next annex', () => {
    const t = '<div id="anx_XLI">x</div><div id="anx_XLII"><p>ANNEX XLII</p></div><div id="anx_XLIII">y</div>';
    expect(consolidatedAnnex(t)).toBe('<div id="anx_XLII"><p>ANNEX XLII</p></div>');
    expect(consolidatedAnnex('<div id="anx_XLI">x</div>')).toBeNull();
  });

  it('reads the law’s dates, and nothing else as a date', () => {
    expect([euDate('25.6.2024'), euDate('18.12.2026.'), euDate('2026-12-18'), euDate('31.2.2026x')]).toEqual(['2024-06-25', '2026-12-18', null, null]);
  });
});
