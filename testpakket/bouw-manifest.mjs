#!/usr/bin/env node
// Bouwt testpakket/manifest.json uit testpakket/manifest.src.json: vult commit (git rev-parse HEAD; werkmap niet schoon => LOKAAL-NOG-NIET-GECOMMIT), branch en sha256-controlewaarden
// van de bestanden uit src.files_glob (lijst repo-relatieve paden of mappen; mappen recursief, zonder node_modules/.git), en valideert het resultaat.
// Gebruik (vanuit de repo-root): node testpakket/bouw-manifest.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256File, validateManifest } from './run.mjs';

const here = dirname(fileURLToPath(import.meta.url)); const root = resolve(here, '..');
const git = (...a) => { try { return execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim(); } catch { return ''; } };
const src = JSON.parse(readFileSync(join(here, 'manifest.src.json'), 'utf8'));
const walk = (p, out) => { const st = statSync(p); if (st.isDirectory()) { for (const n of readdirSync(p)) { if (['node_modules', '.git', 'uitvoer'].includes(n)) continue; walk(join(p, n), out); } } else out.push(p); };
const files = []; for (const g of src.files_glob ?? []) walk(resolve(root, g), files);
const hashes = {}; for (const f of files.sort()) hashes[relative(root, f).split('\\').join('/')] = sha256File(f);
const dirty = git('status', '--porcelain', '--', ...(src.files_glob ?? [])) !== '';
const { files_glob, ...rest } = src;
const manifest = { ...rest, branch: git('rev-parse', '--abbrev-ref', 'HEAD') || rest.branch, commit: dirty || !git('rev-parse', 'HEAD') ? 'LOKAAL-NOG-NIET-GECOMMIT' : git('rev-parse', 'HEAD'), files: hashes };
const errs = validateManifest(manifest); if (errs.length) { console.error('manifest ongeldig:\n - ' + errs.join('\n - ')); process.exit(3); }
writeFileSync(join(here, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest.json geschreven: ${Object.keys(hashes).length} bestanden, commit ${manifest.commit}${dirty ? ' (werkmap niet schoon: eerst committen en opnieuw bouwen voor een bruikbare commit-SHA)' : ''}`);
