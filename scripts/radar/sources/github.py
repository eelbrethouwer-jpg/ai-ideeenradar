"""GitHub (officiële REST API): zoeken, nieuwe releases van gevolgde projecten en nieuwe HACS-projecten."""

from __future__ import annotations

import urllib.parse
from datetime import datetime, timedelta, timezone

from ..fetch import FetchError
from ..model import GITHUB_REPO, new_item, parse_date, to_int

API = "https://api.github.com"


def repo_facts(raw: dict) -> dict:
    license_obj = raw.get("license") if isinstance(raw.get("license"), dict) else {}
    spdx = license_obj.get("spdx_id")
    return {
        "stars": to_int(raw.get("stargazers_count")),
        "forks": to_int(raw.get("forks_count")),
        "open_issues": to_int(raw.get("open_issues_count")),
        "language": raw.get("language") if isinstance(raw.get("language"), str) else None,
        "license": spdx if isinstance(spdx, str) and spdx not in ("NOASSERTION", "") else None,
        "topics": [t for t in (raw.get("topics") or []) if isinstance(t, str)][:12],
        "archived": bool(raw.get("archived")),
        "pushed_at": parse_date(raw.get("pushed_at")),
        "created_at": parse_date(raw.get("created_at")),
        "default_branch": raw.get("default_branch") if isinstance(raw.get("default_branch"), str) else None,
    }


def repo_item(raw: dict, category: str | None, source_id: str, source_label: str, source_url: str, now: str) -> dict | None:
    if not isinstance(raw, dict) or raw.get("private") or raw.get("archived") or raw.get("fork"):
        return None
    description = (raw.get("description") or "").strip()
    if not description:
        return None
    facts = repo_facts(raw)
    return new_item(url=raw.get("html_url", ""), title=str(raw.get("full_name", "")), summary=description, kind="project", source_id=source_id,
                    source_label=source_label, source_url=source_url, now=now, published_at=facts["created_at"], updated_at=facts["pushed_at"],
                    category=category, facts=facts)


def search(fetcher, cfg: dict, ctx: dict) -> list[dict]:
    items: list[dict] = []
    since = (datetime.strptime(ctx["now"], "%Y-%m-%dT%H:%M:%SZ") - timedelta(days=cfg.get("max_idle_days", 90))).date().isoformat()
    report = ctx["report"]
    for category in ctx["categories"]:
        for query in category.get("queries", []):
            q = f"{query} archived:false fork:false pushed:>={since} stars:>={cfg.get('min_stars', 20)}"
            url = f"{API}/search/repositories?{urllib.parse.urlencode({'q': q, 'sort': 'updated', 'order': 'desc', 'per_page': cfg.get('max_per_query', 15)})}"
            try:
                data = fetcher.json(url)
            except FetchError as error:
                report(cfg["id"], failed=f"zoekopdracht '{query}': {error}")  # één mislukte zoekopdracht stopt de rest niet, maar wordt wél gemeld
                continue
            report(cfg["id"], ok=1)
            for raw in (data.get("items", []) if isinstance(data, dict) else []):
                item = repo_item(raw, category["id"], cfg["id"], "GitHub-zoeken", f"https://github.com/search?q={urllib.parse.quote(query)}&type=repositories", ctx["now"])
                if item:
                    items.append(item)
    return items


def releases(fetcher, cfg: dict, ctx: dict) -> list[dict]:
    """Nieuwste release (≤ 30 dagen) van gevolgde repositories; een versie wordt maar één keer gemeld (state)."""
    items: list[dict] = []
    seen = ctx["state"].setdefault("release_tags", {})
    repos = list(dict.fromkeys(ctx.get("follow", []) + ctx.get("tracked", [])))[: cfg.get("max_repos", 40)]
    report = ctx["report"]
    for repo in repos:
        if not GITHUB_REPO.match(f"https://github.com/{repo}"):
            continue
        try:
            data = fetcher.json(f"{API}/repos/{repo}/releases/latest")
        except FetchError as error:
            # Een repository zonder release geeft HTTP 404; dat is geen bronstoring maar "geen release".
            if "HTTP 404" in str(error):
                report(cfg["id"], ok=1)
            else:
                report(cfg["id"], failed=f"releases van {repo}: {error}")
            continue
        report(cfg["id"], ok=1)
        if not isinstance(data, dict) or data.get("draft") or data.get("prerelease"):
            continue
        tag = str(data.get("tag_name") or "")[:80]
        published = parse_date(data.get("published_at"))
        url = data.get("html_url") or f"https://github.com/{repo}/releases/tag/{tag}"
        if not tag or not published or seen.get(repo.lower()) == tag:
            continue
        seen[repo.lower()] = tag
        age = (datetime.strptime(ctx["now"], "%Y-%m-%dT%H:%M:%SZ") - datetime.strptime(published, "%Y-%m-%dT%H:%M:%SZ")).days
        if age > 30:
            continue  # eerste keer zien van een oude release: bijhouden, niet melden
        item = new_item(url=url, title=f"{repo} {tag}", summary=str(data.get("name") or tag) + ". " + str(data.get("body") or "")[:200], kind="release", source_id=cfg["id"],
                        source_label="GitHub releases", source_url=f"https://github.com/{repo}/releases", now=ctx["now"], published_at=published, updated_at=published,
                        facts={"repo": repo, "tag": tag})
        if item:
            items.append(item)
    return items


def hacs_new(fetcher, cfg: dict, ctx: dict) -> list[dict]:
    """Nieuwe integraties in de officiële HACS-lijst. De eerste run legt alleen de lijst vast (geen stortvloed)."""
    data = fetcher.json(cfg["url"])
    if not isinstance(data, list):
        raise FetchError("onverwachte HACS-lijst")
    names = [n for n in data if isinstance(n, str) and "/" in n and GITHUB_REPO.match(f"https://github.com/{n}")]
    first_run = "hacs_known" not in ctx["state"]
    known = set(ctx["state"].get("hacs_known", []))
    if first_run:  # eerste run: alleen de basislijn vastleggen (geen stortvloed)
        ctx["state"]["hacs_known"] = sorted(names)[-5000:]
        return []
    items: list[dict] = []
    # Een naam telt pas als "gezien" nadat hij is verwerkt. Mislukte opvragingen en toevoegingen boven de limiet blijven in de wachtrij voor de volgende run.
    for name in [n for n in names if n not in known][: cfg.get("max_new", 20)]:
        try:
            raw = fetcher.json(f"{API}/repos/{name}")
        except FetchError as error:
            ctx["report"](cfg["id"], failed=f"HACS-detail {name}: {error}")
            continue
        ctx["report"](cfg["id"], ok=1)
        known.add(name)
        item = repo_item(raw, "homeassistant", cfg["id"], "HACS (nieuw in de lijst)", cfg["url"], ctx["now"])
        if item:
            item["facts"]["hacs"] = True
            items.append(item)
    ctx["state"]["hacs_known"] = sorted(known)[-5000:]
    return items
