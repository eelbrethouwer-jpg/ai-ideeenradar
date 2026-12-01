"""Hugging Face (officiële API): trending modellen. Alleen metadata; er wordt niets gedownload."""

from __future__ import annotations

from ..fetch import FetchError
from ..model import new_item, parse_date


def run(fetcher, cfg: dict, ctx: dict) -> list[dict]:
    data = fetcher.json(f"https://huggingface.co/api/models?sort=trendingScore&direction=-1&limit={int(cfg.get('max_items', 15))}")
    if not isinstance(data, list):
        raise FetchError("onverwacht antwoord van Hugging Face")
    items = []
    for raw in data:
        if not isinstance(raw, dict) or not isinstance(raw.get("id"), str) or raw.get("private") or raw.get("gated") not in (False, None):
            continue
        tags = [t for t in raw.get("tags", []) if isinstance(t, str)]
        licence = next((t.split(":", 1)[1] for t in tags if t.startswith("license:")), None)
        task = raw.get("pipeline_tag") if isinstance(raw.get("pipeline_tag"), str) else "model"
        item = new_item(url=f"https://huggingface.co/{raw['id']}", title=raw["id"], summary=f"Model ({task}), {int(raw.get('downloads') or 0)} downloads, {int(raw.get('likes') or 0)} likes.",
                        kind="model", source_id=cfg["id"], source_label="Hugging Face", source_url="https://huggingface.co/models?sort=trending", now=ctx["now"],
                        published_at=parse_date(raw.get("createdAt")), updated_at=parse_date(raw.get("lastModified")), category="ai",
                        facts={"likes": int(raw.get("likes") or 0), "downloads": int(raw.get("downloads") or 0), "license": licence, "topics": [t for t in tags if ":" not in t][:12]})
        if item:
            items.append(item)
    return items
