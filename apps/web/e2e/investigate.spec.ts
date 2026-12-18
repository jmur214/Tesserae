/**
 * Investigate and pivot (M4), offline from the bundled samples: one chain
 * from a listed address to a vulnerability, every step from stored data,
 * and the passive-only rules visible on the page: indicators defanged and
 * never links, nothing requested from anything but the app itself.
 */
import { expect, test, type Page } from '@playwright/test';
import { screenshotter, watch } from './support';

const shot = screenshotter('m4');
const shotM8 = screenshotter('m8');

/** No link on the page may point at an indicator, refanged or not. */
async function noIndicatorLinks(page: Page, indicators: string[]) {
  const hrefs = await page.locator('a[href]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
  for (const h of hrefs) {
    const decoded = decodeURIComponent(h);
    // In-app links to the Investigate screen carry the indicator as a query; that is the app itself.
    if (decoded.startsWith('/')) continue;
    for (const i of indicators) expect(decoded, `a link to ${i}`).not.toContain(i);
  }
}

async function pivot(page: Page, group: string, name: RegExp) {
  const panel = page.getByRole('region', { name: group });
  await panel.getByRole('button', { name }).first().click();
}

test.describe('investigate', () => {
  test('the pivot chain: address, network, software, group, technique, vulnerability', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/investigate?q=1.117.74.144');
    const verdict = page.getByRole('heading', { level: 1 });
    await expect(verdict).toHaveText(/^C2IntelFeeds lists it as “Possible Cobaltstrike C2 IP”.* It is in AS45090/);
    // The two-second check: the verdict is on the first screen, on a phone as on a desktop.
    const box = (await verdict.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height);
    const passive = page.getByRole('region', { name: 'Passive only' });
    await expect(passive).toContainText('has not contacted 1[.]117[.]74[.]144');
    await expect(passive).toContainText('Live name lookup is off');
    await expect(passive.getByRole('switch', { name: 'Local only' })).toBeChecked();
    // The lookup service says what it would learn, and is not asked: the app is offline.
    const lookup = page.getByRole('region', { name: 'Ask RIPEstat' });
    await expect(lookup).toContainText('RIPE NCC learns');
    await expect(lookup).toContainText('running offline, so RIPEstat cannot be asked');
    await expect(lookup.getByRole('button')).toHaveCount(0);
    // Defanged wherever it is shown, and never a link.
    await expect(page.getByText('1.117.74.144', { exact: true })).toHaveCount(0);
    await noIndicatorLinks(page, ['1.117.74.144']);
    await shot(page, 'investigate-address', info.project.name);

    // To the network: a weak link, with its size said plainly.
    await pivot(page, 'Network', /^Pivot to AS45090/);
    await expect(verdict).toHaveText(/AS45090\)\. It announces 6\.2 million addresses .* 36 command-and-control hosts/);
    const c2 = page.getByRole('region', { name: /Command-and-control hosts listed in this network/ });
    await expect(c2.getByText('Weak link')).toBeVisible();
    await expect(c2).toContainText('being in it is not evidence of a link');
    await expect(c2).toContainText('Not counting 1[.]117[.]74[.]144, where this trail came from.');
    await expect(page.getByRole('navigation', { name: 'Your path' }).getByRole('button', { name: /1\[\.\]117/ })).toBeVisible();
    await shot(page, 'investigate-network', info.project.name);

    // Back along the path, then to the software, mapped by Tesserae's own table.
    await page.getByRole('navigation', { name: 'Your path' }).getByRole('button', { name: /1\[\.\]117/ }).click();
    await expect(verdict).toHaveText(/^C2IntelFeeds lists it/);
    const software = page.getByRole('region', { name: /Software it is listed for/ });
    await expect(software.getByText('Mapped by Tesserae')).toBeVisible();
    await pivot(page, 'Software it is listed for', /^Pivot to Cobalt Strike/);
    await expect(verdict).toHaveText(/^Cobalt Strike \(S0154\), malware in ATT&CK [\d.]+\. ATT&CK links 36 groups and campaigns/);
    await expect(page.getByRole('region', { name: /Hosts listed as its servers/ })).toContainText('not evidence of any one group');

    // To a group, by its ATT&CK ID: no name is merged with another source's.
    await pivot(page, 'Groups and campaigns that use it', /^Pivot to APT29$/);
    await expect(verdict).toHaveText(/^APT29 \(G0016\), a group in ATT&CK/);
    await expect(page.getByRole('region', { name: /MISP threat actors linked to it/ })).toContainText('nothing is merged');
    const same = page.getByRole('region', { name: /Shares a name with/ });
    await expect(same.getByText('Weak link')).toBeVisible();
    // MISP's own APT29 is linked above, so it is not repeated here; UNC2452 only shares a name.
    await expect(same).toContainText('UNC2452');
    await expect(same).not.toContainText('APT29');

    // To a technique, then to a vulnerability it names, with that vulnerability's tier.
    await pivot(page, 'Techniques it uses', /^Pivot to Exploit Public-Facing Application/);
    await expect(verdict).toHaveText(/^Exploit Public-Facing Application \(T1190\), a technique for Initial Access/);
    await pivot(page, 'Vulnerabilities named in uses of it', /^Pivot to Citrix ADC/);
    await expect(verdict).toHaveText(/^CVE-2019-19781: Citrix ADC.*Its urgency tier is Exploited\. ATT&CK names it in the activity of 3 groups and campaigns\./);
    // Address, software, group, technique, vulnerability: the step back to the address cut the network from the path.
    await expect(page.getByRole('navigation', { name: 'Your path' }).getByRole('listitem')).toHaveCount(5);
    await shot(page, 'investigate-vulnerability', info.project.name);

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors, including content-policy violations').toEqual([]);
  });

  test('a sanctioned bank by its LEI: its record, its reason for naming no parent, and the companies it consolidates', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/investigate?q=253400V1H6ART1UQ0N98');
    const verdict = page.getByRole('heading', { level: 1 });
    await expect(verdict).toHaveText(/^VTB Bank \(PJSC\): a company registered in Russia\. On the OFAC SDN list, joined by an identifier the list states\.$/);
    const box = (await verdict.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height);
    const parents = page.getByRole('region', { name: /Its parent companies/ });
    await expect(parents).toContainText('It names no parent, direct or ultimate: it says no person or company controls it.');
    await expect(parents).toContainText('it does not show that a company is owned 50% or more');
    const children = page.getByRole('region', { name: /Companies it consolidates/ });
    await expect(children).toContainText('8 companies report it as their direct parent; 4 of them on no held list by any identifier.');
    await shotM8(page, 'investigate-company', info.project.name);

    // To a child on the list, then to the listing that reaches it by its SWIFT/BIC code.
    await pivot(page, 'Companies it consolidates', /^Pivot to "VTB Bank \(Armenia\)"/);
    await expect(verdict).toHaveText(/^"VTB Bank \(Armenia\)" Closed Joint-Stock Company: a company registered in Armenia\. On the OFAC SDN list/);
    await pivot(page, 'Sanctions listings that reach it', /^Pivot to VTB BANK ARMENIA/);
    await expect(verdict).toHaveText(/^VTB BANK ARMENIA CLOSED JOINT STOCK COMPANY: an entity on the OFAC SDN list/);
    await expect(page.getByRole('region', { name: /The company, in GLEIF’s register/ })).toContainText('The list states its SWIFT/BIC code ARMJAM22, which GLEIF maps to this LEI.');

    expect(w.external, 'requests to anything but the app itself').toEqual([]);
    expect(w.problems, 'console errors, including content-policy violations').toEqual([]);
  });

  test('an unlisted address is not called safe, and a revoked technique leads to its successor', async ({ page, baseURL }) => {
    const w = await watch(page, baseURL!);
    await page.goto('/investigate?q=8.8.8.8');
    const verdict = page.getByRole('heading', { level: 1 });
    await expect(verdict).toBeVisible();
    await expect(page.getByText(/Not being named is not evidence of being safe/)).toBeVisible();
    await expect(page.getByText('Not listed', { exact: true })).toBeVisible();

    await page.goto('/investigate?q=T1150');
    await expect(verdict).toHaveText('ATT&CK revoked T1150 Plist Modification and replaced it with T1647 Plist File Modification.');
    await pivot(page, 'Replaced by', /^Pivot to Plist File Modification/);
    await expect(verdict).toHaveText(/^Plist File Modification \(T1647\)/);

    await page.goto('/investigate?q=not-a-thing');
    await expect(page.getByRole('heading', { name: 'Not something Tesserae can investigate' })).toBeVisible();
    expect(w.external).toEqual([]);
    // The API answers 404 for something it cannot recognise, and the browser logs that; nothing else.
    expect(w.problems).toEqual(['Failed to load resource: the server responded with a status of 404 (Not Found)']);
  });

  test('the threat landscape on the Cyber screen, and an ATT&CK object in the detail panel', async ({ page, baseURL }, info) => {
    const w = await watch(page, baseURL!);
    await page.goto('/cyber');
    const landscape = page.getByRole('heading', { name: 'Threat landscape' });
    await landscape.scrollIntoViewIfNeeded();
    await expect(page.getByRole('region', { name: 'Attacker infrastructure' })).toContainText('Command-and-control addresses');
    await expect(page.getByRole('region', { name: 'Software behind listed servers' })).toContainText('Cobalt Strike');
    await expect(page.getByRole('region', { name: /Restructured in ATT&CK/ })).toContainText('revoked');
    await shot(page, 'threat-landscape', info.project.name);

    // Claims and breaches: counted over the stored list's own window, each with its caveat and a visible credit.
    const claims = page.getByRole('region', { name: 'Ransomware leak-site claims' });
    // Scroll its title clear of the sticky header for the screenshot.
    await claims.evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -(document.querySelector('header')?.getBoundingClientRect().height ?? 0) - 16);
    });
    await expect(claims).toContainText('476 claims from 66 groups');
    await expect(claims).toContainText('without checking it');
    await expect(claims.getByRole('link', { name: 'RansomLook' })).toHaveAttribute('href', 'https://www.ransomlook.io/');
    const breaches = page.getByRole('region', { name: 'Breaches added to Have I Been Pwned' });
    await expect(breaches).toContainText('fnatic[.]com');
    await expect(breaches).toContainText('not people');
    await expect(breaches.getByRole('link', { name: 'Have I Been Pwned' })).toHaveAttribute('href', 'https://haveibeenpwned.com/');
    await shot(page, 'exposure', info.project.name);
    await breaches.getByRole('link', { name: 'DoorDash (2026)' }).click();
    await expect(page.getByRole('heading', { name: 'DoorDash (2026)' })).toBeVisible();
    await expect(page.getByText(/which it dates to 22 Oct 2026/)).toBeVisible();
    await page.goBack();

    // Headlines that name something held: by ID or by name, with a shared name never resolved to one entry.
    const news = page.getByRole('region', { name: 'Named in security news' });
    await news.evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -(document.querySelector('header')?.getBoundingClientRect().height ?? 0) - 16);
    });
    await expect(news).toContainText('8 of 96 headlines name');
    await expect(news).toContainText('“ShinyHunters”, a name 2 entries carry');
    await expect(news.getByRole('link', { name: /^Cobalt Strike/ })).toHaveAttribute('href', '/investigate?q=attack%3AS0154');
    await expect(news.getByRole('link', { name: /^Fortra Revokes/ })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(news).toContainText('are not looked for');
    // Internet health: a fresh copy holds no IODA data, and says so and how to collect it.
    const health = page.getByRole('region', { name: 'Internet health' });
    await expect(health).toContainText('No outage data is stored');
    await expect(health).toContainText('pnpm capture ioda');
    await expect(health).toContainText('CLOUDFLARE_RADAR_TOKEN');
    await shot(page, 'news', info.project.name);

    await page.goto('/cyber?open=attack%3AG0016');
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading', { name: 'APT29' })).toBeVisible();
    await expect(panel.getByRole('link', { name: /Investigate and pivot from here/ })).toBeVisible();
    await expect(panel).toContainText('CVE-2019-19781');
    await shot(page, 'threat-detail', info.project.name);

    // A dossier lists headlines that use one of its names, and says how many others carry the name.
    await page.goto('/cyber?open=attack%3AS1242');
    const named = page.getByRole('dialog').getByRole('region', { name: 'Named in news' });
    await expect(named).toContainText('Who Runs the Ransomware Group Qilin?');
    await expect(named).toContainText('uses “Qilin”, a name one other entry also carries');
    expect(w.external).toEqual([]);
    expect(w.problems).toEqual([]);
  });
});
