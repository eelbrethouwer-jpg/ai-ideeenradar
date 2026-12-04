"""Genormaliseerde ontdekking (schema 2): herleidbaar, met feiten en schattingen gescheiden."""

from __future__ import annotations

import re
from datetime import datetime, timezone

SCHEMA = 2
KINDS = ("project", "release", "model", "paper", "article", "discussion")
GITHUB_REPO = re.compile(r"^https://(?i:(?:www\.)?github\.com)/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?/?$")
SAFE_URL = re.compile(r"^https://[A-Za-z0-9.-]+(?:/[^\s<>\"']*)?$")
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def to_int(value: object) -> int:
    """Bron-getallen zijn onbetrouwbaar: alles wat geen (niet-negatief) geheel getal is wordt 0 in plaats van een uitzondering die de hele bron laat uitvallen."""
    if isinstance(value, bool):
        return 0
    try:
        number = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError, OverflowError):
        return 0
    return max(0, number)


def clean_text(value: object, limit: int) -> str:
    """Bronteksten zijn onbetrouwbare data: besturingstekens en HTML-achtige opmaak eruit, lengte begrensd."""
    text = CONTROL.sub("", str(value or ""))
    text = re.sub(r"<[^>]{0,200}>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def safe_url(url: object) -> str | None:
    url = str(url or "").strip()
    return url if SAFE_URL.fullmatch(url) and len(url) <= 500 else None


TRACKING = re.compile(r"^(utm_.*|fbclid|gclid|mc_(cid|eid)|ref|ref_src|source|igshid|yclid|_hsenc|_hsmi)$", re.I)


def canonical_key(url: str) -> str:
    """Eén sleutel per project: GitHub-repo's hoofdletterongevoelig; overige URL's zonder fragment en zonder bekende tracking-parameters.
    Parameters die de pagina identificeren (bijv. `id` bij Hacker News) blijven bewaard, anders vallen verschillende pagina's samen."""
    path, _, rest = url.partition("#")[0].partition("?")
    params = sorted(p for p in rest.split("&") if p and not TRACKING.match(p.split("=", 1)[0]))
    # Eerst fragment en tracking verwijderen, pas daarna herkennen we een GitHub-repository (anders komt dezelfde repo met #readme of ?utm_source onder een andere sleutel).
    match = GITHUB_REPO.match(path) if not params else None
    if match:
        return f"github:{match.group(1).lower()}/{match.group(2).lower()}"
    host, _, tail = re.sub(r"^https://(www\.)?", "", path).partition("/")
    # Alleen de hostnaam is hoofdletterongevoelig; een pad (bijv. release-tags `v1-RC` en `v1-rc`) en parameters behouden hun hoofdletters.
    base = host.lower() + ("/" + tail.rstrip("/") if tail.rstrip("/") else "") + ("?" + "&".join(params) if params else "")
    return "url:" + base


def parse_date(value: object) -> str | None:
    """Naar ISO-8601 UTC, of None. Geen gok: een onleesbare datum blijft onbekend."""
    text = str(value or "").strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M:%S.%fZ", "%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%dT%H:%M:%S.%f%z", "%a, %d %b %Y %H:%M:%S %z", "%a, %d %b %Y %H:%M:%S %Z", "%Y-%m-%d"):
        try:
            parsed = datetime.strptime(text, fmt)
        except ValueError:
            continue
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return None


def new_item(*, url: str, title: str, summary: str, kind: str, source_id: str, source_label: str, source_url: str,
             now: str, published_at: str | None = None, updated_at: str | None = None, category: str | None = None,
             facts: dict | None = None) -> dict | None:
    """Bouwt een item of geeft None als het niet herleidbaar of niet veilig is (geen geldige bron-URL, geen titel)."""
    primary = safe_url(url)
    origin = safe_url(source_url)
    title = clean_text(title, 140)
    if not primary or not origin or not title or kind not in KINDS:
        return None
    return {
        "id": canonical_key(primary),
        "title": title,
        "summary": clean_text(summary, 320),
        "url": primary,
        "kind": kind,
        "categories": [category] if category else [],
        "sources": [{"id": source_id, "label": clean_text(source_label, 60), "url": origin, "fetched_at": now}],
        "published_at": published_at,
        "updated_at": updated_at,
        "discovered_at": now,
        "last_seen_at": now,
        "facts": facts or {},
    }
