/**
 * The Fusion screen (M6), offline from the bundled samples and the
 * captured replays: the one finding the samples hold, its pieces in the
 * detail panel, why each other item made none, and the replays and
 * controls with their verdicts. Figures are the ones
 * apps/server/test/fusion.test.ts checks.
 */
import { expect, test } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m6');

test.describe('fusion', () => {
  test('leads with the finding, opens its pieces, and shows the replays that test the rules', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/fusion');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('1 corroborated finding');

    const findings = page.getByRole('region', { name: 'Findings' });
    await expect(findings).toContainText('From 71 items examined by 3 rules');
    await expect(findings).toContainText('Corroborated (2 kinds)');
    await expect(findings).toContainText('81% of 21 aircraft reported position accuracy dropping from good to poor');
    await expect(findings).toContainText('consistent with');
    await shot(page, 'fusion', info.project.name);

    const examined = page.getByRole('region', { name: 'What was examined' });
    await expect(examined).toContainText('59 items examined, 0 findings');
    await expect(examined).toContainText('No internet outage data is held.');

    const replays = page.getByRole('region', { name: 'Replays and controls' });
    await expect(replays.getByText('As expected')).toHaveCount(3);
    await expect(replays.getByText('Not as expected')).toHaveCount(0);
    await expect(replays).toContainText('Beirut port explosion');
    await replays.getByRole('heading', { name: 'Beirut port explosion' }).scrollIntoViewIfNeeded();
    await shot(page, 'fusion-replays', info.project.name);

    await findings.getByRole('button', { name: 'Open the finding' }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: 'How the pieces were linked' })).toBeVisible();
    await expect(panel).toContainText('Started from · Published reporting');
    await expect(panel).toContainText('102 km away');
    await expect(panel).toContainText('Judged against');
    await shot(page, 'fusion-finding', info.project.name);

    await page.goto('/map');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('1 thing on the map is raised in the brief');

    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });
});
