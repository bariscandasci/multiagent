"""Oturum bazlı konuşma geçmişi. Dosyalar data/oturumlar altında kalır."""

from __future__ import annotations

import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from tools.json_store import database_url, json_lock, list_json, read_json, save_json_safe
from tools.workspace import scoped_dir

ROOT = Path(__file__).resolve().parents[1]
SESSIONS_DIR = ROOT / "data" / "oturumlar"
MAX_MESSAGES = 40
SUMMARY_TTL = 30.0  # saniye; başka süreçte ya da elle yapılan değişiklikleri er geç yakalar
_summary_lock = threading.Lock()
_summary_version = 0
_summary_cache: dict[tuple, tuple[int, float, list[dict]]] = {}


def clean_session_id(value: str | None) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "", (value or "").strip())[:64]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _empty(session_id: str) -> dict:
    return {
        "id": session_id,
        "title": "Yeni sohbet",
        "created_at": "",
        "updated_at": "",
        "pending_plan": None,
        "messages": [],
    }


def _path(session_id: str) -> Path:
    return SESSIONS_DIR / f"{session_id}.json"


def _read(session_id: str) -> dict:
    return _normalize(session_id, read_json(_path(session_id)))


def _normalize(session_id: str, payload: object) -> dict:
    if not isinstance(payload, dict):
        return _empty(session_id)
    payload.setdefault("id", session_id)
    payload.setdefault("title", "Yeni sohbet")
    payload.setdefault("pending_plan", None)
    payload["messages"] = [item for item in payload.get("messages") or [] if isinstance(item, dict)]
    return payload


def load_session(session_id: str | None) -> dict:
    cleaned = clean_session_id(session_id)
    if not cleaned:
        return _empty("")
    return _read(cleaned)


def _summary_key() -> tuple:
    return (str(scoped_dir(SESSIONS_DIR)), database_url() or "")


def _build_summaries() -> list[dict]:
    rows = []
    for name, payload in list_json(SESSIONS_DIR):
        session = _normalize(name, payload)
        rows.append(
            {
                "id": session["id"],
                "title": session.get("title") or "Yeni sohbet",
                "updated_at": session.get("updated_at") or "",
                "message_count": len(session.get("messages") or []),
            }
        )
    rows.sort(key=lambda item: item["updated_at"], reverse=True)
    return rows


def list_sessions() -> list[dict]:
    """Oturum özetleri. Her istekte tüm belgeleri okumamak için yazma anında geçersizleşen önbellek kullanılır."""
    key = _summary_key()
    with _summary_lock:
        version = _summary_version
        hit = _summary_cache.get(key)
    if hit and hit[0] == version and time.monotonic() - hit[1] < SUMMARY_TTL:
        return [dict(row) for row in hit[2]]
    rows = _build_summaries()
    with _summary_lock:
        # Okurken yazma olduysa sonuç bayat olabilir; o durumda önbelleğe alınmaz.
        if version == _summary_version:
            _summary_cache[key] = (version, time.monotonic(), rows)
    return [dict(row) for row in rows]


def _invalidate_summaries() -> None:
    global _summary_version
    with _summary_lock:
        _summary_version += 1
        _summary_cache.clear()


def _write(session: dict) -> dict:
    session_id = clean_session_id(session.get("id"))
    if not session_id:
        return session
    session["id"] = session_id
    session["messages"] = list(session.get("messages") or [])[-MAX_MESSAGES:]
    path = _path(session_id)
    with json_lock(path):
        save_json_safe(path, session)
    _invalidate_summaries()
    return session


def append_message(session_id: str, role: str, text: str, **extra: object) -> dict:
    cleaned = clean_session_id(session_id)
    if not cleaned:
        return _empty("")
    path = _path(cleaned)
    with json_lock(path):
        session = _read(cleaned)
        now = _now()
        if not session.get("created_at"):
            session["created_at"] = now
        body = str(text or "").strip()
        if role == "user" and session.get("title") in {"", "Yeni sohbet"} and body:
            session["title"] = body[:60]
        entry = {"role": role, "text": body[:8000], "created_at": now}
        for key, value in extra.items():
            if value is not None:
                entry[key] = value
        session["messages"].append(entry)
        session["updated_at"] = now
        if "plan" in extra:
            session["pending_plan"] = extra.get("plan")
        return _write(session)


def set_address(session_id: str, address: str) -> None:
    cleaned = clean_session_id(session_id)
    title = " ".join(str(address or "").split())[:40]
    if not cleaned or not title:
        return
    path = _path(cleaned)
    with json_lock(path):
        session = _read(cleaned)
        now = _now()
        if not session.get("created_at"):
            session["created_at"] = now
        session["address"] = title
        session["updated_at"] = now
        _write(session)


def set_pending_plan(session_id: str, plan: dict | None) -> None:
    cleaned = clean_session_id(session_id)
    if not cleaned:
        return
    path = _path(cleaned)
    with json_lock(path):
        session = _read(cleaned)
        if not session.get("created_at"):
            return
        session["pending_plan"] = plan
        session["updated_at"] = _now()
        _write(session)
