// Veiligheidsmeldingen voor wat je volgt, rechtstreeks vanuit je browser. Eigen versies worden alleen hier vergeleken en nooit meegestuurd.
// Bronnen: gepubliceerde GitHub-advisories van de gevolgde repository; voor Node.js de lijst van het Node.js-project zelf (Node publiceert geen GitHub-advisories).
const TTL = 6 * 3600000;
const CACHE_KEY = 'ideeenradar.advisories.v1';
const REPO = /^[a-z0-9][a-z0-9_.-]{0,59}\/(?!\.\.?$)[a-z0-9_.-]{1,100}$/i;
export const NODE_LIST = 'https://raw.githubusercontent.com/nodejs/security-wg/main/vuln/core/index.json';
const NODE_PAGE = 'https://github.com/nodejs/security-wg/tree/main/vuln/core';
const RECENT_DAYS = 180;
const NODE_RECENT = 10;

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** GitHub-antwoord naar meldingen; null als het antwoord geen lijst is. Ingetrokken en niet-gepubliceerde meldingen vallen weg. */
export function parseGitHub(repo, raw) {
  if (!Array.isArray(raw)) return null;
  const prefix = `https://github.com/${repo}/security/advisories/`.toLowerCase();
  return raw.flatMap((a) => {
    const url = str(a?.html_url, 300); const id = str(a?.cve_id, 40) || str(a?.ghsa_id, 40);
    if (!id || a.withdrawn_at || (a.state && a.state !== 'published') || !url.toLowerCase().startsWith(prefix)) return [];
    const affected = (Array.isArray(a.vulnerabilities) ? a.vulnerabilities : []).slice(0, 10).map((v) => ({ pkg: str(v?.package?.name, 100), range: str(v?.vulnerable_version_range, 200), patched: str(v?.patched_versions, 200) }));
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
    return [{ id, title: str(v.description, 200) || id, severity: str(v.severity, 20), url, source: 'Node.js security-wg', published: '', affected: [{ pkg: 'Node.js', range: str(v.vulnerable, 200), patched: str(v.patched, 200) }] }];
  });
}

const parts = (v) => { const m = /^v?(\d+(?:\.\d+){2,3})$/.exec(String(v).trim()); return m ? m[1].split('.').map(Number) : null; };
const compare = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return Math.sign(d); } return 0; };
const OPS = { '<': (d) => d < 0, '<=': (d) => d <= 0, '>': (d) => d > 0, '>=': (d) => d >= 0, '=': (d) => d === 0 };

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
      return OPS[op ?? '='](compare(wildcard ? have.slice(0, want.length) : have, want));
    });
    return hits.includes(false) ? false : hits.includes(null) ? null : true;
  });
  return results.includes(true) ? true : results.includes(null) ? null : false;
}

/** 'geraakt', 'niet' (buiten het genoemde bereik) of 'onbekend'. */
export function verdict(advisory, version) {
  const results = advisory.affected.map((a) => {
    const hit = inRange(version, a.range);
    if (hit !== true || advisory.source !== 'Node.js security-wg') return hit;
    // Node noemt hele reeksen ("22.x"); binnen die reeks is de opgeloste versie en alles daarna niet meer geraakt.
    const have = parts(version);
    return !a.patched.split('||').some((p) => { const fix = parts(p.trim().replace(/^\^/, '')); return fix && fix[0] === have[0] && compare(have, fix) >= 0; });
  });
  return results.includes(true) ? 'geraakt' : results.length && results.every((r) => r === false) ? 'niet' : 'onbekend';
}

/** Wat getoond wordt: alles wat jouw versie raakt, plus recente meldingen (ook zonder of buiten jouw versie, nooit als "veilig"). */
export function relevant(advisories, version, now = Date.now()) {
  const order = { geraakt: 0, onbekend: 1, niet: 2 };
  return advisories.map((a, i) => ({ ...a, verdict: verdict(a, version), recent: a.published ? now - Date.parse(a.published) <= RECENT_DAYS * 86400000 : i < NODE_RECENT }))
    .filter((a) => a.verdict === 'geraakt' || a.recent).sort((a, b) => order[a.verdict] - order[b.verdict]);
}

const safeStorage = () => { try { return globalThis.localStorage; } catch { return null; } };

/** Per repository { repo, advisories } of { repo, error }. Alleen gelukte antwoorden worden 6 uur onthouden. */
export async function checkAdvisories(repos, { fetchFn = fetch, storage = safeStorage(), now = Date.now() } = {}) {
  let cache = {};
  try { cache = JSON.parse(storage?.getItem(CACHE_KEY) ?? '{}') ?? {}; } catch { cache = {}; }
  const out = [];
  for (const repo of repos.slice(0, 30)) {
    if (!REPO.test(repo)) continue;
    const hit = cache[repo];
    if (hit && now - hit.at < TTL && Array.isArray(hit.advisories)) { out.push({ repo, advisories: hit.advisories }); continue; }
    const node = repo.toLowerCase() === 'nodejs/node';
    try {
      const res = node ? await fetchFn(NODE_LIST, { cache: 'no-store' })
        : await fetchFn(`https://api.github.com/repos/${repo}/security-advisories?state=published&sort=published&per_page=100`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (!res.ok) { out.push({ repo, error: res.status === 403 || res.status === 429 ? 'Limiet van GitHub bereikt; probeer later opnieuw.' : `De bron meldde ${res.status}.` }); continue; }
      const advisories = node ? parseNode(await res.json()) : parseGitHub(repo, await res.json());
      if (!advisories) { out.push({ repo, error: 'Onverwacht antwoord van de bron.' }); continue; }
      cache[repo] = { at: now, advisories };
      out.push({ repo, advisories });
    } catch { out.push({ repo, error: 'Niet bereikbaar.' }); }
  }
  try { storage?.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* geen opslag */ }
  return out;
}
