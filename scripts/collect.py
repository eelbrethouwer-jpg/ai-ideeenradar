"""Collect public GitHub repository metadata for the static inspiration page."""

from __future__ import annotations

import argparse
import json
import os
import re
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

API = "https://api.github.com/search/repositories"
REPO_URL = re.compile(r"https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$")
TOPICS = (
    ("Huis", '"home assistant" AI', 5),
    ("Energie", 'energy AI forecast', 5),
    ("Planning", 'AI planner', 5),
    ("Lokaal AI", 'local LLM', 15),
    ("Maken", 'AI design tool', 15),
)


def build_query(term: str, min_stars: int, today: datetime) -> str:
    since = (today - timedelta(days=365)).date().isoformat()
    return f"{term} in:name,description created:>={since} stars:>={min_stars} archived:false fork:false"


def fetch_repositories(query: str, token: str | None) -> list[dict]:
    params = urllib.parse.urlencode({"q": query, "sort": "stars", "order": "desc", "per_page": 12})
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "ai-ideeenradar"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(f"{API}?{params}", headers=headers)
    with urllib.request.urlopen(request, timeout=25) as response:
        payload = json.load(response)
    return payload["items"]


def clean_item(item: dict, category: str) -> dict | None:
    url = item.get("html_url", "")
    description = (item.get("description") or "").strip()
    if (
        not REPO_URL.fullmatch(url)
        or not description
        or item.get("private")
        or item.get("archived")
        or item.get("fork")
    ):
        return None
    return {
        "name": str(item.get("full_name", ""))[:120],
        "description": description[:300],
        "url": url,
        "category": category,
        "stars": int(item.get("stargazers_count") or 0),
        "created_at": str(item.get("created_at") or ""),
        "updated_at": str(item.get("pushed_at") or ""),
    }


def collect(today: datetime, token: str | None) -> dict:
    projects: list[dict] = []
    seen: set[str] = set()
    for category, term, stars in TOPICS:
        query = build_query(term, stars, today)
        count = 0
        for raw in fetch_repositories(query, token):
            item = clean_item(raw, category)
            if not item or item["url"] in seen:
                continue
            projects.append(item)
            seen.add(item["url"])
            count += 1
            if count == 4:
                break
    if not projects:
        raise RuntimeError("No suitable public projects found; previous Pages deployment stays online")
    return {"updated_at": today.isoformat(timespec="seconds"), "projects": projects}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = collect(datetime.now(timezone.utc), os.environ.get("GITHUB_TOKEN"))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Collected {len(result['projects'])} public project candidates")


if __name__ == "__main__":
    main()

