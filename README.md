# AI Ideeënradar

Persoonlijke dagelijkse inspiratie: nieuwe technologieën, projecten en ideeën voor de eigen apps, **herleidbaar tot een controleerbare bron**. Statische site (GitHub Pages) + geplande GitHub Actions; geen server, geen account, geen kosten.

> Een vermelding is een ontdekking, geen veiligheidsbeoordeling of aanbeveling om code uit te voeren. Feiten komen uit de bron; schattingen zijn regelgebaseerd en gemarkeerd; er is geen AI gebruikt om informatie te verzinnen.

## Gebruik (interface)
Tabbladen: **Vandaag** (compacte briefing: top 5, nieuw sinds je laatste bezoek, nieuwe versies, repo's, AI-tools, verbeterkansen, kansen, bewaarde ideeën) · **Ontdekken** (zoeken, filters, sorteren, vergelijken) · **Mijn ideeën** (backlog met 8 statussen, notities, tags, prioriteit, beoordeling, historie) · **Projecten** (suggesties per eigen project) · **Volgen** (releases van projecten die jij volgt) · **Instellingen** (interesseprofiel, thema, terugknop naar HomeHub, export/import).

- **Ideeën vastleggen vanaf elke plek:** elke compacte kaart (Vandaag, Projecten) heeft *+ Bewaar*, *☆ Favoriet* en *Niet relevant*; het volledige beoordelen blijft onder *Beoordelen en uitwerken*. Onder *Mijn ideeën* leg je met *+ Eigen idee vastleggen* een idee vast dat niet uit de radar komt (titel, omschrijving, optionele https-link, project). Bij een nieuw eigen idee kun je maximaal 3 afbeeldingen meegeven: ze worden in de browser verkleind, gaan mee in export en import en zijn per stuk te downloaden (gegenereerde teksten bevatten ze niet; voeg ze zelf als bijlage toe). Een dubbele titel — ook van een bewaarde ontdekking — wordt gemeld in plaats van toegevoegd. Alles blijft in `localStorage` van dit apparaat; sleutel-prefix `own:`.
- **Veiligheidsmeldingen:** voor wat je onder *Volgen* volgt, haalt je browser gepubliceerde GitHub-advisories op (voor `nodejs/node` de lijst van het Node.js-project) en toont ze op *Vandaag* en *Volgen*, met bron en getroffen versies. Vul je je eigen versie in, dan wordt die alleen in je browser vergeleken; is die onbekend of het bereik niet te lezen, dan staat er *controleer je versie*. Geen melding betekent niet dat er geen lek is.
- **Praktische beoordeling (schatting):** onder *Analyse en bronnen* toont elke ontdekking installatiecomplexiteit, indicatieve kosten, hardwarevereisten en privacy-/beveiligingssignalen, afgeleid uit titel, samenvatting, topics, taal en licentie (`site/js/assess.js`). Regelgebaseerd, zonder AI, niet gecontroleerd; *onbekend* betekent onbekend — nooit *veilig* of *gratis*. Er wordt niets geïnstalleerd of uitgevoerd.
- **Waarom zie ik dit?** Tik op de score: elk punt heeft een uitleg. Jouw feedback (*Meer/Minder hiervan, Niet relevant, Al bekend, Interessant voor een project*) verschuift toekomstige scores en de uitleg toont dat.
- **Van idee naar realisatie:** per ontdekking maak je lokaal tekst voor een haalbaarheidsanalyse, projectvoorstel, architectuurontwerp, implementatieplan, Claude-ontwikkelprompt, Codex/ChatGPT-reviewprompt of een concept-GitHub-issue. Er wordt **niets automatisch verstuurd of aangemaakt**; een issue-link opent alleen een nieuw, leeg formulier (een issue in een openbare repo is openbaar: geen persoonlijke of werkgegevens).
- **Route van een idee:** elke kaart onder *Mijn ideeën* (ook een eigen idee) toont *Selectie → Analyse → Bouw → Terugkoppeling* met de volgende stap. Je legt de uitkomst van de analyse, een https-link naar de bouw en de terugkoppeling vast; die gaan mee in de volgende teksten. Bij een vondst die nog in de radar staat stuur je met *Meer/Minder hiervan* de selectie bij. Er wordt niets automatisch geanalyseerd, gebouwd of verstuurd.
- **Was het de moeite waard?** Een maand (30 dagen) nadat je een idee op *Gerealiseerd* zet, vraagt *Vandaag* (en de kaart onder *Mijn ideeën*) eenmalig of je het echt gebruikt. *Ja*, *Soms* of *Nee* verschuift de score van vondsten in dezelfde categorie (max ±12), met uitleg bij de score. Een eigen idee zonder categorie verschuift niets.
- **Bewaren is geen besluit:** tik op *+ Bewaar* (met optionele korte reden) om iets te bewaren zonder verdere actie; kopiëren van een prompt verandert niets aan de status. Status *Later bekijken* met een datum zet een idee op een herbeoordelingsdatum (de kaart meldt wanneer die verstreken is). Alleen op dit apparaat: exporteer regelmatig via Instellingen.
- **Verwijderen met bevestiging:** *Verwijderen* bij Mijn ideeën vraagt eerst om bevestiging (in de pagina, met een optionele reden). Verwijderde ideeën staan onder het filter *Verwijderd* met hun reden en zijn terug te zetten (met notities en historie) of definitief te wissen; maximaal 200 bewaard. Ook *✓ Bewaard* weer uitzetten op een kaart komt daar terecht.
- **Variatie in de Top 5:** wat al dagen in je Top 5 stond, verliest 6 punten per dag (max 30), zodat er ruimte komt voor iets anders; een nieuwe versie (release) niet. Alleen de Top 5 verandert; de score-uitleg toont de aftrek ("al N dagen eerder in je Top 5 gezien"). De dagen worden alleen in deze browser bewaard.
- **Privacy:** je profiel, feedback, notities en backlog staan alleen in `localStorage` van deze browser. Niets daarvan staat in de repository of op een server. Gebruik *Instellingen → Exporteer* om het te bewaren of naar een ander apparaat te verplaatsen. *Alles wissen* verwijdert ook de opgehaalde versies en veiligheidsmeldingen, want daaraan is te zien wat je volgde.
- **Terugknop naar HomeHub:** open de site met `?terug=https://jouw-homehub-adres/` of vul het adres in bij Instellingen (alleen http/https zonder inloggegevens).

## Werking (pijplijn)
`python3 -m scripts.radar --config config --state state --output site/data/items.json`

- Bronnen (`config/sources.json`, alleen officiële API's/feeds, host-allowlist): GitHub-zoeken, GitHub-releases (volglijst `config/follow.json`), nieuwe HACS-integraties, Hacker News, Hugging Face, arXiv, RSS (Home Assistant, GitHub Blog). Reddit staat bewust uit.
- Elke ontdekking: ≥ 1 bron-URL, `published_at` / `updated_at` / `discovered_at` apart, `facts` ≠ `estimates`, ontdubbeld (canonieke sleutel), transparante score met uitleg, en `relevant_for` (eigen projecten, met trefwoordbewijs).
- Robuust: elke bron geïsoleerd; per bron `ok`, `partial` (een deel van de aanroepen mislukte, met aantallen) of `failed`, zichtbaar in de pagina; bij totale uitval blijft de vorige publicatie staan; gegevens ouder dan 48 uur worden als verouderd getoond.
- **Staat (`data`-branch)**: `state.json` + `meta.json`. Een echte eerste installatie (lege/nieuwe branch) is iets anders dan *ontbrekende*, *corrupte*, *onleesbare* of *nieuwere* data: die laatste vier laten de run **falen** (geen stille reset). Een bewuste reset kan alleen via *Run workflow → reset_state* (niet voor een nieuwere schemaversie). Netwerkfouten bij het ophalen van de branch stoppen de run (nooit "dan maar leeg beginnen").
- Interesses en eigen projecten: `config/interests.json`, `config/projects.json` (openbare standaard; persoonlijke weging blijft in de browser).
- Planning (inhaalstrategie): drie cron-tijden (03:40, 04:40, 05:40 UTC). Een geplande run slaat alleen over als de publicatie van **vandaag** (Amsterdamse dag) al *geslaagd* is; de markering wordt pas gezet na een geslaagde deployment. Een vertraagde of gemiste run wordt dus ingehaald en een dubbele dagelijkse run komt niet voor. Doel: klaar vóór 07:00 Amsterdam; dat is *best effort* (GitHub kan vertragen), de pagina toont altijd de werkelijke momentopname. Handmatig via *Actions → Run workflow*.

## Tests
```bash
python3 -m unittest discover -s tests            # pijplijn en staat, met nep-netwerk
node --test tests/js/*.test.mjs                   # persoonlijke staat, ranking, prompts, data
npm i --no-save playwright@1.63.0 axe-core@4.10.2 && npx playwright install chromium
node tests/browser/ui.spec.mjs                    # interface: mobiel, axe, import/export, feedback
```
Schermafdrukken in `docs/screenshots/` zijn gemaakt met **fictieve testdata** (`tests/fixtures`), niet met echte vondsten.

## Documentatie
`docs/REVIEW_2026-12-01.md` (nulmeting) · `docs/ARCHITECTUUR.md` (principes, hostingvergelijking, AI-budget, briefing 07:00).

## Activeren
*Settings → Pages → Source: GitHub Actions*, daarna **Run workflow** (de eerste run maakt de `data`-branch aan). Geen API-sleutels nodig; AI-analyse staat uit en vraagt altijd eerst akkoord (kosten).
