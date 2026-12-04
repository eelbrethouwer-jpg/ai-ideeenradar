# Bevindingen van het Ideeënradar-testpakket

Basis: `feature/ideeen-vastleggen` (`348f4dd`). Fouten in de app die het pakket blootlegde zijn hersteld in aparte commits, elk met een regressietest die op de oude code rood was.

| # | Ernst | Waar | Bevinding | Status |
|---|---|---|---|---|
| B-R1 | MIDDEL | `scripts/radar/sources/github.py`, `hn.py`, `hf.py` | Eén misvormd bronobject (bijv. `stargazers_count: "veel"`, `forks_count: [1]`, `points: "veel"`, `likes: "veel"`) gaf een `ValueError`/`TypeError` die de **hele bron** als mislukt markeerde ("onverwachte fout"): alle geldige items van die bron gingen verloren. | HERSTELD: `model.to_int()` (rood op oude code: `test_een_misvormd_item_laat_de_hele_bron_niet_uitvallen`, `test_misvormde_hn_en_hf_velden_laten_de_bron_niet_uitvallen`) |
| B-R2 | LAAG | `site/js/prompts.js` | Velden uit de bron (titel, bronlabel, URL, schattingen) kwamen met regeleinden in de gegenereerde prompt en konden een sectiekop (`## Doelproject`) of instructie nabootsen; er was geen harde begrenzing tussen instructies en brondata. In de praktijk reinigt de pijplijn al witruimte, dus alleen bereikbaar met een gemanipuleerde `items.json`. | HERSTELD: alles uit de bron is één regel, staat tussen `<<<BRONGEGEVENS ...>>>` en `<<<EINDE BRONGEGEVENS>>>` (die tekens worden uit de data gehaald); de regels zeggen dat dit data is. Rood op oude code: `prompt-injectie in bronteksten`. |
| B-R3 | LAAG | export `own:` en Roadmap-importer | Eigen ideeën (`own:`) staan in de radar-export, maar de HomeHub-Roadmap-importer (`feature/roadmap-mvp`, d808145) slaat ze over en meldt dat niet (`skipped` blijft 0). Bekend gat; HomeHub-code niet gewijzigd. | OPEN, vastgelegd in `js-pakket` en `browser-pakket` |
| B-R4 | INFO | feedback `voor_project` | Schrijft geen titel/bron-snapshot; de Roadmap toont dan alleen het radar-id. Bekend en gedocumenteerd in HomeHub. | OPEN (by design) |
| B-R5 | INFO | `model.safe_url` | Elke `https`-host is als bronlink toegestaan (geen host-allowlist voor itemlinks). De link wordt alleen getoond, nooit opgehaald (getest: geen verzoek naar ontdekte URL's). | OK |
| B-R6 | INFO | scoring | Trefwoordstuffing is begrensd (max. 3 trefwoorden tellen, interesse ≤ 40 punten); injectietekst zonder trefwoorden krijgt geen interessepunten. | OK (getest) |

## Niet gecontroleerd
- axe-core (toegankelijkheidsscan van `ui.spec.mjs`) niet beschikbaar in de testomgeving: NIET UITGEVOERD. WebKit/Safari/iPhone NIET UITGEVOERD.
- Geen echte bronnen of rate limits (alles nep-netwerk). De workflows in `.github/` zijn niet uitgevoerd of beoordeeld.
- Dit pakket is **developer-tested**, niet onafhankelijk getest.
