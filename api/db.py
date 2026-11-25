"""Kalıcı ofis kaydı. Testler `DB_PATH` yolunu geçici bir dosyaya çevirir."""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from config import ROOT

DB_PATH = ROOT / "data" / "bcd_ofis.db"
MESSAGE_LIMIT = 100
_FOLDS = str.maketrans(
    {
        "ı": "i",
        "İ": "i",
        "ş": "s",
        "Ş": "s",
        "ğ": "g",
        "Ğ": "g",
        "ü": "u",
        "Ü": "u",
        "ö": "o",
        "Ö": "o",
        "ç": "c",
        "Ç": "c",
    }
)
_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'employee',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS channels (
    name TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    kind TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    mentions TEXT NOT NULL DEFAULT '[]',
    agent INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
);
"""


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=5)
    conn.row_factory = sqlite3.Row
    return conn


def slugify(value: str) -> str:
    text = " ".join(str(value or "").split()).translate(_FOLDS).casefold()
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text[:32]


def init_db() -> int:
    with connect() as conn:
        conn.executescript(_SCHEMA)
        conn.executemany(
            "INSERT OR IGNORE INTO channels (name, label, kind) VALUES (?, ?, ?)",
            (
                ("genel", "genel", "text"),
                ("projeler", "projeler", "text"),
                ("room", "Genel", "voice"),
            ),
        )
    return migrate_users()


def migrate_users() -> int:
    """`kullanicilar.json` kayıtlarını users tablosuna taşır. Parola özeti olduğu gibi kalır."""
    from api.auth import USERS_PATH

    path = USERS_PATH
    if not path.exists():
        return 0
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return 0
    users = payload.get("users") if isinstance(payload, dict) else None
    if not isinstance(users, list):
        return 0
    imported = 0
    with connect() as conn:
        for user in users:
            if not isinstance(user, dict):
                continue
            username = " ".join(str(user.get("username") or "").split())
            if not username:
                continue
            conn.execute(
                """
                INSERT INTO users (username, name, title, password_hash, role, disabled, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(username) DO UPDATE SET
                    name = excluded.name,
                    title = excluded.title,
                    password_hash = excluded.password_hash,
                    role = excluded.role,
                    disabled = excluded.disabled,
                    created_at = excluded.created_at
                """,
                (
                    username,
                    str(user.get("name") or ""),
                    str(user.get("title") or ""),
                    str(user.get("password_hash") or ""),
                    str(user.get("role") or "employee"),
                    1 if user.get("disabled") else 0,
                    str(user.get("created_at") or ""),
                ),
            )
            imported += 1
        if isinstance(payload, dict) and payload.get("invite_code"):
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('invite_code', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(payload.get("invite_code")),),
            )
    return imported


def list_users() -> list[dict[str, Any]]:
    init_db()
    with connect() as conn:
        rows = conn.execute(
            "SELECT username, name, title, password_hash, role, disabled, created_at FROM users ORDER BY username"
        ).fetchall()
    return [dict(row) for row in rows]


def list_channels() -> list[dict[str, str]]:
    init_db()
    with connect() as conn:
        rows = conn.execute("SELECT name, label, kind FROM channels ORDER BY name").fetchall()
    return [{"name": row["name"], "label": row["label"], "kind": row["kind"]} for row in rows]


def create_channel(name: str, kind: str) -> dict[str, str]:
    label = " ".join(str(name or "").split())[:40]
    slug = slugify(label)
    folded = " ".join(str(kind or "").split()).casefold()
    if folded in {"text", "metin", "metin kanalı"}:
        stored = "text"
    elif folded in {"voice", "sesli", "sesli kanal"}:
        stored = "voice"
    else:
        raise ValueError("Kanal türü metin veya sesli olmalı.")
    if len(slug) < 2:
        raise ValueError("Kanal adı en az 2 karakter olmalı.")
    init_db()
    with connect() as conn:
        existing = conn.execute("SELECT name FROM channels WHERE name = ?", (slug,)).fetchone()
        if existing:
            raise FileExistsError(slug)
        conn.execute(
            "INSERT INTO channels (name, label, kind) VALUES (?, ?, ?)",
            (slug, label, stored),
        )
    return {"name": slug, "label": label, "kind": stored}


def save_message(item: dict[str, Any]) -> None:
    channel = str(item.get("channel") or "")
    text = str(item.get("text") or "")
    if not channel or not text:
        return
    init_db()
    with connect() as conn:
        conn.execute(
            "INSERT INTO messages (channel, author, name, text, mentions, agent, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                channel,
                str(item.get("id") or ""),
                str(item.get("name") or ""),
                text,
                json.dumps(item.get("mentions") or [], ensure_ascii=False),
                1 if item.get("agent") else 0,
                str(item.get("at") or ""),
            ),
        )
        conn.execute(
            """
            DELETE FROM messages
            WHERE channel = ?
              AND id NOT IN (
                SELECT id FROM messages WHERE channel = ? ORDER BY id DESC LIMIT ?
              )
            """,
            (channel, channel, MESSAGE_LIMIT),
        )


def load_messages() -> dict[str, list[dict[str, Any]]]:
    init_db()
    grouped: dict[str, list[dict[str, Any]]] = {}
    with connect() as conn:
        rows = conn.execute(
            "SELECT channel, author, name, text, mentions, agent, at FROM messages ORDER BY id ASC"
        ).fetchall()
    for row in rows:
        try:
            mentions = json.loads(row["mentions"] or "[]")
        except json.JSONDecodeError:
            mentions = []
        grouped.setdefault(row["channel"], []).append(
            {
                "channel": row["channel"],
                "id": row["author"],
                "name": row["name"],
                "text": row["text"],
                "mentions": mentions if isinstance(mentions, list) else [],
                "agent": bool(row["agent"]),
                "at": row["at"],
            }
        )
    return grouped


def channel_state() -> tuple[list[dict[str, str]], dict[str, list[dict[str, Any]]]]:
    return list_channels(), load_messages()
