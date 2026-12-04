#!/usr/bin/env node
// Hulpscript van dit pakket (geen onderdeel van de gedeelde runner): voert `python3 <argumenten>` uit zonder shell en vertaalt de unittest-samenvatting
// ("Ran N tests" + "OK" of "FAILED (failures=a, errors=b)") naar de regel "N geslaagd, M mislukt" die de runner herkent. Exitcode = die van python3.
import { spawnSync } from 'node:child_process';
const r = spawnSync('python3', process.argv.slice(2), { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, maxBuffer: 32 * 1024 * 1024 });
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
process.stdout.write(out);
const ran = /Ran (\d+) tests?/.exec(out);
if (r.error) { console.log(`python3 niet uitvoerbaar: ${r.error.message}`); process.exit(127); }
if (ran) {
  const total = Number(ran[1]);
  const f = /failures=(\d+)/.exec(out), e = /errors=(\d+)/.exec(out), s = /skipped=(\d+)/.exec(out);
  const bad = (f ? Number(f[1]) : 0) + (e ? Number(e[1]) : 0), skipped = s ? Number(s[1]) : 0;
  console.log(`${total - bad - skipped} geslaagd, ${bad} mislukt${skipped ? ` (${skipped} overgeslagen)` : ''}`);
}
process.exit(r.status ?? 1);
