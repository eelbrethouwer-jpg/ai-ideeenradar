import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assess, ASSESS_NOTE } from '../../site/js/assess.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/items.sample.json', import.meta.url), 'utf8')).items;
const get = (id) => fixture.find((i) => i.id === id);
const by = (r, k) => r.find((x) => x.key === k);
const base = (o = {}) => ({ kind: 'project', title: 'x/y', summary: '', facts: { language: null, license: 'MIT', topics: [], archived: false }, estimates: { license_class: { value: 'open (permissief)' } }, ...o });

test('altijd vier onderdelen met label, waarde, niveau en een basis', () => {
  for (const it of fixture) { const r = assess(it); assert.deepEqual(r.map((x) => x.key), ['installatie', 'kosten', 'hardware', 'privacy']); for (const x of r) { assert.ok(x.value && x.label && x.basis.length > 0); assert.ok(['ok', 'info', 'let-op', 'onbekend'].includes(x.level)); } }
});
test('geen signalen = onbekend, nooit "veilig" of "gratis" als vaststelling', () => {
  const r = assess(base({ title: 'example/simple-lib', summary: 'A tiny library' }));
  assert.equal(by(r, 'installatie').level, 'onbekend'); assert.equal(by(r, 'hardware').level, 'onbekend');
  assert.match(by(r, 'privacy').value, /geen garantie/); assert.doesNotMatch(by(r, 'privacy').value, /^veilig/i);
  assert.match(by(r, 'kosten').value, /bijkomende kosten onbekend/);
});
test('soort bron bepaalt installatie: leesmateriaal, nieuwe versie, model', () => {
  assert.match(by(assess(get('url:home-assistant.io/blog/x')), 'installatie').value, /geen installatie/);
  assert.match(by(assess(get('url:github.com/home-assistant/core/releases/tag/2026.12.0') ?? fixture.find((i) => i.kind === 'release')), 'installatie').value, /update/);
  const m = assess(fixture.find((i) => i.kind === 'model')); assert.match(by(m, 'installatie').value, /complex/); assert.match(by(m, 'hardware').value, /GPU/);
});
test('signalen: kubernetes → complex; docker → gemiddeld; HACS → gemiddeld; GPU/cuda → hardware; esp32 → extra hardware', () => {
  assert.equal(by(assess(base({ summary: 'Deploy with Kubernetes and Helm' })), 'installatie').value, 'complex');
  assert.match(by(assess(base({ summary: 'Run with docker compose' })), 'installatie').value, /container/);
  assert.match(by(assess(base({ facts: { topics: ['hacs', 'home-assistant'], license: 'MIT' } })), 'installatie').value, /HACS/);
  assert.match(by(assess(base({ summary: 'needs CUDA GPU' })), 'hardware').value, /GPU/);
  assert.match(by(assess(base({ summary: 'ESP32 sensor node' })), 'hardware').value, /extra hardware/);
});
test('kosten: betaalde API of abonnement; ontbrekende licentie wordt gemeld; open licentie ≠ alle kosten', () => {
  const p = by(assess(base({ summary: 'Requires an OpenAI API key; subscription tier' })), 'kosten'); assert.match(p.value, /mogelijk kosten/); assert.equal(p.level, 'let-op');
  const nl = by(assess(base({ facts: { license: null, topics: [] }, estimates: {} })), 'kosten'); assert.ok(nl.basis.some((b) => /licentie onbekend/.test(b)));
});
test('privacy/beveiliging: cloud, sleutels, acties, MCP, gearchiveerd, licentie ontbreekt', () => {
  const r = by(assess(base({ summary: 'Autonomous agent with shell access, needs an API key, sends telemetry to the cloud', facts: { topics: ['mcp'], license: null, archived: true } })), 'privacy');
  assert.equal(r.level, 'let-op'); for (const t of [/externe dienst/, /toegangssleutels/, /acties uitvoeren/, /MCP/, /niet meer onderhouden/, /licentie ontbreekt/]) assert.match(r.value, t);
});
test('hele woorden: "ai" in "main", "gpt" in "gptx"-achtige delen of "api" in "capital" geven geen vals signaal', () => {
  const r = assess(base({ title: 'maintainer/capital-mainframe', summary: 'Mainstream capital tooling, maintained' }));
  assert.equal(by(r, 'kosten').level, 'info'); assert.match(by(r, 'privacy').value, /geen signalen/);
});
test('onverwachte invoer breekt niets (ontbrekende velden, verkeerde types)', () => {
  assert.doesNotThrow(() => assess({})); assert.doesNotThrow(() => assess({ facts: { topics: 'kapot', language: 5 }, title: 42 })); assert.equal(assess({}).length, 4);
});
test('waarschuwingstekst: geen AI, niet gecontroleerd, niets uitvoeren', () => { assert.match(ASSESS_NOTE, /zonder AI/); assert.match(ASSESS_NOTE, /niet gecontroleerd/); assert.match(ASSESS_NOTE, /Installeer of voer niets uit/); });
