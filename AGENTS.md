# AGENTS.md — gezamenlijke werkwijze AI Ideeënradar

Deze regels gelden voor iedere ontwikkelagent (Claude Code, Codex, ChatGPT) en voor menselijke bijdragers aan `eelbrethouwer-jpg/ai-ideeenradar`. Agent-specifieke aanvullingen mogen deze regels niet afzwakken.

## 1. Bron van waarheid
- GitHub is de bron van waarheid. Controleer bij de start van een taak de actuele remote `main`-HEAD en open PR's, en noem de gecontroleerde SHA in je verslag.
- Wat niet op GitHub staat (chatgeschiedenis, lokale bestanden) geldt niet als vastgestelde projectstatus.

## 2. Verplichte controles per PR
```sh
python3 -m unittest discover -s tests
node --test tests/js/*.test.mjs
node tests/browser/ui.spec.mjs        # zie README voor de Playwright-installatie
```
- Een test die niet is uitgevoerd, rapporteer je als **niet uitgevoerd**, nooit als geslaagd.
- Documentatie-only PR's: `git diff --check` en de bevestiging dat alleen documentatie is gewijzigd.

## 3. Statusbegrippen
Onderscheid altijd: **Gebouwd** · **Automatisch getest** (lokaal of CI, met commit en commando) · **Praktisch getest** (op een echt apparaat) · **Gepubliceerd/uitgerold**.

## 4. Samenwerkingskern — Agentprogramma 2027
<!-- BEGIN GEDEELDE KERN (Agentprogramma 2027): in alle repo's identiek houden. Repo-specifieke regels staan in het blok direct hieronder. -->
Opdracht van de eigenaar van 13 december 2026, eerst vastgelegd in `energiehuis_card` (`AGENTS.md` §9 en `docs/agents/PERMISSIONS.md`). Waar andere regels in deze repo afwijken, gaat deze kern voor, behalve als het repo-blok hieronder iets strenger maakt.

**Rollen.** GitHub is het enige gedeelde loket; agents synchroniseren niet onderling, alles loopt via issues, PR's, PR-commentaar en bestanden in de repo.
1. **ChatGPT:** architect, regisseur en onafhankelijke reviewer. Schrijft taakkaarten en reviewt op de exacte HEAD-SHA, volgens [`docs/REVIEW_TEMPLATE.md`](docs/REVIEW_TEMPLATE.md), als commentaar in de PR.
2. **Claude Code:** hoofdontwikkelaar. Eén taak = één branch = één PR.
3. **Codex:** reserve en specialist (bijv. `@codex review`, gerichte fixes).
4. **Eigenaar:** product owner en goedkeurder van kritieke wijzigingen.
5. **Testlaag (optioneel):** Playwright; ego lite alleen na akkoord (zie [`HomeHub/docs/EGO_LITE_ONDERZOEK.md`](https://github.com/eelbrethouwer-jpg/HomeHub/blob/main/docs/EGO_LITE_ONDERZOEK.md)). Werkt vanuit een testtaak-issue en levert een rapport.

**Zelfstandig toegestaan** (na eigen controle): analyse, ontwikkeling, refactoring, lokale tests, bugfixes, documentatie, roadmap, simulaties, **niet-kritieke merges** en **stabiele niet-kritieke releases**.

**Altijd eigenaarsakkoord (kritiek):** fysieke aansturing van apparaten; Home Assistant-schrijfrechten; wijzigen van productieautomatiseringen; betaalde AI-API's; externe uitwisseling van persoonsgegevens; destructieve migraties of wijzigingen van het opslagformaat zonder migratiepad; wijzigingen aan authenticatie of beveiliging; nieuwe externe toegang; kritieke releases; actieve wijzigingen aan HomeHub; onomkeerbare handelingen. Twijfel = kritiek. Geen agent breidt zijn eigen bevoegdheden uit.

**Testbewijs.** GitHub Actions telt niet als testbewijs. Draai de tests lokaal en leg commando's en resultaten vast bij de exacte commit (handoff in de PR, of `docs/agents/evidence/`). Niet uitgevoerd = "niet uitgevoerd", nooit "geslaagd".

**Reviewstatussen.** `REVIEW_READY` · `CHANGES_REQUESTED` · `GO` · `NO_GO` · `OWNER_APPROVAL_REQUIRED` · `RELEASED`. Per bevinding: BLOCKER / HOOG / MIDDEL / LAAG, met bestand/regel, bewijs, risico en kleinste veilige correctie. Een nieuwe push na een review vraagt een nieuwe review.

**Branches en overdracht.** Werk vanuit actuele `main` (afwijking melden), geen directe pushes op `main`, niet op andermans branch. Een taak start als issue met het sjabloon "Taakkaart"; testtaken met "Testtaak". Elke PR eindigt met de handoff uit het PR-sjabloon. Werk `docs/agents/STATUS.md` en `docs/agents/HANDOVER.md` bij na iedere substantiële sessie (aanmaken bij de eerste).
<!-- EIND GEDEELDE KERN -->

### Repo-specifiek (AI Ideeënradar)
- De publicatie loopt via `.github/workflows/publish.yml`; een wijziging van de pijplijn, de planning of het AI-budget is kritiek.
- Schermafdrukken en tests gebruiken alleen fictieve testdata (`tests/fixtures`).
