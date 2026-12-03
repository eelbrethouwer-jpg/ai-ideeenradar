// Praktische beoordeling per ontdekking: installatiecomplexiteit, indicatieve kosten, hardwarevereisten en privacy-/beveiligingssignalen.
// Alles is een REGELGEBASEERDE SCHATTING uit de brontekst (titel, samenvatting, topics, taal, licentie, soort bron). Er is geen AI gebruikt, niets is gecontroleerd,
// en een ontbrekend signaal betekent "onbekend", nooit "veilig" of "gratis". Een vermelding is geen veiligheidsbeoordeling; er wordt nooit code uitgevoerd of geïnstalleerd.

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Zoekt hele woorden/zinnen (geen deelmatches als "ai" in "main"). */
function hits(corpus, words) { return words.filter((w) => new RegExp(`(^|[^a-z0-9])${esc(w)}($|[^a-z0-9])`).test(corpus)); }

const COMPLEX = ['kubernetes', 'k8s', 'terraform', 'ansible', 'helm', 'cluster', 'microservices', 'kafka', 'multi-tenant'];
const CONTAINER = ['docker', 'docker-compose', 'compose', 'container', 'containers'];
const HA = ['hacs', 'home assistant', 'home-assistant', 'homeassistant', 'custom component', 'custom_component'];
const PAID = ['saas', 'subscription', 'abonnement', 'pricing', 'paid', 'premium', 'openai', 'anthropic', 'claude api', 'gpt', 'gemini', 'api key', 'api-key'];
const GPU = ['gpu', 'cuda', 'llm', 'local model', 'ollama', 'diffusion', 'whisper', 'transformers', 'llama', 'vram'];
const SMALLHW = ['esp32', 'esp8266', 'arduino', 'raspberry pi', 'raspberry-pi', 'zigbee', 'z-wave', 'usb dongle', 'modbus', 'sensor'];
const CLOUD = ['cloud', 'saas', 'telemetry', 'analytics', 'tracking', 'hosted'];
const SECRETS = ['api key', 'api-key', 'token', 'oauth', 'credentials', 'password', 'wachtwoord'];
const ACTIONS = ['agent', 'agents', 'shell', 'exec', 'autonomous', 'browser automation', 'remote access', 'rce', 'sudo'];

/**
 * @param {{kind?:string,title?:string,summary?:string,facts?:{language?:string|null,license?:string|null,topics?:string[]|null,archived?:boolean},estimates?:Record<string,{value?:string}>}} item
 * @returns {{key:string,label:string,value:string,level:'ok'|'info'|'let-op'|'onbekend',basis:string[]}[]}
 */
export function assess(item) {
  const f = item.facts ?? {};
  const corpus = [item.title, item.summary, ...(Array.isArray(f.topics) ? f.topics : []), f.language].filter((x) => typeof x === 'string').join(' \n ').toLowerCase();
  const kind = item.kind ?? '';
  const out = [];

  // --- installatie ---
  {
    const complex = hits(corpus, COMPLEX), container = hits(corpus, CONTAINER), ha = hits(corpus, HA);
    let value = 'onbekend', level = 'onbekend', basis = ['de bron bevat geen installatiegegevens'];
    if (['paper', 'article', 'discussion'].includes(kind)) { value = 'geen installatie (leesmateriaal)'; level = 'ok'; basis = ['soort bron: publicatie, artikel of discussie']; }
    else if (kind === 'release') { value = 'update van een bestaand pakket'; level = 'info'; basis = ['soort bron: nieuwe versie van een bestaand project']; }
    else if (kind === 'model') { value = 'complex (modelgewichten en een runtime nodig)'; level = 'let-op'; basis = ['soort bron: AI-model']; }
    else if (complex.length) { value = 'complex'; level = 'let-op'; basis = [`signalen: ${complex.join(', ')}`]; }
    else if (ha.length) { value = 'gemiddeld (via Home Assistant/HACS)'; level = 'info'; basis = [`signalen: ${ha.join(', ')}`]; }
    else if (container.length) { value = 'gemiddeld (container)'; level = 'info'; basis = [`signalen: ${container.join(', ')}`]; }
    out.push({ key: 'installatie', label: 'Installatiecomplexiteit', value, level, basis });
  }
  // --- kosten ---
  {
    const paid = hits(corpus, PAID); const lic = item.estimates?.license_class?.value ?? ''; const open = /^open/i.test(lic);
    const basis = []; let value = 'onbekend', level = 'onbekend';
    if (paid.length) { value = 'mogelijk kosten (extern abonnement of API)'; level = 'let-op'; basis.push(`signalen: ${paid.join(', ')}`); }
    else if (open) { value = 'software zelf gratis (open licentie); bijkomende kosten onbekend'; level = 'info'; }
    if (open) basis.push(`licentie: ${f.license ?? lic}`); else if (!f.license) basis.push('licentie onbekend of ontbreekt: zoek dit uit vóór gebruik');
    if (!basis.length) basis.push('geen prijssignalen in de bron');
    out.push({ key: 'kosten', label: 'Indicatieve kosten', value, level, basis });
  }
  // --- hardware ---
  {
    const gpu = hits(corpus, GPU), small = hits(corpus, SMALLHW);
    let value = 'geen bijzondere eisen bekend (onbekend)', level = 'onbekend'; const basis = [];
    if (kind === 'model' || gpu.length) { value = 'GPU of veel werkgeheugen waarschijnlijk nodig'; level = 'let-op'; basis.push(kind === 'model' ? 'soort bron: AI-model' : `signalen: ${gpu.join(', ')}`); }
    else if (small.length) { value = 'extra hardware waarschijnlijk (sensor/controller)'; level = 'info'; basis.push(`signalen: ${small.join(', ')}`); }
    if (!basis.length) basis.push('geen hardwaresignalen in de bron');
    out.push({ key: 'hardware', label: 'Hardwarevereisten', value, level, basis });
  }
  // --- privacy en beveiliging ---
  {
    const risks = [], basis = [];
    const c = hits(corpus, CLOUD), s = hits(corpus, SECRETS), a = hits(corpus, ACTIONS), mcp = hits(corpus, ['mcp']);
    if (c.length) { risks.push('stuurt mogelijk gegevens naar een externe dienst'); basis.push(`cloud/telemetrie: ${c.join(', ')}`); }
    if (s.length) { risks.push('vraagt waarschijnlijk toegangssleutels of inloggegevens'); basis.push(`sleutels: ${s.join(', ')}`); }
    if (a.length) { risks.push('kan acties uitvoeren op je systeem: beperk de rechten'); basis.push(`acties: ${a.join(', ')}`); }
    if (mcp.length) { risks.push('MCP-servers krijgen toegang tot tools: controleer welke rechten je geeft'); basis.push('signaal: mcp'); }
    if (f.archived === true || item.estimates?.maintenance?.value === 'verlaten') { risks.push('niet meer onderhouden: geen beveiligingsupdates te verwachten'); basis.push('bron: gearchiveerd of verlaten'); }
    if (!f.license && !['paper', 'article', 'discussion'].includes(kind)) { risks.push('licentie ontbreekt of is onbekend'); basis.push('geen licentie in de bron'); }
    out.push(risks.length ? { key: 'privacy', label: 'Privacy en beveiliging', value: `let op: ${risks.join('; ')}`, level: 'let-op', basis }
      : { key: 'privacy', label: 'Privacy en beveiliging', value: 'geen signalen gevonden (geen garantie)', level: 'onbekend', basis: ['alleen titel, samenvatting, topics en metadata zijn gelezen; de code is niet bekeken'] });
  }
  return out;
}
export const ASSESS_NOTE = 'Schattingen uit brontekst en metadata; niet gecontroleerd en zonder AI. Onbekend betekent onbekend, niet veilig of gratis. Installeer of voer niets uit zonder eigen controle.';
