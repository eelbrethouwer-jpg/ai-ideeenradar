// @ts-check
// Afgebakend, lokaal prototype. Geen Core-schema of bestaande instellingen worden gewijzigd.
export const ROADMAP_KEY = 'homehub.roadmap.prototype.v1';
export const HORIZONS = ['Nu', 'Hierna', 'Later', 'Geparkeerd'];
export const STATUSES = ['Idee', 'Onderzoeken', 'Goedgekeurd', 'In ontwikkeling', 'Review', 'Afgerond', 'Geparkeerd', 'Afgewezen'];
const MAX_IDEAS = 200;
const text = (v, max) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : '';
const score = (v) => Number.isInteger(v) && v >= 1 && v <= 5 ? v : null;
const url = (v) => {
  try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && !u.password ? u.href.slice(0, 500) : ''; } catch { return ''; }
};
/** @param {unknown} value */
export function normalizeIdea(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = /** @type {Record<string, any>} */ (value);
  const title = text(v.title, 140);
  if (!title) return null;
  const id = text(v.id, 100);
  if (!/^[a-z0-9][a-z0-9:_-]{2,99}$/i.test(id)) return null;
  const projects = Array.isArray(v.projects) ? [...new Set(v.projects.map((x) => text(x, 60)).filter(Boolean))].slice(0, 20) : [];
  /** @type {Record<string, number|null>} */ const impacts = {};
  for (const p of projects) impacts[p] = score(v.impacts?.[p]);
  return { id, title, purpose: text(v.purpose, 500), sourceUrl: url(v.sourceUrl), sourceId: text(v.sourceId, 650), origin: v.origin === 'radar' ? 'radar' : v.origin === 'voorbeeld' ? 'voorbeeld' : 'handmatig',
    horizon: HORIZONS.includes(v.horizon) ? v.horizon : 'Later', status: STATUSES.includes(v.status) ? v.status : 'Idee', projects, impacts,
    effort: score(v.effort), reuse: score(v.reuse), risk: score(v.risk), feasibility: score(v.feasibility),
    nextStep: text(v.nextStep, 500), decision: text(v.decision, 500), archived: v.archived === true };
}
/** @param {Pick<Storage,'getItem'>|null} storage */
export function readRoadmap(storage) {
  try {
    const raw = storage?.getItem(ROADMAP_KEY);
    if (!raw) return { ideas: [], warning: '' };
    const doc = JSON.parse(raw);
    if (doc.version !== 1 || !Array.isArray(doc.ideas)) throw new Error('schema');
    const ids = new Set();
    const ideas = doc.ideas.slice(0, MAX_IDEAS).map(normalizeIdea).filter((i) => { if (!i || ids.has(i.id)) return false; ids.add(i.id); return true; });
    return { ideas, warning: '' };
  } catch { return { ideas: [], warning: 'Roadmap-opslag is onleesbaar. Er is niets overschreven.' }; }
}
/** @param {Storage|null} storage @param {any[]} ideas */
export function saveRoadmap(storage, ideas) {
  if (!storage) return false;
  try { storage.setItem(ROADMAP_KEY, JSON.stringify({ version: 1, ideas: ideas.slice(0, MAX_IDEAS) })); return true; } catch { return false; }
}
export const EXAMPLES = [
  normalizeIdea({ id: 'voorbeeld-solidcraft', title: 'SolidCraft voor Douglas Designer', purpose: 'Onderzoek een mogelijke parametrische CAD-bouwsteen. Geschiktheid en compatibiliteit zijn nog onbekend.', sourceUrl: 'https://github.com/tangency-labs/solidcraft', origin: 'voorbeeld', horizon: 'Hierna', status: 'Idee', projects: ['Douglas Designer', 'NeonPlan 3D', 'Bouw Designer'], nextStep: 'Eerst de actuele Douglas-architectuur en een kleine proefopzet beoordelen.' }),
  normalizeIdea({ id: 'voorbeeld-ego-lite', title: 'Ego Lite voor AI Automation Lab', purpose: 'Onderzoek of gecontroleerde browserproeven meerwaarde hebben. Geen installatie of uitvoering op de productieserver.', sourceUrl: 'https://github.com/citrolabs/ego-lite', origin: 'voorbeeld', horizon: 'Geparkeerd', status: 'Idee', projects: ['HomeHub'], nextStep: 'Eerst #41 beoordelen na acceptatie van de updateketen.' }),
].filter((x) => x !== null);
/** Subjectieve indicatie; onbekende waarden leveren geen rang op. */
export function priority(idea) {
  const impacts = Object.values(idea.impacts || {}).filter((x) => score(x) !== null);
  if (!impacts.length || [idea.effort, idea.reuse, idea.risk, idea.feasibility].some((x) => score(x) === null)) return null;
  return Math.max(...impacts) * 2 + (6 - idea.effort) + idea.reuse + idea.feasibility - idea.risk;
}
/** Radar-export v1: expliciet interessant (status of feedback), ook wanneer de export geen snapshot bevat. Geen netwerkverzoek. */
export function parseRadarExport(raw) {
  if (typeof raw !== 'string' || raw.length > 1_000_000) return { ok: false, error: 'Bestand is te groot.' };
  let doc;
  try { doc = JSON.parse(raw); } catch { return { ok: false, error: 'Geen geldige JSON.' }; }
  if (!doc || doc.format !== 'ideeenradar-persoonlijk' || doc.version !== 1 || !doc.backlog || typeof doc.backlog !== 'object' || Array.isArray(doc.backlog)) return { ok: false, error: 'Geen ondersteunde radar-export.' };
  const selected = new Set(Object.entries(doc.backlog).filter(([id, b]) => b && typeof b === 'object' && b.status === 'interessant').map(([id]) => id));
  for (const [id, f] of Object.entries(doc.feedback || {})) if (f?.value === 'voor_project') selected.add(id);
  const ids = [...selected].filter((id) => /^(github|url):[^\s<>"'`\\]{1,600}$/.test(id));
  let sparse = 0;
  const ideas = ids.slice(0, MAX_IDEAS).map((id) => {
    const b = doc.backlog[id] && typeof doc.backlog[id] === 'object' ? doc.backlog[id] : {};
    const snap = b.snapshot && typeof b.snapshot === 'object' ? b.snapshot : {};
    if (!snap.title) sparse++;
    const repo = /^github:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/.exec(id);
    let hash = 2166136261;
    for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    return normalizeIdea({ id: 'radar-' + id.replace(/[^a-z0-9:_-]/gi, '_').slice(0, 75) + '-' + hash.toString(36), title: snap.title || `Radarvondst: ${id.slice(0, 100)}`,
      purpose: snap.summary || 'Titel of samenvatting ontbreekt in de radar-export. Controleer de vondst in de radar.',
      sourceUrl: snap.url || (repo ? `https://github.com/${repo[1]}` : ''), sourceId: id,
      origin: 'radar', horizon: 'Geparkeerd', status: 'Idee', projects: Array.isArray(b.projects) ? b.projects : [], nextStep: 'Beoordeel geschiktheid, risico en doelproject handmatig.' });
  }).filter((x) => x !== null);
  return { ok: true, ideas, skipped: ids.length - ideas.length, sparse };
}
