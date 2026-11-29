"""Uygulama içi destek talebi ve geri bildirim deposu."""

from __future__ import annotations

import secrets
from datetime import datetime, timezone
from pathlib import Path

from tools.json_store import read_json, save_json_safe

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "data" / "destek_talepleri.json"
KINDS = ("bug", "idea", "support")
STATUSES = ("open", "progress", "done", "closed")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _load() -> dict:
    data = read_json(STORE) or {}
    if not isinstance(data, dict):
        data = {}
    data.setdefault("tickets", [])
    return data


def _save(data: dict) -> None:
    save_json_safe(STORE, data)


def list_tickets(username: str) -> list[dict]:
    data = _load()
    rows = [
        row for row in data["tickets"]
        if isinstance(row, dict) and row.get("author") == username
    ]
    rows.sort(key=lambda row: row.get("created_at") or "", reverse=True)
    return rows


def create_ticket(username: str, *, kind: str, title: str, body: str, screenshot: str = "") -> dict:
    kind = (kind or "support").strip().lower()
    if kind not in KINDS:
        kind = "support"
    title = (title or "").strip()[:120] or "Destek talebi"
    body = (body or "").strip()[:4000]
    if not body:
        raise ValueError("Açıklama gerekli.")
    row = {
        "id": "t-" + secrets.token_hex(6),
        "author": username,
        "kind": kind,
        "title": title,
        "body": body,
        "screenshot": (screenshot or "")[:500000],
        "status": "open",
        "created_at": _now(),
        "updated_at": _now(),
    }
    data = _load()
    data["tickets"].insert(0, row)
    _save(data)
    return row
