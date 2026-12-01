"""RSS/Atom-feeds en arXiv. De parser weigert DOCTYPE/ENTITY (geen entity-expansie) en leest uitsluitend tekstvelden."""

from __future__ import annotations

import re
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta

from ..fetch import FetchError
from ..model import new_item, parse_date

ATOM = "{http://www.w3.org/2005/Atom}"


_CDATA_OR_COMMENT = re.compile(rb"<!\[CDATA\[.*?\]\]>|<!--.*?-->", re.S)


def parse_feed(data: bytes) -> list[dict]:
    # DOCTYPE/ENTITY geweigerd (geen entity-expansie). CDATA en commentaar tellen niet mee: een artikel mag tekst als "<!ENTITY" bevatten
    # (echte GitHub Blog-feed); een echte DTD staat altijd buiten CDATA/commentaar.
    markup = _CDATA_OR_COMMENT.sub(b"", data)
    if re.search(rb"<!(DOCTYPE|ENTITY)", markup, re.I):
        raise FetchError("feed met DOCTYPE/ENTITY geweigerd")
    try:
        root = ET.fromstring(data)
    except ET.ParseError as error:
        raise FetchError("ongeldige XML") from error
    entries = []
    for entry in root.iter(f"{ATOM}entry"):
        link = ""
        for node in entry.findall(f"{ATOM}link"):
            if node.get("rel", "alternate") == "alternate" and node.get("href"):
                link = node.get("href", "")
                break
        text = lambda tag: (entry.findtext(f"{ATOM}{tag}") or "")  # noqa: E731
        entries.append({"title": text("title"), "link": link or text("id"), "summary": text("summary") or text("content"), "published": text("published") or text("updated"), "updated": text("updated")})
    for entry in root.iter("item"):
        entries.append({"title": entry.findtext("title") or "", "link": entry.findtext("link") or "", "summary": entry.findtext("description") or "", "published": entry.findtext("pubDate") or "", "updated": entry.findtext("pubDate") or ""})
    return entries


def feed(fetcher, cfg: dict, ctx: dict) -> list[dict]:
    entries = parse_feed(fetcher.get(cfg["url"], accept="application/atom+xml, application/rss+xml, application/xml"))
    cutoff = datetime.strptime(ctx["now"], "%Y-%m-%dT%H:%M:%SZ") - timedelta(days=cfg.get("max_age_days", 30))
    items = []
    for entry in entries[: cfg.get("max_items", 15) * 2]:
        published = parse_date(entry["published"])
        if published and datetime.strptime(published, "%Y-%m-%dT%H:%M:%SZ") < cutoff:
            continue
        item = new_item(url=entry["link"], title=entry["title"], summary=entry["summary"], kind="article", source_id=cfg["id"], source_label=cfg.get("label", cfg["id"]),
                        source_url=cfg["url"], now=ctx["now"], published_at=published, updated_at=parse_date(entry["updated"]), category=cfg.get("category"))
        if item:
            items.append(item)
        if len(items) >= cfg.get("max_items", 15):
            break
    return items


def arxiv(fetcher, cfg: dict, ctx: dict) -> list[dict]:
    params = {"search_query": cfg["query"], "sortBy": "submittedDate", "sortOrder": "descending", "max_results": int(cfg.get("max_items", 10)) * 3}
    url = "https://export.arxiv.org/api/query?" + urllib.parse.urlencode(params)
    items = []
    for entry in parse_feed(fetcher.get(url, accept="application/atom+xml")):
        item = new_item(url=entry["link"].replace("http://", "https://"), title=entry["title"], summary=entry["summary"], kind="paper", source_id=cfg["id"], source_label="arXiv",
                        source_url="https://arxiv.org/list/cs.AI/recent", now=ctx["now"], published_at=parse_date(entry["published"]), updated_at=parse_date(entry["updated"]), category="ai")
        if item:
            items.append(item)
    return items[: cfg.get("max_items", 10)]
