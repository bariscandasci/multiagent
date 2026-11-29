"""Kanal sabitlemeleri, bildirim tercihleri ve sıralama (dosya deposu)."""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from tools.json_store import read_json, save_json_safe

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "data" / "kanal_meta.json"


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _load() -> dict:
    data = read_json(STORE) or {}
    if not isinstance(data, dict):
        data = {}
    data.setdefault("pins", {})
    data.setdefault("notify", {})
    data.setdefault("order", {})
    return data


def _save(data: dict) -> None:
    save_json_safe(STORE, data)


def list_pins(channel: str) -> list[dict]:
    data = _load()
    rows = list(data["pins"].get(channel) or [])
    rows.sort(key=lambda row: row.get("pinned_at") or "", reverse=True)
    return rows


def pin_message(channel: str, message: dict, username: str) -> list[dict]:
    mid = str(message.get("mid") or message.get("id") or "").strip()
    if not mid:
        raise ValueError("Mesaj kimliği yok.")
    data = _load()
    rows = list(data["pins"].get(channel) or [])
    rows = [row for row in rows if row.get("mid") != mid]
    rows.insert(0, {
        "mid": mid,
        "text": str(message.get("text") or "")[:500],
        "name": str(message.get("name") or message.get("author") or "")[:80],
        "at": str(message.get("at") or message.get("created_at") or ""),
        "pinned_by": username,
        "pinned_at": _now(),
    })
    data["pins"][channel] = rows[:50]
    _save(data)
    return data["pins"][channel]


def unpin_message(channel: str, mid: str) -> list[dict]:
    data = _load()
    rows = [row for row in (data["pins"].get(channel) or []) if row.get("mid") != mid]
    data["pins"][channel] = rows
    _save(data)
    return rows


def get_notify(username: str, channel: str) -> str:
    data = _load()
    return str((data["notify"].get(username) or {}).get(channel) or "all")


def set_notify(username: str, channel: str, mode: str) -> str:
    mode = (mode or "all").strip().lower()
    if mode not in {"all", "mentions", "nothing", "mute"}:
        mode = "all"
    data = _load()
    bucket = data["notify"].setdefault(username, {})
    bucket[channel] = mode
    _save(data)
    return mode


def get_order(community_id: str) -> list[dict]:
    data = _load()
    return list(data["order"].get(community_id) or [])


def set_order(community_id: str, order: list[dict]) -> list[dict]:
    clean = []
    for item in order or []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("key") or "").strip()
        if not name:
            continue
        clean.append({
            "name": name.split(":")[-1],
            "category_id": str(item.get("category_id") or ""),
        })
    data = _load()
    data["order"][community_id] = clean
    _save(data)
    return clean
