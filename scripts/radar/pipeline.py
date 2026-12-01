"""De pijplijn: bronnen ophalen (elk geïsoleerd), ontdubbelen, feiten + schattingen + score, staat bijwerken, uitvoer schrijven."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import score as scoring
from .fetch import FetchError, Fetcher
from .model import SCHEMA
from .sources import feeds, github, hf, hn

RUNNERS = {
    "github_search": github.search,
    "github_releases": github.releases,
    "hacs_new": github.hacs_new,
    "hn": hn.run,
    "hf_models": hf.run,
    "arxiv": feeds.arxiv,
    "feed": feeds.feed,
}
KEEP_DAYS = 60       # zo lang blijft een item in de staat
SHOW_DAYS = 30       # zo lang blijft een item zichtbaar in de uitvoer
MAX_OUTPUT = 300


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


KIND_PRIORITY = {"project": 5, "release": 5, "model": 5, "paper": 5, "article": 3, "discussion": 1}


def merge(existing: dict | None, fresh: dict) -> dict:
    """Voegt een nieuw gezien item samen met het bekende. Ontdekdatum en vroegste publicatiedatum blijven; bronnen en feiten worden aangevuld.
    Titel, samenvatting, soort en activiteitsdatum komen van de meest 'primaire' bron (een project gaat boven een discussie erover)."""
    if not existing:
        return fresh
    merged = dict(existing)
    if KIND_PRIORITY[fresh["kind"]] >= KIND_PRIORITY[existing["kind"]]:
        for key in ("title", "summary", "kind", "updated_at"):
            if fresh.get(key):
                merged[key] = fresh[key]
    published = [d for d in (existing.get("published_at"), fresh.get("published_at")) if d]
    merged["published_at"] = min(published) if published else None
    merged["facts"] = {**existing.get("facts", {}), **fresh.get("facts", {})}
    merged["last_seen_at"] = fresh["last_seen_at"]
    merged["categories"] = list(dict.fromkeys([*existing.get("categories", []), *fresh.get("categories", [])]))
    known = {s["id"]: s for s in existing.get("sources", [])}
    for source in fresh["sources"]:
        known[source["id"]] = {**known.get(source["id"], {}), **source}
    merged["sources"] = list(known.values())
    return merged


def run_pipeline(config_dir: Path, state: dict, fetcher: Fetcher, now: str) -> tuple[dict, dict]:
    """Geeft (uitvoer, nieuwe staat). Faalt alleen als er na afloop niets bruikbaars is (dan blijft de vorige publicatie staan)."""
    interests = load_json(config_dir / "interests.json", {"categories": []})
    projects = load_json(config_dir / "projects.json", {"projects": []})
    sources = load_json(config_dir / "sources.json", {"sources": []})
    follow = load_json(config_dir / "follow.json", {"repos": []})
    known: dict[str, dict] = state.get("items", {})
    ctx = {"now": now, "categories": interests["categories"], "state": state, "follow": follow.get("repos", []),
           "tracked": [i["id"].split(":", 1)[1] for i in sorted(known.values(), key=lambda i: -i.get("score", {}).get("total", 0)) if i["id"].startswith("github:")][:20]}
    status = []
    fresh_items: list[dict] = []
    for cfg in sources["sources"]:
        if not cfg.get("enabled"):
            status.append({"id": cfg["id"], "ok": None, "count": 0, "error": "uitgeschakeld", "at": now})
            continue
        runner = RUNNERS.get(cfg["type"])
        if not runner:
            status.append({"id": cfg["id"], "ok": False, "count": 0, "error": "onbekend brontype", "at": now})
            continue
        try:
            got = runner(fetcher, cfg, ctx)
            status.append({"id": cfg["id"], "ok": True, "count": len(got), "error": None, "at": now})
            fresh_items.extend(got)
        except FetchError as error:
            status.append({"id": cfg["id"], "ok": False, "count": 0, "error": str(error)[:120], "at": now})
        except Exception as error:  # een fout in één bron mag nooit de hele run breken
            status.append({"id": cfg["id"], "ok": False, "count": 0, "error": f"onverwachte fout ({type(error).__name__})", "at": now})
    if not any(s["ok"] for s in status):
        raise RuntimeError("geen enkele bron leverde resultaat; vorige publicatie blijft online")
    for item in fresh_items:
        known[item["id"]] = merge(known.get(item["id"]), item)
    cutoff_keep = (datetime.strptime(now, "%Y-%m-%dT%H:%M:%SZ") - timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    cutoff_show = (datetime.strptime(now, "%Y-%m-%dT%H:%M:%SZ") - timedelta(days=SHOW_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    known = {k: v for k, v in known.items() if v["last_seen_at"] >= cutoff_keep}
    output_items = []
    for item in known.values():
        found = scoring.tag_categories(item, interests["categories"])
        # Categorieën komen uit trefwoordbewijs in de brontekst. De zoekopdracht waarmee het item is gevonden telt alleen als aanwijzing
        # wanneer er geen trefwoord past (anders zou een item door elke zoekopdracht in alle categorieën belanden).
        item["category_hints"] = list(dict.fromkeys([*item.get("category_hints", []), *item.get("categories", [])]))
        item["categories"] = [c["id"] for c in found] or item["category_hints"][:1]
        item["estimates"] = scoring.estimates(item, now)
        item["relevant_for"] = scoring.relevant_projects(item, projects["projects"])
        item["score"] = scoring.score(item, found, now)
        item["flags"] = flags(item, now)
        if item["last_seen_at"] >= cutoff_show:
            output_items.append(item)
    output_items.sort(key=lambda i: (-i["score"]["total"], i["discovered_at"]), reverse=False)
    output_items = output_items[:MAX_OUTPUT]
    new_state = dict(state)
    new_state["items"] = known
    out = {"schema": SCHEMA, "generated_at": now, "categories": [{"id": c["id"], "label": c["label"], "keywords": c["keywords"]} for c in interests["categories"]],
           "projects": [{"id": p["id"], "label": p["label"]} for p in projects["projects"]], "sources": status, "items": output_items}
    return out, new_state


def flags(item: dict, now: str) -> list[str]:
    out = []
    discovered = datetime.strptime(item["discovered_at"], "%Y-%m-%dT%H:%M:%SZ")
    if (datetime.strptime(now, "%Y-%m-%dT%H:%M:%SZ") - discovered).days < 2:
        out.append("nieuw")
    if item["kind"] == "release":
        out.append("nieuwe_versie")
    if item.get("estimates", {}).get("maintenance", {}).get("value") == "verlaten":
        out.append("verlaten")
    return out


def main(argv: list[str] | None = None) -> None:
    import argparse
    import os

    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=Path("config"))
    parser.add_argument("--state", type=Path, required=True, help="map met state.json (data-branch)")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    sources = load_json(args.config / "sources.json", {"allowed_hosts": []})
    fetcher = Fetcher(sources["allowed_hosts"], os.environ.get("GITHUB_TOKEN"))
    state = load_json(args.state / "state.json", {})
    out, new_state = run_pipeline(args.config, state, fetcher, now)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    args.state.mkdir(parents=True, exist_ok=True)
    (args.state / "state.json").write_text(json.dumps(new_state, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    ok = [s for s in out["sources"] if s["ok"]]
    print(f"{len(out['items'])} items, {len(ok)}/{len([s for s in out['sources'] if s['ok'] is not None])} bronnen ok, {fetcher.requests} verzoeken")
    for s in out["sources"]:
        if s["ok"] is False:
            print(f"  bron {s['id']}: {s['error']}")
