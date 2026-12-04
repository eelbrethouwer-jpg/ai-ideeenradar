# Lokale resultaten (developer-tested)

Echt gedraaid met `node testpakket/run.mjs --profile <profiel>`; waarden uit `testpakket/uitvoer/result-<profiel>.json`. Maximaal geheugengebruik: NIET GEMETEN (`/usr/bin/time` ontbreekt in deze omgeving). Dit is **geen** onafhankelijke validatie.

## Profiel smoke
- Commit waarop gedraaid: `bf3f59ccbf8597e9d436a858a99ce23e171b4c98` (branch `nacht/testpakket-ideeenradar`)
- Start: 2026-12-04T06:00:16.698Z; omgeving: Node v22.23.5, linux/x64, 4 cpu, 16087 MB
- Duur: 2.1 s (streef 5 min); exitcode 0; uitslag **geslaagd**
- Totaal: 4 geslaagd, 0 mislukt, 0 niet uitgevoerd/onvolledig, 0 handmatig

| test | status | duur (s) | exit | geslaagd/mislukt/overgeslagen |
|---|---|---|---|---|
| py-bestaand | geslaagd | 0.2 | 0 | 34/0/0 |
| js-bestaand | geslaagd | 0.2 | 0 | 30/0/0 |
| py-pakket | geslaagd | 1.5 | 0 | 22/0/0 |
| js-pakket | geslaagd | 0.2 | 0 | 13/0/0 |

## Profiel regression
- Commit waarop gedraaid: `bf3f59ccbf8597e9d436a858a99ce23e171b4c98` (branch `nacht/testpakket-ideeenradar`)
- Start: 2026-12-04T06:00:18.917Z; omgeving: Node v22.23.5, linux/x64, 4 cpu, 16087 MB
- Duur: 18.1 s (streef 10 min); exitcode 0; uitslag **geslaagd**
- Totaal: 6 geslaagd, 0 mislukt, 0 niet uitgevoerd/onvolledig, 0 handmatig

| test | status | duur (s) | exit | geslaagd/mislukt/overgeslagen |
|---|---|---|---|---|
| py-bestaand | geslaagd | 0.3 | 0 | 34/0/0 |
| js-bestaand | geslaagd | 0.2 | 0 | 30/0/0 |
| py-pakket | geslaagd | 1.5 | 0 | 22/0/0 |
| js-pakket | geslaagd | 0.2 | 0 | 13/0/0 |
| browser-ui-bestaand | geslaagd | 8.3 | 0 | 13/0/0 |
| browser-pakket | geslaagd | 7.7 | 0 | 11/0/0 |

## Profiel full
- Commit waarop gedraaid: `bf3f59ccbf8597e9d436a858a99ce23e171b4c98` (branch `nacht/testpakket-ideeenradar`)
- Start: 2026-12-04T06:00:37.124Z; omgeving: Node v22.23.5, linux/x64, 4 cpu, 16087 MB
- Duur: 19.6 s (streef 20 min); exitcode 0; uitslag **geslaagd**
- Totaal: 8 geslaagd, 0 mislukt, 0 niet uitgevoerd/onvolledig, 0 handmatig

| test | status | duur (s) | exit | geslaagd/mislukt/overgeslagen |
|---|---|---|---|---|
| py-bestaand | geslaagd | 0.2 | 0 | 34/0/0 |
| js-bestaand | geslaagd | 0.2 | 0 | 30/0/0 |
| py-pakket | geslaagd | 1.3 | 0 | 22/0/0 |
| js-pakket | geslaagd | 0.2 | 0 | 13/0/0 |
| js-alle-amsterdam | geslaagd | 0.2 | 0 | 43/0/0 |
| py-pakket-hashseed | geslaagd | 1.3 | 0 | 22/0/0 |
| browser-ui-bestaand | geslaagd | 8.7 | 0 | 13/0/0 |
| browser-pakket | geslaagd | 7.5 | 0 | 11/0/0 |

## Aanvullend (buiten de profielen)
- Bestaande `tests/browser/ui.spec.mjs` met axe-core (via `NODE_PATH=/usr/local/lib/node_modules_global:/home/user/HomeHub/node_modules`): 14 geslaagd, 0 mislukt, inclusief de axe-scan (geen ernstige/kritieke bevindingen). Zonder die NODE_PATH draait het pakket 13 en meldt de runner de axe-scan als niet uitgevoerd.
- Rood-op-oud bewijs: B-R1 (2 tests) en B-R2 (1 test) faalden op de oude code en slagen na het herstel (zie `BEVINDINGEN.md`).
- WebKit/Safari/iPhone: NIET UITGEVOERD. GitHub Actions: niet gestart (zie handoff voor het aantal runs per SHA).

