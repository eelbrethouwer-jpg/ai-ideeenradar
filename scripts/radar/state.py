"""Opslag van de staat op de data-branch: strikt onderscheid tussen eerste installatie, ontbrekende, corrupte en nieuwere data.
Een onleesbare of onvolledige staat wordt NOOIT stilzwijgend vervangen door een lege: de run faalt en de vorige publicatie blijft online."""

from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

STATE_SCHEMA = 1
AMSTERDAM = ZoneInfo("Europe/Amsterdam")
STATE_FILE = "state.json"
META_FILE = "meta.json"


class StateError(RuntimeError):
    """De staat kan niet veilig worden gebruikt. `kind`: missing | corrupt | schema_newer | unreadable."""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind


def amsterdam_day(now: str) -> str:
    """Lokale dag (YYYY-MM-DD) in Europe/Amsterdam voor een UTC-tijdstip als 2026-12-01T06:30:00Z."""
    moment = datetime.strptime(now, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=ZoneInfo("UTC"))
    return moment.astimezone(AMSTERDAM).strftime("%Y-%m-%d")


def _read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise
    except (OSError, UnicodeDecodeError) as error:
        raise StateError("unreadable", f"{path.name} is niet te lezen ({type(error).__name__})") from error
    except ValueError as error:
        raise StateError("corrupt", f"{path.name} is geen geldige JSON") from error


def _validate_items(items: object) -> None:
    if items is None or not isinstance(items, dict):
        raise StateError("corrupt", "state.json: 'items' ontbreekt of is geen object")
    for key, item in items.items():
        ok = (isinstance(item, dict) and isinstance(key, str) and item.get("id") == key and isinstance(item.get("sources"), list)
              and isinstance(item.get("discovered_at"), str) and isinstance(item.get("last_seen_at"), str) and isinstance(item.get("kind"), str))
        if not ok:
            raise StateError("corrupt", f"state.json: ongeldig item '{str(key)[:60]}'")


def load_state(directory: Path, allow_reset: bool = False, first_install: bool = False) -> tuple[dict, dict, str]:
    """Geeft (staat, meta, soort). soort = 'new' (eerste installatie) of 'ok' (of 'reset' bij expliciete toestemming).
    Een echte eerste installatie moet EXPLICIET worden gemeld (`first_install`: de workflow weet dat de data-branch nog niet bestond).
    Een bestaande, maar lege map of branch is dus nooit "nieuw": dat zou data die is kwijtgeraakt stil vervangen."""
    state_path, meta_path = directory / STATE_FILE, directory / META_FILE
    has_state, has_meta = state_path.exists(), meta_path.exists()
    other = [p for p in directory.iterdir() if p.name != ".git"] if directory.exists() else []
    if not has_state and not has_meta and not other:
        if first_install:
            return {}, {}, "new"
        if allow_reset:
            return {}, {}, "reset"
        raise StateError("missing", "de map met de staat is leeg terwijl dit geen gemelde eerste installatie is (bestaande branch zonder bestanden?)")
    try:
        if not has_state:
            raise StateError("missing", "state.json ontbreekt terwijl de data-branch al bestaat (data kwijt of onvolledige checkout)")
        state = _read_json(state_path)
        if not isinstance(state, dict):
            raise StateError("corrupt", "state.json is geen object")
        schema = state.get("state_schema", 1)  # oudere staat zonder veld = schema 1
        if not isinstance(schema, int) or schema < 1:
            raise StateError("corrupt", "state.json: ongeldig 'state_schema'")
        if schema > STATE_SCHEMA:
            raise StateError("schema_newer", f"state.json heeft schema {schema}, deze versie kent tot {STATE_SCHEMA}")
        _validate_items(state.get("items"))  # verplicht veld: een staat zonder "items" is onvolledig, geen lege historie
        meta = {}
        if has_meta:
            meta = _read_json(meta_path)
            if not isinstance(meta, dict):
                raise StateError("corrupt", "meta.json is geen object")
        return state, meta, "ok"
    except StateError as error:
        if allow_reset and error.kind in ("missing", "corrupt", "unreadable"):
            return {}, {}, "reset"
        raise


def write_json_atomic(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def save_state(directory: Path, state: dict, meta: dict, now: str, success_day: str | None = None) -> None:
    """Schrijft state en meta atomisch. `success_day` wordt pas gezet nadat de publicatie is geslaagd (zie de deploy-stap)."""
    state = {**state, "state_schema": STATE_SCHEMA}
    # De dag van de VERZAMELING (niet van de deployment) wordt vastgelegd; de deploystap markeert precies die dag als geslaagd.
    meta = {**meta, "state_schema": STATE_SCHEMA, "last_run_at": now, "last_collected_day": amsterdam_day(now), "last_collected_at": now, "runs": int(meta.get("runs", 0)) + 1}
    if success_day:
        meta["last_success_day"] = success_day
    write_json_atomic(directory / STATE_FILE, state)
    write_json_atomic(directory / META_FILE, meta)


def mark_success(directory: Path, now: str) -> str:
    """Legt vast dat de gepubliceerde momentopname is geslaagd, voor de dag waarop die is VERZAMELD (niet de klokdag van de deploy:
    een verzameling van 23:55 die om 00:05 wordt gedeployed telt voor de eerste dag). Raakt state.json niet aan."""
    if not (directory / META_FILE).exists():
        raise StateError("missing", "meta.json ontbreekt; er is niets om als geslaagd te markeren")
    meta = _read_json(directory / META_FILE)
    if not isinstance(meta, dict) or not isinstance(meta.get("last_collected_day"), str):
        raise StateError("corrupt", "meta.json mist 'last_collected_day'")
    day = meta["last_collected_day"]
    write_json_atomic(directory / META_FILE, {**meta, "state_schema": STATE_SCHEMA, "last_success_day": day, "last_success_at": now})
    return day


def should_run(meta: dict, now: str, event: str) -> tuple[bool, str]:
    """Inhaalstrategie voor geplande runs. Handmatige runs en pushes draaien altijd. Een geplande run slaat alleen over als de
    publicatie van VANDAAG (Amsterdamse dag) al is geslaagd: geen dubbele dagelijkse runs, en een vertraagde of gemiste run
    wordt door de volgende geplande trigger ingehaald (er is geen vast 'uur' meer waarop het moet gebeuren)."""
    if event != "schedule":
        return True, f"gebeurtenis '{event}': altijd uitvoeren"
    today = amsterdam_day(now)
    done = meta.get("last_success_day")
    if done == today:
        return False, f"publicatie van {today} is al geslaagd"
    return True, f"nog geen geslaagde publicatie voor {today} (laatste: {done or 'nooit'})"
