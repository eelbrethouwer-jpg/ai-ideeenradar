"""Transparante relevantiescore en regelgebaseerde schattingen. Elke punt heeft een uitleg; niets is AI-verzonnen."""

from __future__ import annotations

import re
from datetime import datetime, timezone

OPEN_LICENSES = {"mit", "apache-2.0", "bsd-2-clause", "bsd-3-clause", "isc", "unlicense", "mpl-2.0", "0bsd", "cc0-1.0"}
COPYLEFT = {"gpl-2.0", "gpl-3.0", "agpl-3.0", "lgpl-2.1", "lgpl-3.0"}


def _days(now: str, then: str | None) -> float | None:
    if not then:
        return None
    try:
        a = datetime.strptime(now, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        b = datetime.strptime(then, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return (a - b).total_seconds() / 86400


def _matches(text: str, keywords: list[str]) -> list[str]:
    low = text.lower()
    return [k for k in keywords if re.search(r"(?<![a-z0-9])" + re.escape(k.lower()) + r"(?![a-z0-9])", low)]


def tag_categories(item: dict, categories: list[dict]) -> list[dict]:
    """Welke interessecategorieën passen, met de trefwoorden als bewijs (schatting op basis van de brontekst)."""
    text = f"{item['title']} {item['summary']} {' '.join(item.get('facts', {}).get('topics', []))}"
    found = []
    for category in categories:
        hits = _matches(text, category["keywords"])
        if hits:
            found.append({"id": category["id"], "keywords": hits[:5]})
    return found


def existing_feature(text: str, project_id: str, features: list[dict]) -> dict | None:
    """Bestaat dit waarschijnlijk al? Alleen als álle termen van één groep in de brontekst staan; bij twijfel geen label."""
    plain = text.replace("-", " ")
    for feature in features:
        if feature["project"] == project_id and any(len(_matches(plain, group)) == len(group) for group in feature["match"]):
            return {"label": feature["label"], "url": feature["url"]}
    return None


def relevant_projects(item: dict, projects: list[dict], features: list[dict] | None = None) -> list[dict]:
    text = f"{item['title']} {item['summary']} {' '.join(item.get('facts', {}).get('topics', []))}"
    out = []
    for project in projects:
        hits = _matches(text, project["keywords"])
        if hits:
            entry = {"id": project["id"], "evidence": f"trefwoorden in de brontekst: {', '.join(hits[:4])}", "basis": "schatting"}
            exists = existing_feature(text, project["id"], features or [])
            if exists:
                entry["exists"] = exists
            out.append(entry)
    return out


def estimates(item: dict, now: str) -> dict:
    facts = item.get("facts", {})
    est: dict = {}
    stars = facts.get("stars")
    age = _days(now, item.get("published_at"))
    idle = _days(now, facts.get("pushed_at") or item.get("updated_at"))
    if stars is not None:
        level = "volwassen" if stars >= 1000 and (age or 0) > 365 else "groeiend" if stars >= 100 else "vroeg"
        est["maturity"] = {"value": level, "basis": f"{stars} sterren" + (f", {int(age)} dagen oud" if age is not None else "")}
    if idle is not None and item["kind"] == "project":
        state = "verlaten" if idle > 365 else "weinig onderhoud" if idle > 180 else "onderhouden"
        est["maintenance"] = {"value": state, "basis": f"laatste activiteit {int(idle)} dagen geleden"}
    license_id = (facts.get("license") or "").lower()
    if license_id:
        est["license_class"] = {"value": "open (permissief)" if license_id in OPEN_LICENSES else "open (copyleft)" if license_id in COPYLEFT else "overig/controleer", "basis": f"SPDX {facts['license']}"}
    elif item["kind"] == "project":
        est["license_class"] = {"value": "onbekend", "basis": "geen licentie gemeld door de bron"}
    text = f"{item['title']} {item['summary']} {' '.join(facts.get('topics', []))}".lower()
    local = [w for w in ("self-hosted", "selfhosted", "local-first", "offline", "docker", "on-device", "local llm") if w in text]
    if local:
        est["local_hosting"] = {"value": "waarschijnlijk", "basis": f"trefwoorden: {', '.join(local)}"}
    return est


def score(item: dict, categories_found: list[dict], now: str, weights: dict[str, float] | None = None) -> dict:
    """Totaal 0-100 uit zichtbare onderdelen. `weights` = openbare standaardweging per categorie (persoonlijke weging gebeurt in de browser)."""
    weights = weights or {}
    parts: list[dict] = []
    if categories_found:
        best = max(categories_found, key=lambda c: (len(c["keywords"]), weights.get(c["id"], 1.0)))
        pts = min(40, 15 + 8 * len(best["keywords"])) * weights.get(best["id"], 1.0)
        parts.append({"key": "interesse", "points": round(pts, 1), "why": f"past bij {best['id']} ({', '.join(best['keywords'])})"})
    fresh = _days(now, item.get("published_at") if item["kind"] != "project" else item.get("facts", {}).get("pushed_at") or item.get("updated_at"))
    if fresh is not None:
        pts = 25 if fresh <= 3 else 18 if fresh <= 14 else 10 if fresh <= 60 else 3
        parts.append({"key": "actualiteit", "points": pts, "why": f"laatste activiteit/publicatie {int(fresh)} dagen geleden"})
    facts = item.get("facts", {})
    if facts.get("stars"):
        pts = min(15, round(facts["stars"] ** 0.5 / 3, 1))
        parts.append({"key": "populariteit", "points": pts, "why": f"{facts['stars']} sterren (wortelschaal, max 15)"})
    if len(item["sources"]) > 1:
        parts.append({"key": "meerdere_bronnen", "points": min(10, 4 * (len(item["sources"]) - 1)), "why": f"genoemd door {len(item['sources'])} bronnen"})
    if item["kind"] == "release":
        parts.append({"key": "nieuwe_versie", "points": 10, "why": "nieuwe versie van een gevolgd project"})
    est = item.get("estimates", {})
    if est.get("maintenance", {}).get("value") == "verlaten":
        parts.append({"key": "verlaten", "points": -20, "why": est["maintenance"]["basis"]})
    if est.get("license_class", {}).get("value") == "onbekend":
        parts.append({"key": "licentie", "points": -3, "why": "geen licentie gemeld"})
    total = max(0.0, min(100.0, round(sum(p["points"] for p in parts), 1)))
    return {"total": total, "parts": parts}
