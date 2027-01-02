import { h, link } from './dom.js';
import { createStore, parseImport, setStatus, STATUSES, STATUS_LABELS, FEEDBACK, FEEDBACK_LABELS, safeHomeHubUrl, addOwnIdea, deleteIdea, restoreIdea, routeStep, setUsage, usageDue, USAGE, USAGE_LABELS, MAX_IMAGES } from './store.js';
import { loadData } from './data.js';
import { rankItems, personalScore, buildBriefing, learnedWeights, usageWeights, itemText, hasWord } from './rank.js';
import { buildPrompt, PROMPT_KINDS, issueUrl, describeItem } from './prompts.js';
import { formatDate, formatDateTime, age, KIND_LABELS, num } from './format.js';
import { checkReleases, clearReleases } from './releases.js';
import { checkAdvisories, clearAdvisories, split, nextCheck } from './advisories.js';
import { assess, ASSESS_NOTE } from './assess.js';
import { shrinkImage } from './images.js';

const store = createStore();
const ROUTES = [['vandaag', 'Vandaag'], ['ontdekken', 'Ontdekken'], ['ideeen', 'Mijn ideeën'], ['projecten', 'Projecten'], ['volgen', 'Volgen'], ['instellingen', 'Instellingen']];
const emptyDraft = () => ({ title: '', summary: '', url: '', project: '' });
const ui = { query: '', category: 'alle', kind: 'alle', onlyNew: false, sort: 'relevantie', shown: 30, status: 'alle', compare: [], open: new Set(), releases: null, releaseBusy: false, advisories: null, advisoryKey: '', advisoryBusy: false, advisoryDue: 0, checkRun: 0, wipeRun: 0, versionDrafts: {}, versionErrors: {}, rendering: false, repoDraft: '', notice: '', confirmDelete: null, draft: emptyDraft(), draftImages: [], imageQueue: [], imageBusy: false, imageRun: 0 };
let data = { items: [], categories: [], projects: [], sources: [], generatedAt: null, stale: true, state: null, error: null };
const $ = (id) => document.getElementById(id);
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const route = () => { const r = (location.hash || '#/vandaag').replace('#/', ''); return ROUTES.some(([id]) => id === r) ? r : 'vandaag'; };

function categoryLabel(id) { return data.categories.find((c) => c.id === id)?.label ?? store.get().profile.custom.find((c) => c.id === id)?.label ?? id; }
function projectLabel(id) { return data.projects.find((p) => p.id === id)?.label ?? id; }
const byId = (id) => data.items.find((i) => i.id === id);

// ---------- thema ----------
function applyTheme() {
  const t = store.get().settings.theme;
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
}

// ---------- kaart ----------
function scoreBar(r) {
  const open = ui.open.has('score:' + r.item.id);
  const bar = h('button', { class: 'score', attrs: { type: 'button', 'aria-expanded': open, 'aria-label': `Relevantie ${r.total} van 100. Toon waarom.` }, on: { click: () => { toggle('score:' + r.item.id); } } },
    h('span', { class: 'score-track' }, (() => { const s = h('span', { class: 'score-fill' }); s.style.setProperty('--w', `${r.total}%`); return s; })()), h('span', { class: 'score-num', text: String(Math.round(r.total)) }));
  const why = open ? h('ul', { class: 'why', attrs: { 'aria-label': 'Waarom zie ik dit?' } }, ...r.parts.map((p) => h('li', {}, h('strong', { class: p.points < 0 ? 'neg' : 'pos', text: `${p.points > 0 ? '+' : ''}${p.points}` }), ` ${p.why}`))) : null;
  return h('div', { class: 'score-wrap' }, bar, why);
}

function analysis(item) {
  const d = describeItem(item);
  return h('details', { class: 'analysis', attrs: { open: ui.open.has('an:' + item.id) }, on: { toggle: (e) => { e.target.open ? ui.open.add('an:' + item.id) : ui.open.delete('an:' + item.id); } } },
    h('summary', { text: 'Analyse en bronnen' }),
    h('div', { class: 'cols' },
      h('div', {}, h('h4', { text: 'Geverifieerde feiten (uit de bron)' }), h('ul', { class: 'plain' }, ...d.facts.map((f) => h('li', { text: f.replace(/^- /, '') })))),
      h('div', {}, h('h4', { text: 'Schattingen van de radar' }), d.estimates.length ? h('ul', { class: 'plain' }, ...d.estimates.map((f) => h('li', { text: f.replace(/^- /, '') }))) : h('p', { class: 'hint', text: 'Geen schattingen mogelijk.' }),
        h('p', { class: 'hint', text: 'Schattingen zijn regelgebaseerd en niet gecontroleerd; er is geen AI gebruikt.' }))),
    h('div', { class: 'assess' }, h('h4', { text: 'Praktische beoordeling (schatting)' }),
      h('ul', { class: 'plain' }, ...assess(item).map((a) => h('li', { class: 'assess-' + a.level }, h('strong', { text: a.label + ': ' }), a.value, h('span', { class: 'hint', text: ' (' + a.basis.join('; ') + ')' })))),
      h('p', { class: 'hint', text: ASSESS_NOTE })),
    item.relevant_for.length ? h('div', {}, h('h4', { text: 'Mogelijk relevant voor je projecten (schatting)' }), h('ul', { class: 'plain' }, ...item.relevant_for.map((r) => h('li', { text: `${projectLabel(r.id)}: ${r.evidence}` })))) : null,
    h('h4', { text: 'Bronnen' }), h('ul', { class: 'plain' }, ...item.sources.map((s) => h('li', {}, link(s.label, s.url), ` · opgehaald ${formatDate(s.fetched_at)}`))));
}

function actions(item) {
  const st = store.get(); const bl = st.backlog[item.id]; const fb = st.feedback[item.id];
  const feedbackBtns = FEEDBACK.map((f) => h('button', { class: 'chip' + (fb?.value === f ? ' on' : ''), text: FEEDBACK_LABELS[f], attrs: { type: 'button', 'aria-pressed': fb?.value === f }, on: { click: () => giveFeedback(item, f) } }));
  const statusSel = h('select', { attrs: { 'aria-label': 'Status in je backlog' }, on: { change: (e) => { store.update((s) => setStatus(s, item, e.target.value, nowIso())); } } },
    h('option', { text: 'Niet bewaard', attrs: { value: '', selected: !bl } }), ...STATUSES.map((s) => h('option', { text: STATUS_LABELS[s], attrs: { value: s, selected: bl?.status === s } })));
  statusSel.addEventListener('change', (e) => { if (!e.target.value) store.update((s) => { delete s.backlog[item.id]; }); });
  const fav = h('button', { class: 'chip' + (bl?.favorite ? ' on' : ''), text: bl?.favorite ? '★ Favoriet' : '☆ Favoriet', attrs: { type: 'button', 'aria-pressed': !!bl?.favorite }, on: { click: () => store.update((s) => { setStatus(s, item, s.backlog[item.id]?.status ?? 'bewaard', nowIso()); s.backlog[item.id].favorite = !s.backlog[item.id].favorite; }) } });
  const cmp = h('button', { class: 'chip' + (ui.compare.includes(item.id) ? ' on' : ''), text: 'Vergelijk', attrs: { type: 'button', 'aria-pressed': ui.compare.includes(item.id) }, on: { click: () => { ui.compare = ui.compare.includes(item.id) ? ui.compare.filter((x) => x !== item.id) : [...ui.compare, item.id].slice(-3); render(); } } });
  return h('details', { class: 'actions', attrs: { open: ui.open.has('ac:' + item.id) }, on: { toggle: (e) => { e.target.open ? ui.open.add('ac:' + item.id) : ui.open.delete('ac:' + item.id); } } },
    h('summary', { text: 'Beoordelen en uitwerken' }),
    h('p', { class: 'hint', text: 'Jouw feedback verandert de volgorde van toekomstige aanbevelingen (alleen op dit apparaat).' }),
    h('div', { class: 'chips' }, ...feedbackBtns),
    h('div', { class: 'row' }, h('label', {}, 'Status ', statusSel), fav, cmp),
    prompts(item));
}

function prompts(item, { defaultKind = 'haalbaarheid', defaultProject = '' } = {}) {
  const projects = data.projects.length ? data.projects : [{ id: 'homehub', label: 'HomeHub' }];
  const sel = h('select', { attrs: { 'aria-label': 'Doelproject' } }, h('option', { text: '(geen specifiek project)', attrs: { value: '' } }), ...projects.map((p) => h('option', { text: p.label, attrs: { value: p.label, selected: p.label === defaultProject } })));
  const kind = h('select', { attrs: { 'aria-label': 'Soort tekst' } }, ...Object.entries(PROMPT_KINDS).map(([k, l]) => h('option', { text: l, attrs: { value: k, selected: k === defaultKind } })));
  const out = h('textarea', { class: 'prompt', attrs: { readonly: true, rows: 8, 'aria-label': 'Gegenereerde tekst' } });
  const make = () => { const b = store.get().backlog[item.id] ?? {}; out.value = buildPrompt(kind.value, item, { project: sel.value, notes: b.notes, analysis: b.analysis, buildUrl: b.buildUrl, result: b.result, images: b.images?.length ?? 0 }); };
  const copyBtn = h('button', { class: 'btn', text: 'Kopieer', attrs: { type: 'button' }, on: { click: async () => { make(); try { await navigator.clipboard.writeText(out.value); ui.notice = 'Gekopieerd naar het klembord.'; } catch { out.select(); ui.notice = 'Selecteer de tekst en kopieer die zelf.'; } announce(ui.notice); } } });
  const issueLink = h('a', { class: 'btn', text: 'Concept-issue openen op GitHub', attrs: { href: '#', target: '_blank', rel: 'noopener noreferrer', hidden: true } });
  const repos = { HomeHub: 'eelbrethouwer-jpg/HomeHub', Energiehuis: 'eelbrethouwer-jpg/energiehuis_card', 'BBQ Planner': 'eelbrethouwer-jpg/bbq_planner_card', 'Douglas Designer': 'eelbrethouwer-jpg/Douglas-designer', 'Family Organizer': 'eelbrethouwer-jpg/Familie-Planner', 'AI Ideeënradar': 'eelbrethouwer-jpg/ai-ideeenradar' };
  const refresh = () => {
    make();
    const repo = repos[sel.value];
    if (kind.value === 'issue' && repo) { issueLink.href = issueUrl(repo, `${item.title} onderzoeken`, out.value); issueLink.hidden = false; } else { issueLink.hidden = true; issueLink.removeAttribute('href'); }  // verborgen = niet zichtbaar én niet aanklikbaar
  };
  sel.addEventListener('change', refresh); kind.addEventListener('change', refresh); refresh();
  return h('div', { class: 'maker' }, h('h4', { text: 'Van idee naar realisatie' }),
    h('p', { class: 'hint', text: 'De tekst wordt hier gemaakt en alleen door jou gekopieerd. Er wordt niets automatisch verstuurd of aangemaakt. Een GitHub-issue is openbaar in een openbare repository: voeg geen persoonlijke of werkgegevens toe.' }),
    h('div', { class: 'row' }, h('label', {}, 'Project ', sel), h('label', {}, 'Tekst ', kind)), out, h('div', { class: 'row' }, copyBtn, issueLink));
}

/** Snelle acties op compacte kaarten (Vandaag, Projecten): bewaren, favoriet en niet relevant, zonder eerst naar Ontdekken te hoeven. */
function quickActions(item) {
  const st = store.get(); const bl = st.backlog[item.id]; const fb = st.feedback[item.id];
  const save = h('button', { class: 'chip' + (bl ? ' on' : ''), text: bl ? '✓ Bewaard' : '+ Bewaar', attrs: { type: 'button', 'aria-pressed': !!bl, 'aria-label': (bl ? 'Bewaard in Mijn ideeën: ' : 'Bewaar in Mijn ideeën: ') + item.title },
    on: { click: () => { if (bl) { store.update((s) => { deleteIdea(s, item.id, 'Bewaren ongedaan gemaakt', nowIso()); }); announce('Verwijderd uit Mijn ideeën; terug te zetten onder Verwijderd'); } else { store.update((s) => setStatus(s, item, 'bewaard', nowIso())); announce('Bewaard in Mijn ideeën'); } } } });
  const fav = h('button', { class: 'chip' + (bl?.favorite ? ' on' : ''), text: bl?.favorite ? '★ Favoriet' : '☆ Favoriet', attrs: { type: 'button', 'aria-pressed': !!bl?.favorite, 'aria-label': 'Favoriet: ' + item.title },
    on: { click: () => store.update((s) => { setStatus(s, item, s.backlog[item.id]?.status ?? 'bewaard', nowIso()); s.backlog[item.id].favorite = !s.backlog[item.id].favorite; }) } });
  const no = h('button', { class: 'chip' + (fb?.value === 'niet_relevant' ? ' on' : ''), text: 'Niet relevant', attrs: { type: 'button', 'aria-pressed': fb?.value === 'niet_relevant', 'aria-label': 'Niet relevant: ' + item.title }, on: { click: () => giveFeedback(item, 'niet_relevant') } });
  return h('div', { class: 'chips quick', attrs: { role: 'group', 'aria-label': 'Snelle acties' } }, save, fav, no);
}

function card(r, { compact = false } = {}) {
  const item = r.item; const bl = store.get().backlog[item.id];
  const dates = [`Gepubliceerd ${formatDate(item.published_at)}`, `laatste activiteit ${formatDate(item.updated_at)}`, `ontdekt ${formatDate(item.discovered_at)}`].join(' · ');
  return h('article', { class: 'card', data: { id: item.id } },
    h('div', { class: 'card-top' }, h('span', { class: 'kind', text: KIND_LABELS[item.kind] }),
      ...item.categories.slice(0, 2).map((c) => h('span', { class: 'cat', text: categoryLabel(c) })),
      ...item.flags.includes('nieuw') ? [h('span', { class: 'flag', text: 'Nieuw' })] : [], ...item.flags.includes('verlaten') ? [h('span', { class: 'flag warn', text: 'Mogelijk verlaten' })] : [],
      bl ? h('span', { class: 'flag ok', text: STATUS_LABELS[bl.status] }) : null),
    h('h3', {}, link(item.title, item.url)),
    h('p', { class: 'summary', text: item.summary }),
    h('p', { class: 'meta', text: dates }), scoreBar(r),
    compact ? quickActions(item) : null, compact ? null : analysis(item), compact ? null : actions(item));
}

// ---------- weergaven ----------
function section(title, rows, note) {
  if (!rows.length) return null;
  return h('section', { class: 'block', attrs: { 'aria-label': title } }, h('h2', { text: title }), note ? h('p', { class: 'hint', text: note }) : null, h('div', { class: 'list' }, ...rows));
}
function savedRow(b) { return h('article', { class: 'card compact' }, h('h3', {}, b.snapshot.url ? link(b.snapshot.title || b.id, b.snapshot.url) : h('span', { text: b.snapshot.title || b.id })), h('p', { class: 'meta', text: `${STATUS_LABELS[b.status]}${b.favorite ? ' · ★' : ''}${b.notes ? ' · notitie aanwezig' : ''}` })); }

// ---------- was het de moeite waard? ----------
const signed = (n) => `${n > 0 ? '+' : ''}${n}`;

function usageQuestion(id, b) {
  const answer = (value) => () => { store.update((s) => { setUsage(s, id, value, nowIso(), byId(id)); }); announce(`Antwoord bewaard: ${USAGE_LABELS[value]}.`); };
  return h('div', { class: 'usage' }, h('p', {}, h('strong', { text: 'Was het de moeite waard? ' }), 'Dit is een maand of langer geleden gebouwd. Gebruik je het echt?'),
    h('div', { class: 'chips', attrs: { role: 'group', 'aria-label': `Gebruik je het echt: ${b.snapshot.title || id}` } }, ...USAGE.map((v) => h('button', { class: 'chip', text: USAGE_LABELS[v], attrs: { type: 'button' }, on: { click: answer(v) } }))));
}

/** Het gegeven antwoord met het effect op de scores; anders de vraag zodra die aan de beurt is. */
function usageBlock(id, b) {
  if (!b.usage) return usageDue(b, nowIso()) ? usageQuestion(id, b) : null;
  const weights = usageWeights(store.get().backlog);
  const effects = b.snapshot.categories.map((c) => `${categoryLabel(c)} ${signed(weights[c].points)}`);
  const effect = effects.length ? `Effect op de score van vondsten per categorie (alle antwoorden samen): ${effects.join(', ')}.` : 'Dit idee heeft geen categorie uit de radar, dus het antwoord verschuift geen scores.';
  return h('div', { class: 'usage' }, h('p', {}, h('strong', { text: 'Was het de moeite waard? ' }), USAGE_LABELS[b.usage.value]), h('p', { class: 'hint', text: effect }),
    h('button', { class: 'linkbtn', text: 'Antwoord wissen', attrs: { type: 'button' }, on: { click: () => store.update((s) => { setUsage(s, id, '', nowIso()); }) } }));
}

function banner() {
  const msgs = [];
  if (data.error) msgs.push(['warn', data.error]);
  if (!data.error && data.stale) msgs.push(['warn', `Gegevens zijn verouderd (laatste momentopname: ${data.generatedAt ? formatDateTime(data.generatedAt) : 'onbekend'}). De dagelijkse verzameling is mogelijk vertraagd of mislukt.`]);
  const failed = data.sources.filter((s) => s.state === 'failed'), partial = data.sources.filter((s) => s.state === 'partial');
  if (failed.length) msgs.push(['warn', `Bronnen die niets leverden: ${failed.map((s) => s.id).join(', ')}. Wat je ziet komt van de overige bronnen.`]);
  if (partial.length) msgs.push(['info', `Bronnen met deels mislukte aanroepen: ${partial.map((s) => `${s.id} (${s.failedCalls} van ${s.calls})`).join(', ')}. Mogelijk ontbreekt een deel van de resultaten.`]);
  if (!store.isPersisted()) msgs.push(['warn', 'Je keuzes kunnen in deze browser niet worden bewaard (privémodus?). Exporteer ze via Instellingen.']);
  if (store.wasCorrupt()) msgs.push(['warn', 'Eerder bewaarde persoonlijke gegevens waren onleesbaar en zijn genegeerd.']);
  return msgs.length ? h('div', { class: 'banners', attrs: { role: 'status' } }, ...msgs.map(([k, t]) => h('p', { class: 'banner ' + k, text: t }))) : null;
}

// ---------- veiligheidsmeldingen ----------
/** Controleert zelf zodra je iets volgt, opnieuw als de resultaten 6 uur oud zijn en na een fout: dit nieuws moet je niet kunnen missen. */
function loadAdvisories() {
  const follows = store.get().follows; const key = follows.join(' ');
  if (key !== ui.advisoryKey) {
    const kept = (o) => Object.fromEntries(Object.entries(o).filter(([repo]) => follows.includes(repo)));
    // Wat je niet meer volgt wordt vergeten; een lopende controle voor de oude lijst telt niet meer.
    Object.assign(ui, { advisoryKey: key, advisories: ui.advisories?.filter((r) => follows.includes(r.repo)) ?? null, advisoryBusy: false, advisoryDue: 0, checkRun: ui.checkRun + 1, versionDrafts: kept(ui.versionDrafts), versionErrors: kept(ui.versionErrors) });
    if (!follows.length) clearAdvisories();
  }
  if (!follows.length || ui.advisoryBusy || Date.now() < ui.advisoryDue) return;
  ui.advisoryBusy = true;
  const run = ui.checkRun; const active = () => run === ui.checkRun; const previous = ui.advisories ?? [];
  checkAdvisories(follows, { previous, active }).catch(() => follows.map((repo) => ({ ...previous.find((r) => r.repo === repo), repo, error: 'Controle mislukt.' }))).then((result) => {
    if (!active()) return;
    Object.assign(ui, { advisories: result, advisoryBusy: false, advisoryDue: nextCheck(result) });
    renderAdvisories();
  });
}

/** Half ingevulde versies en foutmeldingen daarover horen bij de oude gegevens: weg bij wissen en importeren. */
function dropVersions() { ui.versionDrafts = {}; ui.versionErrors = {}; }

/** Bij 'Alles wissen': ook wat is opgehaald verraadt wat je volgde. Lopende controles mogen daarna niets terugzetten. */
function dropChecks() {
  dropVersions();
  Object.assign(ui, { checkRun: ui.checkRun + 1, wipeRun: ui.wipeRun + 1, advisories: null, advisoryKey: '', advisoryBusy: false, advisoryDue: 0, releases: null, releaseBusy: false, repoDraft: '' });
  clearAdvisories(); clearReleases();
}

/** Vernieuwt na een antwoord alleen het blok met meldingen, en alleen waar het staat: de rest van de pagina kan half ingevulde velden hebben. */
const advisorySlot = (options) => h('div', { attrs: { id: 'meldingen' } }, advisorySection(options));
function renderAdvisories() {
  const old = $('meldingen');
  if (!old) return;
  const sig = focusSignature();
  ui.rendering = true;
  try { old.replaceWith(advisorySlot({ compact: route() === 'vandaag' })); } finally { ui.rendering = false; }
  if (document.activeElement === document.body) restoreFocus(sig);  // alleen als het veld met de focus in dit blok stond
}

const VERDICTS = { geraakt: 'Jouw versie valt binnen de getroffen versies.', niet: 'Jouw versie valt buiten het genoemde bereik; controleer dit bij de bron.', onbekend: 'Controleer je versie.' };

function advisoryRow(a) {
  const affected = a.affected.filter((x) => x.range).map((x) => `${x.pkg ? x.pkg + ' ' : ''}${x.range}${x.patched ? ` (opgelost in ${x.patched})` : ''}`).join('; ');
  return h('li', {}, link(a.title, a.url), h('p', { class: 'meta', text: `${a.id}${a.severity ? ` · ernst volgens de bron: ${a.severity}` : ''}${a.published ? ` · ${formatDate(a.published)}` : ''} · Bron: ${a.source}` }),
    h('p', { text: `Getroffen versies: ${affected || 'niet genoemd door de bron'}` }), h('p', { data: { verdict: '' } }, h('strong', { class: a.verdict === 'geraakt' ? 'neg' : '', text: VERDICTS[a.verdict] })));
}

/** Verbergt het oordeel (en een oude foutmelding) zolang de ingevulde versie nog niet bewaard is. */
function showPending(card, pending) {
  for (const el of card.querySelectorAll('[data-verdict]')) el.hidden = pending;
  for (const el of card.querySelectorAll('[data-pending]')) el.hidden = !pending;
}

/** Op Vandaag (compact) staan per onderdeel de drie belangrijkste; onder Volgen alles (oudere uitklapbaar), met een veld voor je eigen versie. */
function advisorySection({ compact = false } = {}) {
  const st = store.get();
  if (!st.follows.length) return null;
  const blocks = st.follows.map((repo) => {
    const res = ui.advisories?.find((x) => x.repo === repo);
    const version = st.versions[repo] ?? '';
    const { shown: main, older } = split(res?.advisories ?? [], version);
    const list = compact ? main.filter((a) => a.verdict !== 'niet') : main;
    if (compact && !list.length && !res?.error) return null;
    // Zolang je typt geldt het oordeel nog voor de bewaarde versie: dan staat er geen oordeel bij de nieuwe invoer.
    const pending = !compact && ui.versionDrafts[repo] !== undefined && ui.versionDrafts[repo].trim() !== version;
    const commit = (e) => {
      if (ui.versionDrafts[repo] === undefined || ui.rendering) return;
      delete ui.versionDrafts[repo];
      const v = e.target.value.trim();
      if (v && !/^v?\d{1,6}(?:\.\d{1,6}){2,3}$/.test(v)) {
        // Meteen terug naar wat bewaard is, zodat het oordeel nooit bij een andere invoer lijkt te horen; de fout blijft zichtbaar.
        e.target.value = version;
        ui.versionErrors[repo] = `"${v}" is niet bewaard: voer een volledige versie in, bijvoorbeeld 1.2.3. ${version ? `Het oordeel geldt voor je bewaarde versie ${version}.` : 'Er is nog geen versie bewaard.'}`;
        announce(ui.versionErrors[repo]); scheduleRender(); return;
      }
      delete ui.versionErrors[repo];
      store.update((s) => { if (v) s.versions[repo] = v; else delete s.versions[repo]; });
    };
    const field = compact ? null : h('input', { attrs: { type: 'text', value: ui.versionDrafts[repo] ?? version, placeholder: 'jouw versie, bijv. 1.2.3', 'aria-label': `Jouw versie van ${repo}`, autocomplete: 'off', maxlength: 30 }, on: {
      input: (e) => {
        ui.versionDrafts[repo] = e.target.value;
        showPending(e.target.closest('.advisory'), e.target.value.trim() !== version);
      },
      change: commit, blur: commit, keydown: (e) => { if (e.key === 'Enter') commit(e); },
    } });
    const status = !res ? 'Bezig met controleren…' : res.error ? `${res.advisories ? 'Niet volledig' : 'Niet'} gecontroleerd: ${res.error}` : res.partial ? res.partial : list.length ? '' : 'Geen recente melding bij deze bron. Dat betekent niet dat er geen lek is.';
    const shown = compact ? list.slice(0, 3) : list;
    const card = h('article', { class: 'card compact advisory', data: { id: 'lek:' + repo } }, h('h3', { text: repo }), field,
      compact ? null : h('p', { class: 'hint', data: { pending: '' }, text: 'Je wijzigt je versie. Het oordeel volgt zodra je op Enter drukt of het veld verlaat.' }),
      !compact && ui.versionErrors[repo] ? h('p', { class: 'neg', data: { verdict: '' }, text: ui.versionErrors[repo] }) : null, status ? h('p', { class: 'hint', text: status }) : null,
      shown.length ? h('ul', { class: 'plain' }, ...shown.map(advisoryRow)) : null,
      list.length > shown.length ? h('p', {}, h('a', { text: `Nog ${list.length - shown.length} onder Volgen`, attrs: { href: '#/volgen' } })) : null,
      !compact && older.length ? h('details', { attrs: { open: ui.open.has('lek:' + repo) }, on: { toggle: (e) => { e.target.open ? ui.open.add('lek:' + repo) : ui.open.delete('lek:' + repo); } } },
        h('summary', { text: `Oudere meldingen (${older.length})` }), h('ul', { class: 'plain' }, ...older.map(advisoryRow))) : null);
    showPending(card, pending);
    return card;
  }).filter(Boolean);
  return section('Veiligheidsmeldingen', blocks, compact ? null : 'Bekende lekken in wat je volgt: wat jouw versie raakt en verder recente meldingen; oudere kun je uitklappen. Je versie wordt alleen in deze browser vergeleken en niet verstuurd.');
}

function viewVandaag() {
  const st = store.get(); const b = buildBriefing(data.items, st, nowIso());
  // Onthoud dat deze vondsten vandaag in de Top 5 stonden (eenmalig per dag; daarna verandert er niets en dus ook geen nieuwe weergave).
  const today = nowIso().slice(0, 10);
  const unseen = b.top.map((r) => r.item.id).filter((id) => !(st.topSeen[id] ?? []).includes(today));
  if (unseen.length) setTimeout(() => store.update((s) => { for (const id of unseen) (s.topSeen[id] ??= []).push(today); }), 0);
  const greeting = new Intl.DateTimeFormat('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Amsterdam' }).format(new Date());
  const cards = (list) => list.map((r) => card(r));
  const parts = [
    h('h1', { text: 'Vandaag' }), h('p', { class: 'lead', text: `${greeting}. Een korte selectie, geen eindeloze feed.` }),
    data.items.length === 0 ? h('p', { class: 'empty', text: 'Er zijn nog geen ontdekkingen om te tonen.' }) : null,
    advisorySlot({ compact: true }),
    section('Was het de moeite waard?', Object.entries(st.backlog).filter(([, x]) => usageDue(x, nowIso())).map(([id, x]) => h('article', { class: 'card compact', data: { id } }, h('h3', {}, x.snapshot.url ? link(x.snapshot.title || id, x.snapshot.url) : h('span', { text: x.snapshot.title || id })), usageQuestion(id, x)))),
    section('Top 5 voor jou', cards(b.top), 'Geordend op de openbare score plus jouw profiel en feedback. Tik op de score voor de uitleg.'),
    section('Nieuw sinds je laatste bezoek', b.nieuw.filter((r) => !b.top.includes(r)).map((r) => card(r, { compact: true }))),
    section('Nieuwe versies van gevolgde projecten', b.releases.map((r) => card(r, { compact: true }))),
    section('Interessante GitHub-repositories', b.repos.map((r) => card(r, { compact: true }))),
    section('Nieuwe AI-tools en -modellen', b.aiTools.map((r) => card(r, { compact: true }))),
    section('Verbeterkansen voor je projecten', b.verbeterkansen.map((r) => card(r, { compact: true })), 'Gebaseerd op trefwoorden; controleer de bron voordat je iets overneemt.'),
    section('Commerciële kansen', b.kansen.map((r) => card(r, { compact: true }))),
    section('Bewaarde ideeën', b.bewaard.map(savedRow)), section('Actieve projectvoorstellen', b.voorstellen.map(savedRow)),
  ];
  return h('div', {}, banner(), ...parts);
}

function filteredRanked() {
  const st = store.get(); const q = ui.query.trim().toLowerCase();
  let list = rankItems(data.items, st, { includeHidden: false });
  if (ui.category !== 'alle') {
    // Eigen categorieën staan niet in de openbare gegevens: lid zijn = een van de eigen trefwoorden komt in de brontekst voor.
    const custom = st.profile.custom.find((c) => c.id === ui.category);
    list = custom ? list.filter((r) => custom.keywords.some((k) => hasWord(itemText(r.item), k))) : list.filter((r) => r.item.categories.includes(ui.category));
  }
  if (ui.kind !== 'alle') list = list.filter((r) => r.item.kind === ui.kind);
  if (ui.onlyNew) list = list.filter((r) => r.item.flags.includes('nieuw'));
  if (q) list = list.filter((r) => `${r.item.title} ${r.item.summary} ${(r.item.facts.topics ?? []).join(' ')}`.toLowerCase().includes(q));
  if (ui.sort === 'nieuwste') list = [...list].sort((a, b) => (b.item.discovered_at > a.item.discovered_at ? 1 : -1));
  if (ui.sort === 'activiteit') list = [...list].sort((a, b) => (b.item.updated_at ?? '') > (a.item.updated_at ?? '') ? 1 : -1);
  return list;
}

/** Zet zoekterm en filters van Ontdekken terug; sortering en profiel blijven zoals ze zijn. */
function clearFilters() {
  Object.assign(ui, { query: '', category: 'alle', kind: 'alle', onlyNew: false, shown: 30 });
  render();
  $('zoek')?.focus();
}

function viewOntdekken() {
  const list = filteredRanked();
  const cats = [{ id: 'alle', label: 'Alles' }, ...data.categories.filter((c) => store.get().profile.categories[c.id]?.enabled !== false), ...store.get().profile.custom];
  const search = h('input', { attrs: { type: 'search', id: 'zoek', placeholder: 'Zoek in titel, samenvatting en onderwerpen…', value: ui.query, 'aria-label': 'Zoeken', autocomplete: 'off' }, on: { input: (e) => { ui.query = e.target.value; ui.shown = 30; renderKeepFocus('zoek'); } } });
  const sel = (label, value, options, set) => h('label', { class: 'sel' }, label, h('select', { on: { change: (e) => { set(e.target.value); ui.shown = 30; render(); } } }, ...options.map(([v, l]) => h('option', { text: l, attrs: { value: v, selected: v === value } }))));
  const compare = ui.compare.length >= 2 ? compareTable() : null;
  const filtered = ui.query.trim() !== '' || ui.category !== 'alle' || ui.kind !== 'alle' || ui.onlyNew;
  return h('div', {}, banner(), h('h1', { text: 'Ontdekken' }),
    h('div', { class: 'toolbar' }, search,
      h('div', { class: 'chips', attrs: { role: 'group', 'aria-label': 'Categorie' } }, ...cats.map((c) => h('button', { class: 'chip' + (ui.category === c.id ? ' on' : ''), text: c.label, attrs: { type: 'button', 'aria-pressed': ui.category === c.id }, on: { click: () => { ui.category = c.id; ui.shown = 30; render(); } } }))),
      h('div', { class: 'row' }, sel('Soort', ui.kind, [['alle', 'Alle soorten'], ...Object.entries(KIND_LABELS)], (v) => { ui.kind = v; }), sel('Sorteren', ui.sort, [['relevantie', 'Relevantie'], ['nieuwste', 'Nieuw ontdekt'], ['activiteit', 'Laatste activiteit']], (v) => { ui.sort = v; }),
        h('label', { class: 'check' }, h('input', { attrs: { type: 'checkbox', checked: ui.onlyNew }, on: { change: (e) => { ui.onlyNew = e.target.checked; ui.shown = 30; render(); } } }), ' Alleen nieuw'))),
    h('p', { class: 'count', attrs: { role: 'status' }, text: `${num(list.length)} resultaten${data.items.length - rankItems(data.items, store.get()).length > 0 ? ` (${data.items.length - rankItems(data.items, store.get()).length} verborgen door je profiel of feedback)` : ''}` }),
    filtered ? h('button', { class: 'btn', text: 'Filters wissen', attrs: { type: 'button' }, on: { click: clearFilters } }) : null,
    compare, h('div', { class: 'list' }, ...list.slice(0, ui.shown).map((r) => card(r))),
    list.length > ui.shown ? h('button', { class: 'btn', text: 'Toon meer', attrs: { type: 'button' }, on: { click: () => { ui.shown += 30; render(); } } }) : null,
    list.length === 0 ? h('p', { class: 'empty', text: 'Geen resultaten. Pas de zoekterm of filters aan.' }) : null);
}

function compareTable() {
  const items = ui.compare.map(byId).filter(Boolean);
  const rows = [['Soort', (i) => KIND_LABELS[i.kind]], ['Relevantie', (i) => String(Math.round(personalScore(i, store.get()).total))], ['Sterren', (i) => (i.facts.stars != null ? num(i.facts.stars) : 'onbekend')], ['Licentie', (i) => i.facts.license ?? 'onbekend'], ['Taal', (i) => i.facts.language ?? 'onbekend'],
    ['Laatste activiteit', (i) => formatDate(i.updated_at)], ['Onderhoud (schatting)', (i) => i.estimates.maintenance?.value ?? 'onbekend'], ['Volwassenheid (schatting)', (i) => i.estimates.maturity?.value ?? 'onbekend'], ['Lokaal hosten (schatting)', (i) => i.estimates.local_hosting?.value ?? 'onbekend']];
  return h('section', { class: 'block compare', attrs: { 'aria-label': 'Vergelijking' } }, h('h2', { text: 'Vergelijking' }),
    h('div', { class: 'scroll' }, h('table', { class: 'itable' }, h('thead', {}, h('tr', {}, h('th', { text: '' }), ...items.map((i) => h('th', {}, link(i.title, i.url))))), h('tbody', {}, ...rows.map(([l, f]) => h('tr', {}, h('th', { text: l }), ...items.map((i) => h('td', { text: f(i) }))))))),
    h('button', { class: 'btn', text: 'Vergelijking sluiten', attrs: { type: 'button' }, on: { click: () => { ui.compare = []; render(); } } }));
}

/** De gekozen, nog niet vastgelegde afbeeldingen. Staan in ui zodat ze een nieuwe weergave overleven. */
function paintDraftImages(list = $('eigen-afbeeldingen')) {
  list?.replaceChildren(...ui.draftImages.map((src, i) => h('li', {}, h('img', { attrs: { src, alt: `Gekozen afbeelding ${i + 1}` } }),
    h('button', { class: 'linkbtn', text: 'Weghalen', attrs: { type: 'button', 'aria-label': `Afbeelding ${i + 1} weghalen` }, on: { click: () => { ui.draftImages = ui.draftImages.filter((_, n) => n !== i); paintDraftImages(); $('eigen-afbeelding')?.focus(); } } }))));
}

async function addDraftImages(input) {
  const files = [...input.files]; input.value = '';
  if (!files.length) return;
  ui.imageQueue.push(...files);
  if (ui.imageBusy) return;  // de lopende ronde neemt deze keuze ook mee
  const say = (t) => { const m = $('eigen-melding'); if (m) m.textContent = t; if (t) announce(t); };
  const run = ui.imageRun;
  ui.imageBusy = true; say('Afbeelding wordt verkleind…');
  let unreadable = 0, over = 0;
  while (ui.imageQueue.length) {
    const f = ui.imageQueue.shift();
    if (ui.draftImages.length >= MAX_IMAGES) { over++; continue; }
    const src = await shrinkImage(f);
    if (run !== ui.imageRun) return;  // intussen is alles gewist
    if (src) { ui.draftImages = [...ui.draftImages, src]; paintDraftImages(); } else unreadable++;
  }
  ui.imageBusy = false;
  say([unreadable ? `${unreadable} bestand(en) niet toegevoegd: geen leesbare afbeelding.` : '', over ? `Maximaal ${MAX_IMAGES} afbeeldingen per idee.` : ''].filter(Boolean).join(' ') || `${ui.draftImages.length} afbeelding(en) gekozen.`);
}

/** Bij 'Alles wissen': het half ingevulde idee en de gekozen afbeeldingen weg, en een lopende verkleining mag niets terugzetten. */
function dropDraft() { ui.imageRun++; ui.draft = emptyDraft(); ui.draftImages = []; ui.imageQueue = []; ui.imageBusy = false; }

function ideaImages(id, b) {
  if (!b.images.length) return null;
  const name = b.snapshot.title || id;
  return h('ul', { class: 'images', attrs: { 'aria-label': 'Afbeeldingen' } }, ...b.images.map((src, i) => h('li', {}, h('img', { attrs: { src, alt: `Afbeelding ${i + 1} bij ${name}` } }),
    h('a', { class: 'linkbtn', text: `Download afbeelding ${i + 1}`, attrs: { href: src, download: `idee-afbeelding-${i + 1}.${src.slice(11, src.indexOf(';')).replace('jpeg', 'jpg')}` } }))));
}

/** Het half ingevulde formulier staat, net als de afbeeldingen, alleen in ui: het overleeft een nieuwe weergave, maar niet het sluiten van het venster. */
function ownIdeaForm() {
  const keep = (field) => { const set = (e) => { ui.draft[field] = e.target.value; }; return { input: set, change: set }; };
  const title = h('input', { attrs: { id: 'eigen-titel', type: 'text', maxlength: 140, placeholder: 'Titel van je idee', 'aria-label': 'Titel van je idee', autocomplete: 'off', value: ui.draft.title }, on: keep('title') });
  const summary = h('textarea', { text: ui.draft.summary, attrs: { id: 'eigen-omschrijving', rows: 3, maxlength: 320, placeholder: 'Waar gaat het over en wat levert het op? (optioneel)', 'aria-label': 'Omschrijving' }, on: keep('summary') });
  const url = h('input', { attrs: { id: 'eigen-link', type: 'url', placeholder: 'https:// bronlink (optioneel)', 'aria-label': 'Bronlink', autocomplete: 'off', value: ui.draft.url }, on: keep('url') });
  const project = h('select', { attrs: { id: 'eigen-project', 'aria-label': 'Hoort bij project' }, on: keep('project') }, h('option', { text: 'Geen project', attrs: { value: '' } }), ...data.projects.map((p) => h('option', { text: p.label, attrs: { value: p.label, selected: p.label === ui.draft.project } })));
  const msg = h('p', { class: 'hint', attrs: { id: 'eigen-melding', role: 'status' } });
  const picker = h('input', { attrs: { id: 'eigen-afbeelding', type: 'file', accept: 'image/*', multiple: true, 'aria-label': 'Afbeeldingen toevoegen' }, on: { change: (e) => addDraftImages(e.target) } });
  const previews = h('ul', { class: 'images draft', attrs: { id: 'eigen-afbeeldingen', 'aria-label': 'Gekozen afbeeldingen' } });
  paintDraftImages(previews);
  const add = h('button', { class: 'btn', text: 'Idee vastleggen', attrs: { type: 'button' }, on: { click: () => {
    if (ui.imageBusy) { msg.textContent = 'Even wachten: de afbeelding wordt nog verkleind.'; announce(msg.textContent); return; }
    const vals = { title: title.value, summary: summary.value, url: url.value, project: project.value, images: ui.draftImages };
    // Eerst op een kopie proberen: een geweigerd idee wijzigt niets, herrendert niet en laat je invoer staan.
    const probe = addOwnIdea(structuredClone(store.get()), vals, nowIso());
    if (!probe.ok) { msg.textContent = probe.reason; announce(probe.reason); return; }
    const save = (st) => { addOwnIdea(st, vals, nowIso()); };
    const kept = ui.draft;
    ui.draft = emptyDraft(); ui.draftImages = [];  // vóór het opslaan, want dat tekent het formulier opnieuw
    if (!vals.images.length) store.update(save);
    else if (!store.tryUpdate(save)) { ui.draft = kept; ui.draftImages = vals.images; msg.textContent = 'Niet bewaard: de opslag van deze browser is vol of niet beschikbaar. Haal de afbeeldingen weg om het idee zonder vast te leggen.'; announce(msg.textContent); return; }
    announce('Idee vastgelegd in Mijn ideeën');
  } } });
  return h('details', { class: 'actions', attrs: { open: ui.open.has('eigen-idee') }, on: { toggle: (e) => { e.target.open ? ui.open.add('eigen-idee') : ui.open.delete('eigen-idee'); } } },
    h('summary', { text: '+ Eigen idee vastleggen' }), h('p', { class: 'hint', text: 'Voor een idee dat niet uit de radar komt. Het blijft op dit apparaat; er wordt niets geïnstalleerd of uitgevoerd.' }), title, summary, url, project,
    h('p', { class: 'hint', text: `Afbeeldingen (optioneel, maximaal ${MAX_IMAGES}). Ze worden verkleind en blijven op dit apparaat.` }),
    h('label', { class: 'btn' }, 'Afbeeldingen toevoegen', picker), previews, add, msg);
}

/** Kiest bij Mijn ideeën weer het filter Alles en zet de focus op die knop (de oude knop verdwijnt). */
function showAllIdeas() {
  ui.status = 'alle';
  ui.confirmDelete = null;
  render();
  document.querySelector('#view [aria-label="Status"][role="group"] .chip.on')?.focus();
}

function viewIdeeen() {
  const st = store.get();
  const entries = ui.status === 'verwijderd' ? [] : Object.entries(st.backlog).filter(([, b]) => ui.status === 'alle' || b.status === ui.status || (ui.status === 'favoriet' && b.favorite));
  const deletedEntries = Object.entries(st.deleted).sort((a, b) => String(b[1].deletedAt).localeCompare(String(a[1].deletedAt)));
  const counts = Object.fromEntries(STATUSES.map((s) => [s, Object.values(st.backlog).filter((b) => b.status === s).length]));
  const filter = h('div', { class: 'chips', attrs: { role: 'group', 'aria-label': 'Status' } }, ...[['alle', `Alles (${Object.keys(st.backlog).length})`], ['favoriet', 'Favorieten'], ...STATUSES.map((s) => [s, `${STATUS_LABELS[s]} (${counts[s]})`]), ['verwijderd', `Verwijderd (${deletedEntries.length})`]].map(([id, l]) => h('button', { class: 'chip' + (ui.status === id ? ' on' : ''), text: l, attrs: { type: 'button', 'aria-pressed': ui.status === id }, on: { click: () => { ui.status = id; ui.confirmDelete = null; render(); } } })));
  return h('div', {}, banner(), h('h1', { text: 'Mijn ideeën' }), h('p', { class: 'lead', text: 'Je persoonlijke innovatiebacklog. Alles blijft op dit apparaat; exporteer via Instellingen om het te bewaren of te verplaatsen.' }), ownIdeaForm(), filter,
    ui.status === 'verwijderd' ? (deletedEntries.length === 0 ? h('p', { class: 'empty', text: 'Niets verwijderd.' }) : h('div', { class: 'list' }, ...deletedEntries.map(([id, d]) => deletedCard(id, d)))) : entries.length === 0 && Object.keys(st.backlog).length > 0 ? h('div', {}, h('p', { class: 'empty', text: 'Geen ideeën met dit filter.' }), h('button', { class: 'btn', text: 'Toon alles', attrs: { type: 'button' }, on: { click: showAllIdeas } })) : entries.length === 0 ? h('p', { class: 'empty', text: 'Nog niets bewaard. Tik op een ontdekking op "+ Bewaar", kies onder "Beoordelen en uitwerken" een status, of leg hierboven een eigen idee vast.' }) : h('div', { class: 'list' }, ...entries.map(([id, b]) => ideaCard(id, b))));
}

/** Bevestiging in de pagina (geen pop-up): een korte reden is optioneel; het idee blijft terug te zetten onder Verwijderd. */
function deletePanel(id) {
  const reason = h('input', { attrs: { id: 'verwijder-reden', type: 'text', maxlength: 200, placeholder: 'Reden (optioneel), bijvoorbeeld "niet haalbaar"', 'aria-label': 'Reden van verwijderen' } });
  const yes = h('button', { class: 'btn danger', text: 'Ja, verwijderen', attrs: { type: 'button' }, on: { click: () => { ui.confirmDelete = null; store.update((s) => { deleteIdea(s, id, reason.value, nowIso()); }); announce('Idee verwijderd. Terug te zetten onder Verwijderd.'); } } });
  const no = h('button', { class: 'btn', text: 'Annuleren', attrs: { type: 'button' }, on: { click: () => { ui.confirmDelete = null; render(); } } });
  return h('div', { class: 'confirm', attrs: { role: 'alertdialog', 'aria-label': 'Weet je zeker dat je dit idee wilt verwijderen?' } },
    h('p', { text: 'Weet je zeker dat je dit idee wilt verwijderen? Je kunt het terugzetten onder Verwijderd.' }), reason, h('div', { class: 'row' }, yes, no));
}

function deletedCard(id, d) {
  const wipe = ui.confirmDelete === 'wis:' + id;
  const restore = h('button', { class: 'btn', text: 'Terugzetten', attrs: { type: 'button' }, on: { click: () => { const probe = restoreIdea(structuredClone(store.get()), id, nowIso()); if (!probe) { announce('Terugzetten kan niet: dit idee staat al in je lijst of je lijst is vol.'); return; } store.update((s) => { restoreIdea(s, id, nowIso()); }); announce('Idee teruggezet in Mijn ideeën'); } } });
  const wipeBtn = wipe
    ? h('span', { class: 'row' }, h('button', { class: 'btn danger', text: 'Ja, definitief wissen', attrs: { type: 'button' }, on: { click: () => { ui.confirmDelete = null; store.update((s) => { delete s.deleted[id]; }); announce('Definitief gewist'); } } }), h('button', { class: 'btn', text: 'Annuleren', attrs: { type: 'button' }, on: { click: () => { ui.confirmDelete = null; render(); } } }))
    : h('button', { class: 'btn danger', text: 'Definitief wissen', attrs: { type: 'button' }, on: { click: () => { ui.confirmDelete = 'wis:' + id; render(); } } });
  return h('article', { class: 'card', data: { id } }, h('h3', {}, d.snapshot.url ? link(d.snapshot.title || id, d.snapshot.url) : h('span', { text: d.snapshot.title || id })), h('p', { class: 'summary', text: d.snapshot.summary }),
    h('p', { class: 'meta', text: `Verwijderd op ${formatDate(d.deletedAt)} · Reden: ${d.deleteReason || 'geen reden opgegeven'}` }),
    d.notes ? h('p', { class: 'hint', text: 'Notitie: ' + d.notes }) : null, ideaImages(id, d), h('div', { class: 'row' }, restore, wipeBtn));
}

/** Selectie → analyse → bouw → terugkoppeling: wat klaar is, de volgende stap en de velden om de uitkomst vast te leggen. */
function ideaRoute(id, b, live, item) {
  const step = routeStep(b);
  const steps = [['selectie', 'Selectie', true], ['analyse', 'Analyse', !!b.analysis], ['bouw', 'Bouw', b.status === 'gerealiseerd'], ['terugkoppeling', 'Terugkoppeling', !!b.result]];
  const move = (status) => () => { store.update((s) => setStatus(s, item, status, nowIso())); announce(`Status: ${STATUS_LABELS[status]}`); };
  const next = step === 'analyse' && b.status !== 'onderzoek' ? ['Start analyse', 'onderzoek'] : step === 'bouw' ? (b.status === 'ontwikkeling' ? ['Bouw is klaar', 'gerealiseerd'] : ['Start bouw', 'ontwikkeling']) : null;
  const hint = { analyse: 'Kopieer hieronder de analysetekst en leg daarna de uitkomst vast.', bouw: 'Kopieer hieronder de ontwikkelprompt; je analyse gaat mee.', terugkoppeling: 'Leg vast wat het heeft opgeleverd, of waarom het niet doorgaat.', klaar: 'De route van dit idee is rond.' }[step];
  const area = (field, label) => h('textarea', { attrs: { rows: 3, maxlength: 4000, 'aria-label': label, placeholder: label }, text: b[field], on: { change: (e) => store.update((s) => { s.backlog[id][field] = e.target.value; }) } });
  const buildUrl = h('input', { attrs: { type: 'url', value: b.buildUrl, maxlength: 500, 'aria-label': 'Link naar de bouw', placeholder: 'Link naar de bouw, bijv. issue of pull request (https://, optioneel)', autocomplete: 'off' }, on: { change: (e) => {
    const v = e.target.value.trim();
    if (v && !/^https:\/\/[^\s<>"']{1,492}$/.test(v)) { announce('Een link moet met https:// beginnen; niet bewaard.'); return; }
    store.update((s) => { s.backlog[id].buildUrl = v; });
  } } });
  const fb = store.get().feedback[id];
  const learn = live && (step === 'terugkoppeling' || step === 'klaar') ? h('div', { class: 'chips', attrs: { role: 'group', 'aria-label': 'Terugkoppeling naar de selectie' } }, ...['meer', 'minder'].map((f) => h('button', { class: 'chip' + (fb?.value === f ? ' on' : ''), text: FEEDBACK_LABELS[f], attrs: { type: 'button', 'aria-pressed': String(fb?.value === f) }, on: { click: () => giveFeedback(live, f) } }))) : null;
  return h('div', { class: 'route' }, h('h4', { text: 'Route van dit idee' }),
    h('ol', { class: 'steps' }, ...steps.map(([key, label, done]) => h('li', { class: done ? 'done' : key === step ? 'now' : '', attrs: { 'aria-current': key === step ? 'step' : undefined }, text: `${done ? '✓ ' : ''}${label}` }))),
    h('p', { class: 'hint', text: hint }), next ? h('button', { class: 'btn', text: next[0], attrs: { type: 'button' }, on: { click: move(next[1]) } }) : null,
    area('analysis', 'Uitkomst van de analyse'), buildUrl, b.buildUrl ? h('p', {}, link('Open de bouw', b.buildUrl)) : null,
    area('result', 'Terugkoppeling: wat heeft het opgeleverd?'), learn);
}

function ideaCard(id, b) {
  const live = byId(id);
  // Ook eigen ideeën en vondsten die niet meer in de radar staan doorlopen de route, op basis van de bewaarde gegevens.
  const item = live ?? { id, ...b.snapshot, snapshotOnly: true, facts: {}, estimates: {}, sources: [], relevant_for: [] };
  const defaultKind = { analyse: 'haalbaarheid', bouw: 'claude', terugkoppeling: 'review', klaar: 'review' }[routeStep(b)];
  const notes = h('textarea', { attrs: { rows: 3, maxlength: 4000, 'aria-label': 'Persoonlijke notities' }, text: b.notes, on: { change: (e) => store.update((s) => { s.backlog[id].notes = e.target.value; }) } });
  const tags = h('input', { attrs: { type: 'text', value: b.tags.join(', '), placeholder: 'tags, gescheiden door komma', 'aria-label': 'Tags' }, on: { change: (e) => store.update((s) => { s.backlog[id].tags = e.target.value.split(','); }) } });
  const pr = h('select', { attrs: { 'aria-label': 'Prioriteit' }, on: { change: (e) => store.update((s) => { s.backlog[id].priority = Number(e.target.value); }) } }, ...['Geen', 'Laag', 'Normaal', 'Hoog'].map((l, i) => h('option', { text: `Prioriteit: ${l}`, attrs: { value: i, selected: b.priority === i } })));
  const rating = h('select', { attrs: { 'aria-label': 'Beoordeling' }, on: { change: (e) => store.update((s) => { const v = Number(e.target.value); if (s.backlog[id].rating !== v) s.backlog[id].history.push({ at: nowIso(), status: null, rating: v, note: 'beoordeling' }); s.backlog[id].rating = v; }) } }, ...[0, 1, 2, 3, 4, 5].map((n) => h('option', { text: n ? `Beoordeling: ${'★'.repeat(n)}` : 'Geen beoordeling', attrs: { value: n, selected: b.rating === n } })));
  const status = h('select', { attrs: { 'aria-label': 'Status' }, on: { change: (e) => store.update((s) => { setStatus(s, item, e.target.value, nowIso()); }) } }, ...STATUSES.map((s) => h('option', { text: STATUS_LABELS[s], attrs: { value: s, selected: b.status === s } })));
  const reason = h('input', { attrs: { type: 'text', maxlength: 200, value: b.reason ?? '', placeholder: 'Waarom is dit interessant? (korte reden, optioneel)', 'aria-label': 'Reden om te bewaren' }, on: { change: (e) => store.update((s) => { s.backlog[id].reason = e.target.value; }) } });
  const reviewAt = h('input', { attrs: { type: 'date', value: b.reviewAt ?? '', 'aria-label': 'Opnieuw bekijken op' }, on: { change: (e) => store.update((s) => { s.backlog[id].reviewAt = e.target.value; if (e.target.value && s.backlog[id].status !== 'later') { s.backlog[id].history.push({ at: nowIso(), status: 'later', rating: s.backlog[id].rating, note: '' }); s.backlog[id].status = 'later'; } }) } });
  const due = b.reviewAt && b.reviewAt <= nowIso().slice(0, 10) && b.status === 'later';
  const remove = ui.confirmDelete === id ? deletePanel(id) : h('button', { class: 'btn danger', text: 'Verwijderen', attrs: { type: 'button' }, on: { click: () => { ui.confirmDelete = id; render(); const r = document.getElementById('verwijder-reden'); if (r) r.focus(); } } });
  return h('article', { class: 'card', data: { id } }, h('h3', {}, b.snapshot.url ? link(b.snapshot.title || id, b.snapshot.url) : h('span', { text: b.snapshot.title || id })), h('p', { class: 'summary', text: b.snapshot.summary }), ideaImages(id, b),
    h('div', { class: 'row' }, status, pr, rating), reason, h('div', { class: 'row' }, h('label', {}, 'Opnieuw bekijken op ', reviewAt), due ? h('strong', { class: 'hint', text: 'Tijd om te herbeoordelen' }) : null), tags, notes,
    b.history.length ? h('details', {}, h('summary', { text: `Historie (${b.history.length})` }), h('ul', { class: 'plain' }, ...b.history.slice().reverse().map((x) => h('li', { text: `${formatDateTime(x.at)}: ${x.status ? STATUS_LABELS[x.status] : x.note || 'wijziging'}${x.rating ? ` · ${'★'.repeat(x.rating)}` : ''}` })))) : null,
    ideaRoute(id, b, live, item), usageBlock(id, b), prompts(item, { defaultKind, defaultProject: b.projects[0] ?? '' }), remove);
}

function viewProjecten() {
  const projects = data.projects.length ? data.projects : [];
  const ranked = rankItems(data.items, store.get());
  return h('div', {}, banner(), h('h1', { text: 'Projecten' }), h('p', { class: 'lead', text: 'Per eigen project: ontdekkingen waarvan de brontekst overeenkomt met de trefwoorden van dat project. Dit zijn suggesties om te onderzoeken, geen bewezen geschiktheid.' }),
    projects.length === 0 ? h('p', { class: 'empty', text: 'Projectkoppelingen verschijnen zodra de vernieuwde verzameling heeft gedraaid.' }) : null,
    ...projects.map((p) => { const rows = ranked.filter((r) => r.item.relevant_for.some((x) => x.id === p.id)).slice(0, 8); const linked = Object.entries(store.get().backlog).filter(([, b]) => b.projects.includes(p.label)); return section(`${p.label} (${rows.length})`, [...rows.map((r) => card(r, { compact: true })), ...linked.map(([, b]) => savedRow(b))]); }));
}

function viewVolgen() {
  const st = store.get();
  const input = h('input', { attrs: { id: 'volg-repo', type: 'text', placeholder: 'eigenaar/repository', 'aria-label': 'Repository om te volgen', autocomplete: 'off', value: ui.repoDraft }, on: { input: (e) => { ui.repoDraft = e.target.value; } } });
  const add = () => { const v = input.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '').toLowerCase(); if (!/^[a-z0-9][a-z0-9_.-]{0,59}\/(?!\.\.?$)[a-z0-9_.-]{1,100}$/.test(v)) { announce('Voer een repository in als eigenaar/naam.'); return; } ui.repoDraft = ''; store.update((s) => { s.follows = [...s.follows, v]; }); ui.releases = null; };
  const results = ui.releases ?? [];
  return h('div', {}, banner(), h('h1', { text: 'Volgen' }), h('p', { class: 'lead', text: 'Projecten waarvan je nieuwe versies wilt zien. De controle gebeurt vanuit je browser bij de openbare GitHub-API (GitHub ziet dan je IP-adres en welke openbare repository wordt opgevraagd). Veiligheidsmeldingen worden automatisch opgehaald zodra je Vandaag of Volgen opent; versies met de knop. Resultaten worden 6 uur onthouden.' }),
    h('form', { class: 'row', on: { submit: (e) => { e.preventDefault(); add(); } } }, input, h('button', { class: 'btn', text: 'Volgen', attrs: { type: 'submit' } })),
    h('p', { class: 'hint', text: 'Voor veiligheidsmeldingen bijvoorbeeld: home-assistant/core, caddyserver/caddy of nodejs/node.' }),
    st.follows.length === 0 ? h('p', { class: 'empty', text: 'Je volgt nog geen projecten.' }) : h('ul', { class: 'follows' }, ...st.follows.map((r) => { const res = results.find((x) => x.repo === r); return h('li', {}, link(r, `https://github.com/${r}`), res ? (res.error ? h('span', { class: 'neg', text: ` ${res.error}` }) : res.none ? h('span', { class: 'hint', text: ' geen release gevonden' }) : h('span', {}, ' · ', link(`${res.tag}`, res.url), ` (${age(res.published_at)})`)) : null, ' ', h('button', { class: 'linkbtn', text: 'Stop', attrs: { type: 'button', 'aria-label': `Stop met volgen: ${r}` }, on: { click: () => { store.update((s) => { s.follows = s.follows.filter((x) => x !== r); }); ui.releases = null; } } })); })),
    st.follows.length ? h('button', { class: 'btn', text: ui.releaseBusy ? 'Bezig…' : 'Controleer nieuwe versies', attrs: { type: 'button', disabled: ui.releaseBusy }, on: { click: async () => { const run = ui.wipeRun; const active = () => run === ui.wipeRun; ui.releaseBusy = true; render(); const found = await checkReleases(store.get().follows, { active }).catch(() => store.get().follows.map((repo) => ({ repo, error: 'Controle mislukt.' }))); if (!active()) return; ui.releases = found; ui.releaseBusy = false; if (route() === 'volgen') render(); } } }) : null,
    h('p', { class: 'hint', text: 'Daarnaast meldt de dagelijkse verzameling zelf nieuwe versies van een vaste, openbare lijst projecten (zie Vandaag).' }), advisorySlot());
}

function viewInstellingen() {
  const st = store.get();
  const cats = [...data.categories, ...st.profile.custom.map((c) => ({ ...c, custom: true }))];
  const row = (c) => {
    const p = st.profile.categories[c.id] ?? { enabled: true, priority: 1, keywords: [] };
    const upd = (fn) => store.update((s) => { const x = (s.profile.categories[c.id] ??= { enabled: true, priority: 1, keywords: [] }); fn(x); });
    return h('li', { class: 'catrow' }, h('label', { class: 'check' }, h('input', { attrs: { type: 'checkbox', checked: p.enabled, 'aria-label': `Categorie ${c.label} aan` }, on: { change: (e) => upd((x) => { x.enabled = e.target.checked; }) } }), ' ', h('strong', { text: c.label })),
      h('select', { attrs: { 'aria-label': `Prioriteit ${c.label}` }, on: { change: (e) => upd((x) => { x.priority = Number(e.target.value); }) } }, ...['Laag', 'Normaal', 'Hoog', 'Zeer hoog'].map((l, i) => h('option', { text: l, attrs: { value: i, selected: p.priority === i } }))),
      h('input', { attrs: { type: 'text', value: (c.custom ? c.keywords : p.keywords).join(', '), placeholder: 'eigen trefwoorden, komma-gescheiden', 'aria-label': `Eigen trefwoorden ${c.label}` },
        on: { change: (e) => (c.custom ? store.update((s) => { const x = s.profile.custom.find((y) => y.id === c.id); if (x) x.keywords = e.target.value.split(','); }) : upd((x) => { x.keywords = e.target.value.split(','); })) } }),
      c.custom ? h('button', { class: 'linkbtn', text: 'Verwijder', attrs: { type: 'button' }, on: { click: () => store.update((s) => { s.profile.custom = s.profile.custom.filter((x) => x.id !== c.id); }) } }) : h('span', { class: 'hint', text: (c.keywords ?? []).slice(0, 6).join(', ') }));
  };
  const newName = h('input', { attrs: { type: 'text', placeholder: 'Nieuwe categorie', 'aria-label': 'Naam nieuwe categorie', maxlength: 60 } });
  const newKw = h('input', { attrs: { type: 'text', placeholder: 'trefwoorden, komma-gescheiden', 'aria-label': 'Trefwoorden nieuwe categorie' } });
  const blocked = h('input', { attrs: { type: 'text', value: st.profile.blocked.join(', '), placeholder: 'bijv. crypto, nft', 'aria-label': 'Geblokkeerde trefwoorden' }, on: { change: (e) => store.update((s) => { s.profile.blocked = e.target.value.split(','); }) } });
  const theme = h('select', { attrs: { 'aria-label': 'Thema' }, on: { change: (e) => { store.update((s) => { s.settings.theme = e.target.value; }); applyTheme(); } } }, ...[['auto', 'Automatisch'], ['light', 'Licht'], ['dark', 'Donker']].map(([v, l]) => h('option', { text: l, attrs: { value: v, selected: st.settings.theme === v } })));
  const home = h('input', { attrs: { type: 'url', value: st.settings.homehubUrl, placeholder: 'https://… (optioneel)', 'aria-label': 'Adres van HomeHub voor de terugknop' }, on: { change: (e) => { const v = safeHomeHubUrl(e.target.value); store.update((s) => { s.settings.homehubUrl = v; }); renderTopLink(); if (e.target.value && !v) announce('Dit adres is niet toegestaan (alleen http of https zonder inloggegevens).'); } } });
  const file = h('input', { attrs: { type: 'file', accept: 'application/json', 'aria-label': 'Importeer persoonlijke gegevens' }, on: { change: async (e) => { const f = e.target.files?.[0]; if (!f) return; const r = parseImport(await f.text()); if (!r.ok) { announce(r.error); return; } dropVersions(); store.replace(r.state); announce('Persoonlijke gegevens geïmporteerd.'); } } });
  const exportBtn = h('button', { class: 'btn', text: 'Exporteer persoonlijke gegevens', attrs: { type: 'button' }, on: { click: () => { const a = h('a', { attrs: { href: URL.createObjectURL(new Blob([store.exportJson()], { type: 'application/json' })), download: `ideeenradar-persoonlijk-${nowIso().slice(0, 10)}.json` } }); a.click(); } } });
  const reset = h('button', { class: 'btn danger', text: 'Alles wissen (alleen op dit apparaat)', attrs: { type: 'button' }, on: { click: () => { if (!confirm('Alle persoonlijke gegevens op dit apparaat wissen?')) return; dropDraft(); dropChecks(); store.replace({}); announce('Alle persoonlijke gegevens op dit apparaat zijn gewist.'); } } });
  const w = learnedWeights(st.feedback);
  const learned = [...Object.entries(usageWeights(st.backlog)).map(([k, v]) => `gebruik van gebouwde ideeën, ${categoryLabel(k)}: ${signed(v.points)} (n=${v.n})`), ...Object.entries(w.category).map(([k, v]) => `${categoryLabel(k)}: ${v.points > 0 ? '+' : ''}${v.points} (n=${v.n})`), ...Object.entries(w.source).map(([k, v]) => `bron ${k}: ${v.points > 0 ? '+' : ''}${v.points} (n=${v.n})`)];
  return h('div', {}, banner(), h('h1', { text: 'Instellingen' }),
    h('section', { class: 'block' }, h('h2', { text: 'Interesseprofiel' }), h('p', { class: 'hint', text: 'Zet categorieën aan of uit, geef ze een prioriteit en voeg eigen trefwoorden toe. Dit blijft op dit apparaat.' }), h('ul', { class: 'cats' }, ...cats.map(row)),
      cats.length === 0 ? h('p', { class: 'hint', text: 'Categorieën verschijnen zodra de vernieuwde verzameling heeft gedraaid; je kunt al wel eigen categorieën maken.' }) : null,
      h('form', { class: 'row', on: { submit: (e) => { e.preventDefault(); const label = newName.value.trim(); if (!label) return; const id = 'eigen-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30); store.update((s) => { if (!s.profile.custom.some((c) => c.id === id)) s.profile.custom.push({ id, label, keywords: newKw.value.split(',') }); }); } } }, newName, newKw, h('button', { class: 'btn', text: 'Categorie toevoegen', attrs: { type: 'submit' } })),
      h('label', {}, 'Geblokkeerde trefwoorden (items hiermee worden verborgen) ', blocked)),
    h('section', { class: 'block' }, h('h2', { text: 'Wat de radar van jouw feedback heeft geleerd' }), learned.length ? h('ul', { class: 'plain' }, ...learned.map((t) => h('li', { text: t }))) : h('p', { class: 'hint', text: 'Nog niets: geef bij ontdekkingen "Meer" of "Minder hiervan" en het effect verschijnt hier en in de score-uitleg.' })),
    h('section', { class: 'block' }, h('h2', { text: 'Weergave en terugknop' }), h('div', { class: 'row' }, h('label', {}, 'Thema ', theme), h('label', {}, 'HomeHub-adres ', home))),
    h('section', { class: 'block' }, h('h2', { text: 'Je gegevens' }), h('p', { class: 'hint', text: 'Alles staat alleen in deze browser; er is geen account en er wordt niets naar een server gestuurd. Maak een export om te bewaren of naar een ander apparaat te verplaatsen.' }), h('div', { class: 'row' }, exportBtn, h('label', { class: 'btn' }, 'Importeer ', file), reset)),
    h('section', { class: 'block' }, h('h2', { text: 'Bronnen en actualiteit' }), h('p', { text: `Laatste momentopname: ${data.generatedAt ? formatDateTime(data.generatedAt) : 'onbekend'} (${data.generatedAt ? age(data.generatedAt) : ''}).` }),
      data.sources.length ? h('ul', { class: 'plain' }, ...data.sources.map((s) => h('li', { text: `${s.id}: ${s.state === 'disabled' ? 'uitgeschakeld' : s.state === 'ok' ? `${s.count} items` : s.state === 'partial' ? `${s.count} items, deels mislukt (${s.failedCalls} van ${s.calls} aanroepen)` : `mislukt (${s.error})`}` }))) : h('p', { class: 'hint', text: 'Geen bronstatus beschikbaar.' }),
      h('p', { class: 'hint', text: 'Een vermelding is een ontdekking, geen veiligheidsbeoordeling of aanbeveling om code uit te voeren. Feiten komen uit de bron; schattingen zijn regelgebaseerd; er is geen AI gebruikt om informatie te verzinnen.' })));
}

const VIEWS = { vandaag: viewVandaag, ontdekken: viewOntdekken, ideeen: viewIdeeen, projecten: viewProjecten, volgen: viewVolgen, instellingen: viewInstellingen };

// ---------- skelet ----------
function toggle(key) { ui.open.has(key) ? ui.open.delete(key) : ui.open.add(key); render(); }
function giveFeedback(item, value) {
  store.update((s) => {
    const same = s.feedback[item.id]?.value === value;
    if (same) delete s.feedback[item.id];
    else s.feedback[item.id] = { value, at: nowIso(), project: '', categories: item.categories, source: item.sources[0]?.id ?? '' };
  });
  announce(`Feedback bewaard: ${FEEDBACK_LABELS[value]}. De volgorde is aangepast.`);
}
function announce(text) { const el = $('live'); el.textContent = ''; setTimeout(() => { el.textContent = text; }, 20); }
function renderKeepFocus(id) { const el = $(id); const pos = el?.selectionStart ?? 0; render(); const n = $(id); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }
function renderNav() {
  const r = route();
  $('nav').replaceChildren(...ROUTES.map(([id, label]) => h('a', { text: label, attrs: { href: `#/${id}`, 'aria-current': r === id ? 'page' : undefined } })));
}
function renderTopLink() {
  const url = store.get().settings.homehubUrl;
  const el = $('toplink'); el.replaceChildren();
  if (url) el.append(link('← HomeHub', url, 'top-link'));
}
/** Beschrijft het element met focus zodat het na het opnieuw tekenen terug te vinden is (toetsenbordgebruikers mogen niet naar het begin van de pagina springen). */
function focusSignature() {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body || !$('view').contains(el)) return null;
  return { tag: el.tagName, card: el.closest('.card')?.dataset.id ?? null, label: el.getAttribute('aria-label'), text: el.tagName === 'BUTTON' || el.tagName === 'SUMMARY' || el.tagName === 'A' ? el.textContent : null, id: el.id || null,
    start: 'selectionStart' in el ? el.selectionStart : null, end: 'selectionEnd' in el ? el.selectionEnd : null };
}
function restoreFocus(sig) {
  if (!sig) return;
  const view = $('view');
  const scope = sig.card ? [...view.querySelectorAll('.card')].find((c) => c.dataset.id === sig.card) ?? view : view;
  const found = (sig.id ? view.querySelector('#' + CSS.escape(sig.id)) : null) ?? [...scope.querySelectorAll(sig.tag.toLowerCase())].find((e) => (sig.label ? e.getAttribute('aria-label') === sig.label : sig.text !== null ? e.textContent === sig.text : false));
  if (!found) return;
  found.focus({ preventScroll: true });
  if (sig.start !== null && 'setSelectionRange' in found) { try { found.setSelectionRange(sig.start, sig.end); } catch { /* geen tekstveld */ } }
}
function render() {
  renderNav(); renderTopLink();
  if (route() === 'vandaag' || route() === 'volgen') loadAdvisories();
  const sig = focusSignature();
  const view = $('view');
  const scroll = window.scrollY;
  // Het wegvallen van een veld met de focus telt niet als verlaten: dan zou halve invoer worden bewaard.
  ui.rendering = true;
  try { view.replaceChildren(VIEWS[route()]()); } finally { ui.rendering = false; }
  window.scrollTo(0, scroll);
  restoreFocus(sig);  // focus naar het hoofdgebied gaat alleen bij navigatie tussen tabbladen (zie init), niet bij elke wijziging
}
let renderTimer = 0;
/** Wijzigingen via een invoerveld (change-gebeurtenis, vlak vóór Tab of een pijltjestoets de focus verplaatst) tekenen één tik later, zodat de focus eerst op zijn plek is.
 *  Overige wijzigingen (knoppen) tekenen direct. In beide gevallen blijft de focus op het veld waar de gebruiker is. */
function scheduleRender() {
  const a = document.activeElement;
  if (a instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && $('view').contains(a)) { clearTimeout(renderTimer); renderTimer = setTimeout(render, 0); return; }
  clearTimeout(renderTimer); render();
}

async function init() {
  applyTheme();
  const params = new URLSearchParams(location.search);
  const back = safeHomeHubUrl(params.get('terug') ?? '');
  if (back) store.update((s) => { s.settings.homehubUrl = back; });
  // "Sinds je laatste bezoek": per sessie één keer doorschuiven.
  try { if (!sessionStorage.getItem('ideeenradar.session')) { sessionStorage.setItem('ideeenradar.session', '1'); store.update((s) => { s.settings.previousVisit = s.settings.lastVisit; s.settings.lastVisit = nowIso(); }); } } catch { /* geen sessieopslag */ }
  window.addEventListener('hashchange', () => { render(); $('view').focus({ preventScroll: true }); $('view').scrollIntoView(); });
  store.subscribe(() => { applyTheme(); scheduleRender(); });
  // Wie de site open laat staan, krijgt bij terugkomst een nieuwe controle als die aan de beurt is.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && (route() === 'vandaag' || route() === 'volgen')) loadAdvisories(); });
  $('view').replaceChildren(h('p', { class: 'hint', text: 'Laden…', attrs: { role: 'status' } }));
  renderNav();
  data = await loadData();
  render();
}
init();
