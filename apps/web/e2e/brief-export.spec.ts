/**
 * The brief saved as a file (M7): a web page that opens with no internet,
 * Markdown, and a PDF through the browser's print dialog. Each runs nothing,
 * loads nothing, and names the source and data time of every statement.
 */
import { expect, test, type Download } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m7');
const text = async (d: Download) => Buffer.concat(await (await d.createReadStream()).toArray()).toString('utf8');

test.describe('brief export', () => {
  test('saves the brief as a web page and as Markdown', async ({ page, baseURL }, info) => {
    test.skip(info.project.name === 'phone', 'Downloads are the same on every screen size');
    const w = await watch(page, baseURL!);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/overall, driven by|Routine across/);
    const save = page.getByRole('group').filter({ has: page.getByLabel('Save the brief as a file') });
    await page.getByLabel('Save the brief as a file').click();
    await expect(save.getByRole('menuitem')).toHaveText(['Web page opens with no internet', 'PDF print, then Save as PDF', 'Markdown for notes']);

    const [html] = await Promise.all([page.waitForEvent('download'), save.getByRole('menuitem', { name: /Web page/ }).click()]);
    expect(html.suggestedFilename()).toMatch(/^tesserae-brief-\d{4}-\d\d-\d\dT\d{4}Z\.html$/);
    const page1 = await text(html);
    expect(page1).toMatch(/<h1>Brief, \d+ \w+ \d{4}<\/h1>/);
    expect(page1).toContain('Every source here is a stored sample of real data');
    expect(page1).not.toMatch(/<script|<img|<link/i);

    await page.getByLabel('Save the brief as a file').click();
    const [md] = await Promise.all([page.waitForEvent('download'), save.getByRole('menuitem', { name: /Markdown/ }).click()]);
    expect(md.suggestedFilename()).toMatch(/^tesserae-brief-.*\.md$/);
    const notes = await text(md);
    expect(notes).toMatch(/^# Brief, /);
    expect(notes).toContain('## Needs attention');
    expect(notes).toContain('## Sources');
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });

  test('PDF opens the print dialog on the brief page, not on this screen', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    // Every frame records what it was asked to print, in place of the dialog.
    await page.addInitScript(() => {
      window.print = () => {
        (window.top as unknown as { printed?: string[] }).printed = [...((window.top as unknown as { printed?: string[] }).printed ?? []), location.pathname + location.search];
      };
    });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/overall, driven by|Routine across/);
    await page.getByLabel('Save the brief as a file').click();
    await expect(page.getByRole('menuitem', { name: /PDF/ })).toBeVisible();
    await expect(page.getByText(/^(Since your last visit|Everything recorded since|Changes are kept from)/)).toBeVisible();
    await shot(page, 'brief-save', info.project.name);
    await page.getByRole('menuitem', { name: /PDF/ }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: string[] }).printed)).toEqual(['/api/brief/export?format=html']);
    await expect(page.getByRole('menuitem', { name: /PDF/ })).toBeHidden();
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });

  test('the saved page reads well on a screen and prints to A4', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/api/brief/export');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Brief, /);
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Posture', 'New alerts', 'Needs attention', 'Since you last looked', 'Next 48 hours', 'Trends', 'Sources']);
    // The style arrived (it carries this response's nonce): the page is not bare.
    expect(await page.locator('body').evaluate((b) => getComputedStyle(b).maxWidth)).toBe('860px');
    await shot(page, 'brief-export', info.project.name);
    if (info.project.name !== 'phone') {
      const pdf = await page.pdf({ format: 'A4', printBackground: true });
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pdf.length).toBeGreaterThan(20_000);
    }
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });
});
