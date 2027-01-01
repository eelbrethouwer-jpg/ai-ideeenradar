import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore, normalize, parseImport, setStatus, safeHomeHubUrl, emptyState, KEY } from '../../site/js/store.js';
import { personalScore, rankItems, learnedWeights, buildBriefing } from '../../site/js/rank.js';
import { buildPrompt, issueUrl, PROMPT_KINDS, describeItem } from '../../site/js/prompts.js';
import { validateItem, loadData, isStale, normalizeSources } from '../../site/js/data.js';
import { parseRelease, checkReleases } from '../../site/js/releases.js';
import { formatDate, age } from '../../site/js/format.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/items.sample.json', import.meta.url), 'utf8'));
const items = fixture.items.map(validateItem).filter(Boolean);
const NOW = '2026-12-01T06:30:00Z';
const mem = (init = {}) => { const m = { ...init }; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); }, m }; };
const byTitle = (t) => items.find((i) => i.title.includes(t));

test('fixture uit de echte pijplijn voldoet aan de validatie (zonder bron geen item)', () => {
  assert.equal(items.length, fixture.items.length);
  assert.equal(validateItem({ ...fixture.items[0], sources: [] }), null);
  assert.equal(validateItem({ ...fixture.items[0], url: 'javascript:alert(1)' }), null);
  assert.equal(validateItem({ ...fixture.items[0], kind: 'onbekend' }), null);
});

test('store: kapotte of vreemde gegevens worden genegeerd, nooit uitgevoerd', () => {
  assert.deepEqual(normalize('troep'), emptyState());
  const s = normalize({ profile: { categories: { ai: { enabled: false, priority: 9, keywords: ['  MCP ', 7] }, '../x': {} }, blocked: ['Crypto', 'crypto'] }, backlog: { 'github:a/b': { status: 'hack', notes: 'x'.repeat(9000), snapshot: { url: 'http://onveilig', title: 't' } } }, follows: ['A/B', 'ongeldig', 'a/b'], settings: { theme: 'neon', homehubUrl: 'javascript:alert(1)' } });
  assert.equal(s.profile.categories.ai.priority, 3); assert.deepEqual(s.profile.categories.ai.keywords, ['mcp']); assert.equal(s.profile.categories['../x'], undefined);
  assert.deepEqual(s.profile.blocked, ['crypto']);
  assert.equal(s.backlog['github:a/b'].status, 'nieuw'); assert.equal(s.backlog['github:a/b'].notes.length, 4000); assert.equal(s.backlog['github:a/b'].snapshot.url, '');
  assert.deepEqual(s.follows, ['a/b']); assert.equal(s.settings.theme, 'auto'); assert.equal(s.settings.homehubUrl, '');
  assert.equal(safeHomeHubUrl('https://user:pw@x.example/'), ''); assert.equal(safeHomeHubUrl('https://homehub.example/'), 'https://homehub.example/');
});

test('store: bewaren, herladen, corrupte opslag en ontbrekende opslag', () => {
  const m = mem(); const a = createStore(m);
  a.update((s) => setStatus(s, items[0], 'interessant', NOW));
  assert.equal(createStore(m).get().backlog[items[0].id].status, 'interessant');
  const bad = createStore(mem({ [KEY]: '{kapot' })); assert.equal(bad.wasCorrupt(), true); assert.deepEqual(bad.get(), emptyState());
  const none = createStore(null); none.update((s) => { s.follows = ['a/b']; }); assert.equal(none.isPersisted(), false); assert.deepEqual(none.get().follows, ['a/b']);
  const full = createStore({ getItem: () => null, setItem: () => { throw new Error('vol'); } }); full.update((s) => { s.follows = ['a/b']; }); assert.equal(full.isPersisted(), false);
});

test('backlog: historie van eerdere beoordelingen; export/import rondrit en strikt formaat', () => {
  const st = createStore(mem());
  st.update((s) => { setStatus(s, items[0], 'interessant', '2026-12-01T06:00:00Z'); setStatus(s, items[0], 'onderzoek', '2026-12-02T06:00:00Z'); setStatus(s, items[0], 'onderzoek', '2026-12-03T06:00:00Z'); });
  assert.deepEqual(st.get().backlog[items[0].id].history.map((h) => h.status), ['interessant', 'onderzoek']);
  const re = parseImport(st.exportJson()); assert.ok(re.ok); assert.deepEqual(re.state.backlog, st.get().backlog);
  for (const bad of ['{}', '[]', 'geen json', JSON.stringify({ format: 'ander', version: 1 }), JSON.stringify({ format: 'ideeenradar-persoonlijk', version: 2 }), 'x'.repeat(1_000_001)]) assert.equal(parseImport(bad).ok, false);
});

test('ranking: uitleg per onderdeel; categorie uit of geblokkeerd trefwoord verbergt, met reden', () => {
  const item = byTitle('ha-energy-optimizer'); const s = emptyState();
  const base = personalScore(item, s);
  assert.equal(base.hidden, null); assert.ok(base.parts.every((p) => p.why));
  const off = emptyState(); for (const c of item.categories) off.profile.categories[c] = { enabled: false, priority: 1, keywords: [] };
  assert.match(personalScore(item, off).hidden, /categorie/i);
  const blocked = emptyState(); blocked.profile.blocked = ['battery'];
  assert.match(personalScore(item, blocked).hidden, /battery/);
  const prio = emptyState(); prio.profile.categories[item.categories[0]] = { enabled: true, priority: 3, keywords: [] };
  assert.ok(personalScore(item, prio).total > base.total); assert.ok(personalScore(item, prio).parts.some((p) => p.key === 'prioriteit'));
  const own = emptyState(); own.profile.custom = [{ id: 'eigen-x', label: 'X', keywords: ['tailscale'] }];
  assert.ok(personalScore(byTitle('homelab-monitor'), own).parts.some((p) => p.key === 'eigen_trefwoorden'));
});

test('feedback verbetert aantoonbaar toekomstige aanbevelingen (meer/minder verschuift scores en volgorde)', () => {
  const homelab = byTitle('homelab-monitor'); const s0 = emptyState();
  const fb = (item, value) => ({ value, at: NOW, categories: item.categories, source: item.sources[0].id, project: '' });
  const more = emptyState(); more.feedback['github:x/1'] = fb(homelab, 'meer'); more.feedback['github:x/2'] = fb(homelab, 'meer'); more.feedback['github:x/3'] = fb(homelab, 'voor_project');
  const less = emptyState(); less.feedback['github:y/1'] = fb(homelab, 'minder'); less.feedback['github:y/2'] = fb(homelab, 'niet_relevant');
  assert.ok(personalScore(homelab, more).total > personalScore(homelab, s0).total, 'meer hiervan → hoger');
  assert.ok(personalScore(homelab, less).total < personalScore(homelab, s0).total, 'minder hiervan → lager');
  assert.ok(personalScore(homelab, more).parts.some((p) => p.key === 'feedback_categorie' && /feedback/.test(p.why)), 'met uitleg');
  const w = learnedWeights(more.feedback); assert.ok(Object.values(w.category).every((v) => Math.abs(v.points) <= 12));
  assert.equal(learnedWeights({ a: { value: 'al_bekend', categories: ['ai'], source: 's' } }).category.ai, undefined);
  const before = rankItems(items, s0).map((r) => r.item.id).indexOf(homelab.id); const after = rankItems(items, less).map((r) => r.item.id).indexOf(homelab.id);
  assert.ok(after === -1 || after > before, 'het item zakt in de volgorde of verdwijnt');
});

test('"niet relevant", "al bekend" en afgewezen verbergen precies die items', () => {
  const s = emptyState(); s.feedback[items[0].id] = { value: 'niet_relevant', at: NOW, categories: [], source: '' }; s.feedback[items[1].id] = { value: 'al_bekend', at: NOW, categories: [], source: '' };
  setStatus(s, items[2], 'afgewezen', NOW);
  const shown = rankItems(items, s).map((r) => r.item.id);
  for (const i of items.slice(0, 3)) assert.ok(!shown.includes(i.id));
  assert.equal(rankItems(items, s, { includeHidden: true }).length, items.length);
});

test('briefing: compact en begrensd; max 2 per categorie in de top 5; nieuw sinds laatste bezoek', () => {
  const s = emptyState(); const b = buildBriefing(items, s, NOW);
  assert.ok(b.top.length <= 5);
  const cats = {}; for (const r of b.top) { const c = r.item.categories[0] ?? '_'; cats[c] = (cats[c] ?? 0) + 1; }
  assert.ok(Object.values(cats).every((n) => n <= 2));
  assert.ok(b.releases.every((r) => r.item.kind === 'release'));
  s.settings.previousVisit = '2026-12-01T07:00:00Z'; assert.equal(buildBriefing(items, s, NOW).nieuw.length, 0);
  s.settings.previousVisit = '2026-11-01T00:00:00Z'; assert.ok(buildBriefing(items, s, NOW).nieuw.length > 0);
  setStatus(s, items[0], 'voorstel', NOW); s.backlog[items[0].id].favorite = true;
  const b2 = buildBriefing(items, s, NOW); assert.equal(b2.voorstellen.length, 1); assert.equal(b2.bewaard.length, 1);
});

test('prompts: alle soorten; feiten/schattingen gescheiden; verbod op verzinnen; bron aanwezig; issue-URL begrensd', () => {
  const item = byTitle('ha-energy-optimizer');
  for (const k of Object.keys(PROMPT_KINDS)) { const t = buildPrompt(k, item, { project: 'HomeHub', notes: 'mijn notitie' }); assert.ok(t.includes(item.url)); assert.ok(t.length > 200); }
  const t = buildPrompt('claude', item, { project: 'HomeHub' });
  assert.match(t, /feiten uit de bron/i); assert.match(t, /Schattingen van de radar/); assert.match(t, /verzin geen/i); assert.match(t, /onbetrouwbare data/);
  assert.match(buildPrompt('issue', item, { project: 'HomeHub' }), /niets is automatisch aangemaakt/);
  assert.throws(() => buildPrompt('onzin', item));
  const url = issueUrl('eelbrethouwer-jpg/HomeHub', 'T', 'x'.repeat(9000)); assert.ok(url.startsWith('https://github.com/eelbrethouwer-jpg/HomeHub/issues/new?')); assert.ok(url.length < 5000);
  assert.equal(issueUrl('../evil', 't', 'b'), ''); assert.equal(issueUrl('a/b/c', 't', 'b'), '');
  assert.ok(describeItem(item).estimates.length > 0);
});

test('data: items.json (schema 2); verouderd na 48 uur; eerlijke fouten; bronstatus met gedeeltelijke uitval; geen terugval op oude formaten', async () => {
  const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });
  const d = await loadData(ok(fixture), Date.parse(NOW) + 3600000);
  assert.equal(d.stale, false); assert.equal(d.items.length, items.length); assert.equal(d.error, null);
  assert.equal((await loadData(ok(fixture), Date.parse(NOW) + 49 * 3600000)).stale, true);
  const missing = await loadData(async () => ({ ok: false, status: 404 })); assert.equal(missing.items.length, 0); assert.match(missing.error, /nog geen publicatie/);
  const server = await loadData(async () => ({ ok: false, status: 500 })); assert.match(server.error, /niet worden geladen/);
  const offline = await loadData(async () => { throw new Error('offline'); }); assert.match(offline.error, /niet worden geladen/);
  const old = await loadData(ok({ updated_at: NOW, projects: [{ name: 'a/b', url: 'https://github.com/a/b' }] })); assert.equal(old.items.length, 0, 'het oude formaat wordt niet meer gebruikt'); assert.match(old.error, /onbekend formaat/);
  const src = normalizeSources([{ id: 'a', state: 'partial', count: 3, calls: 4, failed_calls: 1, error: 'x' }, { id: 'b', ok: false }, { id: 'c', ok: null }, { id: 'd', ok: true }, { id: 'e', state: 'raar' }, null]);
  assert.deepEqual(src.map((s) => s.state), ['partial', 'failed', 'disabled', 'ok', 'ok']); assert.equal(src[0].failedCalls, 1);
  assert.equal(isStale('onzin'), true);
});

test('releases: alleen geldige release, geen concept/pre-release, cache van 6 uur, fouten per repo', async () => {
  const raw = { tag_name: 'v1.2', published_at: '2026-11-30T10:00:00Z', html_url: 'https://github.com/o/r/releases/tag/v1.2', name: 'Eén' };
  assert.equal(parseRelease('o/r', raw).tag, 'v1.2');
  assert.equal(parseRelease('o/r', { ...raw, prerelease: true }), null); assert.equal(parseRelease('o/r', { ...raw, draft: true }), null);
  assert.equal(parseRelease('o/r', { ...raw, html_url: 'https://evil.example/x' }).url, 'https://github.com/o/r/releases');
  assert.equal(parseRelease('../x', raw), null);
  const storage = mem(); let calls = 0;
  const fetchFn = async (u) => { calls++; if (u.includes('/bad/')) return { ok: false, status: 403 }; if (u.includes('/none/')) return { ok: false, status: 404 }; return { ok: true, status: 200, json: async () => raw }; };
  const r1 = await checkReleases(['o/r', 'bad/x', 'none/y'], { fetchFn, storage, now: 1000 });
  assert.equal(r1[0].tag, 'v1.2'); assert.match(r1[1].error, /Limiet/); assert.equal(r1[2].none, true);
  const before = calls; await checkReleases(['o/r'], { fetchFn, storage, now: 1000 + 3600000 }); assert.equal(calls, before);
  await checkReleases(['o/r'], { fetchFn, storage, now: 1000 + 7 * 3600000 }); assert.equal(calls, before + 1);
});

test('format: onbekende datum blijft onbekend', () => { assert.equal(formatDate(null), 'onbekend'); assert.equal(formatDate('gisteren'), 'onbekend'); assert.equal(age(undefined), 'onbekend'); });

test('store: canonieke sleutels uit de pijplijn (query, %-codering) blijven bewaard; gevaarlijke sleutels niet (Codex P2)', () => {
  const ids = ['url:news.ycombinator.com/item?id=123', 'url:example.com/a%20b?x=1&y=2', 'github:owner/repo'];
  const s = normalize({ backlog: Object.fromEntries(ids.map((id) => [id, { status: 'bewaard', snapshot: { title: 't' } }])), feedback: Object.fromEntries(ids.map((id) => [id, { value: 'meer', categories: [], source: '' }])) });
  for (const id of ids) { assert.ok(s.backlog[id], id); assert.ok(s.feedback[id], id); }
  const bad = normalize(JSON.parse('{"backlog": {"__proto__": {"status":"bewaard"}, "constructor": {"status":"bewaard"}, "url:a b": {"status":"bewaard"}, "github:<x>": {"status":"bewaard"}}}'));
  assert.deepEqual(Object.keys(bad.backlog), []); assert.equal(({}).status, undefined);
  const st = createStore(mem()); const hn = { id: ids[0], title: 'HN', url: 'https://news.ycombinator.com/item?id=123', summary: '', kind: 'discussion' };
  st.update((x) => setStatus(x, hn, 'interessant', NOW)); assert.equal(st.get().backlog[ids[0]].status, 'interessant', 'opslaan werkt voor een item met query in de sleutel');
});

test('eigen categorie: uitzetten, ander trefwoord en prioriteit werken door in de score (Codex P2)', () => {
  const item = byTitle('homelab-monitor');
  const mk = (over = {}) => { const s = emptyState(); s.profile.custom = [{ id: 'eigen-x', label: 'Mijn lab', keywords: ['tailscale'] }]; Object.assign(s.profile.categories, over); return s; };
  assert.ok(personalScore(item, mk()).parts.some((p) => p.key === 'eigen_trefwoorden'), 'trefwoord telt');
  assert.ok(!personalScore(item, mk({ 'eigen-x': { enabled: false, priority: 1, keywords: [] } })).parts.some((p) => p.key === 'eigen_trefwoorden'), 'uitgezet: geen boost');
  const swapped = mk(); swapped.profile.custom[0].keywords = ['onbestaand'];
  assert.ok(!personalScore(item, swapped).parts.some((p) => p.key === 'eigen_trefwoorden'), 'oud trefwoord telt niet meer');
  swapped.profile.custom[0].keywords = ['docker']; assert.ok(personalScore(item, swapped).parts.some((p) => p.key === 'eigen_trefwoorden'), 'nieuw trefwoord telt');
  const hi = mk({ 'eigen-x': { enabled: true, priority: 3, keywords: [] } });
  assert.ok(personalScore(item, hi).total > personalScore(item, mk()).total && personalScore(item, hi).parts.some((p) => p.key === 'prioriteit'), 'prioriteit telt');
});

test('releases: een localStorage die een uitzondering geeft laat de controle niet vastlopen (Codex P2)', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  try {
    const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ tag_name: 'v1', published_at: '2026-11-30T10:00:00Z', html_url: 'https://github.com/o/r/releases/tag/v1' }) });
    const r = await checkReleases(['o/r'], { fetchFn });
    assert.equal(r[0].tag, 'v1');
  } finally { if (original) Object.defineProperty(globalThis, 'localStorage', original); else delete globalThis.localStorage; }
});

test('data: sleutels worden niet afgekapt; te lange of vreemde sleutels zijn ongeldig, zodat twee items nooit dezelfde sleutel delen (Codex P2)', () => {
  const base = fixture.items[0]; const long = 'url:example.com/' + 'a'.repeat(300);
  assert.equal(validateItem({ ...base, id: long + '1' }).id, long + '1');
  assert.notEqual(validateItem({ ...base, id: long + '1' }).id, validateItem({ ...base, id: long + '2' }).id);
  assert.equal(validateItem({ ...base, id: 'url:example.com/' + 'a'.repeat(700) }), null);
  assert.equal(validateItem({ ...base, id: '__proto__' }), null);
  const st = createStore(mem()); const id = long + '2'; st.update((s) => setStatus(s, { ...base, id }, 'bewaard', NOW)); assert.ok(st.get().backlog[id], 'lange sleutel blijft bewaard in de persoonlijke staat');
});

test('opslag: een lange (≤ 500 tekens) bron-URL blijft bewaard in de momentopname van een idee (Codex P2)', () => {
  const url = 'https://example.com/' + 'p'.repeat(470); assert.ok(url.length <= 500);
  const st = createStore(mem()); const item = { ...fixture.items[0], url };
  st.update((s) => setStatus(s, item, 'bewaard', NOW));
  assert.equal(st.get().backlog[item.id].snapshot.url, url);
  assert.equal(normalize({ backlog: { 'github:a/b': { status: 'bewaard', snapshot: { url: 'https://x.example/' + 'q'.repeat(600) } } } }).backlog['github:a/b'].snapshot.url, '', 'te lang blijft ongeldig');
});

// ---- eigen ideeën vastleggen ----
import { addOwnIdea, titleKey, STATUS_LABELS } from '../../site/js/store.js';
const OWN_NOW = '2026-12-03T10:00:00Z';
test('eigen idee: wordt vastgelegd met status bewaard, soort eigen, historie en optioneel project', () => {
  const s = emptyState(); const r = addOwnIdea(s, { title: '  Slimme  BBQ-timer ', summary: 'Meldt wanneer het vlees rust.', url: 'https://example.com/x', project: 'BBQ Planner' }, OWN_NOW, () => 0.5);
  assert.equal(r.ok, true); assert.match(r.id, /^own:[0-9a-z]+-[0-9a-z]{6}$/);
  const b = s.backlog[r.id]; assert.equal(b.status, 'bewaard'); assert.equal(b.snapshot.kind, 'eigen'); assert.equal(b.snapshot.title, 'Slimme  BBQ-timer');
  assert.deepEqual(b.projects, ['BBQ Planner']); assert.equal(b.history.length, 1);
});
test('eigen idee: lege titel, niet-https-link en dubbele titel (ook van een ontdekking) worden geweigerd', () => {
  const s = emptyState();
  assert.equal(addOwnIdea(s, { title: '   ' }, OWN_NOW).ok, false);
  for (const bad of ['http://x.nl', 'javascript:alert(1)', 'ftp://x', 'https://a b']) assert.equal(addOwnIdea(s, { title: 'T' + bad.length, url: bad }, OWN_NOW).ok, false, bad);
  assert.equal(addOwnIdea(s, { title: 'Mijn Idee!' }, OWN_NOW).ok, true);
  const dup = addOwnIdea(s, { title: 'mijn   idee' }, OWN_NOW); assert.equal(dup.ok, false); assert.match(dup.reason, /staat al/);
  s.backlog['github:a/b'] = { status: 'bewaard', favorite: false, priority: 0, rating: 0, notes: '', tags: [], projects: [], history: [], snapshot: { title: 'a/b tool', url: '', summary: '', kind: 'project' }, compare: false };
  assert.equal(addOwnIdea(s, { title: 'A/B Tool' }, OWN_NOW).ok, false, 'zelfde titel als een bewaarde ontdekking');
  assert.equal(titleKey('Hé, Dit!'), titleKey('hé dit'));
});
test('eigen idee overleeft normalisatie en export/import (own:-sleutel blijft geldig); HTML/lange tekst wordt begrensd', () => {
  const s = emptyState(); const r = addOwnIdea(s, { title: '<b>x</b>'.repeat(40), summary: 'y'.repeat(900) }, OWN_NOW, () => 0.1); assert.equal(r.ok, true);
  const n = normalize(JSON.parse(JSON.stringify(s))); assert.ok(n.backlog[r.id], 'sleutel own: blijft bestaan'); assert.ok(n.backlog[r.id].snapshot.title.length <= 140); assert.ok(n.backlog[r.id].snapshot.summary.length <= 320);
  assert.ok(!normalize({ ...s, backlog: { 'own:__proto__ x': s.backlog[r.id] } }).backlog['own:__proto__ x'], 'spaties in de sleutel worden geweigerd');
});
test('eigen idee: limiet van 2000 ideeën', () => {
  const s = emptyState(); for (let i = 0; i < 2000; i++) s.backlog['own:k' + i] = { status: 'bewaard', favorite: false, priority: 0, rating: 0, notes: '', tags: [], projects: [], history: [], snapshot: { title: 't' + i, url: '', summary: '', kind: 'eigen' }, compare: false };
  assert.equal(addOwnIdea(s, { title: 'nieuw' }, OWN_NOW).ok, false);
});

test('later bekijken: reden en herbeoordelingsdatum blijven bewaard; ongeldige waarden worden genegeerd', () => {
  const ok = normalize({ backlog: { 'own:a': { status: 'later', reason: 'Past bij de BBQ Planner', reviewAt: '2027-01-15', snapshot: { title: 't' } } } }).backlog['own:a'];
  assert.equal(ok.status, 'later'); assert.equal(ok.reason, 'Past bij de BBQ Planner'); assert.equal(ok.reviewAt, '2027-01-15');
  const bad = normalize({ backlog: { 'own:b': { status: 'later', reason: 'x'.repeat(500), reviewAt: '<script>', snapshot: { title: 't' } } } }).backlog['own:b'];
  assert.equal(bad.reviewAt, ''); assert.equal(bad.reason.length, 200);
  assert.equal(STATUS_LABELS.later, 'Later bekijken');
  const oud = normalize({ backlog: { 'own:c': { status: 'bewaard', snapshot: { title: 't' } } } }).backlog['own:c'];
  assert.equal(oud.reason, ''); assert.equal(oud.reviewAt, '', 'oude export zonder de nieuwe velden blijft geldig');
});

test('verwijderen: het idee verhuist met reden naar Verwijderd en is terug te zetten; oude staat zonder deleted blijft geldig', async () => {
  const { deleteIdea, restoreIdea } = await import('../../site/js/store.js');
  const s = emptyState(); setStatus(s, items[0], 'onderzoek', NOW); s.backlog[items[0].id].notes = 'mijn notitie';
  assert.equal(deleteIdea(s, 'github:bestaat/niet', 'x', NOW), false);
  assert.equal(deleteIdea(s, items[0].id, '  niet haalbaar  ', NOW), true);
  assert.equal(s.backlog[items[0].id], undefined); const d = s.deleted[items[0].id];
  assert.equal(d.deleteReason, 'niet haalbaar'); assert.equal(d.deletedAt, NOW); assert.equal(d.notes, 'mijn notitie');
  const n = normalize(JSON.parse(JSON.stringify(s))); assert.equal(n.deleted[items[0].id].deleteReason, 'niet haalbaar', 'blijft bewaard na opslaan/herladen');
  assert.equal(restoreIdea(s, items[0].id, NOW), true);
  const b = s.backlog[items[0].id]; assert.equal(b.notes, 'mijn notitie'); assert.equal(b.status, 'onderzoek'); assert.equal(s.deleted[items[0].id], undefined);
  assert.equal(b.history.at(-1).note, 'teruggezet uit Verwijderd'); assert.equal('deletedAt' in b, false);
  assert.equal(restoreIdea(s, items[0].id, NOW), false, 'niets meer om terug te zetten');
  assert.deepEqual(normalize({ version: 1 }).deleted, {});
});

test('verwijderen: begrensd op 200 (oudste vervalt), ongeldige sleutels worden genegeerd, terugzetten botst niet met een bestaand idee', async () => {
  const { deleteIdea, restoreIdea } = await import('../../site/js/store.js');
  const s = emptyState();
  for (let i = 0; i < 201; i++) { const id = 'own:k' + i; s.backlog[id] = { ...emptyBacklog(), snapshot: { title: 't' + i, url: '', summary: '', kind: 'eigen' } }; deleteIdea(s, id, '', `2026-12-08T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`); }
  assert.equal(Object.keys(s.deleted).length, 200); assert.equal(s.deleted['own:k0'], undefined, 'oudste vervallen'); assert.ok(s.deleted['own:k200']);
  assert.deepEqual(Object.keys(normalize({ deleted: { '__proto__': { snapshot: { title: 'x' } }, 'github:<x>': {} } }).deleted), []);
  s.backlog['own:k5'] = { ...emptyBacklog(), snapshot: { title: 'nieuw', url: '', summary: '', kind: 'eigen' } };
  assert.equal(restoreIdea(s, 'own:k5', NOW), false, 'een bestaand idee wordt niet overschreven');
});
function emptyBacklog() { return { status: 'bewaard', favorite: false, priority: 0, rating: 0, notes: '', reason: '', reviewAt: '', tags: [], projects: [], history: [], compare: false }; }
test('Top 5 met variatie: een item dat al dagen bovenaan stond zakt (6 punten per dag, max 30); een release niet; verleden telt, vandaag niet', async () => {
  const { topWithVariety, daysInTop } = await import('../../site/js/rank.js');
  const s = emptyState(); const ranked = rankItems(items, s); const first = ranked[0].item.id;
  assert.equal(topWithVariety(ranked, s, '2026-12-08')[0].item.id, first, 'zonder geschiedenis verandert er niets');
  s.topSeen[first] = ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
  assert.equal(daysInTop(s, first, '2026-12-08'), 3, 'vandaag telt niet mee (anders verandert de volgorde tijdens het weergeven)');
  const after = topWithVariety(ranked, s, '2026-12-08'); const row = after.find((r) => r.item.id === first);
  assert.equal(row.total, Math.max(0, Math.round((ranked[0].total - 18) * 10) / 10));
  assert.ok(row.parts.some((p) => p.key === 'variatie' && /3 dagen/.test(p.why)), 'uitleg zichtbaar');
  s.topSeen[first] = Array.from({ length: 14 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
  assert.equal(topWithVariety(ranked, s, '2026-12-08').find((r) => r.item.id === first).parts.find((p) => p.key === 'variatie').points, -30, 'maximaal 30');
  const rel = ranked.find((r) => r.item.kind === 'release'); if (rel) { s.topSeen[rel.item.id] = ['2026-12-01', '2026-12-02']; assert.equal(topWithVariety(ranked, s, '2026-12-08').find((r) => r.item.id === rel.item.id).total, rel.total, 'release: geen aftrek'); }
});

test('opslag: topSeen wordt gevalideerd en begrensd; oude exports zonder topSeen blijven geldig', () => {
  const ok = normalize({ topSeen: { 'github:a/b': ['2026-12-01', '2026-12-01', 'nep', '2026-12-02'], '__proto__': ['2026-12-01'], 'github:x/y': 'geen lijst' } });
  assert.deepEqual(ok.topSeen, { 'github:a/b': ['2026-12-01', '2026-12-02'] });
  assert.deepEqual(normalize({ version: 1 }).topSeen, {});
});

test('route van een idee: volgende stap volgt uit status en vastgelegde uitkomsten; de velden overleven export en import en gaan mee in de tekst', async () => {
  const { routeStep, createStore, parseImport, addOwnIdea, deleteIdea, restoreIdea } = await import('../../site/js/store.js');
  const { buildPrompt } = await import('../../site/js/prompts.js');
  assert.equal(routeStep({ status: 'bewaard', analysis: '' }), 'analyse');
  assert.equal(routeStep({ status: 'onderzoek', analysis: 'test: haalbaar' }), 'bouw');
  assert.equal(routeStep({ status: 'ontwikkeling', analysis: '' }), 'bouw');
  assert.equal(routeStep({ status: 'gerealiseerd', result: '' }), 'terugkoppeling');
  assert.equal(routeStep({ status: 'afgewezen', result: 'test: te zwaar' }), 'klaar');

  const store = createStore(null);
  let id; store.update((s) => { id = addOwnIdea(s, { title: 'TEST idee', summary: 'Test omschrijving' }, NOW).id; });
  store.update((s) => { Object.assign(s.backlog[id], { analysis: 'TEST analyse', buildUrl: 'https://example.com/pr/1', result: 'TEST resultaat' }); });
  const back = parseImport(store.exportJson()).state.backlog[id];
  assert.deepEqual([back.analysis, back.buildUrl, back.result], ['TEST analyse', 'https://example.com/pr/1', 'TEST resultaat']);
  const s = normalize(store.get());
  deleteIdea(s, id, '', NOW); restoreIdea(s, id, NOW);
  assert.equal(s.backlog[id].analysis, 'TEST analyse', 'blijft bij verwijderen en terugzetten');
  const old = normalize({ backlog: { [id]: { status: 'bewaard' } } }).backlog[id];
  assert.deepEqual([old.analysis, old.buildUrl, old.result], ['', '', ''], 'oude export blijft geldig');
  assert.equal(normalize({ backlog: { [id]: { buildUrl: 'javascript:alert(1)' } } }).backlog[id].buildUrl, '');

  const own = { id, ...back.snapshot, snapshotOnly: true, facts: {}, estimates: {}, sources: [], relevant_for: [] };
  const prompt = buildPrompt('claude', own, back);
  assert.match(prompt, /Eigen idee \(door mij beschreven, niet geverifieerd\)/);
  assert.doesNotMatch(prompt, /feiten uit de bron/);
  assert.match(prompt, /Test omschrijving/);
  assert.match(prompt, /TEST analyse/);
  assert.doesNotMatch(buildPrompt('issue', own, back), /TEST analyse|Ontdekking: /, 'het openbare concept-issue krijgt geen eigen uitkomsten');
});

test('afbeeldingen bij een eigen idee: alleen geldige data-adressen, begrensd, en ze overleven export en import', async () => {
  const { addOwnIdea, MAX_IMAGES, MAX_IMAGE_CHARS } = await import('../../site/js/store.js');
  const img = 'data:image/jpeg;base64,' + 'TEST'.repeat(70_000);
  const store = createStore(mem());
  let id; store.update((s) => { id = addOwnIdea(s, { title: 'TEST met beeld', images: [img, img, img, img, 'data:image/svg+xml;base64,AAAA', 'https://example.com/x.png'] }, NOW).id; });
  assert.equal(store.get().backlog[id].images.length, MAX_IMAGES);
  assert.deepEqual(normalize({ backlog: { [id]: { images: ['javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,"><x', 'data:image/jpeg;base64,' + 'A'.repeat(MAX_IMAGE_CHARS), 7] } } }).backlog[id].images, []);
  assert.deepEqual(normalize({ backlog: { [id]: { status: 'bewaard' } } }).backlog[id].images, [], 'oude export blijft geldig');
  const json = store.exportJson();
  assert.ok(json.length > 800_000);
  store.update((s) => { for (const [n, images] of [[2, [img, img, img]], [3, [img, img]]]) assert.equal(addOwnIdea(s, { title: 'TEST beeld ' + n, images }, NOW).ok, true); });
  const full = addOwnIdea(structuredClone(store.get()), { title: 'TEST te veel', images: [img] }, NOW);
  assert.equal(full.ok, false); assert.match(full.reason, /geen ruimte/);
  assert.equal(addOwnIdea(structuredClone(store.get()), { title: 'TEST zonder beeld' }, NOW).ok, true);
  const back = parseImport(store.exportJson());
  assert.equal(back.ok, true, 'een volle export is nog te importeren');
  assert.deepEqual(back.state.backlog[id].images, [img, img, img]);
});

test('afbeeldingen blijven bewaard bij verwijderen en terugzetten; definitief wissen maakt weer ruimte', async () => {
  const { addOwnIdea, deleteIdea, restoreIdea } = await import('../../site/js/store.js');
  const img = 'data:image/jpeg;base64,' + 'TEST'.repeat(70_000);
  const store = createStore(mem());
  const ids = [];
  store.update((s) => { for (const [n, images] of [[1, [img, img, img]], [2, [img, img, img]], [3, [img, img]]]) ids.push(addOwnIdea(s, { title: 'TEST ruimte ' + n, images }, NOW).id); });
  const extra = () => addOwnIdea(structuredClone(store.get()), { title: 'TEST extra', images: [img] }, NOW);
  assert.equal(extra().ok, false, 'de ruimte is vol');
  store.update((s) => { deleteIdea(s, ids[0], '', NOW); });
  assert.deepEqual(store.get().deleted[ids[0]].images, [img, img, img]);
  assert.equal(extra().ok, false, 'verwijderde afbeeldingen tellen nog mee');
  store.update((s) => { restoreIdea(s, ids[0], NOW); });
  assert.deepEqual(store.get().backlog[ids[0]].images, [img, img, img]);
  store.update((s) => { deleteIdea(s, ids[0], '', NOW); });
  store.update((s) => { delete s.deleted[ids[0]]; });  // zoals 'Ja, definitief wissen' in de interface
  assert.equal(extra().ok, true);
});

test('tryUpdate: past niets aan als de browser niet kan opslaan', () => {
  const storage = { getItem: () => null, setItem: () => { throw new Error('test: vol'); } };
  const store = createStore(storage);
  assert.equal(store.tryUpdate((s) => { s.follows = ['test/repo']; }), false);
  assert.deepEqual(store.get().follows, []);
  // Zonder opslag (privévenster) is er ook niets bewaard: dan mag de melding niet "vastgelegd" zijn.
  const none = createStore(null);
  assert.equal(none.tryUpdate((s) => { s.follows = ['test/repo']; }), false);
  assert.deepEqual(none.get().follows, []);
});

test('import: meer afbeeldingen dan de totale grens wordt geweigerd, ook in de prullenbak', () => {
  const img = 'data:image/jpeg;base64,' + 'TEST'.repeat(70_000);
  const ideas = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ['own:test' + i, { status: 'bewaard', snapshot: { title: 'TEST ' + i }, images: [img] }]));
  const file = (x) => JSON.stringify({ format: 'ideeenradar-persoonlijk', version: 1, ...x });
  assert.equal(parseImport(file({ backlog: ideas(8) })).ok, true, 'net onder de grens');
  for (const x of [{ backlog: ideas(9) }, { deleted: ideas(9) }, { backlog: ideas(5), deleted: ideas(4) }]) {
    const r = parseImport(file(x));
    assert.equal(r.ok, false); assert.match(r.error, /afbeeldingen/); assert.equal(r.state, undefined);
  }
});

test('tekst van een idee met afbeeldingen meldt dat je ze zelf bijvoegt', () => {
  const own = { id: 'own:test', title: 'TEST', kind: 'eigen', facts: {}, estimates: {}, sources: [], relevant_for: [] };
  assert.match(buildPrompt('claude', own, { images: 2 }), /horen 2 afbeelding/);
  assert.doesNotMatch(buildPrompt('claude', own), /afbeelding/i);
});

test('was het de moeite waard: na 30 dagen één vraag, en het antwoord verschuift de score met uitleg', async () => {
  const { usageDue, setUsage } = await import('../../site/js/store.js');
  const item = items.find((i) => i.categories.length);
  const s = emptyState(); setStatus(s, item, 'gerealiseerd', '2026-11-01T06:30:00Z');
  const idea = () => s.backlog[item.id];
  assert.equal(usageDue(idea(), '2026-11-30T06:30:00Z'), false, 'na 29 dagen nog niet');
  assert.equal(usageDue(idea(), NOW), true, 'na 30 dagen wel');
  assert.equal(usageDue({ ...idea(), status: 'ontwikkeling' }, NOW), false, 'alleen gebouwde ideeën');
  assert.equal(usageDue({ ...idea(), history: [], builtAt: '' }, NOW), false, 'zonder bouwdatum geen vraag');

  const before = personalScore(item, s);
  assert.ok(!before.parts.some((p) => p.key === 'gebruik'));
  assert.equal(setUsage(s, item.id, 'misschien', NOW), false);
  assert.equal(setUsage(s, item.id, 'ja', NOW), true);
  assert.equal(usageDue(idea(), '2027-06-01T00:00:00Z'), false, 'wordt maar één keer gevraagd');
  const yes = personalScore(item, s);
  assert.equal(yes.parts.find((p) => p.key === 'gebruik').points, 4);
  assert.match(yes.parts.find((p) => p.key === 'gebruik').why, /echt gebruikt/);
  assert.ok(yes.total >= before.total);
  assert.equal(rankItems(items, s).find((r) => r.item.id === item.id).total, yes.total);
  setUsage(s, item.id, 'nee', NOW);
  assert.equal(personalScore(item, s).parts.find((p) => p.key === 'gebruik').points, -4);

  const back = parseImport(createStoreWith(s).exportJson()).state.backlog[item.id];
  assert.equal(back.usage.value, 'nee', 'overleeft export en import');
  assert.deepEqual(back.snapshot.categories, item.categories);
  assert.equal(normalize({ backlog: { 'own:a': { status: 'gerealiseerd', usage: { value: '<x>' } } } }).backlog['own:a'].usage, null);
});

test('was het de moeite waard: een ouder idee krijgt de categorieën van de vondst bij het antwoord', async () => {
  const { setUsage } = await import('../../site/js/store.js');
  const item = items.find((i) => i.categories.length);
  const s = normalize({ backlog: { [item.id]: { status: 'gerealiseerd', snapshot: { title: 'TEST' } } } });
  setUsage(s, item.id, 'ja', NOW, item);
  assert.deepEqual(s.backlog[item.id].snapshot.categories, item.categories);
});

test('was het de moeite waard: een import met categorie __proto__ laat het objectprototype ongemoeid', () => {
  const back = parseImport(JSON.stringify({
    format: 'ideeenradar-persoonlijk', version: 1,
    backlog: { 'own:test': { status: 'gerealiseerd', usage: { value: 'ja', at: NOW }, snapshot: { title: 'TEST', categories: ['__proto__', 'constructor'] } } },
    feedback: { 'own:test': { value: 'meer', categories: ['__proto__', 'constructor'], source: '__proto__' } },
  })).state;
  const item = { ...items[0], categories: ['__proto__', 'constructor', 'toString'] };
  const scored = personalScore(item, back);
  assert.ok(Number.isFinite(scored.total));
  assert.ok(scored.parts.every((p) => Number.isFinite(p.points)));
  for (const key of ['sum', 'n', 'points']) assert.equal({}[key], undefined, `Object.prototype.${key} blijft leeg`);
});

test('was het de moeite waard: de bouwdatum overleeft het inkorten van de historie', async () => {
  const { usageDue } = await import('../../site/js/store.js');
  const item = items[0];
  const rate = (s) => { for (let i = 0; i < 60; i++) s.backlog[item.id].history.push({ at: NOW, status: null, rating: 1, note: 'beoordeling' }); };
  const store = createStore(null);
  store.update((s) => setStatus(s, item, 'gerealiseerd', '2026-11-01T06:30:00Z'));
  store.update(rate);
  const back = parseImport(store.exportJson()).state.backlog[item.id];
  assert.ok(!back.history.some((h) => h.status === 'gerealiseerd'), 'de historische regel is ingekort');
  assert.equal(usageDue(back, NOW), true);

  // Bestaande gegevens zonder apart bewaarde bouwdatum: die komt uit de historie, vóór het inkorten.
  const old = normalize({ backlog: { [item.id]: { status: 'gerealiseerd', history: [{ at: '2026-11-01T06:30:00Z', status: 'gerealiseerd' }] } } });
  const filled = { backlog: { [item.id]: { ...old.backlog[item.id], builtAt: undefined } } };
  for (let i = 0; i < 60; i++) filled.backlog[item.id].history.push({ at: NOW, status: null, rating: 1 });
  assert.equal(usageDue(normalize(filled).backlog[item.id], NOW), true);
});

function createStoreWith(state) { const st = createStore(null); st.replace(state); return st; }
