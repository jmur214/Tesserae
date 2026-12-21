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
const shot8 = screenshotter('m8');

test.describe('fusion', () => {
  test('leads with the findings, opens their pieces, and shows the replays that test the rules', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/fusion');
    // The first reading of every source's findings after the server starts can take ten seconds or more.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('2 corroborated findings', { timeout: 30_000 });

    const findings = page.getByRole('region', { name: 'Findings' });
    await expect(findings).toContainText('From 20,224 items examined by 9 rules');
    await expect(findings).toContainText('Corroborated (2 kinds)');
    await expect(findings).toContainText('81% of 21 aircraft reported position accuracy dropping from good to poor');
    await expect(findings).toContainText('consistent with');
    // A tanker on two sanctions lists, stopped in the North Sea where no ship stopped on the week before.
    const ship = findings.getByRole('article').filter({ has: page.getByRole('heading', { name: /Ship stopped at sea/ }) });
    await expect(ship).toContainText('ANATOLY KOLODKIN (IMO 9610808, tanker) under 1 knot for 2.2 hours from 05:10 UTC');
    await expect(ship).toContainText('Listed 25 Nov 2024, as the list dates it');
    await shot(page, 'fusion', info.project.name);

    const examined = page.getByRole('region', { name: 'What was examined' });
    await expect(examined).toContainText('59 items examined, 0 findings');
    await expect(examined).toContainText('No internet outage data is held.');
    // Two days of hotspots are bundled: every cluster is examined, and none can be judged new.
    await expect(examined).toContainText('19,739 items examined, 0 findings');
    await expect(examined).toContainText('Whether hotspots recur here is unknown: fewer than 30 of the 60 days before are held.');
    // 31 days of radar interference are bundled: groups new to their cells are found, but one 15-minute news file cannot judge a surge.
    await expect(examined).toContainText('405 items examined, 0 findings');
    await expect(examined).toContainText('A news surge cannot be judged: fewer than 7 days of news-coded events are held before it.');
    // A quiet week of X-ray flux bundled: no flare to start the shortwave fade rule.
    await expect(examined).toContainText('No flare reached M5 (NOAA’s R2) in the X-ray flux held');

    const replays = page.getByRole('region', { name: 'Replays and controls' });
    await expect(replays.getByText('As expected', { exact: true })).toHaveCount(16);
    await expect(replays.getByText('Not as expected', { exact: true })).toHaveCount(1);
    await expect(replays).toContainText('Beirut port explosion');
    await replays.getByRole('heading', { name: 'Beirut port explosion' }).scrollIntoViewIfNeeded();
    await shot(page, 'fusion-replays', info.project.name);

    // A fire replayed from history: imagery, news and seismic readings at the Toropets arsenal.
    const toropets = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Toropets/ }) });
    await toropets.getByRole('button', { name: /Well corroborated \(3 kinds\)/ }).click();
    const fire = page.getByRole('dialog');
    await expect(fire).toContainText('Finding, replayed from history');
    await expect(fire).toContainText('thermal hotspots');
    await shot(page, 'fusion-fire-replay', info.project.name);
    await page.keyboard.press('Escape');

    // New radar interference near Jammu on 7 May 2025, with the surge of news round it; never what transmitted.
    const jammu = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /India–Pakistan border near Jammu/ }) });
    await jammu.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot8(page, 'fusion-radar-replays', info.project.name);
    await jammu.getByRole('button', { name: /Corroborated \(2 kinds\)/ }).click();
    const radar = page.getByRole('dialog');
    await expect(radar).toContainText('New radar interference, India');
    await expect(radar).toContainText('Sentinel-1A heard interference in 4 cells');
    await expect(radar).toContainText('Heard 7 May 2025 00:59 UTC, by Sentinel-1A.');
    await expect(radar).toContainText('843d305ffffffff, 843d30dffffffff and 1 more)');
    await expect(radar).toContainText('within 50 km in the 24 hours from 12 hours before the pass');
    await expect(radar).not.toContainText(/missile|air.?defen[cs]e|battery|jammer/i);
    await shot8(page, 'fusion-radar-replay', info.project.name);
    await page.keyboard.press('Escape');

    // The drones over Poland: missed, and the card says why. Del Rio's trainers: unusual, but with nothing near them.
    const poland = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Russian drones over Poland/ }) });
    await expect(poland).toContainText('Not as expected');
    await expect(poland).toContainText('No cell held 8 or more military-flagged aircraft within one six-hour block on the days examined (9 Sep 2025 to 10 Sep 2025): the most was 5, over Poland');
    await poland.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot8(page, 'fusion-military-replays', info.project.name);
    const delrio = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Military trainers over Del Rio/ }) });
    await expect(delrio).toContainText('As expected');
    await expect(delrio).toContainText('No news surge: news-coded conflict near it stayed at its usual level.');

    // Ships: Eventin adrift starts the rule, but was listed only later; Yi Peng 3 at anchor is on no list.
    const eventin = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Eventin adrift/ }) });
    await expect(eventin).toContainText('As expected');
    await expect(eventin).toContainText('Listed, but not shown to be listed before the stop.');
    const yipeng = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Yi Peng 3/ }) });
    await expect(yipeng).toContainText('As expected');
    await expect(yipeng).toContainText('On no sanctions list held.');
    await yipeng.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot8(page, 'fusion-ship-replays', info.project.name);

    // Radiation: two wet days. Every raised hour had rain near, so the rule starts from nothing.
    const emsland = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Rain over the Emsland/ }) });
    await expect(emsland).toContainText('As expected');
    await expect(emsland).toContainText('70 station-hours read 1.3 times usual or more: 70 with rain within 30 km in the hour or the 6 before');
    const neuschonau = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /Rain at Neuschönau/ }) });
    await expect(neuschonau).toContainText('As expected');
    await emsland.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot8(page, 'fusion-radiation-replays', info.project.name);

    // Shortwave fade: the X9.0 flare, sunlit reports falling while dark ones held; and the flare in the great storm, when dark ones fell too.
    const x9 = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /The X9.0 flare of 3 October 2024/ }) });
    await expect(x9).toContainText('As expected');
    const storm = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /An X5.8 flare in the storm of May 2024/ }) });
    await expect(storm).toContainText('As expected');
    await expect(storm).toContainText('Dark reports fell too');
    await x9.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot8(page, 'fusion-fade-replays', info.project.name);
    await x9.getByRole('button', { name: /Corroborated \(2 kinds\)/ }).click();
    const fade = page.getByRole('dialog');
    await expect(fade).toContainText('Shortwave fade on the sunlit side, X9.0 flare');
    await expect(fade).toContainText('X-ray flare X9.0 measured by GOES-16, peaking at 12:18 UTC');
    await expect(fade).toContainText('Short-wave reports on sunlit paths fell to 8% of their usual level on 3.5 to 10 MHz (12:20 UTC), while reports on dark paths held at 112%');
    await expect(fade).not.toContainText(/callsign/i);
    await shot8(page, 'fusion-fade-replay', info.project.name);
    await page.keyboard.press('Escape');

    // Posts about an earthquake: Japanese accounts on Bluesky within minutes of the magnitude 7.1 east of Hokkaido. Counts only.
    const hokkaido = replays.getByRole('article').filter({ has: page.getByRole('heading', { name: /The magnitude 7.1 earthquake east of Hokkaido/ }) });
    await expect(hokkaido).toContainText('As expected');
    await hokkaido.getByRole('button', { name: /Corroborated \(2 kinds\)/ }).click();
    const quake = page.getByRole('dialog');
    await expect(quake).toContainText('Earthquake, East of Hokkaido, Japan, and posts about it');
    await expect(quake).toContainText('Posts in Japanese on Bluesky using a word for an earthquake: 786 accounts in the five minutes to 13:05 UTC, where about 3 would be usual');
    await expect(quake).toContainText('Counts only: no post or account is kept.');
    await expect(quake).not.toContainText(/did:|\.bsky\.social/);
    await shot8(page, 'fusion-quake-replay', info.project.name);
    await page.keyboard.press('Escape');

    await ship.getByRole('button', { name: 'Open the finding' }).click();
    const stopped = page.getByRole('dialog');
    await expect(stopped).toContainText('no other ship stopped for half an hour or more within 3 km, nor this one on an earlier visit');
    await expect(stopped).toContainText('A ship can broadcast another ship’s number');
    await shot8(page, 'fusion-ship-finding', info.project.name);
    await page.keyboard.press('Escape');

    const gnss = findings.getByRole('article').filter({ has: page.getByRole('heading', { name: /GNSS interference/ }) });
    await gnss.getByRole('button', { name: 'Open the finding' }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: 'How the pieces were linked' })).toBeVisible();
    await expect(panel).toContainText('Started from · Published reporting');
    await expect(panel).toContainText('102 km away');
    await expect(panel).toContainText('Judged against');
    await shot(page, 'fusion-finding', info.project.name);

    await page.goto('/map');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('2 raised on the map: ship stopped at sea in the North Sea and GNSS warning measured near Al Fujayrah');

    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });
});
