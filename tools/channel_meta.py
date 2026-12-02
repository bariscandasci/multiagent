"""Kanal sabitlemeleri, bildirim tercihleri ve sıralama (dosya deposu)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from tools.json_store import read_json, save_json_safe

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "data" / "kanal_meta.json"

BASE_MODES = {"all", "mentions", "nothing", "mute"}
MUTE_ALIASES = {
    "mute": None,
    "mute_forever": None,
    "mute_1h": timedelta(hours=1),
    "mute_8h": timedelta(hours=8),
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return _now().isoformat(timespec="seconds")


def _load() -> dict:
    data = read_json(STORE) or {}
    if not isinstance(data, dict):
        data = {}
    data.setdefault("pins", {})
    data.setdefault("notify", {})
    data.setdefault("order", {})
    data.setdefault("pinned_channels", {})
    return data


def _save(data: dict) -> None:
    save_json_safe(STORE, data)


def _valid_mid(value) -> str:
    mid = str(value or "").strip()
    if not mid or mid.lower() in {"null", "undefined", "none"}:
        return ""
    return mid


def _clean_pin_rows(rows: list) -> list[dict]:
    clean: list[dict] = []
    seen: set[str] = set()
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        mid = _valid_mid(row.get("mid") or row.get("id") or row.get("message_id"))
        if not mid or mid in seen:
            continue
        seen.add(mid)
        next_row = dict(row)
        next_row["mid"] = mid
        clean.append(next_row)
    return clean


def list_pins(channel: str) -> list[dict]:
    data = _load()
    raw = list(data["pins"].get(channel) or [])
    rows = _clean_pin_rows(raw)
    if len(rows) != len(raw):
        data["pins"][channel] = rows
        _save(data)
    rows.sort(key=lambda row: row.get("pinned_at") or "", reverse=True)
    return rows


def pin_message(channel: str, message: dict, username: str) -> list[dict]:
    mid = _valid_mid(message.get("mid") or message.get("id") or message.get("message_id"))
    if not mid:
        raise ValueError("Mesaj kimliği yok.")
    data = _load()
    rows = _clean_pin_rows(list(data["pins"].get(channel) or []))
    rows = [row for row in rows if row.get("mid") != mid]
    rows.insert(0, {
        "mid": mid,
        "text": str(message.get("text") or "")[:500],
        "name": str(message.get("name") or message.get("author") or "")[:80],
        "at": str(message.get("at") or message.get("created_at") or ""),
        "pinned_by": username,
        "pinned_at": _now_iso(),
    })
    data["pins"][channel] = rows[:50]
    _save(data)
    return data["pins"][channel]


def unpin_message(channel: str, mid: str) -> list[dict]:
    want = _valid_mid(mid)
    data = _load()
    rows = [
        row for row in _clean_pin_rows(list(data["pins"].get(channel) or []))
        if row.get("mid") != want
    ]
    data["pins"][channel] = rows
    _save(data)
    return rows


def _parse_entry(raw) -> tuple[str, str]:
    """Ham depodan (mode, until) çıkar. Eski string değerlerle uyumlu."""
    if isinstance(raw, dict):
        mode = str(raw.get("mode") or "all").strip().lower()
        until = str(raw.get("until") or "").strip()
        return mode, until
    mode = str(raw or "all").strip().lower()
    if "|" in mode:
        base, until = mode.split("|", 1)
        return base.strip() or "all", until.strip()
    return mode or "all", ""


def _effective(mode: str, until: str) -> dict:
    muted = mode == "mute"
    if muted and until:
        try:
            end = datetime.fromisoformat(until.replace("Z", "+00:00"))
            if end.tzinfo is None:
                end = end.replace(tzinfo=timezone.utc)
            if end <= _now():
                muted = False
                mode = "all"
                until = ""
        except ValueError:
            until = ""
    return {
        "mode": "mute" if muted else (mode if mode in BASE_MODES else "all"),
        "muted": muted,
        "mute_until": until if muted else "",
    }


def get_notify(username: str, channel: str) -> dict:
    data = _load()
    raw = (data["notify"].get(username) or {}).get(channel)
    mode, until = _parse_entry(raw)
    info = _effective(mode, until)
    # Süresi dolmuş mute'u temizle
    if mode == "mute" and not info["muted"] and raw is not None:
        bucket = data["notify"].setdefault(username, {})
        bucket[channel] = "all"
        _save(data)
    return info


def set_notify(username: str, channel: str, mode: str) -> dict:
    raw = (mode or "all").strip().lower()
    until = ""
    if raw in MUTE_ALIASES:
        delta = MUTE_ALIASES[raw]
        stored_mode = "mute"
        until = "" if delta is None else (_now() + delta).isoformat(timespec="seconds")
    elif raw in BASE_MODES:
        stored_mode = raw
    else:
        stored_mode = "all"

    data = _load()
    bucket = data["notify"].setdefault(username, {})
    if stored_mode == "mute" and until:
        bucket[channel] = {"mode": "mute", "until": until}
    else:
        bucket[channel] = stored_mode
    _save(data)
    return _effective(stored_mode, until)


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
        # Kategori işaretçileri (__cat__:…) olduğu gibi kalsın.
        clean_name = name if name.startswith("__cat__:") else name.split(":")[-1]
        clean.append({
            "name": clean_name,
            "category_id": str(item.get("category_id") or ""),
        })
    data = _load()
    data["order"][community_id] = clean
    _save(data)
    return clean


def _clean_channel_rows(order: list) -> list[dict]:
    clean: list[dict] = []
    seen: set[str] = set()
    for item in order or []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or item.get("key") or "").strip()
        if not name or name.startswith("__cat__:") or name in seen:
            continue
        seen.add(name)
        clean.append({
            "name": name.split(":")[-1],
            "category_id": str(item.get("category_id") or ""),
        })
    return clean


def get_pinned_channels(community_id: str) -> list[dict]:
    data = _load()
    return _clean_channel_rows(data["pinned_channels"].get(community_id) or [])


def set_pinned_channels(community_id: str, order: list[dict]) -> list[dict]:
    clean = _clean_channel_rows(order)
    data = _load()
    data["pinned_channels"][community_id] = clean
    _save(data)
    return clean
