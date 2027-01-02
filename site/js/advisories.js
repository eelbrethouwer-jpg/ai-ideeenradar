// Veiligheidsmeldingen voor wat je volgt, rechtstreeks vanuit je browser. Eigen versies worden alleen hier vergeleken en nooit meegestuurd.
// Bronnen: gepubliceerde GitHub-advisories van de gevolgde repository; voor Node.js de lijst van het Node.js-project zelf (Node publiceert geen GitHub-advisories).
const TTL = 6 * 3600000;
const CACHE_KEY = 'ideeenradar.advisories.v1';
const REPO = /^[a-z0-9][a-z0-9_.-]{0,59}\/(?!\.\.?$)[a-z0-9_.-]{1,100}$/i;
export const NODE_LIST = 'https://raw.githubusercontent.com/nodejs/security-wg/main/vuln/core/index.json';
const NODE_PAGE = 'https://github.com/nodejs/security-wg/tree/main/vuln/core';
const RECENT_DAYS = 180;
const NODE_RECENT = 10;
const MAX_PAGES = 10;
const RETRY = 5 * 60000;

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
// Bereiken en opgeloste versies worden nooit ingekort of afgekapt: een weggevallen bereik kan ten onrechte 'niet geraakt' opleveren.
const full = (v) => str(v, Infinity);

/** GitHub-antwoord naar meldingen; null als het antwoord geen lijst is. Ingetrokken en niet-gepubliceerde meldingen vallen weg. */
export function parseGitHub(repo, raw) {
  if (!Array.isArray(raw)) return null;
  const prefix = `https://github.com/${repo}/security/advisories/`.toLowerCase();
  return raw.flatMap((a) => {
    const url = str(a?.html_url, 300); const id = str(a?.cve_id, 40) || str(a?.ghsa_id, 40);
    if (!id || a.withdrawn_at || (a.state && a.state !== 'published') || !url.toLowerCase().startsWith(prefix)) return [];
    const affected = (Array.isArray(a.vulnerabilities) ? a.vulnerabilities : []).map((v) => ({ pkg: str(v?.package?.name, 100), range: full(v?.vulnerable_version_range), patched: full(v?.patched_versions) }));
    return [{ id, title: str(a.summary, 200) || id, severity: str(a.severity, 20), url, source: `GitHub-advisory van ${repo}`, published: str(a.published_at, 30), affected }];
  });
}

/** Lijst van het Node.js-project (object met oplopende nummers); nieuwste eerst. */
export function parseNode(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  return Object.entries(raw).sort((a, b) => Number(b[0]) - Number(a[0])).flatMap(([number, v]) => {
    if (typeof v !== 'object' || v === null) return [];
    // Oudere meldingen missen soms een CVE of https-link; die vallen niet weg, maar verwijzen dan naar de lijst zelf.
    const id = str(Array.isArray(v.cve) ? v.cve[0] : '', 40) || `Node-melding ${number}`;
    const ref = str(v.ref, 300); const url = /^https:\/\/[^\s<>"']+$/.test(ref) ? ref : NODE_PAGE;
    return [{ id, title: str(v.description, 200) || id, severity: str(v.severity, 20), url, source: 'Node.js security-wg', published: '', affected: [{ pkg: 'Node.js', range: full(v.vulnerable), patched: full(v.patched) }] }];
  });
}

const parts = (v) => { const m = /^v?(\d+(?:\.\d+){2,3})$/.exec(String(v).trim()); return m ? m[1].split('.').map(Number) : null; };
const compare = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return Math.sign(d); } return 0; };
const OPS = { '<': (d) => d < 0, '<=': (d) => d <= 0, '>': (d) => d > 0, '>=': (d) => d >= 0, '=': (d) => d === 0 };

const LAST = Infinity;
/** Van waar tot waar één voorwaarde loopt; "22.x" loopt tot en met alles binnen 22. Een ontbrekende grens is open. */
function bounds(op, want, wildcard) {
  const end = wildcard ? [...want, LAST] : want;
  if (op === '<' || op === '<=') return { hi: op === '<' ? want : end };
  if (op === '>' || op === '>=') return { lo: op === '>' ? end : want };
  return { lo: want, hi: end };
}

/** Komma's betekenen meestal "en", maar sommige bronnen zetten er ook losse reeksen achter elkaar mee (">= 1.0.0, < 1.5.0, >= 2.0.0, < 2.3.0").
 *  Alleen als de tekst maar op één manier te lezen is volgt true of false; anders null, zodat er "Controleer je versie" komt te staan. */
function inCommaList(terms) {
  if (terms.every((t) => t.hit)) return true;
  const sets = [];
  for (const t of terms) {
    const open = sets.at(-1);
    if (!t.lo && open && !open.hi) { open.hi = t.hi; open.hit &&= t.hit; } else sets.push({ ...t });
  }
  if (sets.length === 2 && !sets[0].lo && !sets[1].hi && compare(sets[1].lo, sets[0].hi) < 0) return false;  // "< 2.9.0, >= 2.0.0": één reeks, andersom geschreven
  const sorted = [...sets].sort((a, b) => (!a.lo ? -1 : !b.lo ? 1 : compare(a.lo, b.lo)));
  const clear = sorted.every((s, i) => (!s.lo || !s.hi || compare(s.lo, s.hi) <= 0) && (i === 0 || (s.lo && sorted[i - 1].hi && compare(sorted[i - 1].hi, s.lo) <= 0)));
  return clear ? sets.some((s) => s.hit) : null;
}

/** Valt de versie in het bereik? true/false, of null als het bereik niet ondubbelzinnig te lezen is. */
export function inRange(version, range) {
  const have = parts(version);
  if (!have || !range) return null;
  const results = range.split('||').map((alternative) => {
    const terms = alternative.replace(/(<=|>=|<|>|=)\s+/g, '$1').split(/[,\s]+/).filter(Boolean);
    if (!terms.length) return null;
    const hits = terms.map((term) => {
      const m = /^(<=|>=|<|>|=)?v?(\d+(?:\.\d+){0,3})(\.[x*])?$/.exec(term);
      if (!m) return null;
      const [, op, number, wildcard] = m;
      const want = number.split('.').map(Number);
      if (!wildcard && (want.length < 3 || !op)) return null;  // "2.1" of een los versienummer kan van alles betekenen
      return { hit: OPS[op ?? '='](compare(wildcard ? have.slice(0, want.length) : have, want)), ...bounds(op, want, wildcard) };
    });
    // Eén onbekend woord (bijv. "OR") kan de betekenis omdraaien: dan telt geen enkele vergelijking uit dit deel.
    return hits.includes(null) ? null : inCommaList(hits);
  });
  return results.includes(true) ? true : results.includes(null) ? null : false;
}

/** 'geraakt', 'niet' (buiten het genoemde bereik) of 'onbekend'. */
export function verdict(advisory, version) {
  const results = advisory.affected.map((a) => {
    const hit = inRange(version, a.range);
    if (hit !== true || advisory.source !== 'Node.js security-wg') return hit;
    // Node noemt hele reeksen ("22.x"); binnen die reeks is de opgeloste versie en alles daarna niet meer geraakt.
    // Bij de oude 0.x-versies is elke 0.10, 0.12 enz. een eigen reeks.
    const have = parts(version);
    return !a.patched.split('||').some((p) => { const fix = parts(p.trim().replace(/^\^/, '')); return fix && fix[0] === have[0] && (fix[0] > 0 || fix[1] === have[1]) && compare(have, fix) >= 0; });
  });
  return results.includes(true) ? 'geraakt' : results.length && results.every((r) => r === false) ? 'niet' : 'onbekend';
}

/** Alle meldingen in twee groepen: 'shown' raakt jouw versie of is recent; 'older' is de rest (nooit als "veilig"). */
export function split(advisories, version, now = Date.now()) {
  const order = { geraakt: 0, onbekend: 1, niet: 2 };
  const all = advisories.map((a, i) => ({ ...a, verdict: verdict(a, version), recent: a.published ? now - Date.parse(a.published) <= RECENT_DAYS * 86400000 : i < NODE_RECENT }))
    .sort((a, b) => order[a.verdict] - order[b.verdict]);
  const main = (a) => a.verdict === 'geraakt' || a.recent;
  return { shown: all.filter(main), older: all.filter((a) => !main(a)) };
}

export const relevant = (advisories, version, now = Date.now()) => split(advisories, version, now).shown;

/** Wanneer opnieuw controleren: zodra het oudste resultaat 6 uur oud is, of na 5 minuten als iets mislukte. */
export const nextCheck = (results, now = Date.now()) => (results.some((r) => r.error) ? now + RETRY : Math.min(now, ...results.map((r) => r.at ?? now)) + TTL);

const safeStorage = () => { try { return globalThis.localStorage; } catch { return null; } };

const nextPage = (res) => /<(https:\/\/api\.github\.com\/[^<>\s]+)>;\s*rel="next"/.exec(res.headers?.get?.('link') ?? '')?.[1];

/** Haalt alle pagina's van de bron op. Bij een fout blijven de al opgehaalde meldingen behouden. */
async function fetchAdvisories(repo, fetchFn) {
  const node = repo.toLowerCase() === 'nodejs/node';
  const advisories = [];
  let url = node ? NODE_LIST : `https://api.github.com/repos/${repo}/security-advisories?state=published&sort=published&per_page=100`;
  try {
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const res = await fetchFn(url, node ? { cache: 'no-store' } : { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (!res.ok) return { advisories, error: res.status === 403 || res.status === 429 ? 'Limiet van GitHub bereikt; probeer later opnieuw.' : `De bron meldde ${res.status}.` };
      const list = node ? parseNode(await res.json()) : parseGitHub(repo, await res.json());
      if (!list) return { advisories, error: 'Onverwacht antwoord van de bron.' };
      advisories.push(...list);
      url = node ? undefined : nextPage(res);
    }
  } catch { return { advisories, error: 'Niet bereikbaar.' }; }
  return { advisories, partial: url ? `Alleen de eerste ${advisories.length} meldingen zijn opgehaald; kijk ook bij de bron.` : '' };
}

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const usable = (e) => isObj(e) && Array.isArray(e.advisories) && e.advisories.every((a) => typeof a?.id === 'string' && Array.isArray(a.affected));

/** Vergeet alle bewaarde meldingen: daaraan is te zien welke onderdelen je volgde. */
export function clearAdvisories(storage = safeStorage()) { try { storage?.removeItem(CACHE_KEY); } catch { /* geen opslag */ } }

/** Per repository { repo, advisories, at } en bij een fout ook { error }. Alleen een volledig gelukte controle geldt 6 uur; mislukt een
 *  controle (deels), dan wordt wat bekend is toch bewaard (als verlopen, dus snel een nieuwe poging) en blijft het zichtbaar.
 *  previous: het vorige resultaat, voor als de browser niets kan opslaan. Bewaard wordt alleen wat je nu volgt, en niets meer zodra
 *  active() false geeft (alles gewist of de volglijst gewijzigd). */
export async function checkAdvisories(repos, { fetchFn = fetch, storage = safeStorage(), now = Date.now(), previous = [], active = () => true } = {}) {
  let stored = null;
  try { stored = JSON.parse(storage?.getItem(CACHE_KEY) ?? '{}'); } catch { /* onleesbaar: opnieuw ophalen */ }
  const wanted = repos.filter((repo) => REPO.test(repo)).slice(0, 30);
  const cache = Object.fromEntries(wanted.filter((repo) => isObj(stored) && usable(stored[repo])).map((repo) => [repo, stored[repo]]));
  const save = () => { if (active()) try { storage?.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* geen opslag */ } };
  save();
  const out = [];
  for (const repo of wanted) {
    const known = [previous.find((r) => r.repo === repo), cache[repo]].filter(usable);
    const fresh = known.find((e) => !e.error && e.at <= now && now - e.at < TTL);
    if (fresh) { out.push({ ...fresh, repo }); continue; }
    if (!active()) break;
    const { advisories, error, partial } = await fetchAdvisories(repo, fetchFn);
    if (!error) { cache[repo] = { at: now, advisories, partial }; out.push({ repo, ...cache[repo] }); save(); continue; }
    const seen = new Set(advisories.map((a) => a.id));
    const all = [...advisories, ...(known[0]?.advisories ?? []).filter((a) => !seen.has(a.id))];
    if (all.length) { cache[repo] = { at: 0, advisories: all }; save(); }
    out.push({ repo, error, ...(all.length ? { advisories: all } : {}) });
  }
  return out;
}
