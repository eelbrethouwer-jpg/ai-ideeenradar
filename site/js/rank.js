// Persoonlijke rangschikking bovenop de openbare score uit de pijplijn. Elke aanpassing heeft een zichtbare uitleg ("Waarom zie ik dit?").
// Het leert alleen van expliciete feedback van de eigenaar (meer/minder/niet relevant/…); dat gebeurt volledig lokaal.

const PRIORITY_POINTS = [-10, 0, 8, 16];
const FEEDBACK_VALUE = { meer: 1, voor_project: 1, minder: -1, niet_relevant: -1.5, al_bekend: 0 };

export const itemText = (item) => `${item.title} ${item.summary} ${(item.facts?.topics ?? []).join(' ')}`.toLowerCase();
export const hasWord = (text, word) => new RegExp(`(?<![a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(text);

/** Leert gewichten per categorie en bron uit de feedback: gemiddelde met demping, begrensd op ±12 punten. */
export function learnedWeights(feedback) {
  // Zonder prototype: een categorie of bron als `__proto__` uit een import mag nooit Object.prototype raken.
  const acc = { category: Object.create(null), source: Object.create(null) };
  for (const f of Object.values(feedback)) {
    const v = FEEDBACK_VALUE[f.value] ?? 0;
    if (v === 0) continue;
    for (const c of f.categories ?? []) { const a = (acc.category[c] ??= { sum: 0, n: 0 }); a.sum += v; a.n += 1; }
    if (f.source) { const a = (acc.source[f.source] ??= { sum: 0, n: 0 }); a.sum += v; a.n += 1; }
  }
  const out = { category: Object.create(null), source: Object.create(null) };
  for (const kind of ['category', 'source']) {
    for (const [k, a] of Object.entries(acc[kind])) out[kind][k] = { points: Math.max(-12, Math.min(12, Math.round((8 * a.sum) / (a.n + 3) * 10) / 10)), n: a.n };
  }
  return out;
}

const USAGE_VALUE = { ja: 1, soms: 0.5, nee: -1 };

/** Leert per categorie uit "Gebruik je het echt?" op gebouwde ideeën; weegt zwaarder dan een mening over een vondst, begrensd op ±12. */
export function usageWeights(backlog) {
  const acc = Object.create(null);
  for (const b of Object.values(backlog)) {
    const v = USAGE_VALUE[b.usage?.value];
    if (v === undefined) continue;
    for (const c of b.snapshot?.categories ?? []) { const a = (acc[c] ??= { sum: 0, n: 0 }); a.sum += v; a.n += 1; }
  }
  const out = Object.create(null);
  for (const [k, a] of Object.entries(acc)) out[k] = { points: Math.max(-12, Math.min(12, Math.round((12 * a.sum) / (a.n + 2) * 10) / 10)), n: a.n };
  return out;
}

/**
 * @returns {{total:number, parts:{key:string,points:number,why:string}[], hidden:string|null}}
 * hidden = reden waarom het item standaard niet getoond wordt (categorie uit, geblokkeerd trefwoord, afgewezen, niet relevant/al bekend).
 */
export function personalScore(item, personal, weights = learnedWeights(personal.feedback), usage = usageWeights(personal.backlog)) {
  const parts = (item.score?.parts ?? []).map((p) => ({ ...p }));
  const base = item.score?.total ?? 0;
  const text = itemText(item);
  const itemCats = item.categories ?? [];
  let hidden = null;
  const fb = personal.feedback[item.id];
  if (fb && (fb.value === 'niet_relevant' || fb.value === 'al_bekend')) hidden = fb.value === 'al_bekend' ? 'Gemarkeerd als al bekend' : 'Gemarkeerd als niet relevant';
  if (personal.backlog[item.id]?.status === 'afgewezen') hidden = 'Afgewezen in je backlog';
  for (const word of personal.profile.blocked) if (hasWord(text, word)) hidden ??= `Geblokkeerd trefwoord: ${word}`;
  const profileCats = personal.profile.categories;
  const enabledCats = itemCats.filter((c) => profileCats[c]?.enabled !== false);
  if (itemCats.length && !enabledCats.length) hidden ??= 'Alle categorieën van dit item staan uit';
  // Eigen categorieën: aan/uit en prioriteit komen uit dezelfde instellingen als bij de andere categorieën; de trefwoorden staan in de categorie zelf.
  const activeCustom = personal.profile.custom.filter((c) => profileCats[c.id]?.enabled !== false);
  const customHits = activeCustom.map((c) => ({ c, hits: c.keywords.filter((k) => hasWord(text, k)) })).filter((x) => x.hits.length);
  const extras = [];
  if (enabledCats.length) {
    const best = enabledCats.reduce((a, c) => ((profileCats[c]?.priority ?? 1) > (profileCats[a]?.priority ?? 1) ? c : a));
    const pr = profileCats[best]?.priority ?? 1;
    if (pr !== 1) parts.push({ key: 'prioriteit', points: PRIORITY_POINTS[pr], why: `je prioriteit voor ${best} is ${['laag', 'normaal', 'hoog', 'zeer hoog'][pr]}` });
    for (const c of enabledCats) for (const k of profileCats[c]?.keywords ?? []) if (hasWord(text, k)) extras.push(k);
  }
  for (const { c, hits } of customHits) {
    extras.push(...hits.filter((k) => !extras.includes(k)));
    const pr = profileCats[c.id]?.priority ?? 1;
    if (pr !== 1) parts.push({ key: 'prioriteit', points: PRIORITY_POINTS[pr], why: `je prioriteit voor ${c.label} is ${['laag', 'normaal', 'hoog', 'zeer hoog'][pr]}` });
  }
  if (extras.length) parts.push({ key: 'eigen_trefwoorden', points: Math.min(15, 6 + 3 * extras.length), why: `eigen trefwoorden: ${extras.slice(0, 4).join(', ')}` });
  const catEffects = itemCats.map((c) => weights.category[c]).filter(Boolean);
  if (catEffects.length) {
    const best = catEffects.reduce((a, c) => (Math.abs(c.points) > Math.abs(a.points) ? c : a));
    if (best.points !== 0) parts.push({ key: 'feedback_categorie', points: best.points, why: `jouw eerdere feedback op ${best.n} vondst(en) in dezelfde categorie` });
  }
  const useEffects = itemCats.map((c) => usage[c]).filter(Boolean);
  if (useEffects.length) {
    const best = useEffects.reduce((a, c) => (Math.abs(c.points) > Math.abs(a.points) ? c : a));
    if (best.points !== 0) parts.push({ key: 'gebruik', points: best.points, why: `of je eerder gebouwde resultaten echt gebruikt (${best.n} in dezelfde categorie)` });
  }
  for (const s of item.sources ?? []) {
    const w = weights.source[s.id];
    if (w && w.points !== 0) { parts.push({ key: 'feedback_bron', points: Math.round(w.points / 2 * 10) / 10, why: `jouw eerdere feedback op ${w.n} vondst(en) van ${s.label}` }); break; }
  }
  const bl = personal.backlog[item.id];
  if (bl?.favorite) parts.push({ key: 'favoriet', points: 5, why: 'jouw favoriet' });
  const adjust = parts.filter((p) => !(item.score?.parts ?? []).some((q) => q.key === p.key && q.why === p.why)).reduce((s, p) => s + p.points, 0);
  return { total: Math.max(0, Math.min(100, Math.round((base + adjust) * 10) / 10)), parts, hidden };
}

export function rankItems(items, personal, { includeHidden = false } = {}) {
  const weights = learnedWeights(personal.feedback);
  const usage = usageWeights(personal.backlog);
  return items.map((item) => ({ item, ...personalScore(item, personal, weights, usage) }))
    .filter((r) => includeHidden || !r.hidden)
    .sort((a, b) => b.total - a.total || (b.item.discovered_at > a.item.discovered_at ? 1 : -1));
}

const TOP_DECAY_PER_DAY = 6;
const TOP_DECAY_MAX = 30;

/** Aantal eerdere dagen (vóór vandaag) waarop dit item al in de Top 5 stond. */
export const daysInTop = (personal, id, today) => (personal.topSeen?.[id] ?? []).filter((d) => d < today).length;

/**
 * Top 5 met variatie: wat al dagen bovenaan stond, verliest 6 punten per dag (max 30), zodat er ruimte komt voor iets anders.
 * Een nieuwe versie (release) krijgt geen aftrek: dat is echt nieuws. Alleen de Top 5 verandert; Ontdekken en de scores blijven gelijk.
 */
export function topWithVariety(ranked, personal, today) {
  return ranked.map((r) => {
    const n = r.item.kind === 'release' ? 0 : daysInTop(personal, r.item.id, today);
    if (!n) return r;
    const pts = -Math.min(TOP_DECAY_MAX, TOP_DECAY_PER_DAY * n);
    return { ...r, total: Math.max(0, Math.round((r.total + pts) * 10) / 10), parts: [...r.parts, { key: 'variatie', points: pts, why: `al ${n} ${n === 1 ? 'dag' : 'dagen'} eerder in je Top 5 gezien` }] };
  }).sort((a, b) => b.total - a.total || (b.item.discovered_at > a.item.discovered_at ? 1 : -1));
}

/** Dagelijkse briefing: compact, met vaste maxima (geen eindeloze feed). */
export function buildBriefing(items, personal, now) {
  const ranked = rankItems(items, personal);
  const byId = (r) => r.item.id;
  const prev = personal.settings.previousVisit;
  const used = new Set();
  const pick = (list, n, takeUnused = false) => {
    const out = [];
    for (const r of list) { if (out.length >= n) break; if (takeUnused && used.has(byId(r))) continue; out.push(r); }
    return out;
  };
  // Top 5: maximaal 2 per categorie, zodat één onderwerp de dag niet overneemt.
  const perCat = {}; const top = [];
  for (const r of topWithVariety(ranked, personal, now.slice(0, 10))) {
    const c = r.item.categories?.[0] ?? '_';
    if ((perCat[c] ?? 0) >= 2) continue;
    perCat[c] = (perCat[c] ?? 0) + 1; top.push(r); if (top.length === 5) break;
  }
  top.forEach((r) => used.add(byId(r)));
  const days = (r) => (Date.parse(now) - Date.parse(r.item.discovered_at)) / 86400000;
  const sections = {
    top,
    nieuw: pick(ranked.filter((r) => (prev ? r.item.discovered_at > prev : days(r) < 2)), 8),
    releases: pick(ranked.filter((r) => r.item.kind === 'release' && days(r) < 14), 6),
    repos: pick(ranked.filter((r) => r.item.kind === 'project'), 5, true),
    aiTools: pick(ranked.filter((r) => r.item.kind === 'model' || (r.item.categories ?? []).includes('ai')), 5, true),
    verbeterkansen: pick(ranked.filter((r) => (r.item.relevant_for ?? []).length > 0), 6),
    kansen: pick(ranked.filter((r) => (r.item.categories ?? []).includes('ondernemen')), 4),
  };
  const bl = Object.entries(personal.backlog);
  sections.bewaard = bl.filter(([, b]) => ['interessant', 'bewaard'].includes(b.status) || b.favorite).slice(0, 6).map(([id, b]) => ({ id, ...b }));
  sections.voorstellen = bl.filter(([, b]) => ['voorstel', 'ontwikkeling', 'onderzoek'].includes(b.status)).slice(0, 6).map(([id, b]) => ({ id, ...b }));
  return sections;
}
