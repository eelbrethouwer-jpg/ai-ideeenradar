// "Volgen": nieuwste release van repositories die jij volgt, rechtstreeks vanuit je browser bij de openbare GitHub-API (zonder token).
// Privacy: GitHub ziet je IP-adres en welke openbare repo's worden opgevraagd; er worden geen persoonlijke gegevens verstuurd. 6 uur cache.
const TTL = 6 * 3600000;
const CACHE_KEY = 'ideeenradar.releases.v1';
const REPO = /^[a-z0-9][a-z0-9_.-]{0,59}\/(?!\.\.?$)[a-z0-9_.-]{1,100}$/i;

export function parseRelease(repo, raw) {
  if (!REPO.test(repo) || typeof raw !== 'object' || raw === null || raw.draft || raw.prerelease) return null;
  const published = Date.parse(raw.published_at ?? '');
  const url = typeof raw.html_url === 'string' && raw.html_url.startsWith(`https://github.com/${repo}/`) ? raw.html_url : `https://github.com/${repo}/releases`;
  if (typeof raw.tag_name !== 'string' || Number.isNaN(published)) return null;
  return { repo, tag: raw.tag_name.slice(0, 80), name: typeof raw.name === 'string' ? raw.name.slice(0, 120) : '', published_at: new Date(published).toISOString(), url };
}

const safeStorage = () => { try { return globalThis.localStorage; } catch { return null; } };  // toegang kan een SecurityError geven

/** Vergeet de bewaarde versies: daaraan is te zien welke onderdelen je volgde. */
export function clearReleases(storage = safeStorage()) { try { storage?.removeItem(CACHE_KEY); } catch { /* geen opslag */ } }

/** Er wordt niets bewaard zodra active() false geeft (alles is intussen gewist). */
export async function checkReleases(repos, { fetchFn = fetch, storage = safeStorage(), now = Date.now(), active = () => true } = {}) {
  let cache = {};
  try { cache = JSON.parse(storage?.getItem(CACHE_KEY) ?? '{}') ?? {}; } catch { cache = {}; }
  const out = [];
  for (const repo of repos.slice(0, 30)) {
    if (!active()) break;
    const hit = cache[repo];
    if (hit && now - hit.at < TTL) { if (hit.release) out.push({ ...hit.release, cached: true }); else out.push({ repo, none: true, cached: true }); continue; }
    try {
      const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (res.status === 404) { cache[repo] = { at: now, release: null }; out.push({ repo, none: true }); continue; }
      if (!res.ok) { out.push({ repo, error: res.status === 403 ? 'Limiet van GitHub bereikt; probeer later opnieuw.' : `GitHub meldde ${res.status}.` }); continue; }
      const release = parseRelease(repo, await res.json());
      cache[repo] = { at: now, release };
      out.push(release ?? { repo, none: true });
    } catch { out.push({ repo, error: 'Niet bereikbaar.' }); }
  }
  if (active()) try { storage?.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* geen opslag */ }
  return out;
}
