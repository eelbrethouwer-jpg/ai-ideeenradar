// Persoonlijke staat van de eigenaar: alleen in deze browser (localStorage), nooit naar een server of de repository.
// Alles wat wordt gelezen of geïmporteerd wordt gevalideerd; kapotte of vreemde gegevens worden genegeerd, nooit uitgevoerd.

export const KEY = 'ideeenradar.personal.v1';
export const STATUSES = ['nieuw', 'interessant', 'bewaard', 'later', 'onderzoek', 'voorstel', 'ontwikkeling', 'gerealiseerd', 'afgewezen'];
export const STATUS_LABELS = { nieuw: 'Nieuw ontdekt', interessant: 'Interessant', bewaard: 'Bewaard', later: 'Later bekijken', onderzoek: 'In onderzoek', voorstel: 'Projectvoorstel', ontwikkeling: 'In ontwikkeling', gerealiseerd: 'Gerealiseerd', afgewezen: 'Afgewezen' };
export const FEEDBACK = ['meer', 'minder', 'niet_relevant', 'al_bekend', 'voor_project'];
export const FEEDBACK_LABELS = { meer: 'Meer hiervan', minder: 'Minder hiervan', niet_relevant: 'Niet relevant', al_bekend: 'Al bekend', voor_project: 'Interessant voor een project' };
/** Antwoorden op "Was het de moeite waard?": gebruik je het gebouwde resultaat echt? */
export const USAGE = ['ja', 'soms', 'nee'];
export const USAGE_LABELS = { ja: 'Ja, ik gebruik het', soms: 'Soms', nee: 'Nee' };
export const USAGE_AFTER_DAYS = 30;
const MAX_NOTE = 4000;
const MAX_ITEMS = 2000;
const MAX_DELETED = 200;
// Afbeeldingen bij een eigen idee staan als data-adres in dezelfde opslag; die is klein, dus begrensd per stuk, per idee en in totaal.
export const MAX_IMAGES = 3;
export const MAX_IMAGE_CHARS = 300_000;
const MAX_IMAGES_TOTAL_CHARS = 2_500_000;
const MAX_IMPORT_CHARS = 8_000_000; // ruim genoeg voor een eigen export met afbeeldingen
const IMAGE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
// Sleutels uit de pijplijn: `github:eigenaar/repo` of `url:host/pad?id=1` (met query en %-codering). Het voorvoegsel sluit sleutels als `__proto__` uit.
const ID = /^(?:github|url|own):[^\s<>"'`\\]{1,600}$/;
const CATEGORY_ID = /^[a-z0-9_-]{1,40}$/;

export const emptyState = () => ({
  version: 1,
  profile: { categories: {}, custom: [], blocked: [] },
  feedback: {},
  backlog: {},
  deleted: {},
  follows: [],
  versions: {},
  topSeen: {},
  settings: { theme: 'auto', homehubUrl: '', lastVisit: null, previousVisit: null },
});

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max) : '');
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Alleen http(s)-adressen zonder inloggegevens; anders ''. Voor de optionele terugknop naar HomeHub. */
export function safeHomeHubUrl(value) {
  try {
    const u = new URL(String(value));
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return '';
    return u.href.slice(0, 300);
  } catch { return ''; }
}

const cleanImages = (v) => (Array.isArray(v) ? v : []).filter((i) => typeof i === 'string' && i.length <= MAX_IMAGE_CHARS && IMAGE.test(i)).slice(0, MAX_IMAGES);
const imageChars = (state) => [...Object.values(state.backlog), ...Object.values(state.deleted)].flatMap((b) => b.images ?? []).reduce((n, i) => n + i.length, 0);
const cleanCategories = (v) => (Array.isArray(v) ? v : []).filter((c) => CATEGORY_ID.test(String(c))).slice(0, 8);

/** Laatste keer dat de historie 'gerealiseerd' noemt, of ''. */
const lastRealised = (history) => [...(Array.isArray(history) ? history : [])].reverse().find((h) => h?.status === 'gerealiseerd')?.at ?? '';

/** Zet één backlog-item om in een geldig item (onbekende velden vervallen). */
function cleanIdea(b) {
  const snap = isObj(b.snapshot) ? b.snapshot : {};
  return {
    status: STATUSES.includes(b.status) ? b.status : 'nieuw',
    favorite: b.favorite === true,
    priority: Math.round(num(b.priority, 0, 3, 0)),
    rating: Math.round(num(b.rating, 0, 5, 0)),
    notes: text(b.notes, MAX_NOTE),
    reason: text(b.reason, 200),
    reviewAt: /^\d{4}-\d{2}-\d{2}$/.test(b.reviewAt || '') ? b.reviewAt : '',
    tags: (Array.isArray(b.tags) ? b.tags : []).map((t) => text(t, 30).toLowerCase().trim()).filter(Boolean).slice(0, 12),
    projects: (Array.isArray(b.projects) ? b.projects : []).map((t) => text(t, 40)).filter(Boolean).slice(0, 8),
    history: (Array.isArray(b.history) ? b.history : []).filter(isObj).slice(-50).map((h) => ({ at: text(h.at, 30), status: STATUSES.includes(h.status) ? h.status : null, rating: Math.round(num(h.rating, 0, 5, 0)), note: text(h.note, 200) })),
    snapshot: { title: text(snap.title, 140), url: /^https:\/\/[^\s<>"']{1,492}$/.test(snap.url || '') ? snap.url : '', summary: text(snap.summary, 320), kind: text(snap.kind, 20), categories: cleanCategories(snap.categories) },
    // Apart bewaard, want de historie wordt ingekort; oudere gegevens: uit de historie vóór het inkorten.
    builtAt: text(b.builtAt, 30) || text(lastRealised(b.history), 30),
    usage: isObj(b.usage) && USAGE.includes(b.usage.value) ? { value: b.usage.value, at: text(b.usage.at, 30) } : null,
    compare: b.compare === true,
    analysis: text(b.analysis, MAX_NOTE),
    buildUrl: /^https:\/\/[^\s<>"']{1,492}$/.test(b.buildUrl || '') ? b.buildUrl : '',
    result: text(b.result, MAX_NOTE),
    images: cleanImages(b.images),
  };
}

/** Zet willekeurige invoer om in een geldige staat (onbekende velden vervallen). Nooit een uitzondering. */
export function normalize(raw) {
  const s = emptyState();
  if (!isObj(raw)) return s;
  const p = isObj(raw.profile) ? raw.profile : {};
  if (isObj(p.categories)) {
    for (const [id, c] of Object.entries(p.categories).slice(0, 50)) {
      if (!CATEGORY_ID.test(id) || !isObj(c)) continue;
      s.profile.categories[id] = { enabled: c.enabled !== false, priority: Math.round(num(c.priority, 0, 3, 1)), keywords: (Array.isArray(c.keywords) ? c.keywords : []).map((k) => text(k, 40).toLowerCase().trim()).filter(Boolean).slice(0, 20) };
    }
  }
  if (Array.isArray(p.custom)) {
    for (const c of p.custom.slice(0, 20)) {
      if (!isObj(c) || !CATEGORY_ID.test(String(c.id))) continue;
      s.profile.custom.push({ id: c.id, label: text(c.label, 60) || c.id, keywords: (Array.isArray(c.keywords) ? c.keywords : []).map((k) => text(k, 40).toLowerCase().trim()).filter(Boolean).slice(0, 20) });
    }
  }
  if (Array.isArray(p.blocked)) s.profile.blocked = [...new Set(p.blocked.map((k) => text(k, 40).toLowerCase().trim()).filter(Boolean))].slice(0, 50);
  if (isObj(raw.feedback)) {
    for (const [id, f] of Object.entries(raw.feedback).slice(0, MAX_ITEMS)) {
      if (ID.test(id) && isObj(f) && FEEDBACK.includes(f.value)) s.feedback[id] = { value: f.value, at: text(f.at, 30), project: text(f.project, 40), categories: (Array.isArray(f.categories) ? f.categories : []).filter((c) => CATEGORY_ID.test(String(c))).slice(0, 8), source: text(f.source, 40) };
    }
  }
  if (isObj(raw.backlog)) {
    for (const [id, b] of Object.entries(raw.backlog).slice(0, MAX_ITEMS)) {
      if (!ID.test(id) || !isObj(b)) continue;
      s.backlog[id] = cleanIdea(b);
    }
  }
  // Verwijderde ideeën (met reden), zodat een vergissing te herstellen is; begrensd op 200.
  if (isObj(raw.deleted)) {
    for (const [id, b] of Object.entries(raw.deleted).slice(0, MAX_DELETED)) {
      if (!ID.test(id) || !isObj(b)) continue;
      s.deleted[id] = { ...cleanIdea(b), deletedAt: text(b.deletedAt, 30), deleteReason: text(b.deleteReason, 200) };
    }
  }
  // Dagen waarop een vondst in de Top 5 stond (voor een afnemende bonus); begrensd zodat de opslag klein blijft.
  if (isObj(raw.topSeen)) {
    for (const [id, days] of Object.entries(raw.topSeen).slice(0, 200)) {
      if (!ID.test(id) || !Array.isArray(days)) continue;
      const ok = [...new Set(days.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().slice(-14);
      if (ok.length) s.topSeen[id] = ok;
    }
  }
  if (Array.isArray(raw.follows)) s.follows = [...new Set(raw.follows.filter((r) => typeof r === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}\/(?!\.\.?$)[A-Za-z0-9_.-]{1,100}$/.test(r)).map((r) => r.toLowerCase()))].slice(0, 30);
  // Eigen versies van gevolgde onderdelen (voor de veiligheidsmeldingen); blijven in deze browser.
  if (isObj(raw.versions)) {
    for (const [repo, v] of Object.entries(raw.versions)) {
      if (s.follows.includes(repo) && typeof v === 'string' && /^v?\d{1,6}(?:\.\d{1,6}){2,3}$/.test(v.trim())) s.versions[repo] = v.trim();
    }
  }
  const st = isObj(raw.settings) ? raw.settings : {};
  s.settings = { theme: ['auto', 'light', 'dark'].includes(st.theme) ? st.theme : 'auto', homehubUrl: safeHomeHubUrl(st.homehubUrl), lastVisit: text(st.lastVisit, 30) || null, previousVisit: text(st.previousVisit, 30) || null };
  return s;
}

/** Opslag met try/catch: werkt ook als localStorage ontbreekt (privévenster) — dan blijft de staat alleen in het geheugen. */
export function createStore(storage = (() => { try { return globalThis.localStorage; } catch { return null; } })()) {
  let state = emptyState();
  let persisted = true;
  let corrupt = false;
  try {
    const raw = storage?.getItem(KEY);
    if (raw) state = normalize(JSON.parse(raw));
  } catch { corrupt = true; }
  if (!storage) persisted = false;
  const subs = new Set();
  const save = () => {
    try { storage?.setItem(KEY, JSON.stringify(state)); persisted = !!storage; } catch { persisted = false; }
    for (const f of subs) f(state);
  };
  return {
    get: () => state,
    isPersisted: () => persisted,
    wasCorrupt: () => corrupt,
    subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
    update(fn) { const next = structuredClone(state); fn(next); state = normalize(next); save(); },
    /** Als update, maar wijzigt niets en geeft false als de browser het niet kan opslaan (geen opslag, of vol door afbeeldingen). */
    tryUpdate(fn) {
      if (!storage) return false;
      const next = structuredClone(state); fn(next); const clean = normalize(next);
      try { storage.setItem(KEY, JSON.stringify(clean)); } catch { return false; }
      state = clean; persisted = true;
      for (const f of subs) f(state);
      return true;
    },
    replace(raw) { state = normalize(raw); save(); },
    exportJson: () => JSON.stringify({ format: 'ideeenradar-persoonlijk', ...state }, null, 2),
  };
}

/** Import: strikt formaat, maximaal 8 miljoen tekens; geeft {ok, state|error}. Er wordt niets uitgevoerd of opgehaald. */
export function parseImport(textValue) {
  if (typeof textValue !== 'string' || textValue.length > MAX_IMPORT_CHARS) return { ok: false, error: 'Bestand te groot of geen tekst.' };
  let raw;
  try { raw = JSON.parse(textValue); } catch { return { ok: false, error: 'Geen geldige JSON.' }; }
  if (!isObj(raw) || raw.format !== 'ideeenradar-persoonlijk' || raw.version !== 1) return { ok: false, error: 'Onbekend formaat of versie.' };
  const state = normalize(raw);
  if (imageChars(state) > MAX_IMAGES_TOTAL_CHARS) return { ok: false, error: 'Niet geïmporteerd: er zitten te veel afbeeldingen in dit bestand. Je huidige gegevens zijn niet gewijzigd.' };
  return { ok: true, state };
}

/**
 * Volgende stap in de route van een idee: selectie → analyse → bouw → terugkoppeling.
 * Volgt alleen uit wat de gebruiker zelf koos of vastlegde: 'analyse', 'bouw', 'terugkoppeling' of 'klaar'.
 */
export function routeStep(idea) {
  if (idea.status === 'gerealiseerd' || idea.status === 'afgewezen') return idea.result ? 'klaar' : 'terugkoppeling';
  return idea.status === 'ontwikkeling' || idea.analysis ? 'bouw' : 'analyse';
}

/** Zet de status van een idee en bewaart de historie van eerdere beoordelingen. */
/** Normaliseert een titel voor dubbele-ideeën-detectie: kleine letters, zonder leestekens en dubbele spaties. */
export const titleKey = (t) => String(t ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Legt een EIGEN idee vast (zonder ontdekking uit de radar). Alleen in deze browser; nooit een uitvoering of installatie.
 * Geeft { ok:true, id } of { ok:false, reason }. Een https-link is optioneel; andere schema's worden geweigerd. Dubbele titels (ook van ontdekkingen) worden gemeld, niet toegevoegd.
 */
export function addOwnIdea(state, { title, summary = '', url = '', project = '', images = [] }, now, rand = Math.random) {
  const t = text(title, 140).trim(); if (!t) return { ok: false, reason: 'Geef het idee een titel.' };
  const u = String(url ?? '').trim();
  if (u && !/^https:\/\/[^\s<>"']{1,492}$/.test(u)) return { ok: false, reason: 'Een link moet met https:// beginnen.' };
  if (Object.keys(state.backlog).length >= MAX_ITEMS) return { ok: false, reason: 'Je backlog is vol (2000 ideeën).' };
  const key = titleKey(t);
  if (Object.values(state.backlog).some((b) => titleKey(b.snapshot?.title) === key)) return { ok: false, reason: 'Dit idee staat al in je lijst (zelfde titel).' };
  const pics = cleanImages(images);
  if (pics.length && imageChars(state) + pics.join('').length > MAX_IMAGES_TOTAL_CHARS) return { ok: false, reason: 'Er is geen ruimte meer voor afbeeldingen. Verwijder ideeën met afbeeldingen en wis ze daarna definitief onder Verwijderd.' };
  const id = 'own:' + Date.parse(now).toString(36) + '-' + Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0');
  state.backlog[id] = { status: 'bewaard', favorite: false, priority: 0, rating: 0, notes: '', reason: '', reviewAt: '', tags: [], projects: project ? [text(project, 40)] : [], history: [{ at: now, status: 'bewaard', rating: 0, note: 'eigen idee vastgelegd' }], snapshot: { title: t, url: u, summary: text(summary, 320).trim(), kind: 'eigen' }, compare: false, images: pics };
  return { ok: true, id };
}

export function setStatus(state, item, status, now) {
  const b = state.backlog[item.id] ?? { status: 'nieuw', favorite: false, priority: 0, rating: 0, notes: '', reason: '', reviewAt: '', tags: [], projects: [], history: [], snapshot: {}, compare: false };
  if (b.status !== status) b.history = [...(b.history ?? []), { at: now, status, rating: b.rating, note: '' }];
  if (status === 'gerealiseerd' && b.status !== status) b.builtAt = now;
  b.status = status;
  b.snapshot = { title: item.title, url: item.url, summary: item.summary, kind: item.kind, categories: cleanCategories(item.categories ?? b.snapshot?.categories) };
  state.backlog[item.id] = b;
}

/** Moment waarop het idee (voor het laatst) op Gerealiseerd is gezet, of '' als dat niet bekend is. */
export const builtAt = (idea) => idea.builtAt || lastRealised(idea.history);

/** Vraag om een oordeel: gebouwd, minstens 30 dagen geleden en nog niet beantwoord. */
export function usageDue(idea, now) {
  if (idea.status !== 'gerealiseerd' || idea.usage) return false;
  return Date.parse(now) - Date.parse(builtAt(idea)) >= USAGE_AFTER_DAYS * 86400000;
}

/**
 * Legt het antwoord vast ('' wist het). `live` is de vondst als die nog in de radar staat: daaruit komen de categorieën
 * voor ideeën die bewaard zijn voordat die werden onthouden.
 */
export function setUsage(state, id, value, now, live = null) {
  const b = state.backlog[id]; if (!b || (value && !USAGE.includes(value))) return false;
  b.usage = value ? { value, at: now } : null;
  if (live?.categories?.length) b.snapshot.categories = cleanCategories(live.categories);
  return true;
}

/**
 * Verwijdert een idee uit Mijn ideeën en bewaart het (met reden) onder Verwijderd, zodat het terug te zetten is.
 * Bij meer dan 200 verwijderde ideeën vervalt het oudste. Geeft false als het idee niet bestaat.
 */
export function deleteIdea(state, id, reason, now) {
  const b = state.backlog[id]; if (!b) return false;
  state.deleted[id] = { ...b, deletedAt: now, deleteReason: text(reason, 200).trim() };
  delete state.backlog[id];
  const ids = Object.keys(state.deleted);
  if (ids.length > MAX_DELETED) for (const old of ids.sort((x, y) => String(state.deleted[x].deletedAt).localeCompare(String(state.deleted[y].deletedAt))).slice(0, ids.length - MAX_DELETED)) delete state.deleted[old];
  return true;
}

/** Zet een verwijderd idee terug in Mijn ideeën (met zijn notities en historie). Geeft false als dat niet kan (bestaat niet, of de backlog is vol). */
export function restoreIdea(state, id, now) {
  const d = state.deleted[id]; if (!d || state.backlog[id] || Object.keys(state.backlog).length >= MAX_ITEMS) return false;
  const { deletedAt, deleteReason, ...b } = d;
  b.history = [...(b.history ?? []), { at: now, status: null, rating: b.rating, note: 'teruggezet uit Verwijderd' }].slice(-50);
  state.backlog[id] = b; delete state.deleted[id];
  return true;
}
