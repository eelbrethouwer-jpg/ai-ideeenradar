# AI Ideeënradar

Een openbare GitHub Pages-pagina met dagelijks ververste kandidaten voor nieuwe AI-functies. De pagina gebruikt uitsluitend openbare metadata uit de GitHub API. Een vermelding is een ontdekking, geen veiligheidsbeoordeling of aanbeveling om code uit te voeren.

## Werking

- GitHub Actions zoekt dagelijks naar recente projecten in vijf thema's: huis, energie, planning, lokaal AI en maken.
- De pagina geeft voorrang aan projecten die nog niet eerder zijn getoond. De gebruikte historielijst bevat alleen openbare GitHub-links.
- De taak bouwt een statische momentopname en publiceert die via GitHub Pages. Er worden geen gevonden repositories gekloond of uitgevoerd.
- De pagina linkt uitsluitend naar GitHub-repositories. De bezoeker kan een idee openen of een vooraf ingevuld GitHub Issue starten om het te bespreken.
- Toepassing in een andere repository gebeurt pas na een afzonderlijke keuze en beoordeling.

## Activeren

1. Maak deze bestanden beschikbaar op de `main`-branch van `eelbrethouwer-jpg/ai-ideeenradar`.
2. Kies in **Settings → Pages → Build and deployment → Source** voor **GitHub Actions**.
3. Start **Actions → Publiceer ideeënradar → Run workflow**. Daarna draait de taak elke dag rond 06:17 UTC. GitHub kan geplande runs vertragen.

De workflow heeft alleen leesrechten voor de repository en de benodigde rechten om GitHub Pages te publiceren. Er zijn geen externe API-sleutels nodig.

## Lokaal controleren

```powershell
python -m unittest discover -s tests
python scripts/collect.py --output site/data/projects.json
python -m http.server 8000 --directory site
```

De tweede opdracht gebruikt de openbare GitHub API; voor lokale runs zonder token gelden strengere API-limieten.

