---
name: Testtaak
about: Opdracht voor een testlaag (Playwright of, na akkoord, ego lite). Alleen lezen, tenzij hieronder anders vermeld.
title: "[test] "
labels: testtaak
---

## Doel
<!-- Wat moet bevestigd worden? -->

## Testlaag
- [ ] Playwright (headless, scriptbaar; voorkeur)
- [ ] ego lite (alleen in de testlab-VM, na eigenaarsakkoord; zie HomeHub/docs/EGO_LITE_ONDERZOEK.md)

## Te testen versie
Branch/tag: `…`  SHA: `…`

## Doelsysteem (vaste lijst; niets anders bezoeken)
- URL / IP:poort:

## Startpunt
<!-- Eerste URL en beginstaat (testaccount-naam, géén wachtwoord). -->

## Stappen en verwacht resultaat
| # | Stap | Verwacht resultaat |
|---|---|---|
| 1 | | |

## Toegestane wijzigingen
<!-- Standaard: GEEN. Niets verwijderen, resetten, herstarten, firmware updaten of config opslaan tenzij hier genoemd. -->
- Geen

## Tijdslimiet
<!-- Bijv. 15 minuten; daarna stoppen en rapporteren. -->

## Overdracht aan eigenaar (handOff)
Bij inloggen, MFA, captcha, certificaatwaarschuwing of permissieprompt: stoppen, overdragen en wachten. Nooit wachtwoorden, cookies of codes in chat of rapport.

## Rapport
`testrapporten/<taak-id>-<datum>.md` via draft-PR, met: GESLAAGD / GEFAALD / GEBLOKKEERD, stappentabel (verwacht, waargenomen, status), letterlijke fouten met URL en tijd, bewijs (snapshots/screenshots zonder secrets), wat niet gecontroleerd kon worden, en feiten gescheiden van interpretatie.
