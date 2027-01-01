"""De pijplijn: bronnen ophalen (elk geïsoleerd), ontdubbelen, feiten + schattingen + score, staat bijwerken, uitvoer schrijven."""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import score as scoring
from .fetch import FetchError, Fetcher
from .model import SCHEMA
from .state import StateError, load_state, save_state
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
    features = load_json(config_dir / "features.json", {"features": []})
    known: dict[str, dict] = state.get("items", {})
    ctx = {"now": now, "categories": interests["categories"], "state": state, "follow": follow.get("repos", []),
           "tracked": [i["id"].split(":", 1)[1] for i in sorted(known.values(), key=lambda i: -i.get("score", {}).get("total", 0)) if i["id"].startswith("github:")][:20]}
    status = []
    fresh_items: list[dict] = []
    stats: dict[str, dict] = defaultdict(lambda: {"ok": 0, "failed": []})

    def report(source_id: str, ok: int = 0, failed: str | None = None) -> None:
        """Bronnen melden per deelaanroep (zoekopdracht, release, ...) of die slaagde; zo valt gedeeltelijke uitval op."""
        stats[source_id]["ok"] += ok
        if failed:
            stats[source_id]["failed"].append(str(failed)[:160])

    ctx["report"] = report
    for cfg in sources["sources"]:
        sid = cfg["id"]
        entry = {"id": sid, "state": "ok", "ok": True, "count": 0, "calls": 0, "failed_calls": 0, "errors": [], "error": None, "at": now}
        if not cfg.get("enabled"):
            status.append({**entry, "state": "disabled", "ok": None, "error": "uitgeschakeld"})
            continue
        runner = RUNNERS.get(cfg["type"])
        if not runner:
            status.append({**entry, "state": "failed", "ok": False, "error": "onbekend brontype"})
            continue
        try:
            got = runner(fetcher, cfg, ctx)
            ok_calls, errors = stats[sid]["ok"], stats[sid]["failed"]
            if not errors and ok_calls == 0:
                ok_calls = 1  # bron met één aanroep die geen deelmeldingen doet
            source_state = "ok" if not errors else ("partial" if ok_calls > 0 else "failed")
            status.append({**entry, "state": source_state, "ok": source_state == "ok", "count": len(got), "calls": ok_calls + len(errors), "failed_calls": len(errors), "errors": errors[:5], "error": errors[0] if errors else None})
            fresh_items.extend(got)
        except FetchError as error:
            status.append({**entry, "state": "failed", "ok": False, "calls": 1, "failed_calls": 1, "errors": [str(error)[:160]], "error": str(error)[:120]})
        except Exception as error:  # een fout in één bron mag nooit de hele run breken
            status.append({**entry, "state": "failed", "ok": False, "calls": 1, "failed_calls": 1, "errors": [f"onverwachte fout ({type(error).__name__})"], "error": f"onverwachte fout ({type(error).__name__})"})
    if not any(s["state"] in ("ok", "partial") for s in status):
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
        item["relevant_for"] = scoring.relevant_projects(item, projects["projects"], features["features"])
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
    import sys

    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=Path("config"))
    parser.add_argument("--state", type=Path, required=True, help="map met state.json en meta.json (data-branch)")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--first-install", action="store_true", help="de data-branch bestond nog niet (door de workflow vastgesteld); alleen dan is een lege map een eerste installatie")
    parser.add_argument("--allow-reset", action="store_true", help="alleen na bewuste keuze: een ontbrekende of corrupte staat vervangen door een lege")
    args = parser.parse_args(argv)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    allow_reset = args.allow_reset or os.environ.get("RADAR_ALLOW_RESET") == "1"
    try:
        state, meta, kind = load_state(args.state, allow_reset=allow_reset, first_install=args.first_install or os.environ.get("RADAR_FIRST_INSTALL") == "1")
    except StateError as error:
        print(f"STAAT NIET BRUIKBAAR ({error.kind}): {error}. De run stopt; de vorige publicatie en de data-branch blijven ongemoeid. "
              "Herstel de data-branch of start bewust met --allow-reset.", file=sys.stderr)
        sys.exit(2)
    if kind == "reset":
        print("WAARSCHUWING: staat vervangen door een lege (--allow-reset).", file=sys.stderr)
    sources = load_json(args.config / "sources.json", {"allowed_hosts": []})
    fetcher = Fetcher(sources["allowed_hosts"], os.environ.get("GITHUB_TOKEN"))
    out, new_state = run_pipeline(args.config, state, fetcher, now)
    out["state_kind"] = kind
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    save_state(args.state, new_state, meta, now)
    states = [s["state"] for s in out["sources"]]
    print(f"{len(out['items'])} items; bronnen: {states.count('ok')} ok, {states.count('partial')} gedeeltelijk, {states.count('failed')} mislukt, {states.count('disabled')} uit; {fetcher.requests} verzoeken; staat: {kind}")
    for s in out["sources"]:
        if s["state"] in ("partial", "failed"):
            print(f"  bron {s['id']} ({s['state']}, {s['failed_calls']}/{s['calls']} aanroepen mislukt): {s['error']}")
