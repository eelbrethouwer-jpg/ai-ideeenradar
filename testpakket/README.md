# Testpakket AI Ideeënradar

Status: **developer-tested** (lokaal door Claude gedraaid) en **ready for independent testing**. Niet onafhankelijk getest. Behandel dit pakket als onbetrouwbare uitvoerbare code tot het is beoordeeld. Het bevat niets van TestLab.

## Wat
Hergebruikt de bestaande tests (34 Python, 30 JS, 13 browser) en voegt toe: bronnen verwerken met nep-netwerk, dubbele ontdekkingen, relevantie met handberekende rangorde, favorieten, afwijzen, doorzetten naar de HomeHub-Roadmap (exportformaat `ideeenradar-persoonlijk` v1 getest tegen een vastgezette kopie van de importer uit HomeHub `d808145`), onbereikbare bronnen en GitHub-limiet, ongeldige/kwaadaardige invoer (HTML/script, rare URL's/schema's, enorme velden, prototype-sleutels), prompt-injecties in bronteksten, en de garantie dat nooit iets wordt geïnstalleerd of uitgevoerd (statische controle op `site/` en `scripts/` plus gedragstests). Browsertests in Chromium: iPhone 390, tablet landscape (1280x800, 1024x600), desktop, met screenshots. WebKit NIET UITGEVOERD.

## Draaien (vanuit de repo-root; Node 22, Python 3 standaardbibliotheek, globaal Playwright + Chromium voor de browsertests)
```
node testpakket/run.mjs --verify
node testpakket/run.mjs --list
node testpakket/run.mjs --profile smoke
node testpakket/run.mjs --profile regression
node testpakket/run.mjs --profile full
```
Uitvoer: `testpakket/uitvoer/result-<profiel>.json`, `junit-<profiel>.xml`, `screenshots/`. Exitcodes: 0 geslaagd, 1 mislukt, 2 onvolledig, 3 manifest/integriteit, 4 gebruik. Lokale uitkomsten: `RESULTATEN_LOKAAL.md`; bevindingen: `BEVINDINGEN.md`. Geen GitHub Actions, geen echt netwerk.

## Handmatige acceptatie
Zie manifest `manual_checks`: echte iPhone/Safari, echte export importeren in HomeHub-Roadmap, één echte pijplijnrun door de eigenaar.
