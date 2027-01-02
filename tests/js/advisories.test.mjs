// Veiligheidsmeldingen: alle gegevens hieronder zijn verzonnen testdata.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAdvisories, clearAdvisories, parseGitHub, parseNode, inRange, verdict, relevant, split, nextCheck, NODE_LIST } from '../../site/js/advisories.js';
import { normalize, createStore, parseImport } from '../../site/js/store.js';

const NOW = Date.parse('2026-12-01T00:00:00Z');
const gh = (over = {}) => ({ ghsa_id: 'GHSA-test-test-test', html_url: 'https://github.com/caddyserver/caddy/security/advisories/GHSA-test-test-test', summary: 'TEST-lek', severity: 'high', state: 'published', published_at: '2026-11-01T00:00:00Z',
  vulnerabilities: [{ package: { ecosystem: 'go', name: 'test/caddy' }, vulnerable_version_range: '>= 2.0.0, < 2.9.0', patched_versions: '2.9.0' }], ...over });
const node = { 1: { cve: ['CVE-TEST-1'], vulnerable: '22.x || 24.x', patched: '^22.5.0 || ^24.2.0', ref: 'https://nodejs.org/en/blog/test', description: 'TEST-lek Node', severity: 'low' } };

test('bron en getroffen versies komen uit het antwoord; ingetrokken en vreemde links vallen weg', () => {
  const [a, ...rest] = parseGitHub('caddyserver/caddy', [gh(), gh({ withdrawn_at: '2026-11-02T00:00:00Z' }), gh({ html_url: 'https://evil.example/x' })]);
  assert.equal(rest.length, 0);
  assert.equal(a.source, 'GitHub-advisory van caddyserver/caddy');
  assert.equal(a.affected[0].range, '>= 2.0.0, < 2.9.0');
  assert.equal(parseNode(node)[0].source, 'Node.js security-wg');
  assert.equal(parseGitHub('a/b', { message: 'x' }), null);
  const [old] = parseNode({ 7: { vulnerable: '4.x', patched: '^4.1.0', ref: '' } });
  assert.equal(old.id, 'Node-melding 7', 'zonder CVE of link valt een melding niet weg');
  assert.match(old.url, /^https:\/\/github\.com\/nodejs\/security-wg\//);
});

test('versievergelijking: alleen een duidelijk bereik geeft een oordeel, anders onbekend', () => {
  assert.equal(inRange('2.8.4', '>= 2.0.0, < 2.9.0'), true);
  assert.equal(inRange('v2.9.0', '>= 2.0.0, < 2.9.0'), false);
  assert.equal(inRange('2.10.0', '<= 2.9.1'), false, 'getallen, geen tekstvergelijking');
  assert.equal(inRange('22.1.0', '22.x || 24.x'), true);
  assert.equal(inRange('8.17.0', '<=8.x'), true);
  for (const [v, r] of [['', '< 2.9.0'], ['2.8', '< 2.9.0'], ['2.8.0', 'alle versies'], ['2.8.0', '2.4.1'], ['2.8.0', '< 2.9.0-beta.1'], ['2.8.0', '']]) assert.equal(inRange(v, r), null, `${v} / ${r}`);
});

test('oordeel: onbekende versie, geraakt, en bij Node is de opgeloste versie niet meer geraakt', () => {
  const [a] = parseGitHub('caddyserver/caddy', [gh()]);
  assert.equal(verdict(a, ''), 'onbekend');
  assert.equal(verdict(a, '2.8.0'), 'geraakt');
  const [n] = parseNode(node);
  assert.equal(verdict(n, '22.4.9'), 'geraakt');
  assert.equal(verdict(n, '22.5.0'), 'niet');
  assert.equal(verdict(n, '24.1.0'), 'geraakt');
  assert.equal(verdict({ ...a, affected: [] }, '2.8.0'), 'onbekend');
});

test('oude meldingen verschijnen alleen als ze jouw versie raken', () => {
  const old = parseGitHub('caddyserver/caddy', [gh({ published_at: '2024-01-01T00:00:00Z' })]);
  assert.equal(relevant(old, '', NOW).length, 0);
  assert.equal(relevant(old, '2.8.0', NOW).length, 1);
});

test('controle stuurt geen eigen versie mee, gebruikt voor Node de Node-lijst, onthoudt alleen gelukte antwoorden en meldt fouten', async () => {
  const urls = []; const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const fetchFn = async (url) => { urls.push(url); if (url.includes('kapot/repo')) return { ok: false, status: 403 }; return { ok: true, status: 200, json: async () => (url === NODE_LIST ? node : [gh()]) }; };
  const repos = ['caddyserver/caddy', 'nodejs/node', 'kapot/repo'];
  const first = await checkAdvisories(repos, { fetchFn, storage, now: NOW });
  assert.equal(first[0].advisories.length, 1);
  assert.equal(first[1].advisories[0].id, 'CVE-TEST-1');
  assert.match(first[2].error, /Limiet/);
  await checkAdvisories(repos, { fetchFn, storage, now: NOW + 1000 });
  assert.equal(urls.length, 4, 'alleen de mislukte wordt opnieuw geprobeerd');
  assert.ok(urls.every((u) => u === NODE_LIST || /^https:\/\/api\.github\.com\/repos\/[a-z/]+\/security-advisories\?state=published&sort=published&per_page=100$/.test(u)));
});

test('eigen versies: alleen geldige voor gevolgde onderdelen; oude gegevens, export en import blijven werken', () => {
  assert.deepEqual(normalize({ version: 1 }).versions, {});
  const s = normalize({ follows: ['caddyserver/caddy'], versions: { 'caddyserver/caddy': '2.8.4', 'niet/gevolgd': '1.0.0', __proto__x: 'x' } });
  assert.deepEqual(s.versions, { 'caddyserver/caddy': '2.8.4' });
  const store = createStore(null); store.replace(s);
  assert.deepEqual(parseImport(store.exportJson()).state.versions, s.versions);
});

test('een niet-herkende combinatie geeft onbekend, nooit "niet getroffen"', () => {
  assert.equal(inRange('1.5.0', '< 2.0.0 OR >= 3.0.0'), null);
  assert.equal(inRange('2.5.0', '< 2.0.0 OR >= 3.0.0'), null);
  assert.equal(inRange('1.5.0', '< 2.0.0 || >= 3.0.0'), true);
});

test('oudere meldingen blijven bereikbaar met "controleer je versie", ook na de eerste tien van Node', () => {
  const old = parseGitHub('caddyserver/caddy', [gh({ published_at: '2024-01-01T00:00:00Z' })]);
  assert.equal(split(old, '', NOW).older[0].verdict, 'onbekend');
  const many = parseNode(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [i + 1, { ...node[1], cve: [`CVE-TEST-${i + 1}`] }])));
  const groups = split(many, '', NOW);
  assert.equal(groups.shown.length, 10);
  assert.equal(groups.older.length, 4);
});

const page = (list, link, status = 200) => ({ ok: status === 200, status, headers: { get: () => link ?? null }, json: async () => list });
const NEXT = 'https://api.github.com/repositories/1/security-advisories?per_page=100&after=test';

test('volgt de paginering: een geraakte melding op de tweede pagina telt mee; een vreemde link wordt niet gevolgd', async () => {
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); return url === NEXT ? page([gh({ cve_id: 'CVE-TEST-2', published_at: '2024-01-01T00:00:00Z' })], '<https://evil.example/x>; rel="next"') : page([gh()], `<${NEXT}>; rel="next"`); };
  const [res] = await checkAdvisories(['caddyserver/caddy'], { fetchFn, storage: null, now: NOW });
  assert.equal(urls.length, 2);
  assert.deepEqual(relevant(res.advisories, '2.8.0', NOW).map((a) => a.id), ['GHSA-test-test-test', 'CVE-TEST-2']);
  const [capped] = await checkAdvisories(['caddyserver/caddy'], { fetchFn: async () => page([gh()], `<${NEXT}>; rel="next"`), storage: null, now: NOW });
  assert.match(capped.partial, /Alleen de eerste 10 meldingen/);
});

test('mislukt een latere pagina of nieuwe controle, dan blijven bekende meldingen staan en volgt snel een nieuwe poging', async () => {
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const repos = ['caddyserver/caddy'];
  const half = await checkAdvisories(repos, { fetchFn: async (url) => (url === NEXT ? page({}, null, 500) : page([gh()], `<${NEXT}>; rel="next"`)), storage, now: NOW });
  assert.equal(half[0].advisories.length, 1);
  assert.match(half[0].error, /500/);
  assert.equal(nextCheck(half, NOW), NOW + 5 * 60000);
  const good = await checkAdvisories(repos, { fetchFn: async () => page([gh()]), storage, now: NOW });
  assert.equal(nextCheck(good, NOW + 3600000), NOW + 6 * 3600000, 'zes uur na het ophalen, niet na het lezen van de cache');
  const [later] = await checkAdvisories(repos, { fetchFn: async () => { throw new Error('test'); }, storage, now: NOW + 7 * 3600000 });
  assert.equal(later.error, 'Niet bereikbaar.');
  assert.equal(later.advisories.length, 1);
});

test('eerste pagina gelukt, tweede mislukt, daarna alles mislukt: de ontvangen meldingen blijven, met een snelle nieuwe poging', async () => {
  const repos = ['caddyserver/caddy']; const MIN = 60000;
  const half = async (url) => (url === NEXT ? page({}, null, 500) : page([gh()], `<${NEXT}>; rel="next"`));
  const down = async () => { throw new Error('test'); };
  for (const works of [true, false]) {  // met browseropslag en zonder (dan telt het vorige resultaat op het scherm)
    const mem = new Map();
    const storage = works ? { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) } : null;
    const first = await checkAdvisories(repos, { fetchFn: half, storage, now: NOW });
    const second = await checkAdvisories(repos, { fetchFn: down, storage, now: NOW + 5 * MIN, previous: works ? [] : first });
    assert.deepEqual([second[0].error, second[0].advisories?.length], ['Niet bereikbaar.', 1], `opslag: ${works}`);
    assert.equal(nextCheck(second, NOW), NOW + 5 * MIN);
    let calls = 0;
    const third = await checkAdvisories(repos, { fetchFn: async () => { calls++; return page([gh(), gh({ cve_id: 'CVE-TEST-2' })]); }, storage, now: NOW + 10 * MIN, previous: works ? [] : second });
    assert.deepEqual([calls, third[0].error, third[0].advisories.length], [1, undefined, 2], 'een onvolledig resultaat geldt niet als gecontroleerd');
    // Na een volledige controle blijft ook een later onvolledig antwoord aangevuld.
    const fourth = await checkAdvisories(repos, { fetchFn: half, storage, now: NOW + 420 * MIN, previous: works ? [] : third });
    const fifth = await checkAdvisories(repos, { fetchFn: down, storage, now: NOW + 425 * MIN, previous: works ? [] : fourth });
    assert.deepEqual([fourth[0].advisories.length, fifth[0].advisories.length], [2, 2]);
  }
});

test('bewaard wordt alleen wat je volgt; na wissen of een andere volglijst schrijft een lopende controle niets terug', async () => {
  const mem = new Map(); const KEY = 'ideeenradar.advisories.v1';
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const ok = async () => page([]);
  await checkAdvisories(['a/een', 'b/twee'], { fetchFn: ok, storage, now: NOW });
  await checkAdvisories(['b/twee'], { fetchFn: ok, storage, now: NOW });
  assert.deepEqual(Object.keys(JSON.parse(mem.get(KEY))), ['b/twee']);
  let active = true; const urls = [];
  const wiped = async (url) => { urls.push(url); active = false; clearAdvisories(storage); return ok(); };
  await checkAdvisories(['c/drie', 'd/vier'], { fetchFn: wiped, storage, now: NOW, active: () => active });
  assert.equal(mem.size, 0);
  assert.equal(urls.length, 1, 'de rest wordt niet meer opgehaald');
  // Kapotte opslag of een tijd in de toekomst: gewoon opnieuw ophalen.
  for (const bad of ['5', '[]', 'x', '{"a/een":{"at":1,"advisories":[null]}}', JSON.stringify({ 'a/een': { at: NOW + 1e12, advisories: [] } })]) {
    mem.set(KEY, bad); let calls = 0;
    const [r] = await checkAdvisories(['a/een'], { fetchFn: async () => { calls++; return page([gh({ html_url: 'https://github.com/a/een/security/advisories/GHSA-test-test-test' })]); }, storage, now: NOW });
    assert.deepEqual([calls, r.advisories.length, r.error], [1, 1, undefined], bad);
  }
});

test('ook een bereik na het tiende, of ver achterin een lange tekst, telt mee in het oordeel', () => {
  const other = { package: { name: 'test/anders' }, vulnerable_version_range: '< 1.0.0' };
  const many = [...Array(10).fill(other), { package: { name: 'test/caddy' }, vulnerable_version_range: '>= 2.0.0, < 2.9.0' }];
  const [a] = parseGitHub('caddyserver/caddy', [gh({ vulnerabilities: many })]);
  assert.equal(a.affected.length, 11);
  assert.equal(verdict(a, '2.8.0'), 'geraakt');
  const long = [...Array(30).fill('< 1.0.0'), '>= 2.0.0, < 2.9.0'].join(' || ');
  const [b] = parseGitHub('caddyserver/caddy', [gh({ vulnerabilities: [{ vulnerable_version_range: long }] })]);
  assert.equal(verdict(b, '2.8.0'), 'geraakt');
  const [n] = parseNode({ 1: { vulnerable: long, patched: '^2.9.0' } });
  assert.equal(verdict(n, '2.8.0'), 'geraakt');
});

test('losse reeksen achter elkaar: elke reeks telt; is de tekst op meer manieren te lezen, dan onbekend', () => {
  const two = '>= 1.0.0, < 1.5.0, >= 2.0.0, < 2.3.0';
  for (const [v, want] of [['0.9.0', false], ['1.2.0', true], ['1.5.0', false], ['1.7.0', false], ['2.1.0', true], ['2.3.0', false]]) assert.equal(inRange(v, two), want, `${v} / ${two}`);
  for (const [v, r, want] of [
    ['2.1.0', '>= 2.0.0, < 2.3.0, >= 1.0.0, < 1.5.0', true], ['1.2.0', '< 1.5.0, >= 2.0.0, < 2.3.0', true], ['1.7.0', '< 1.5.0, >= 2.0.0', false], ['2.4.0', '< 1.5.0, >= 2.0.0', true],
    ['1.2.3', '= 1.2.3, = 1.2.4', true], ['1.2.5', '= 1.2.3, = 1.2.4', false], ['24.1.0', '22.x, 24.x', true], ['23.1.0', '22.x, 24.x', false],
    ['3.0.0', '< 2.9.0, >= 2.0.0', false], ['2.1.0', '< 2.9.0, >= 2.0.0', true], ['9.0.0', '>= 8.0.0, <= 8.x', false],
    ['1.5.0', '>= 1.0.0, < 3.0.0, >= 2.0.0', null], ['2.5.0', '>= 1.0.0, < 3.0.0, >= 2.0.0', true], ['1.7.0', '>= 2.0.0, < 1.5.0', null],
  ]) assert.equal(inRange(v, r), want, `${v} / ${r}`);
  const [a] = parseGitHub('caddyserver/caddy', [gh({ vulnerabilities: [{ vulnerable_version_range: two }] })]);
  assert.deepEqual(relevant([a], '2.1.0', NOW).map((x) => x.verdict), ['geraakt']);
});

test('Node 0.x: de oplossing van 0.10 zegt niets over 0.12', () => {
  const [n] = parseNode({ 1: { vulnerable: '0.10.x || 0.12.x', patched: '^0.10.42 || ^0.12.10' } });
  for (const [v, want] of [['0.12.5', 'geraakt'], ['0.12.10', 'niet'], ['0.10.41', 'geraakt'], ['0.10.42', 'niet']]) assert.equal(verdict(n, v), want, v);
});
