# Architectuur en hostingkeuze — AI Ideeënradar

## Principes
1. **Openbaar en persoonlijk gescheiden.** Alles in deze (publieke) repository en op de publieke site is openbare informatie over openbare projecten. Het persoonlijke deel (profiel, feedback, notities, backlog) staat alleen in de browser van de eigenaar (`localStorage`), met export/import als bestand. Nooit in de repo, nooit in issues, geen interne of werkgevergegevens.
2. **Herleidbaar.** Elke ontdekking heeft ≥ 1 bron-URL die de pijplijn zelf heeft opgehaald. AI mag niets toevoegen wat niet uit een opgehaalde bron komt.
3. **Feiten, schattingen, suggesties gescheiden.** `facts` (rechtstreeks uit een bron-API: licentie, taal, sterren, datums, laatste release), `estimates` (regelgebaseerd: volwassenheid, onderhoud, complexiteit — met de regel erbij) en `ai` (optioneel, uit; gemarkeerd als suggestie).
4. **Bronteksten zijn onbetrouwbare data.** Nooit als instructie behandeld, nooit in `innerHTML`, nooit uitgevoerd. Geen repositories klonen of code draaien.
5. **Per-bron isolatie en incrementeel.** Een falende bron laat de rest doorgaan; alleen nieuwe of gewijzigde items worden (eventueel door AI) geanalyseerd.

## Gegevensstroom
```
GitHub Actions (cron, ≈06:30 Amsterdam) ── bronnen (GitHub, releases, HACS-lijst, HN, Hugging Face, arXiv, RSS) ──▶ normaliseren ▶ ontdubbelen ▶ feiten ▶ regels/scores
        │                                                                                                  │
        └── staat (`data`-branch: items, geschiedenis, bronstatus) ◀────────────────────────────────────────┘
        └── bouwt `site/data/items.json` (schema 2) ▶ GitHub Pages (statisch)
Browser: laadt items.json ▶ past persoonlijk profiel + feedback toe (scoring met uitleg) ▶ Vandaag / Ontdekken / Mijn ideeën …
```

## Hostingopties vergeleken
| Optie | Kosten | Privacy | Onderhoud | Betrouwbaarheid | Uitbreidbaar | Oordeel |
|---|---|---|---|---|---|---|
| **Pages + Actions (gekozen)** | € 0 | Publieke data; persoonlijk blijft in browser | Zeer laag | Hoog; cron kan vertragen; na 60 dagen inactiviteit uitgezet (zie review) | Goed tot ~ duizenden items | Voorkeur |
| Serverless (Cloudflare Workers/KV, Vercel) | € 0–5 | Persoonlijk kan server-side | Middel (account, secrets) | Hoog | Zeer goed | Pas bij echte sync/pushbehoefte; **akkoord nodig** |
| ASUS-server (HomeHub Core-adapter) | € 0 (stroom) | Persoonlijk lokaal | Middel; 8 GB/A10 | Afhankelijk van thuisnet | Goed | Alleen als lichte, optionele adapter (widget, meldingen); niet voor de pijplijn |
| Eigen VPS | ≥ € 4/mnd | Goed | Hoog | Goed | Goed | Overbodig |
| Opslag staat: `data`-branch (gekozen) vs Actions-cache/artifact vs private repo | € 0 | Publiek (alleen openbare data) | Laag | Branch is duurzaam en inspecteerbaar; cache vervalt | — | `data`-branch |

**Verwachte maandelijkse kosten: € 0.** AI-analyse is standaard **uit**; zie "AI-budget" hieronder.

## AI-budget (alleen met akkoord)
- Standaard geen AI: regelgebaseerde analyse op feiten uit de API.
- Optioneel: een Actions-secret met API-sleutel, harde limiet (aantal items en tokens per dag, instelbaar), alleen voor nieuwe/gewijzigde items, uitvoer als strikt JSON-schema, elk veld met bron of als `suggestie` gemarkeerd, ongeldige uitvoer wordt weggegooid. Geschatte kosten bij 20 items/dag en ~2k tokens/item: enkele euro's per maand. **Niet activeren zonder akkoord van de eigenaar.**

## Dagelijkse briefing (07:00 Europe/Amsterdam)
GitHub Actions kent alleen UTC-cron en kan vertragen. Plan: twee crons (05:00 en 06:00 UTC) met een controle op de lokale tijd (alleen de run die ná ~06:00 Amsterdam valt bouwt; de ander stopt), zodat de data ruim vóór 07:00 klaar is, ook met browser dicht. Een pushmelding op de telefoon vraagt een extern kanaal met geheim (bijv. ntfy/Telegram): **optie, niet ingeschakeld**. Alternatief zonder extra dienst: HomeHub Core haalt het openbare JSON op en toont een melding (later, aparte PR in HomeHub).
