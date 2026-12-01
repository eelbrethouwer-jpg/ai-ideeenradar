# AI Ideeënradar

Een openbare GitHub Pages-pagina die dagelijks kandidaten voor nieuwe functies in eigen projecten verzamelt. Een vermelding is een ontdekking, geen veiligheidsbeoordeling of aanbeveling om code uit te voeren.

## Werking

- GitHub Actions zoekt naar openbare repositories binnen acht interesses: huis, energie, planning, lokaal AI, maken en 3D, data, BBQ en commerciële kansen.
- Alleen projecten met een push in de afgelopen 90 dagen komen in aanmerking. De beschrijving moet bij het onderwerp passen. GitHub-sterren bepalen mede de volgorde; ze zijn geen kwaliteitsgarantie.
- De pagina toont de laatste push, de door GitHub gemelde licentie en een **mogelijke** aansluiting op een eigen project. Dit is een onderzoekssuggestie, geen geverifieerde geschiktheid. Controleer zelf onder meer licentie, onderhoud, veiligheid, privacy, kosten en systeemeisen.
- 'Nog niet eerder getoond' vergelijkt een project met de bewaarde historielijst. Het betekent niet dat de repository nieuw is. De lijst bewaart de laatste 10.000 unieke links.
- Een onderzoeksissue kan als ideeënbacklog dienen. Het opent vooraf ingevuld; de bezoeker beslist zelf of het issue wordt ingediend. Toepassing in een andere repository vergt een afzonderlijke beoordeling.
- De taak bouwt een statische momentopname en publiceert die via GitHub Pages. Gevonden repositories worden niet gekloond of uitgevoerd.

## Publicatie en storingen

De workflow draait bij wijzigingen aan `main`, handmatig en volgens een dagelijks schema rond 06:17 UTC. GitHub kan geplande runs vertragen. De pagina markeert gegevens als verouderd zodra de laatste geslaagde momentopname meer dan 48 uur oud is.

De workflow leest de vorige gepubliceerde projectenlijst voor de historielijst. Als deze lijst onbereikbaar of ongeldig is, faalt de publicatie bewust: de vorige Pages-versie blijft staan en oude projecten krijgen niet ten onrechte het label 'nog niet eerder getoond'. Een nieuwe installatie zonder eerdere Pages-lijst vereist een expliciete bootstrap van de historie; deze workflow gaat uit van de bestaande publicatie.

Er zijn geen externe API-sleutels nodig. De workflow heeft alleen leesrechten voor de repository en publicatierechten voor Pages. De gebruikte GitHub Actions zijn vastgepind op commit-hashes.

## Lokaal controleren

```powershell
python -m unittest discover -s tests
node --check site/app.js
python scripts/collect.py --output site/data/projects.json
python -m http.server 8000 --directory site
```

De verzamelopdracht gebruikt de openbare GitHub API. Zonder token gelden strengere API-limieten. Het ingecheckte `site/data/projects.json` is alleen een lege startwaarde; de gepubliceerde lijst wordt tijdens de workflow samengesteld.
