/** Shared by the end-to-end specs: block anything but the app itself, and take screenshots for the docs. */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';

export interface Watch {
  external: string[];
  problems: string[];
}

/** Block and record every request that is not to the app itself; collect console errors (CSP violations land here). */
export async function watch(page: Page, baseURL: string): Promise<Watch> {
  const w: Watch = { external: [], problems: [] };
  const origin = new URL(baseURL).origin;
  await page.context().route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    w.external.push(url);
    return route.abort('blockedbyclient');
  });
  page.on('console', (m) => {
    if (m.type() === 'error') w.problems.push(m.text());
  });
  page.on('pageerror', (e) => w.problems.push(e.message));
  return w;
}

/** Screenshots go to docs/screenshots/<milestone>, named <name>-<project>.png. */
export function screenshotter(milestone: string) {
  const dir = resolve(import.meta.dirname, '../../../docs/screenshots', milestone);
  return async (page: Page, name: string, project: string) => {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: `${dir}/${name}-${project}.png`, fullPage: false });
  };
}

/** The map's layers panel. On a phone its list waits behind "Choose layers", so it is opened first. */
export async function layersPanel(page: Page, project: string): Promise<Locator> {
  const panel = page.getByRole('complementary', { name: 'Layers' });
  if (project === 'phone') await panel.getByRole('button', { name: 'Choose layers' }).click();
  return panel;
}
