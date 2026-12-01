"""Hacker News via de openbare Algolia-API (alleen verhalen met genoeg punten)."""

from __future__ import annotations

import urllib.parse
from datetime import datetime, timedelta

from ..fetch import FetchError
from ..model import new_item, parse_date


def run(fetcher, cfg: dict, ctx: dict) -> list[dict]:
    since = int((datetime.strptime(ctx["now"], "%Y-%m-%dT%H:%M:%SZ") - timedelta(days=2)).timestamp())
    items: list[dict] = []
    queries = []
    for category in ctx["categories"]:
        queries.extend((category["id"], kw) for kw in category["keywords"][:3])
    for category_id, keyword in queries[:16]:
        params = {"query": keyword, "tags": "story", "numericFilters": f"created_at_i>{since},points>={cfg.get('min_points', 30)}", "hitsPerPage": 5}
        try:
            data = fetcher.json("https://hn.algolia.com/api/v1/search_by_date?" + urllib.parse.urlencode(params))
        except FetchError as error:
            ctx["report"](cfg["id"], failed=f"zoekterm '{keyword}': {error}")
            continue
        ctx["report"](cfg["id"], ok=1)
        for hit in (data.get("hits", []) if isinstance(data, dict) else []):
            thread = f"https://news.ycombinator.com/item?id={int(hit.get('objectID', 0) or 0)}"
            item = new_item(url=hit.get("url") or thread, title=str(hit.get("title") or ""), summary=f"Hacker News-discussie ({hit.get('points', 0)} punten, {hit.get('num_comments', 0)} reacties).",
                            kind="discussion", source_id=cfg["id"], source_label="Hacker News", source_url=thread, now=ctx["now"],
                            published_at=parse_date(hit.get("created_at")), updated_at=parse_date(hit.get("created_at")), category=category_id,
                            facts={"hn_points": int(hit.get("points") or 0), "hn_comments": int(hit.get("num_comments") or 0)})
            if item:
                items.append(item)
        if len(items) >= cfg.get("max_items", 20) * 2:
            break
    return items
