# Reviewsjabloon (Codex / ChatGPT)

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
- CI (link + SHA waarop die liep; "niet zichtbaar" als je het niet kon zien):

## Eindoordeel: GO / GO MET OPMERKINGEN / NO-GO
- **Eigen tests:** GO / GO MET OPMERKINGEN / NO-GO — toelichting
- **Geverifieerde CI:** GO / GO MET OPMERKINGEN / NO-GO / NIET GEVERIFIEERD
- **Open (fysieke) testen:** lijst van wat nog moet, inclusief gekoppelde testrapporten (zie `testrapporten/`) en of ze op dezelfde SHA zijn uitgevoerd

## Niet gecontroleerd
<!-- Expliciet: wat kon je niet nagaan en waarom? -->

> Dit oordeel is geen akkoord van de eigenaar. Merge, tag en release beslist de eigenaar.
