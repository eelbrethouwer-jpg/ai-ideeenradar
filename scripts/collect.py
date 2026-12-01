"""Collect public GitHub metadata for the static inspiration page."""

from __future__ import annotations

import argparse
import json
import os
import re
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

API = "https://api.github.com/search/repositories"
REPO_URL = re.compile(r"https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$")
MAX_AGE_DAYS = 90


@dataclass(frozen=True)
class Topic:
    category: str
    query: str
    min_stars: int
    keywords: tuple[str, ...]
    target_project: str
    application: str


# These are discovery prompts, not endorsements or automatic integration choices.
TOPICS = (
    Topic("Huis", '"home assistant" AI', 5,
          ("home assistant", "homeassistant", "esphome", "smart home"),
          "HomeHub", "Onderzoek een toepassing voor woningbediening of automatisering."),
    Topic("Energie", 'energy AI forecast', 5,
          ("energy", "battery", "solar", "electricity", "thermostat", "water"),
          "Energiehuis", "Onderzoek een toepassing voor energie-inzicht of voorspellingen."),
    Topic("Planning", 'calendar AI assistant', 10,
          ("calendar", "planning", "schedule", "task", "family", "outlook"),
          "HomeHub", "Onderzoek een toepassing voor agenda of gezinsplanning."),
    Topic("Lokaal AI", 'local LLM', 15,
          ("local", "on-device", "self-hosted", "offline", "inference", "homelab"),
          "HomeLab", "Onderzoek lokale uitvoering en benodigde hardware."),
    Topic("Maken", 'AI design tool', 15,
          ("3d", "cad", "floorplan", "architecture", "modeling", "parametric", "design app", "design apps", "design tool"),
          "Douglas Designer", "Onderzoek een toepassing voor ontwerp of 3D-werk."),
    Topic("Data", 'AI data dashboard', 10,
          ("dashboard", "analytics", "data", "kpi", "power bi", "reporting"),
          "HomeHub", "Onderzoek een toepassing voor dashboards of procesinzicht."),
    Topic("BBQ", 'AI recipe', 5,
          ("bbq", "barbecue", "grill", "smoker", "cooking", "recipe"),
          "BBQ Planner", "Onderzoek een toepassing voor koken of BBQ-planning."),
    Topic("Kansen", 'AI automation SaaS', 15,
          ("automation", "workflow", "saas", "business", "monetization"),
          "Nieuwe app", "Onderzoek doelgroep, uitvoerbaarheid en verdienmodel."),
)


def parse_date(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.astimezone(timezone.utc) if parsed.tzinfo else None


def build_query(term: str, min_stars: int, today: datetime) -> str:
    since = (today - timedelta(days=MAX_AGE_DAYS)).date().isoformat()
    return f"{term} in:name,description pushed:>={since} stars:>={min_stars} archived:false fork:false"


def fetch_repositories(query: str, token: str | None) -> list[dict]:
    params = urllib.parse.urlencode({"q": query, "sort": "updated", "order": "desc", "per_page": 50})
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "ai-ideeenradar"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(f"{API}?{params}", headers=headers)
    with urllib.request.urlopen(request, timeout=25) as response:
        payload = json.load(response)
    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
        raise ValueError("GitHub search response has no items list")
    return payload["items"]


def clean_item(item: dict, topic: Topic, today: datetime) -> dict | None:
    url = item.get("html_url", "")
    description = (item.get("description") or "").strip()
    pushed = parse_date(item.get("pushed_at"))
    if (
        not isinstance(url, str)
        or not REPO_URL.fullmatch(url)
        or not description
        or item.get("private")
        or item.get("archived")
        or item.get("fork")
        or pushed is None
        or pushed < today - timedelta(days=MAX_AGE_DAYS)
        or pushed > today + timedelta(days=1)
    ):
        return None
    searchable = f"{item.get('full_name', '')} {description}".lower()
    if not any(re.search(rf"(?<!\w){re.escape(keyword)}(?!\w)", searchable) for keyword in topic.keywords):
        return None
    if topic.category == "Lokaal AI" and any(
        word in searchable for word in ("penetration testing", "wallet", "usdc", "crypto")
    ):
        return None
    license_info = item.get("license") or {}
    license_id = license_info.get("spdx_id") if isinstance(license_info, dict) else None
    if license_id in ("NOASSERTION", "NONE"):
        license_id = None
    return {
        "name": str(item.get("full_name", ""))[:120],
        "description": description[:300],
        "url": url,
        "category": topic.category,
        "stars": int(item.get("stargazers_count") or 0),
        "created_at": str(item.get("created_at") or ""),
        "updated_at": pushed.isoformat(),
        "license": license_id if isinstance(license_id, str) else None,
        "target_project": topic.target_project,
        "application": topic.application,
    }


def previous_urls(url: str | None, today: datetime) -> list[str]:
    if not url:
        return []
    request = urllib.request.Request(
        f"{url}?v={int(today.timestamp())}",
        headers={"User-Agent": "ai-ideeenradar", "Cache-Control": "no-cache"},
    )
    # An unavailable history must fail the run; otherwise every old result looks new.
    with urllib.request.urlopen(request, timeout=15) as response:
        data = json.load(response)
    if not isinstance(data, dict) or not isinstance(data.get("seen_urls"), list):
        raise ValueError("Previous publication has no valid seen_urls list")
    return [item for item in data["seen_urls"] if isinstance(item, str) and REPO_URL.fullmatch(item)]


def collect(today: datetime, token: str | None, seen_urls: list[str]) -> dict:
    projects: list[dict] = []
    seen = set(seen_urls)
    selected: set[str] = set()
    coverage: dict[str, int] = {}
    for topic in TOPICS:
        query = build_query(topic.query, topic.min_stars, today)
        candidates: list[dict] = []
        for raw in fetch_repositories(query, token):
            item = clean_item(raw, topic, today)
            if item and item["url"] not in selected:
                candidates.append(item)
        candidates.sort(key=lambda item: (item["url"] in seen, -item["stars"]))
        for item in candidates[:4]:
            item["new"] = item["url"] not in seen
            projects.append(item)
            selected.add(item["url"])
        coverage[topic.category] = min(len(candidates), 4)
    if not projects:
        raise RuntimeError("No suitable public projects found; previous Pages deployment stays online")
    history = list(dict.fromkeys([*seen_urls, *(item["url"] for item in projects)]))[-10000:]
    return {
        "updated_at": today.isoformat(timespec="seconds"),
        "seen_urls": history,
        "coverage": coverage,
        "projects": projects,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--previous-url")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    history = previous_urls(args.previous_url, now)
    result = collect(now, os.environ.get("GITHUB_TOKEN"), history)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    counts = ", ".join(f"{category}={count}" for category, count in result["coverage"].items())
    print(f"Collected {len(result['projects'])} public project candidates ({counts})")
    for item in result["projects"]:
        print(f"  {item['category']}: {item['name']}")


if __name__ == "__main__":
    main()
