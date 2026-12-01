// Openbare gegevens laden en valideren. De pagina vertrouwt de JSON niet blind: elk item wordt gecontroleerd en ongeldige items vallen weg.
export const KINDS = ['project', 'release', 'model', 'paper', 'article', 'discussion'];
const HTTPS = /^https:\/\/[^\s<>"']{1,500}$/;
export const STALE_HOURS = 48;

export function validateItem(i) {
  if (typeof i !== 'object' || i === null) return null;
  // Een sleutel wordt nooit afgekapt (twee verschillende ontdekkingen zouden dezelfde sleutel krijgen); te lang of vreemd = ongeldig.
  if (typeof i.id !== 'string' || !/^(?:github|url):[^\s<>"'`\\]{1,600}$/.test(i.id) || typeof i.title !== 'string' || !i.title || !HTTPS.test(i.url ?? '') || !KINDS.includes(i.kind)) return null;
  const sources = (Array.isArray(i.sources) ? i.sources : []).filter((s) => s && HTTPS.test(s.url ?? '') && typeof s.label === 'string').slice(0, 8);
  if (!sources.length) return null; // zonder herleidbare bron geen ontdekking
  return {
    id: i.id, title: i.title.slice(0, 140), summary: typeof i.summary === 'string' ? i.summary.slice(0, 320) : '', url: i.url, kind: i.kind,
    categories: (Array.isArray(i.categories) ? i.categories : []).filter((c) => typeof c === 'string').slice(0, 8), sources,
    published_at: typeof i.published_at === 'string' ? i.published_at : null, updated_at: typeof i.updated_at === 'string' ? i.updated_at : null,
    discovered_at: typeof i.discovered_at === 'string' ? i.discovered_at : '', facts: typeof i.facts === 'object' && i.facts ? i.facts : {},
    estimates: typeof i.estimates === 'object' && i.estimates ? i.estimates : {}, relevant_for: Array.isArray(i.relevant_for) ? i.relevant_for.slice(0, 8) : [],
    score: i.score && Array.isArray(i.score.parts) ? { total: Number(i.score.total) || 0, parts: i.score.parts.slice(0, 12) } : { total: 0, parts: [] },
    flags: Array.isArray(i.flags) ? i.flags.filter((f) => typeof f === 'string') : [],
  };
}

export function isStale(generatedAt, now = Date.now()) {
  const t = Date.parse(generatedAt ?? '');
  return Number.isNaN(t) || now - t > STALE_HOURS * 3600000;
}

export async function loadData(fetchFn = fetch, now = Date.now()) {
  const empty = { items: [], categories: [], projects: [], sources: [], generatedAt: null, stale: true, state: null };
  try {
    const res = await fetchFn('data/items.json', { cache: 'no-store' });
    if (!res.ok) return { ...empty, error: res.status === 404 ? 'Er is nog geen publicatie met ontdekkingen. De eerste dagelijkse verzameling moet nog draaien.' : 'De gegevens konden niet worden geladen. Probeer het later opnieuw.' };
    const raw = await res.json();
    if (!raw || raw.schema !== 2 || !Array.isArray(raw.items)) return { ...empty, error: 'De gegevens hebben een onbekend formaat (verwacht schema 2). De pagina toont daarom niets in plaats van iets onbetrouwbaars.' };
    const items = raw.items.map(validateItem).filter(Boolean);
    return { items, categories: (raw.categories ?? []).filter((c) => c && typeof c.id === 'string' && typeof c.label === 'string'), projects: raw.projects ?? [], sources: normalizeSources(raw.sources), generatedAt: raw.generated_at ?? null, stale: isStale(raw.generated_at, now), state: raw.state_kind ?? null, error: null };
  } catch {
    return { ...empty, error: 'De gegevens konden niet worden geladen. Probeer het later opnieuw.' };
  }
}

/** Bronstatus uit de pijplijn: ok | partial | failed | disabled. Oudere uitvoer met alleen `ok` wordt vertaald. */
export function normalizeSources(list) {
  return (Array.isArray(list) ? list : []).filter((s) => s && typeof s.id === 'string').map((s) => {
    const state = ['ok', 'partial', 'failed', 'disabled'].includes(s.state) ? s.state : s.ok === null ? 'disabled' : s.ok === false ? 'failed' : 'ok';
    return { id: s.id.slice(0, 40), state, count: Number(s.count) || 0, calls: Number(s.calls) || 0, failedCalls: Number(s.failed_calls) || 0, error: typeof s.error === 'string' ? s.error.slice(0, 160) : null };
  });
}
