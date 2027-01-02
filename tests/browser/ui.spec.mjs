// Browsertest van de interface (Playwright, Chromium). Draait met nep-gegevens uit tests/fixtures; er wordt geen echt netwerk gebruikt.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = resolve(new URL('../../site', import.meta.url).pathname);
const fixture = JSON.parse(await readFile(new URL('../fixtures/items.sample.json', import.meta.url), 'utf8'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
let axe = null;
try { axe = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch { console.log('  (axe-core niet geïnstalleerd: toegankelijkheidsscan overgeslagen)'); }

const mode = { items: fixture };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/data/items.json') { if (!mode.items) { res.writeHead(404).end(); return; } res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(mode.items)); return; }
  const file = resolve(join(root, normalize(path === '/' ? '/index.html' : path)));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try { res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'text/plain' }).end(await readFile(file)); } catch { res.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
let passed = 0, failed = 0;

async function open(viewport, { url = '/', init } = {}) {
  const context = await browser.newContext({ viewport, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const problems = [];
  await context.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
  if (init) await context.addInitScript(init);
  context.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith('data:')) problems.push('extern verzoek: ' + r.url()); });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  await page.goto(origin + url);
  await page.waitForSelector('#view .card, #view .empty, #view .banner');
  return { page, context, problems };
}
const run = async (name, fn) => { try { await fn(); passed++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + String(e.stack ?? e).split('\n').slice(0, 4).join('\n       ')); } };
const go = (page, route) => page.evaluate((r) => { location.hash = '#/' + r; }, route).then(() => page.waitForFunction((r) => document.querySelector('#nav [aria-current=page]')?.getAttribute('href') === '#/' + r, route));
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const cardTitles = (page) => page.locator('#view .card h3').allTextContents();

console.log('\n== ideeënradar interface (Chromium)');

await run('Vandaag: compacte briefing, zes tabbladen, geen fouten, geen externe verzoeken, geen CSP-schendingen', async () => {
  const { page, context, problems } = await open({ width: 1280, height: 800 });
  assert.deepEqual(await page.locator('#nav a').allTextContents(), ['Vandaag', 'Ontdekken', 'Mijn ideeën', 'Projecten', 'Volgen', 'Instellingen']);
  assert.match(await page.locator('h1').innerText(), /Vandaag/);
  const top = page.locator('section[aria-label="Top 5 voor jou"] .card');
  assert.ok(await top.count() >= 1 && await top.count() <= 5);
  assert.equal(await page.locator('#view .card a[href^="https://"]').count() > 0, true, 'elke kaart heeft een bronlink');
  assert.deepEqual(await page.evaluate(() => window.__csp), []);
  assert.deepEqual(problems, []);
  await context.close();
});

await run('mobiel (390 en 320): geen horizontaal scrollen, aanraakdoelen ≥ 44 px, alle tabbladen bereikbaar', async () => {
  for (const vp of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
    const { page, context } = await open(vp);
    for (const r of ['vandaag', 'ontdekken', 'ideeen', 'projecten', 'volgen', 'instellingen']) {
      await go(page, r);
      assert.equal(await noHScroll(page), true, `${vp.width} ${r}: horizontaal scrollen: ` + JSON.stringify(await page.evaluate(() => [document.documentElement.scrollWidth, ...[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 5).map((e) => e.tagName + '.' + e.className)])));
      const small = await page.evaluate(() => [...document.querySelectorAll('#nav a, #view button, #view select, #view input:not([type=checkbox]), #view summary')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height < 43; }).map((e) => (e.textContent || e.getAttribute('aria-label') || e.tagName).slice(0, 30)));
      assert.equal(small.length, 0, `${vp.width} ${r}: kleine aanraakdoelen: ${JSON.stringify(small)}`);
    }
    await context.close();
  }
});

await run('Ontdekken: zoeken en categorie filteren; score-uitleg ("waarom zie ik dit?")', async () => {
  const { page, context } = await open({ width: 1280, height: 800 });
  await go(page, 'ontdekken');
  const all = (await cardTitles(page)).length;
  await page.fill('#zoek', 'kamado');
  assert.deepEqual((await cardTitles(page)).map((t) => t.toLowerCase()).filter((t) => t.includes('kamado')).length, 1);
  assert.equal((await cardTitles(page)).length, 1);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'zoek', 'focus blijft in het zoekveld tijdens typen');
  await page.fill('#zoek', '');
  await page.getByRole('button', { name: 'BBQ & koken' }).click();
  assert.ok((await cardTitles(page)).length < all && (await cardTitles(page)).length >= 1);
  await page.locator('.score').first().click();
  assert.ok(await page.locator('.why li').count() >= 1);
  assert.match(await page.locator('.why').first().innerText(), /past bij|laatste activiteit|sterren/);
  await context.close();
});

await run('Ontdekken zonder resultaten: "Filters wissen" zet zoekterm en filters terug, houdt sortering en profiel en focust het zoekveld', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  await go(page, 'ontdekken');
  const all = (await cardTitles(page)).length;
  const [kind, sort] = [0, 1].map((n) => page.locator('.toolbar select').nth(n));
  const clear = page.getByRole('button', { name: 'Filters wissen' });
  assert.equal(await clear.count(), 0, 'geen knop zonder filter of zoekterm');
  const profile = () => page.evaluate(() => localStorage.getItem('ideeenradar.personal.v1'));
  const before = await profile();
  await sort.selectOption('nieuwste');
  await page.getByRole('button', { name: 'BBQ & koken' }).click();
  await kind.selectOption({ index: 1 });
  await page.getByLabel('Alleen nieuw').check();
  await page.fill('#zoek', 'TEST-bestaat-niet');
  assert.equal((await cardTitles(page)).length, 0);
  assert.ok((await clear.boundingBox()).height >= 43, 'aanraakdoel ≥ 44 px');
  await clear.click();
  assert.equal((await cardTitles(page)).length, all);
  assert.equal(await page.locator('#zoek').inputValue(), '');
  assert.equal(await page.locator('.toolbar .chip.on').innerText(), 'Alles');
  assert.equal(await kind.inputValue(), 'alle');
  assert.equal(await page.getByLabel('Alleen nieuw').isChecked(), false);
  assert.equal(await sort.inputValue(), 'nieuwste', 'sortering blijft gelijk');
  assert.equal(await profile(), before, 'profiel en opgeslagen gegevens blijven gelijk');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'zoek', 'focus in het zoekveld');
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

await run('Ontdekken: "Filters wissen" staat er bij elk filter of zoekterm, ook met resultaten, en anders niet', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  await go(page, 'ontdekken');
  const all = (await cardTitles(page)).length;
  const clear = page.getByRole('button', { name: 'Filters wissen' });
  const kind = page.locator('.toolbar select').nth(0);
  const filters = {
    zoekterm: () => page.fill('#zoek', 'kamado'),
    categorie: () => page.getByRole('button', { name: 'BBQ & koken' }).click(),
    soort: () => kind.selectOption({ index: 1 }),
    'alleen nieuw': () => page.getByLabel('Alleen nieuw').check(),
  };
  for (const [naam, zet] of Object.entries(filters)) {
    assert.equal(await clear.count(), 0, `${naam}: geen knop vooraf`);
    await zet();
    assert.ok((await cardTitles(page)).length > 0, `${naam}: er zijn resultaten`);
    assert.equal(await clear.count(), 1, `${naam}: precies één knop`);
    await clear.click();
    assert.equal((await cardTitles(page)).length, all, `${naam}: alles terug`);
    assert.equal(await clear.count(), 0, `${naam}: knop weer weg`);
  }
  await page.locator('.toolbar select').nth(1).selectOption('nieuwste');
  await page.fill('#zoek', '   ');
  assert.equal(await clear.count(), 0, 'sorteren of alleen spaties is geen filter');
  assert.deepEqual(problems, []);
  await context.close();
});

await run('feedback werkt: "Niet relevant" verbergt het item en blijft na herladen; "Meer hiervan" verandert score en uitleg', async () => {
  const { page, context } = await open({ width: 1280, height: 800 });
  await go(page, 'ontdekken');
  const before = await cardTitles(page);
  const target = before.find((t) => t.includes('homelab-monitor'));
  const card = page.locator('.card', { hasText: 'homelab-monitor' }).first();
  const scoreBefore = Number((await card.locator('.score-num').innerText()).trim());
  await card.locator('summary', { hasText: 'Beoordelen' }).click();
  await card.getByRole('button', { name: 'Meer hiervan' }).click();
  const scoreAfter = Number((await page.locator('.card', { hasText: 'homelab-monitor' }).first().locator('.score-num').innerText()).trim());
  assert.ok(scoreAfter > scoreBefore, `score ${scoreBefore} → ${scoreAfter}`);
  await page.locator('.card', { hasText: 'homelab-monitor' }).first().getByRole('button', { name: 'Niet relevant' }).click();
  assert.ok(!(await cardTitles(page)).includes(target), 'item is verborgen');
  assert.match(await page.locator('.count').innerText(), /verborgen/);
  await page.reload(); await page.waitForSelector('#view .card'); await go(page, 'ontdekken');
  assert.ok(!(await cardTitles(page)).includes(target), 'blijft verborgen na herladen');
  await go(page, 'instellingen');
  assert.match(await page.locator('#view').innerText(), /feedback|n=/i);
  await context.close();
});

await run('Mijn ideeën: status, favoriet, notities, tags en historie blijven bewaard; export en import rondrit', async () => {
  const { page, context } = await open({ width: 1280, height: 800 });
  await go(page, 'ontdekken');
  const card = page.locator('.card', { hasText: 'mcp-toolbox' }).first();
  await card.locator('summary', { hasText: 'Beoordelen' }).click();
  await card.locator('select[aria-label="Status in je backlog"]').selectOption('onderzoek');
  await go(page, 'ideeen');
  assert.match(await page.locator('#view .card h3').first().innerText(), /mcp-toolbox/);
  await page.locator('textarea[aria-label="Persoonlijke notities"]').fill('Voor Claude Code workflows uitproberen');
  await page.locator('textarea[aria-label="Persoonlijke notities"]').blur();
  await page.locator('input[aria-label="Tags"]').fill('mcp, agents');
  await page.locator('input[aria-label="Tags"]').blur();
  await page.locator('select[aria-label="Status"]').selectOption('voorstel');
  await page.reload(); await page.waitForSelector('#view .card, #view .empty'); await go(page, 'ideeen');
  assert.equal(await page.locator('textarea[aria-label="Persoonlijke notities"]').inputValue(), 'Voor Claude Code workflows uitproberen');
  assert.equal(await page.locator('input[aria-label="Tags"]').inputValue(), 'mcp, agents');
  assert.match(await page.locator('details summary', { hasText: 'Historie' }).innerText(), /Historie \(2\)/);
  await go(page, 'instellingen');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exporteer persoonlijke gegevens' }).click()]);
  const exported = await readFile(await download.path(), 'utf8');
  const doc = JSON.parse(exported); assert.equal(doc.format, 'ideeenradar-persoonlijk'); assert.equal(Object.values(doc.backlog)[0].status, 'voorstel');
  await page.getByRole('button', { name: /Alles wissen/ }).click().catch(() => {});
  await page.evaluate(() => localStorage.removeItem('ideeenradar.personal.v1')); await page.reload(); await page.waitForSelector('#view');
  await go(page, 'instellingen');
  await page.setInputFiles('input[type=file]', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('ideeenradar.personal.v1') || '{}').backlog && Object.keys(JSON.parse(localStorage.getItem('ideeenradar.personal.v1')).backlog).length === 1);
  await page.setInputFiles('input[type=file]', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"fout"}') });
  assert.equal(Object.keys(JSON.parse(await page.evaluate(() => localStorage.getItem('ideeenradar.personal.v1'))).backlog).length, 1, 'ongeldig bestand verandert niets');
  await context.close();
});

await run('Instellingen: categorie uitzetten verbergt items; prioriteit en eigen categorie; thema donker; terugknop alleen met veilig adres', async () => {
  const { page, context } = await open({ width: 1280, height: 800 }, { url: '/?terug=' + encodeURIComponent('https://homehub.example/') });
  assert.equal(await page.locator('#toplink a').getAttribute('href'), 'https://homehub.example/');
  await go(page, 'instellingen');
  await page.getByLabel('Categorie BBQ & koken aan').uncheck();
  await go(page, 'ontdekken');
  assert.ok(!(await cardTitles(page)).some((t) => t.includes('kamado')), 'BBQ-items verborgen');
  await go(page, 'instellingen');
  await page.getByLabel('Naam nieuwe categorie').fill('Drones');
  await page.getByLabel('Trefwoorden nieuwe categorie').fill('drone, fpv');
  await page.getByRole('button', { name: 'Categorie toevoegen' }).click();
  assert.match(await page.locator('.cats').innerText(), /Drones/);
  await go(page, 'ontdekken');
  await page.getByRole('button', { name: 'Drones' }).click();
  assert.equal((await cardTitles(page)).length, 0, 'eigen categorie zonder passende ontdekkingen toont niets');
  await go(page, 'instellingen');
  await page.getByLabel('Eigen trefwoorden Drones').fill('tailscale');
  await page.getByLabel('Eigen trefwoorden Drones').blur();
  await go(page, 'ontdekken');
  await page.getByRole('button', { name: 'Drones' }).click();
  assert.ok((await cardTitles(page)).some((t) => t.includes('homelab')), 'eigen categorie filtert op haar eigen trefwoorden (Codex P2)');
  await go(page, 'instellingen');
  await page.getByLabel('Thema').selectOption('dark');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await context.close();
  const bad = await open({ width: 1280, height: 800 }, { url: '/?terug=' + encodeURIComponent('javascript:alert(1)') });
  assert.equal(await bad.page.locator('#toplink a').count(), 0, 'onveilig adres wordt genegeerd');
  await bad.context.close();
});

await run('toetsenbord: na een wijziging blijft de focus op het bewerkte veld, en Tab gaat naar het volgende veld (Codex P2)', async () => {
  const { page, context } = await open({ width: 1280, height: 800 });
  await go(page, 'instellingen');
  const sel = page.getByLabel('Prioriteit AI & softwareontwikkeling');
  await sel.focus(); await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Prioriteit AI & softwareontwikkeling', 'focus blijft op de keuzelijst');
  assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'view');
  const kw = page.getByLabel('Eigen trefwoorden AI & softwareontwikkeling');
  await kw.focus(); await page.keyboard.type('mcp'); await page.keyboard.press('Tab');
  await page.waitForTimeout(100);
  const after = await page.evaluate(() => document.activeElement?.tagName + ':' + (document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || ''));
  assert.doesNotMatch(after, /^MAIN/, 'focus springt niet naar het hoofdgebied');
  assert.equal(await page.getByLabel('Eigen trefwoorden AI & softwareontwikkeling').inputValue(), 'mcp');
  await context.close();
});

await run('Prompts: tekst wordt lokaal gemaakt en gekopieerd; conceptissue is een link naar een nieuw issue (niets automatisch)', async () => {
  const { page, context, problems } = await open({ width: 1280, height: 800 });
  await go(page, 'ontdekken');
  const card = page.locator('.card', { hasText: 'ha-energy-optimizer' }).first();
  await card.locator('summary', { hasText: 'Beoordelen' }).click();
  await card.locator('select[aria-label="Soort tekst"]').selectOption('claude');
  const text = await card.locator('textarea.prompt').inputValue();
  assert.match(text, /verzin geen/i); assert.match(text, /github\.com\/example\/ha-energy-optimizer/);
  await card.getByRole('button', { name: 'Kopieer' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await card.locator('textarea.prompt').inputValue());
  assert.equal(await card.locator('a:has-text("Concept-issue")').isVisible(), false, 'concept-issue-link is eerst verborgen (Codex P2)');
  await card.locator('select[aria-label="Soort tekst"]').selectOption('issue');
  await card.locator('select[aria-label="Doelproject"]').selectOption({ label: 'HomeHub' });
  const href = await card.locator('a:has-text("Concept-issue")').getAttribute('href');
  assert.match(href, /^https:\/\/github\.com\/eelbrethouwer-jpg\/HomeHub\/issues\/new\?/);
  await card.locator('select[aria-label="Doelproject"]').selectOption({ label: '(geen specifiek project)' });
  assert.equal(await card.locator('a:has-text("Concept-issue")').isVisible(), false, 'zonder project geen issue-link');
  assert.equal(await card.locator('a:has-text("Concept-issue")').getAttribute('href'), null, 'en geen oude URL die nog aanklikbaar is');
  assert.deepEqual(problems, [], 'geen verzoeken of fouten door het maken van een prompt');
  await context.close();
});

await run('Veiligheidsmeldingen: bron, getroffen versies en "controleer je versie"; eigen versie blijft lokaal (390 px)', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  const requested = [];
  await page.route('https://api.github.com/**', (r) => { requested.push(r.request().url()); return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([{ ghsa_id: 'GHSA-test-test-test', html_url: 'https://github.com/test/onderdeel/security/advisories/GHSA-test-test-test', summary: 'TEST-lek in onderdeel', severity: 'high', state: 'published', published_at: new Date().toISOString(), vulnerabilities: [{ package: { name: 'test-pakket' }, vulnerable_version_range: '< 7.7.7', patched_versions: '7.7.7' }] }]) }); });
  await go(page, 'volgen');
  await page.fill('#volg-repo', 'test/onderdeel'); await page.getByRole('button', { name: 'Volgen', exact: true }).click();
  const card = page.locator('.advisory');
  await card.getByRole('link', { name: 'TEST-lek in onderdeel' }).waitFor();
  assert.match(await card.innerText(), /Bron: GitHub-advisory van test\/onderdeel[\s\S]*test-pakket < 7\.7\.7[\s\S]*Controleer je versie/);
  await page.getByLabel('Jouw versie van test/onderdeel').fill('7.0.1'); await page.getByLabel('Jouw versie van test/onderdeel').press('Tab');
  await page.getByText('Jouw versie valt binnen de getroffen versies.').waitFor();
  // Tijdens het typen hoort er geen oordeel over de oude versie te staan.
  const field = page.getByLabel('Jouw versie van test/onderdeel');
  await field.fill('8.0.0');
  assert.doesNotMatch(await card.innerText(), /Jouw versie valt|Controleer je versie/);
  assert.match(await card.innerText(), /Het oordeel volgt zodra/);
  await field.press('Enter');
  await page.getByText('Jouw versie valt buiten het genoemde bereik').waitFor();
  assert.doesNotMatch(await card.innerText(), /Het oordeel volgt zodra/);
  await field.fill('7.0.1'); await field.press('Tab');
  await page.getByText('Jouw versie valt binnen de getroffen versies.').waitFor();
  await page.getByLabel('Jouw versie van test/onderdeel').fill('9.9'); await page.getByLabel('Jouw versie van test/onderdeel').press('Tab');
  await card.getByText('"9.9" is niet bewaard').waitFor();
  assert.equal(await page.getByLabel('Jouw versie van test/onderdeel').inputValue(), '7.0.1', 'het veld toont weer de bewaarde versie');
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  await go(page, 'vandaag');
  assert.match(await page.locator('section[aria-label="Veiligheidsmeldingen"]').innerText(), /TEST-lek in onderdeel/);
  assert.ok(requested.length >= 1 && requested.every((u) => !u.includes('7.0.1')), 'eigen versie wordt niet verstuurd');
  assert.deepEqual(await page.evaluate(() => window.__csp), []);
  assert.deepEqual(problems.filter((p) => !p.startsWith('extern verzoek: https://api.github.com/')), []);
  await context.close();
});

await run('Veiligheidsmeldingen: komt het antwoord binnen terwijl je typt, dan blijft je invoer staan en volgt het oordeel pas na Enter', async () => {
  const { page, context } = await open({ width: 390, height: 844 });
  let release; const held = new Promise((ok) => { release = ok; });
  await page.route('https://api.github.com/**', async (r) => { await held; return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([{ ghsa_id: 'GHSA-test-laat-test', html_url: 'https://github.com/test/onderdeel/security/advisories/GHSA-test-laat-test', summary: 'TEST-laat lek', state: 'published', published_at: new Date().toISOString(), vulnerabilities: [{ vulnerable_version_range: '>= 1.0.0, < 1.5.0, >= 2.0.0, < 2.3.0' }] }]) }); });
  await go(page, 'volgen');
  await page.fill('#volg-repo', 'test/onderdeel'); await page.getByRole('button', { name: 'Volgen', exact: true }).click();
  const card = page.locator('.advisory'); const field = page.getByLabel('Jouw versie van test/onderdeel');
  await field.pressSequentially('2.1.0');
  release();
  await card.getByRole('link', { name: 'TEST-laat lek' }).waitFor();
  assert.equal(await field.inputValue(), '2.1.0');
  assert.match(await card.innerText(), /Het oordeel volgt zodra/);
  assert.doesNotMatch(await card.innerText(), /Jouw versie valt|Controleer je versie/);
  await field.press('Enter');
  await card.getByText('Jouw versie valt binnen de getroffen versies.').waitFor();
  await field.fill('1.7.0'); await field.press('Tab');
  await card.getByText('Jouw versie valt buiten het genoemde bereik').waitFor();
  await context.close();
});

await run('Een laat antwoord wist niets wat je op een ander tabblad of in een keuzelijst op Vandaag invult; ook niet bij de controle op nieuwe versies', async () => {
  const { page, context } = await open({ width: 390, height: 844 });
  const held = [];
  await page.route('https://api.github.com/**', async (r) => {
    await new Promise((ok) => { held.push(ok); });
    const advisories = r.request().url().includes('security-advisories');
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(advisories ? [{ ghsa_id: 'GHSA-test-laat-test', html_url: 'https://github.com/test/onderdeel/security/advisories/GHSA-test-laat-test', summary: 'TEST-laat lek', state: 'published', published_at: new Date().toISOString(), vulnerabilities: [] }] : { tag_name: 'v9.9', published_at: new Date().toISOString(), html_url: 'https://github.com/test/onderdeel/releases/tag/v9.9' }) });
  });
  const answer = async () => { const done = page.waitForResponse('https://api.github.com/**'); while (!held.length) await page.waitForTimeout(20); held.shift()(); await done; await page.waitForTimeout(100); };
  await go(page, 'volgen');
  await page.fill('#volg-repo', 'test/onderdeel'); await page.getByRole('button', { name: 'Volgen', exact: true }).click();
  await page.getByRole('button', { name: 'Controleer nieuwe versies' }).click();
  await go(page, 'instellingen');
  const name = page.getByLabel('Naam nieuwe categorie'); const words = page.getByLabel('Trefwoorden nieuwe categorie');
  await name.fill('Tuin'); await words.fill('gras, heg');
  await answer(); await answer();  // veiligheidsmeldingen en nieuwe versies
  assert.deepEqual([await name.inputValue(), await words.inputValue()], ['Tuin', 'gras, heg'], 'ingevulde tekst onder Instellingen blijft staan');
  assert.ok(await words.evaluate((el) => el === document.activeElement), 'de focus blijft in het veld');
  await go(page, 'volgen');
  await page.locator('.advisory').getByRole('link', { name: 'TEST-laat lek' }).waitFor();
  await page.locator('.follows a:has-text("v9.9")').waitFor();
  // Op Vandaag zelf: alleen het blok met meldingen wordt vervangen.
  await page.evaluate(() => localStorage.removeItem('ideeenradar.advisories.v1'));
  await go(page, 'vandaag'); await page.reload();
  const view = page.locator('#view'); await view.getByRole('heading', { name: 'Top 5 voor jou' }).waitFor();
  const mark = () => view.locator('section[aria-label="Top 5 voor jou"]').evaluate((el) => { const was = el.dataset.zelfde; el.dataset.zelfde = '1'; return was; });
  await mark(); await answer();
  await view.getByRole('link', { name: 'TEST-laat lek' }).waitFor();
  assert.equal(await mark(), '1', 'de rest van Vandaag is niet opnieuw opgebouwd');
  await context.close();
});

await run('Veiligheidsmeldingen: na zes uur opnieuw gecontroleerd; oudere melding uitklapbaar onder Volgen', async () => {
  const { page, context } = await open({ width: 390, height: 844 });
  let calls = 0;
  await page.clock.install();
  await page.route('https://api.github.com/**', (r) => { calls++; return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([{ ghsa_id: 'GHSA-test-oud0-test', html_url: 'https://github.com/test/onderdeel/security/advisories/GHSA-test-oud0-test', summary: 'TEST-oud lek', state: 'published', published_at: '2020-01-01T00:00:00Z', vulnerabilities: [] }]) }); });
  await go(page, 'volgen');
  await page.fill('#volg-repo', 'test/onderdeel'); await page.getByRole('button', { name: 'Volgen', exact: true }).click();
  await page.locator('.advisory summary', { hasText: 'Oudere meldingen (1)' }).click();
  await page.getByRole('link', { name: 'TEST-oud lek' }).waitFor();
  assert.match(await page.locator('.advisory').innerText(), /Controleer je versie/);
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  await go(page, 'vandaag');
  assert.equal(calls, 1, 'binnen zes uur geen nieuw verzoek');
  await page.clock.fastForward('07:00:00');
  await go(page, 'volgen');
  await page.waitForTimeout(200);
  assert.equal(calls, 2, 'verlopen resultaten worden opnieuw opgehaald');
  await context.close();
});

await run('Veiligheidsmeldingen: twee mislukte controles na elkaar wissen niets; Alles wissen en stoppen laten niets achter, ook niet van een lopende controle', async () => {
  const { page, context } = await open({ width: 390, height: 844 });
  page.on('dialog', (d) => d.accept());
  await page.clock.install();
  const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Link' };
  const NEXT = 'https://api.github.com/repositories/1/security-advisories?after=test';
  let down = false; let hold = null; let asked = 0;
  await page.route('https://api.github.com/**', async (r) => {
    const url = r.request().url(); asked++;
    if (hold) await hold;
    if (!url.includes('security-advisories')) return r.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ tag_name: 'v9.9', published_at: new Date().toISOString(), html_url: 'https://github.com/test/onderdeel/releases/tag/v9.9' }) });
    if (down || url === NEXT) return r.fulfill({ status: 500, headers: cors, body: '{}' });
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { ...cors, Link: `<${NEXT}>; rel="next"` }, body: JSON.stringify([{ ghsa_id: 'GHSA-test-half-test', html_url: 'https://github.com/test/onderdeel/security/advisories/GHSA-test-half-test', summary: 'TEST-half lek', state: 'published', published_at: new Date().toISOString(), vulnerabilities: [] }]) });
  });
  const follow = async () => { await page.fill('#volg-repo', 'test/onderdeel'); await page.getByRole('button', { name: 'Volgen', exact: true }).click(); };
  const left = () => page.evaluate(() => Object.entries(localStorage).filter(([k, v]) => /advisories|releases/.test(k) || v.includes('test/onderdeel')).map(([k]) => k));
  const leak = page.locator('.advisory').getByRole('link', { name: 'TEST-half lek' });
  const field = page.getByLabel('Jouw versie van test/onderdeel');
  await go(page, 'volgen'); await follow(); await leak.waitFor();
  down = true;
  await page.clock.fastForward('06:00'); await go(page, 'vandaag'); await page.waitForTimeout(200);
  assert.equal(asked, 3, 'na vijf minuten een nieuwe poging');
  assert.ok(await leak.isVisible(), 'de melding blijft staan na de tweede fout');
  await page.reload(); await leak.waitFor();
  // Een afgekeurde versie, en twee lopende controles op het moment van wissen.
  await go(page, 'volgen');
  await field.fill('2.8.4'); await field.press('Enter'); await field.fill('2.9'); await field.press('Enter');
  await page.getByText('Het oordeel geldt voor je bewaarde versie 2.8.4.').first().waitFor();
  down = false;
  let release; hold = new Promise((ok) => { release = ok; });
  await page.clock.fastForward('06:00'); await go(page, 'vandaag'); await go(page, 'volgen');
  await page.getByRole('button', { name: 'Controleer nieuwe versies' }).click();
  await go(page, 'instellingen');
  await page.getByRole('button', { name: /Alles wissen/ }).click();
  assert.deepEqual(await left(), [], 'direct na wissen');
  release(); hold = null; await page.waitForTimeout(300);
  assert.deepEqual(await left(), [], 'na het late antwoord');
  await go(page, 'volgen');
  await follow(); await leak.waitFor();
  assert.equal(await field.inputValue(), '');
  assert.doesNotMatch(await page.locator('body').innerText(), /2\.8\.4|2\.9/, 'geen oude versie of foutmelding');
  assert.ok(await page.getByRole('button', { name: 'Controleer nieuwe versies' }).isEnabled());
  // Stoppen met volgen vergeet ook de meldingen en de foutmelding.
  await field.fill('2.9'); await field.press('Enter'); await page.locator('.advisory').getByText('is niet bewaard').waitFor();
  await page.getByRole('button', { name: 'Stop met volgen: test/onderdeel' }).click();
  assert.equal(await page.evaluate(() => localStorage.getItem('ideeenradar.advisories.v1')), null);
  await follow(); await leak.waitFor();
  assert.equal(await page.locator('.advisory').getByText('is niet bewaard').count(), 0);
  await context.close();
});

await run('Volgen: repository toevoegen en verwijderen; controle gebruikt alleen de GitHub-API (nep-antwoord) met melding bij fouten', async () => {
  const { page, context } = await open({ width: 1280, height: 800 });
  await page.route('https://api.github.com/**', (r) => (r.request().url().includes('/bad/') ? r.fulfill({ status: 403, body: '{}' }) : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tag_name: 'v9.9', published_at: new Date().toISOString(), html_url: 'https://github.com/ok/repo/releases/tag/v9.9' }) })));
  await go(page, 'volgen');
  for (const r of ['ok/repo', 'bad/repo']) { await page.fill('#volg-repo', r); await page.getByRole('button', { name: 'Volgen', exact: true }).click(); }
  await page.fill('#volg-repo', 'geen repo!'); await page.getByRole('button', { name: 'Volgen', exact: true }).click();
  assert.equal(await page.locator('.follows li').count(), 2, 'ongeldige invoer wordt geweigerd');
  await page.getByRole('button', { name: 'Controleer nieuwe versies' }).click();
  await page.waitForSelector('.follows a:has-text("v9.9")');
  assert.match(await page.locator('.follows').innerText(), /Limiet van GitHub/);
  await page.getByRole('button', { name: 'Stop met volgen: bad/repo' }).click();
  assert.equal(await page.locator('.follows li').count(), 1);
  await context.close();
});

await run('verouderde gegevens, ontbrekende publicatie, onbekend formaat en bronuitval (volledig en gedeeltelijk) worden eerlijk gemeld; kapotte items verschijnen niet', async () => {
  mode.items = { ...fixture, generated_at: '2026-11-20T06:30:00Z' };
  let r = await open({ width: 1280, height: 800 });
  assert.match(await r.page.locator('.banner.warn').first().innerText(), /verouderd/); await r.context.close();
  mode.items = { ...fixture, sources: [{ id: 'bron-kapot', state: 'failed', ok: false, error: 'HTTP 503' }, { id: 'bron-deels', state: 'partial', ok: false, calls: 4, failed_calls: 1, count: 9 }, { id: 'bron-goed', state: 'ok', ok: true, count: 5 }] };
  r = await open({ width: 1280, height: 800 });
  const banners = await r.page.locator('.banners').innerText();
  assert.match(banners, /Bronnen die niets leverden: bron-kapot/); assert.match(banners, /deels mislukte aanroepen: bron-deels \(1 van 4\)/); assert.doesNotMatch(banners, /bron-goed/);
  await r.context.close();
  mode.items = null;
  r = await open({ width: 1280, height: 800 });
  assert.match(await r.page.locator('.banners').innerText(), /nog geen publicatie/); await r.context.close();
  mode.items = { schema: 1, projects: [] };
  r = await open({ width: 1280, height: 800 });
  assert.match(await r.page.locator('.banners').innerText(), /onbekend formaat/); assert.equal(await r.page.locator('#view .card').count(), 0); await r.context.close();
  mode.items = { ...fixture, items: [{ id: 'x', title: '<img src=x onerror=alert(1)>', url: 'https://evil.example/x', kind: 'project', sources: [] }] };
  r = await open({ width: 1280, height: 800 });
  assert.equal(await r.page.locator('#view .card').count(), 0, 'item zonder bron wordt niet getoond'); await r.context.close();
  mode.items = fixture;
});

await run('bronteksten zijn data: HTML in titel en samenvatting wordt als tekst getoond, nooit uitgevoerd', async () => {
  const evil = { ...fixture.items[0], id: 'github:evil/x', title: '<img src=x onerror="window.__pwn=1">evil/x', summary: '<script>window.__pwn=1</script> tekst' };
  mode.items = { ...fixture, items: [evil, ...fixture.items] };
  const { page, context } = await open({ width: 1280, height: 800 });
  await go(page, 'ontdekken');
  assert.equal(await page.evaluate(() => window.__pwn), undefined);
  assert.equal(await page.locator('#view img').count(), 0);
  assert.match(await page.locator('#view').innerText(), /<img src=x/);
  await context.close(); mode.items = fixture;
});

if (axe) {
  await run('axe-core: geen ernstige of kritieke bevindingen op alle tabbladen, licht en donker, 390 en 1280', async () => {
    for (const theme of ['light', 'dark']) for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
      const { page, context } = await open(vp, { init: `localStorage.setItem('ideeenradar.personal.v1', JSON.stringify({version:1,settings:{theme:'${theme}'}}))` });
      for (const r of ['vandaag', 'ontdekken', 'ideeen', 'projecten', 'volgen', 'instellingen']) {
        await go(page, r);
        if (r === 'ontdekken') { await page.locator('summary', { hasText: 'Beoordelen' }).first().click(); await page.locator('.score').first().click(); }
        await page.evaluate(axe);
        const res = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => v.id + ': ' + v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')));
        assert.deepEqual(res, [], `${theme} ${vp.width} ${r}`);
      }
      await context.close();
    }
  });
}

await run('Praktische beoordeling: installatie, kosten, hardware en privacy per ontdekking, als schatting zonder AI', async () => {
  const { page, context, problems } = await open({ width: 390, height: 800 });
  await go(page, 'ontdekken');
  const first = page.locator('#view .card details.analysis').first();
  await first.locator('summary').click();
  const box = first.locator('.assess');
  await box.waitFor();
  const text = await box.innerText();
  for (const label of ['Installatiecomplexiteit', 'Indicatieve kosten', 'Hardwarevereisten', 'Privacy en beveiliging']) assert.ok(text.includes(label), label);
  assert.match(text, /zonder AI/); assert.match(text, /Installeer of voer niets uit/);
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen met de beoordeling open');
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

await run('Ideeën vastleggen vanaf elke plek: Bewaar op een compacte kaart (Vandaag), favoriet, niet relevant, en een eigen idee met dubbele-titelcontrole', async () => {
  const { page, context, problems } = await open({ width: 390, height: 800 });
  const compact = page.locator('#view article.card:has(.quick)');
  assert.ok(await compact.count() >= 1, 'er zijn kaarten met snelle acties');
  const card = page.locator('#view article.card:has(.quick)').last();
  const title = (await card.locator('h3').first().innerText()).trim();
  await card.locator('.quick button', { hasText: 'Bewaar' }).click();
  // het bewaarde item verhuist naar de sectie 'Bewaarde ideeën' (de briefing toont wat je al hebt bewaard niet nog eens als nieuw)
  await page.waitForSelector('section[aria-label="Bewaarde ideeën"] .card, #view h2:has-text("Bewaarde ideeën")');
  assert.ok((await page.locator('#view').innerText()).includes(title), 'titel staat nog zichtbaar (in Bewaarde ideeën)');
  await go(page, 'ideeen');
  assert.ok((await page.locator('#view .card h3').allTextContents()).some((t) => t.includes(title)), 'bewaard item staat in Mijn ideeën');
  // eigen idee
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  await page.fill('#eigen-titel', 'Slimme BBQ-timer met melding');
  await page.fill('#eigen-omschrijving', 'Meldt op mijn telefoon wanneer het vlees mag rusten.');
  await page.fill('#eigen-link', 'http://onveilig.example');
  await page.click('button:has-text("Idee vastleggen")');
  assert.match(await page.locator('#eigen-melding').innerText(), /https:\/\//, 'niet-https link geweigerd');
  await page.fill('#eigen-link', 'https://example.com/idee');
  await page.click('button:has-text("Idee vastleggen")');
  await page.waitForSelector('#view .card h3 a:has-text("Slimme BBQ-timer met melding")');
  if (!(await page.locator('#eigen-titel').isVisible())) await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();   // het formulier blijft open na een herrender
  await page.fill('#eigen-titel', 'slimme  bbq-timer met MELDING');
  await page.click('button:has-text("Idee vastleggen")');
  assert.match(await page.locator('#eigen-melding').innerText(), /staat al/, 'dubbel idee gemeld');
  await page.reload(); await page.waitForSelector('#view .card, #view .empty');
  await go(page, 'ideeen');
  assert.ok((await page.locator('#view .card h3').allTextContents()).some((t) => t.includes('Slimme BBQ-timer')), 'blijft na herladen');
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

await run('Verwijderen vraagt bevestiging; verwijderd idee staat met reden onder Verwijderd en is terug te zetten of definitief te wissen', async () => {
  const { page, context, problems } = await open({ width: 390, height: 800 });
  await go(page, 'ideeen');
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  await page.fill('#eigen-titel', 'Idee om te verwijderen');
  await page.click('button:has-text("Idee vastleggen")');
  await page.waitForSelector('#view .card h3:has-text("Idee om te verwijderen")');
  const card = () => page.locator('#view .card', { hasText: 'Idee om te verwijderen' });
  await card().getByRole('button', { name: 'Verwijderen', exact: true }).click();
  assert.ok(await page.locator('.confirm').isVisible(), 'bevestiging in de pagina');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'verwijder-reden', 'focus op het redenveld');
  await page.getByRole('button', { name: 'Annuleren' }).click();
  assert.equal(await card().count(), 1, 'annuleren laat het idee staan');
  await card().getByRole('button', { name: 'Verwijderen', exact: true }).click();
  await page.fill('#verwijder-reden', 'niet haalbaar');
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
  assert.equal(await card().count(), 0, 'weg uit Mijn ideeën');
  await page.getByRole('button', { name: /Verwijderd \(1\)/ }).click();
  assert.match(await card().innerText(), /Reden: niet haalbaar/);
  await page.reload(); await page.waitForSelector('#view'); await go(page, 'ideeen');
  await page.getByRole('button', { name: /Verwijderd \(1\)/ }).click();
  assert.equal(await card().count(), 1, 'blijft na herladen');
  await card().getByRole('button', { name: 'Terugzetten' }).click();
  await page.getByRole('button', { name: /Alles \(1\)/ }).click();
  assert.equal(await card().count(), 1, 'teruggezet');
  await card().getByRole('button', { name: 'Verwijderen', exact: true }).click();
  await page.getByRole('button', { name: 'Ja, verwijderen' }).click();
  await page.getByRole('button', { name: /Verwijderd \(1\)/ }).click();
  await card().getByRole('button', { name: 'Definitief wissen' }).click();
  assert.equal(await card().count(), 1, 'definitief wissen vraagt eerst bevestiging');
  await page.getByRole('button', { name: 'Ja, definitief wissen' }).click();
  assert.equal(await card().count(), 0, 'definitief gewist');
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

await run('Mijn ideeën: leeg filter meldt "Geen ideeën met dit filter" met "Toon alles"; zonder bewaarde ideeën blijft de uitleg', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  await go(page, 'ideeen');
  const empty = page.locator('#view .empty');
  const showAll = page.getByRole('button', { name: 'Toon alles' });
  const favorites = page.getByRole('button', { name: 'Favorieten', exact: true });
  await favorites.click();
  assert.match(await empty.innerText(), /^Nog niets bewaard/, 'echt niets bewaard: huidige uitleg');
  assert.equal(await showAll.count(), 0);
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  await page.fill('#eigen-titel', 'TEST filteridee');
  await page.getByRole('button', { name: 'Idee vastleggen' }).click();
  assert.equal(await empty.innerText(), 'Geen ideeën met dit filter.');
  assert.ok((await showAll.boundingBox()).height >= 43, 'aanraakdoel ≥ 44 px');
  await showAll.click();
  assert.equal(await page.locator('#view .card', { hasText: 'TEST filteridee' }).count(), 1);
  assert.match(await page.locator('#view .chip.on').innerText(), /^Alles \(1\)$/);
  assert.match(await page.evaluate(() => document.activeElement.textContent), /^Alles \(1\)$/, 'focus op het filter Alles');
  assert.equal(await empty.count(), 0);
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

await run('Route van een idee: analyse vastleggen, bouwen, terugkoppelen; eigen idee en bewaarde vondst', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  await page.locator('section[aria-label="Top 5 voor jou"] .card').first().locator('summary', { hasText: 'Beoordelen en uitwerken' }).click();
  await page.locator('section[aria-label="Top 5 voor jou"] .card').first().locator('select[aria-label="Status in je backlog"]').selectOption('bewaard');
  await go(page, 'ideeen');
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  await page.fill('#eigen-titel', 'TEST routeidee');
  await page.getByRole('button', { name: 'Idee vastleggen' }).click();
  const card = page.locator('#view .card', { hasText: 'TEST routeidee' });
  const current = () => card.locator('.steps [aria-current=step]').innerText();
  const set = async (label, value) => { const f = card.getByLabel(label, { exact: true }); await f.fill(value); await f.press('Tab'); };
  assert.equal(await current(), 'Analyse');
  await card.getByRole('button', { name: 'Start analyse' }).click();
  assert.equal(await card.locator('select[aria-label="Status"]').inputValue(), 'onderzoek');
  assert.equal(await card.locator('select[aria-label="Soort tekst"]').inputValue(), 'haalbaarheid');
  await set('Uitkomst van de analyse', 'TEST analyse: haalbaar');
  assert.equal(await current(), 'Bouw');
  assert.equal(await card.locator('select[aria-label="Soort tekst"]').inputValue(), 'claude');
  assert.match(await card.locator('textarea.prompt').inputValue(), /TEST analyse: haalbaar/);
  await card.getByRole('button', { name: 'Start bouw' }).click();
  await set('Link naar de bouw', 'https://example.com/pr/1');
  await card.getByRole('button', { name: 'Bouw is klaar' }).click();
  assert.equal(await current(), 'Terugkoppeling');
  assert.equal(await card.getByRole('group', { name: 'Terugkoppeling naar de selectie' }).count(), 0, 'eigen idee stuurt de selectie niet');
  await set('Terugkoppeling: wat heeft het opgeleverd?', 'TEST werkt goed');
  await page.reload(); await page.waitForSelector('#view'); await go(page, 'ideeen');
  assert.equal(await card.getByLabel('Uitkomst van de analyse').inputValue(), 'TEST analyse: haalbaar');
  assert.match(await card.locator('.route').innerText(), /route van dit idee is rond/);
  const found = page.locator('#view .card', { hasNotText: 'TEST routeidee' }).first();
  await found.locator('select[aria-label="Status"]').selectOption('gerealiseerd');
  await found.getByRole('button', { name: 'Meer hiervan' }).click();
  assert.equal(await found.getByRole('button', { name: 'Meer hiervan' }).getAttribute('aria-pressed'), 'true');
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

await run('Eigen idee met afbeeldingen: kiezen, weghalen, vastleggen, terugzien na herladen en downloaden', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  await go(page, 'ideeen');
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  // Testafbeelding: groter dan de grens van 1280 beeldpunten, zodat het verkleinen zichtbaar is.
  const png = Buffer.from((await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 2000; c.height = 1000; const x = c.getContext('2d'); x.fillStyle = '#0b6e58'; x.fillRect(0, 0, 2000, 1000); return c.toDataURL('image/png'); })).split(',')[1], 'base64');
  const file = (name) => ({ name, mimeType: 'image/png', buffer: png });
  await page.locator('#eigen-afbeelding').setInputFiles([file('test1.png'), { name: 'test-kapot.png', mimeType: 'image/png', buffer: Buffer.from('geen plaatje') }, file('test2.png')]);
  const draft = page.locator('#eigen-afbeeldingen img');
  await page.waitForFunction(() => /niet toegevoegd/.test(document.querySelector('#eigen-melding').textContent));
  assert.equal(await draft.count(), 2);
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen in het formulier');
  await page.getByRole('button', { name: 'Afbeelding 2 weghalen' }).click();
  assert.equal(await draft.count(), 1);
  await page.fill('#eigen-titel', 'TEST beeldidee');
  await page.getByRole('button', { name: 'Idee vastleggen' }).click();
  const card = page.locator('#view .card', { hasText: 'TEST beeldidee' });
  assert.equal(await card.locator('.images img').count(), 1);
  assert.equal(await draft.count(), 0, 'formulier is weer leeg');
  await page.reload(); await page.waitForSelector('#view'); await go(page, 'ideeen');
  await page.waitForFunction(() => document.querySelector('.card .images img')?.naturalWidth > 0);
  assert.equal(await card.locator('.images img').evaluate((i) => i.naturalWidth), 1280);
  const [download] = await Promise.all([page.waitForEvent('download'), card.getByRole('link', { name: 'Download afbeelding 1' }).click()]);
  assert.equal(download.suggestedFilename(), 'idee-afbeelding-1.jpg');
  assert.match(await card.locator('textarea.prompt').inputValue(), /horen 1 afbeelding/);
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  if (axe) { await page.evaluate(axe); assert.deepEqual(await page.evaluate(async () => (await window.axe.run()).violations.filter((v) => ['serious', 'critical'].includes(v.impact)).map((v) => v.id)), []); }
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

// Zet elke verkleining stil tot window.__door(): zo is een trage telefoon na te bootsen.
const SLOW = () => { const real = window.createImageBitmap.bind(window); let open; const gate = new Promise((ok) => { open = ok; }); window.__door = open; window.__bezig = 0; window.createImageBitmap = async (f) => { window.__bezig++; await gate; return real(f); }; };
const PNG = { mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };

await run('Afbeeldingen: een tweede keuze tijdens het verkleinen gaat niet verloren', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 }, { init: SLOW });
  await go(page, 'ideeen');
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  await page.locator('#eigen-afbeelding').setInputFiles([{ name: 'test1.png', ...PNG }]);
  await page.locator('#eigen-afbeelding').setInputFiles([{ name: 'test2.png', ...PNG }]);
  await page.evaluate(() => window.__door());
  await page.waitForFunction(() => /2 afbeelding\(en\) gekozen/.test(document.querySelector('#eigen-melding').textContent), null, { timeout: 5000 });
  assert.equal(await page.locator('#eigen-afbeeldingen img').count(), 2);
  assert.deepEqual(problems, []);
  await context.close();
});

await run('Alles wissen: ook gekozen afbeeldingen zijn weg, en een lopende verkleining zet ze niet terug', async () => {
  for (const busy of [false, true]) {
    const { page, context, problems } = await open({ width: 390, height: 844 }, { init: SLOW });
    page.on('dialog', (d) => d.accept());
    await go(page, 'ideeen');
    await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
    if (!busy) await page.evaluate(() => window.__door());
    await page.locator('#eigen-afbeelding').setInputFiles([{ name: 'test1.png', ...PNG }]);
    if (!busy) await page.waitForFunction(() => document.querySelectorAll('#eigen-afbeeldingen img').length === 1);
    await page.waitForFunction(() => window.__bezig === 1);
    await go(page, 'instellingen');
    await page.getByRole('button', { name: /Alles wissen/ }).click();
    await page.evaluate(() => window.__door()); await page.waitForTimeout(300);
    await go(page, 'ideeen');
    assert.equal(await page.locator('#eigen-afbeeldingen img').count(), 0, busy ? 'lopende verkleining' : 'gekozen afbeelding');
    // Daarna werkt kiezen gewoon weer.
    await page.locator('#eigen-afbeelding').setInputFiles([{ name: 'test2.png', ...PNG }]);
    await page.waitForFunction(() => document.querySelectorAll('#eigen-afbeeldingen img').length === 1, null, { timeout: 5000 });
    assert.deepEqual(problems, []);
    await context.close();
  }
});

await run('Half ingevuld eigen idee blijft compleet bij wisselen van tabblad; na vastleggen of Alles wissen is alles leeg', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  page.on('dialog', (d) => d.accept());
  const fields = ['#eigen-titel', '#eigen-omschrijving', '#eigen-link', '#eigen-project'];
  const values = async () => [...await Promise.all(fields.map((f) => page.locator(f).inputValue())), await page.locator('#eigen-afbeeldingen img').count()];
  await go(page, 'ideeen');
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  const project = await page.locator('#eigen-project option').nth(1).getAttribute('value');
  const fill = async () => {
    await page.fill('#eigen-titel', 'TEST half idee');
    await page.fill('#eigen-omschrijving', 'TEST omschrijving\ntweede regel');
    await page.fill('#eigen-link', 'https://example.com/test');
    await page.selectOption('#eigen-project', project);
    await page.locator('#eigen-afbeelding').setInputFiles([{ name: 'test1.png', ...PNG }]);
    await page.waitForFunction(() => document.querySelectorAll('#eigen-afbeeldingen img').length === 1);
  };
  const full = ['TEST half idee', 'TEST omschrijving\ntweede regel', 'https://example.com/test', project, 1];
  const empty = ['', '', '', '', 0];
  await fill();
  for (const tab of ['vandaag', 'instellingen']) {
    await go(page, tab);
    await go(page, 'ideeen');
    assert.deepEqual(await values(), full, 'na ' + tab);
  }
  await page.getByRole('button', { name: 'Idee vastleggen' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#view .card').length === 1);
  assert.deepEqual(await values(), empty, 'na vastleggen');
  await fill();
  await go(page, 'instellingen');
  await page.getByRole('button', { name: /Alles wissen/ }).click();
  await go(page, 'ideeen');
  assert.deepEqual(await values(), empty, 'na Alles wissen');
  assert.deepEqual(problems, []);
  await context.close();
});

await run('Afbeeldingen zonder browseropslag: geen melding dat het idee is vastgelegd, en je invoer blijft staan', async () => {
  const { page, context } = await open({ width: 390, height: 844 }, { init: () => Object.defineProperty(window, 'localStorage', { get() { throw new Error('test: geen opslag'); } }) });
  await go(page, 'ideeen');
  await page.locator('summary', { hasText: 'Eigen idee vastleggen' }).click();
  await page.locator('#eigen-afbeelding').setInputFiles([{ name: 'test1.png', ...PNG }]);
  await page.waitForFunction(() => document.querySelectorAll('#eigen-afbeeldingen img').length === 1);
  await page.fill('#eigen-titel', 'TEST zonder opslag');
  await page.getByRole('button', { name: 'Idee vastleggen' }).click();
  assert.match(await page.locator('#eigen-melding').textContent(), /Niet bewaard/);
  assert.equal(await page.locator('#eigen-titel').inputValue(), 'TEST zonder opslag');
  assert.equal(await page.locator('#eigen-afbeeldingen img').count(), 1);
  await context.close();
});

await run('Was het de moeite waard: een maand na het bouwen één vraag; het antwoord verschijnt in de score-uitleg', async () => {
  const { page, context, problems } = await open({ width: 390, height: 844 });
  const first = page.locator('section[aria-label="Top 5 voor jou"] .card').first();
  const id = await first.getAttribute('data-id');
  await first.locator('summary', { hasText: 'Beoordelen en uitwerken' }).click();
  await first.locator('select[aria-label="Status in je backlog"]').selectOption('gerealiseerd');
  const section = page.locator('section[aria-label="Was het de moeite waard?"]');
  assert.equal(await section.count(), 0, 'net gebouwd: nog geen vraag');
  await page.evaluate(() => { const k = 'ideeenradar.personal.v1'; const s = JSON.parse(localStorage.getItem(k)); for (const b of Object.values(s.backlog)) { b.builtAt = '2020-01-01T00:00:00Z'; for (const x of b.history) x.at = b.builtAt; } localStorage.setItem(k, JSON.stringify(s)); });
  await page.reload(); await page.waitForSelector('#view .card');
  assert.equal(await section.locator('.card').count(), 1);
  assert.ok(await noHScroll(page), 'geen horizontaal scrollen');
  await section.getByRole('button', { name: 'Ja, ik gebruik het' }).click();
  await section.waitFor({ state: 'detached' });
  await go(page, 'ideeen');
  const card = page.locator(`#view .card[data-id="${id}"]`);
  assert.match(await card.locator('.usage').innerText(), /Ja, ik gebruik het[\s\S]*Effect op de score/);
  assert.equal(await card.getByRole('button', { name: 'Ja, ik gebruik het' }).count(), 0, 'niet opnieuw gevraagd');
  await go(page, 'ontdekken');
  const found = page.locator(`#view .card[data-id="${id}"]`);
  await found.locator('button.score').click();
  assert.match(await found.locator('.why').innerText(), /\+4 of je eerder gebouwde resultaten echt gebruikt/);
  assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(problems, []);
  await context.close();
});

await browser.close(); server.close();
console.log(`\n${passed} geslaagd, ${failed} mislukt`);
process.exit(failed ? 1 : 0);
