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

/** Oude projects.json (schema 1) → items, zodat de pagina blijft werken totdat de eerste run van de nieuwe pijplijn is geweest. */
export function legacyToItems(data) {
  const seen = new Set();
  const items = [];
  for (const p of Array.isArray(data?.projects) ? data.projects : []) {
    if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/.test(p?.url ?? '')) continue;
    const id = `github:${p.url.split('github.com/')[1].replace(/\/$/, '').toLowerCase()}`;
    if (seen.has(id)) continue; seen.add(id);
    const item = validateItem({ id, title: p.name, summary: p.description, url: p.url, kind: 'project', categories: [], sources: [{ id: 'legacy', label: 'GitHub', url: p.url }],
      published_at: p.created_at || null, updated_at: p.updated_at || null, discovered_at: data.updated_at || '', facts: { stars: p.stars, license: p.license ?? null }, score: { total: 20, parts: [{ key: 'oude_lijst', points: 20, why: 'afkomstig uit de vorige (eenvoudige) verzameling' }] }, flags: p.new ? ['nieuw'] : [] });
    if (item) items.push(item);
  }
  return items;
}

export function isStale(generatedAt, now = Date.now()) {
  const t = Date.parse(generatedAt ?? '');
  return Number.isNaN(t) || now - t > STALE_HOURS * 3600000;
}

export async function loadData(fetchFn = fetch, now = Date.now()) {
  try {
    const res = await fetchFn('data/items.json', { cache: 'no-store' });
    if (res.ok) {
      const raw = await res.json();
      if (raw && raw.schema === 2 && Array.isArray(raw.items)) {
        const items = raw.items.map(validateItem).filter(Boolean);
        return { items, categories: (raw.categories ?? []).filter((c) => c && typeof c.id === 'string' && typeof c.label === 'string'), projects: raw.projects ?? [], sources: raw.sources ?? [], generatedAt: raw.generated_at ?? null, stale: isStale(raw.generated_at, now), legacy: false, error: null };
      }
    }
  } catch { /* val terug op de oude lijst */ }
  try {
    const res = await fetchFn('data/projects.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('niet beschikbaar');
    const raw = await res.json();
    const items = legacyToItems(raw);
    return { items, categories: [], projects: [], sources: [], generatedAt: raw.updated_at ?? null, stale: isStale(raw.updated_at, now), legacy: true, error: null };
  } catch {
    return { items: [], categories: [], projects: [], sources: [], generatedAt: null, stale: true, legacy: false, error: 'De gegevens konden niet worden geladen. Probeer het later opnieuw.' };
  }
}
