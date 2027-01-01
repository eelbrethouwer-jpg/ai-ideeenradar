# Reviewsjabloon (ChatGPT / Codex)

Plaats de review als commentaar in de PR. Review alleen de **exacte HEAD-SHA**; een nieuwe push vraagt een nieuwe review.

- **PR / branch:**
- **Geverifieerde HEAD-SHA:** `<sha>` (opgehaald op: <datum/tijd>)
- **Uitgangs-SHA main:**
- **Beoordeeld door / model:**

## Bevindingen
Eén blok per bevinding.

| Ernst | Bestand:regel | Bewijs | Risico | Kleinste veilige correctie |
|---|---|---|---|---|
| BLOCKER / HOOG / MIDDEL / LAAG | | | | |

Betekenis: **BLOCKER** niet mergen · **HOOG** vóór merge oplossen · **MIDDEL** oplossen of bewust uitstellen · **LAAG** verbetering.

## Controles (feit, met commando en SHA)
- Lokaal op PR-HEAD:
- Op mergecommit (indien van toepassing):
- CI (informatief, geen testbewijs; link + SHA, of "niet zichtbaar"):

## Reviewstatus: REVIEW_READY / CHANGES_REQUESTED / GO / NO_GO / OWNER_APPROVAL_REQUIRED / RELEASED
<!-- OWNER_APPROVAL_REQUIRED bij elke kritieke wijziging (zie de samenwerkingskern in AGENTS.md). -->

## Eindoordeel per onderdeel
- **Eigen tests:** GO / GO MET OPMERKINGEN / NO-GO — toelichting
- **CI (informatief):** groen / rood / NIET GEVERIFIEERD
- **Open (fysieke) testen:** lijst van wat nog moet, inclusief gekoppelde testrapporten (zie `testrapporten/`) en of ze op dezelfde SHA zijn uitgevoerd

## Niet gecontroleerd
<!-- Expliciet: wat kon je niet nagaan en waarom? -->

> Niet-kritiek: na GO mag de PR zelfstandig gemerged worden. Kritiek: alleen na akkoord van de eigenaar.
