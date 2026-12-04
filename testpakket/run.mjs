#!/usr/bin/env node
// Neutrale, afhankelijkheidsvrije testpakket-runner. Leest testpakket/manifest.json (schema "homehub-testpakket/1") en voert de tests van één profiel
// (smoke | regression | full) SEQUENTIEEL uit, met harde tijdslimiet per test, zonder shell, zonder netwerk-eisen van zichzelf. Schrijft JSON en JUnit XML.
// Dit is GEEN TestLab-protocol: alleen een los, door Codex te beoordelen manifest + runner. Behandel het pakket als onbetrouwbare uitvoerbare code tot het onafhankelijk is beoordeeld.
// Gebruik: node testpakket/run.mjs --profile smoke [--out <map>] [--only <test-id>] [--list] [--verify] [--keep-tmp]
// Exitcodes: 0 alles geslaagd en volledig · 1 minstens één test mislukt/time-out · 2 onvolledig (niet uitgevoerd/ontbrekende vereiste/te weinig tests) · 3 manifest- of integriteitsfout · 4 gebruiksfout
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

export const SCHEMA = 'homehub-testpakket/1';
const PROFILES = ['smoke', 'regression', 'full'];
const KINDS = ['unit', 'integration', 'e2e', 'browser', 'security', 'recovery', 'performance', 'static'];
const ID = /^[a-z][a-z0-9-]{0,60}$/;
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const redact = (s) => String(s).replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,})\b/g, '[GEHEIM VERWIJDERD]').replace(/(password|wachtwoord|secret|token|api[_-]?key)(["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi, '$1$2[VERWIJDERD]');
const tail = (s, n = 6000) => (s.length > n ? '…' + s.slice(-n) : s);

/** Strikte manifestcontrole; geeft een lijst fouten (leeg = geldig). */
export function validateManifest(m) {
  const e = [];
  if (!isObj(m) || m.schema !== SCHEMA) return [`schema ${SCHEMA} verwacht`];
  for (const k of ['package_id', 'app', 'repository', 'branch', 'commit', 'version']) if (typeof m[k] !== 'string' || !m[k]) e.push(`${k} ontbreekt`);
  if (typeof m.commit === 'string' && !/^[0-9a-f]{40}$/.test(m.commit) && m.commit !== 'LOKAAL-NOG-NIET-GECOMMIT') e.push('commit moet 40 hex-tekens zijn (of LOKAAL-NOG-NIET-GECOMMIT tijdens ontwikkeling)');
  if (!isObj(m.runtime)) e.push('runtime ontbreekt');
  if (!Array.isArray(m.os) || !m.os.length) e.push('os-lijst ontbreekt');
  if (!['geen', 'localhost', 'extern'].includes(m.network)) e.push("network moet 'geen', 'localhost' of 'extern' zijn");
  if (!['laag', 'middel', 'hoog'].includes(m.security_class)) e.push('security_class moet laag|middel|hoog zijn');
  if (!Number.isFinite(m.memory_mb_indicative)) e.push('memory_mb_indicative ontbreekt');
  if (!isObj(m.files)) e.push('files (sha256-controlewaarden) ontbreekt');
  const ids = new Set();
  if (!Array.isArray(m.tests) || !m.tests.length) e.push('tests ontbreekt');
  else for (const t of m.tests) {
    if (!isObj(t) || !ID.test(String(t.id))) { e.push(`ongeldige test-id: ${String(t?.id).slice(0, 30)}`); continue; }
    if (ids.has(t.id)) e.push(`dubbele test-id ${t.id}`); ids.add(t.id);
    if (!Array.isArray(t.command) || !t.command.length || t.command.some((x) => typeof x !== 'string')) e.push(`${t.id}: command moet een array van strings zijn (geen shell)`);
    if (!KINDS.includes(t.kind)) e.push(`${t.id}: kind moet een van ${KINDS.join('|')} zijn`);
    if (!Number.isInteger(t.timeout_s) || t.timeout_s < 1 || t.timeout_s > 7200) e.push(`${t.id}: timeout_s 1-7200 verwacht`);
    if (!isObj(t.expected) || !Number.isInteger(t.expected.min_passed) || t.expected.min_passed < 0) e.push(`${t.id}: expected.min_passed verwacht`);
    if (t.cwd !== undefined && (typeof t.cwd !== 'string' || t.cwd.split(/[\\/]/).includes('..') || /^([A-Za-z]:|[\\/])/.test(t.cwd))) e.push(`${t.id}: cwd moet relatief zijn zonder ..`);
  }
  if (!isObj(m.profiles)) e.push('profiles ontbreekt');
  else for (const p of PROFILES) {
    const pr = m.profiles[p]; if (!isObj(pr) || !Array.isArray(pr.tests) || !Number.isFinite(pr.target_minutes)) { e.push(`profiel ${p} ongeldig`); continue; }
    for (const id of pr.tests) if (!ids.has(id)) e.push(`profiel ${p} verwijst naar onbekende test ${id}`);
    if (p !== 'smoke' && pr.tests.length === 0) e.push(`profiel ${p} is leeg`);
  }
  if (isObj(m.profiles) && isObj(m.profiles.smoke) && Array.isArray(m.profiles.smoke.tests) && m.profiles.smoke.tests.length === 0) e.push('profiel smoke is leeg');
  if (!Array.isArray(m.manual_checks)) e.push('manual_checks ontbreekt (mag leeg zijn)');
  if (!Array.isArray(m.limitations)) e.push('limitations ontbreekt');
  return e;
}

export function sha256File(path) { return createHash('sha256').update(readFileSync(path)).digest('hex'); }
/** Controleert alle bestanden uit manifest.files (pad t.o.v. de pakketroot = de map boven testpakket/). */
export function verifyFiles(root, files) {
  const bad = [];
  for (const [rel, want] of Object.entries(files)) {
    const p = resolve(root, rel); if (!p.startsWith(resolve(root) + sep)) { bad.push(`${rel}: pad buiten het pakket`); continue; }
    if (!existsSync(p)) { bad.push(`${rel}: ontbreekt`); continue; }
    const got = sha256File(p); if (got !== want) bad.push(`${rel}: sha256 wijkt af`);
  }
  return bad;
}

/** Samenvatting van `node --test` (spec/TAP) of null als niet te herkennen. */
export function parseNodeTestSummary(text) {
  const g = (k) => { const m = new RegExp(`(?:^|\\n)[^\\w\\n]*\\s*${k}\\s+(\\d+)\\s*(?:\\n|$)`).exec(text); return m ? Number(m[1]) : null; };
  const tests = g('tests'), pass = g('pass'), fail = g('fail'); if (tests === null || pass === null || fail === null) return null;
  return { tests, passed: pass, failed: fail, skipped: (g('skipped') ?? 0) + (g('todo') ?? 0) };
}
/** Algemene samenvatting: node:test-telling, anders regels als "11 geslaagd, 0 mislukt" of "OK ...". */
export function parseSummary(text) {
  const n = parseNodeTestSummary(text); if (n) return n;
  const m = /(\d+)\s+geslaagd,\s+(\d+)\s+mislukt/.exec(text); if (m) return { tests: Number(m[1]) + Number(m[2]), passed: Number(m[1]), failed: Number(m[2]), skipped: 0 };
  const pw = /(\d+)\s+passed/.exec(text), pf = /(\d+)\s+failed/.exec(text); if (pw) return { tests: Number(pw[1]) + (pf ? Number(pf[1]) : 0), passed: Number(pw[1]), failed: pf ? Number(pf[1]) : 0, skipped: 0 };
  return null;
}

export function hasRequirement(req) {
  if (req === 'chromium') { for (const p of ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) if (p && existsSync(p)) return true; return false; }
  if (req === 'webkit') { try { return readdirSync('/opt/pw-browsers').some((d) => d.startsWith('webkit')); } catch { return false; } }
  if (req === 'git') return spawnSync('git', ['--version']).status === 0;
  if (req === 'python3') return spawnSync('python3', ['--version']).status === 0;
  if (req === 'powershell') return process.platform === 'win32';
  if (req.startsWith('env:')) return !!process.env[req.slice(4)];
  return false;
}

function runOne(t, root, tmp, onlyTimeLimitScale = 1) {
  return new Promise((done) => {
    const cwd = resolve(root, t.cwd ?? '.'); const started = Date.now(); const timeBin = existsSync('/usr/bin/time') ? '/usr/bin/time' : null;
    const rssFile = join(tmp, 'rss.txt');
    const cmd = timeBin ? [timeBin, '-f', '%M', '-o', rssFile, ...t.command] : t.command;
    const child = spawn(cmd[0], cmd.slice(1), { cwd, env: { ...process.env, ...(t.env ?? {}), TMPDIR: tmp, TEMP: tmp, TMP: tmp, CI: '', HOMEHUB_TESTPAKKET: '1' }, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', killed = false;
    const add = (b) => { out += b.toString('utf8'); if (out.length > 400_000) out = out.slice(-200_000); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    const timer = setTimeout(() => { killed = true; try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* al weg */ } } }, t.timeout_s * 1000 * onlyTimeLimitScale);
    child.on('error', (e) => { clearTimeout(timer); done({ code: null, out: `kon niet starten: ${e.message}`, killed: false, ms: Date.now() - started, rssKb: null, spawnError: true }); });
    child.on('close', (code) => { clearTimeout(timer); let rssKb = null; try { const v = Number(readFileSync(rssFile, 'utf8').trim().split('\n').pop()); if (Number.isFinite(v)) rssKb = v; } catch { /* niet gemeten */ } done({ code, out, killed, ms: Date.now() - started, rssKb }); });
  });
}

const xml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

export async function runPackage({ root, manifest, profile, only = null, keepTmp = false, out }) {
  const results = [];
  const sel = manifest.profiles[profile].tests.filter((id) => !only || id === only);
  const startedAt = new Date().toISOString(); const t0 = Date.now();
  const work = mkdtempSync(join(os.tmpdir(), 'testpakket-'));
  try {
    for (const id of sel) {
      const t = manifest.tests.find((x) => x.id === id);
      const base = { id, title: t.title ?? id, kind: t.kind, command: t.command.join(' ').slice(0, 300), timeout_s: t.timeout_s };
      const missing = (t.requires ?? []).filter((r) => !hasRequirement(r));
      if (t.manual === true) { results.push({ ...base, status: 'handmatig', reason: 'handmatige controle', duration_ms: 0 }); continue; }
      if (missing.length) { results.push({ ...base, status: 'niet_uitgevoerd', reason: `ontbrekende vereiste(n): ${missing.join(', ')}`, duration_ms: 0 }); continue; }
      const tmp = mkdtempSync(join(work, 't-'));
      const r = await runOne(t, root, tmp);
      const sum = parseSummary(r.out); const exp = t.expected;
      let status = 'geslaagd', reason = '';
      if (r.spawnError) { status = 'niet_uitgevoerd'; reason = 'proces kon niet starten'; }
      else if (r.killed) { status = 'time_out'; reason = `tijdslimiet ${t.timeout_s}s overschreden`; }
      else if (r.code !== 0) { status = 'mislukt'; reason = `afsluitcode ${r.code}`; }
      else if (sum && sum.failed > 0) { status = 'mislukt'; reason = `${sum.failed} mislukte test(s) ondanks afsluitcode 0`; }
      else if (exp.min_passed > 0 && (!sum || sum.passed < exp.min_passed)) { status = 'onvolledig'; reason = sum ? `${sum.passed} geslaagd, minimaal ${exp.min_passed} verwacht` : 'geen herkenbare testsamenvatting; minimaal ' + exp.min_passed + ' verwacht'; }
      results.push({ ...base, status, reason, exit_code: r.code, duration_ms: r.ms, max_rss_kb: r.rssKb, counts: sum, output_tail: redact(tail(r.out)) });
      if (!keepTmp) rmSync(tmp, { recursive: true, force: true });
    }
  } finally { if (!keepTmp) rmSync(work, { recursive: true, force: true }); }
  const failed = results.some((r) => ['mislukt', 'time_out'].includes(r.status)), incomplete = results.some((r) => ['niet_uitgevoerd', 'onvolledig'].includes(r.status)) || results.length === 0;
  const exit = failed ? 1 : incomplete ? 2 : 0;
  const report = {
    schema: 'homehub-testpakket-result/1', package_id: manifest.package_id, app: manifest.app, repository: manifest.repository, branch: manifest.branch, commit: manifest.commit, version: manifest.version, profile,
    environment: { node: process.version, platform: process.platform, arch: process.arch, os_release: os.release(), cpus: os.cpus().length, total_mem_mb: Math.round(os.totalmem() / 1048576) },
    started_at: startedAt, duration_ms: Date.now() - t0, target_minutes: manifest.profiles[profile].target_minutes, exit_code: exit,
    verdict: exit === 0 ? 'geslaagd' : exit === 1 ? 'mislukt' : 'onvolledig', results,
    totals: { passed: results.filter((r) => r.status === 'geslaagd').length, failed: results.filter((r) => ['mislukt', 'time_out'].includes(r.status)).length, not_run: results.filter((r) => r.status === 'niet_uitgevoerd' || r.status === 'onvolledig').length, manual: results.filter((r) => r.status === 'handmatig').length },
    note: 'Lokaal pakketresultaat; geen onafhankelijke validatie. Een niet-uitgevoerde test is geen geslaagde test.',
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `result-${profile}.json`), JSON.stringify(report, null, 2));
  const cases = results.map((r) => `<testcase classname="${xml(manifest.app)}.${xml(r.kind)}" name="${xml(r.id)}" time="${(r.duration_ms / 1000).toFixed(3)}">${r.status === 'geslaagd' ? '' : r.status === 'handmatig' || r.status === 'niet_uitgevoerd' ? `<skipped message="${xml(r.reason)}"/>` : `<failure message="${xml(r.reason)}"><![CDATA[${(r.output_tail ?? '').replace(/]]>/g, ']] >')}]]></failure>`}</testcase>`).join('\n  ');
  writeFileSync(join(out, `junit-${profile}.xml`), `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n <testsuite name="${xml(manifest.package_id)}:${profile}" tests="${results.length}" failures="${results.filter((r) => ['mislukt', 'time_out', 'onvolledig'].includes(r.status)).length}" skipped="${results.filter((r) => r.status === 'niet_uitgevoerd' || r.status === 'handmatig').length}" time="${(report.duration_ms / 1000).toFixed(3)}">\n  ${cases}\n </testsuite>\n</testsuites>\n`);
  return report;
}

async function main(argv) {
  const a = argv; const arg = (n) => { const i = a.indexOf(n); return i < 0 ? undefined : a[i + 1]; };
  const here = dirname(fileURLToPath(import.meta.url)); const root = resolve(here, '..');
  const mpath = join(here, 'manifest.json'); let manifest;
  try { manifest = JSON.parse(readFileSync(mpath, 'utf8')); } catch (e) { console.error(`manifest onleesbaar: ${e.message}`); return 3; }
  const errs = validateManifest(manifest); if (errs.length) { console.error('manifest ongeldig:\n - ' + errs.join('\n - ')); return 3; }
  if (a.includes('--list')) { for (const p of PROFILES) console.log(`${p} (streef ${manifest.profiles[p].target_minutes} min): ${manifest.profiles[p].tests.join(', ')}`); return 0; }
  const bad = verifyFiles(root, manifest.files); if (bad.length) { console.error('integriteitscontrole mislukt:\n - ' + bad.join('\n - ')); return 3; }
  if (a.includes('--verify')) { console.log(`integriteit OK (${Object.keys(manifest.files).length} bestanden); commit ${manifest.commit}`); return 0; }
  const profile = arg('--profile'); if (!PROFILES.includes(profile)) { console.error('Gebruik: run.mjs --profile smoke|regression|full [--out map] [--only test-id] | --list | --verify'); return 4; }
  const out = resolve(arg('--out') ?? join(here, 'uitvoer'));
  const rep = await runPackage({ root, manifest, profile, only: arg('--only') ?? null, keepTmp: a.includes('--keep-tmp'), out });
  for (const r of rep.results) console.log(`${r.status.padEnd(15)} ${r.id.padEnd(40)} ${(r.duration_ms / 1000).toFixed(1)}s${r.counts ? `  ${r.counts.passed} ok/${r.counts.failed} mislukt/${r.counts.skipped} overgeslagen` : ''}${r.reason ? '  — ' + r.reason : ''}`);
  console.log(`\n${manifest.package_id} · profiel ${profile} · ${rep.verdict.toUpperCase()} · ${(rep.duration_ms / 1000).toFixed(1)}s (streef ${rep.target_minutes} min) · uitvoer: ${out}`);
  return rep.exit_code;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`FOUT: ${e.message}`); process.exit(3); });
