"""Kalıcı ofis kaydı: kanallar ve ofis sohbeti.

`DATABASE_URL` boşsa SQLite (`DB_PATH`), doluysa PostgreSQL (Supabase) kullanılır.
Testler `DB_PATH` yolunu geçici bir dosyaya çevirir.
"""

from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from config import ROOT
from tools.json_store import database_url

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
    kind TEXT NOT NULL,
    is_locked INTEGER NOT NULL DEFAULT 0,
    allowed_roles TEXT NOT NULL DEFAULT '[]',
    max_users INTEGER NOT NULL DEFAULT 0,
    bitrate INTEGER NOT NULL DEFAULT 64,
    is_stage INTEGER NOT NULL DEFAULT 0,
    is_temp_generator INTEGER NOT NULL DEFAULT 0,
    is_temporary INTEGER NOT NULL DEFAULT 0,
    owner_id TEXT NOT NULL DEFAULT '',
    chat_enabled INTEGER NOT NULL DEFAULT 1,
    overrides TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    mentions TEXT NOT NULL DEFAULT '[]',
    user_mentions TEXT NOT NULL DEFAULT '{}',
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


def _pg():
    """Postgres havuzu; dosya arka ucunda None."""
    url = database_url()
    if not url:
        return None
    from storage.postgres import get_pool

    return get_pool(url)


def init_db() -> int:
    if _pg() is not None:
        # Şema storage/schema.sql ile kurulur; kullanıcılar zaten app_users tablosundadır.
        return 0
    with connect() as conn:
        conn.executescript(_SCHEMA)
        columns = {row[1] for row in conn.execute("PRAGMA table_info(messages)").fetchall()}
        if "attachments" not in columns:
            conn.execute("ALTER TABLE messages ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]'")
        if "mid" not in columns:
            conn.execute("ALTER TABLE messages ADD COLUMN mid TEXT NOT NULL DEFAULT ''")
        if "author_user" not in columns:
            conn.execute("ALTER TABLE messages ADD COLUMN author_user TEXT NOT NULL DEFAULT ''")
        if "user_mentions" not in columns:
            conn.execute("ALTER TABLE messages ADD COLUMN user_mentions TEXT NOT NULL DEFAULT '{}'")
        for column in ("reactions", "reply_to"):
            if column not in columns:
                conn.execute(f"ALTER TABLE messages ADD COLUMN {column} TEXT NOT NULL DEFAULT '{{}}'")
        if "edited_at" not in columns:
            conn.execute("ALTER TABLE messages ADD COLUMN edited_at TEXT NOT NULL DEFAULT ''")
        channel_cols = {row[1] for row in conn.execute("PRAGMA table_info(channels)").fetchall()}
        if "is_locked" not in channel_cols:
            conn.execute("ALTER TABLE channels ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0")
        if "allowed_roles" not in channel_cols:
            conn.execute("ALTER TABLE channels ADD COLUMN allowed_roles TEXT NOT NULL DEFAULT '[]'")
        if "max_users" not in channel_cols:
            conn.execute("ALTER TABLE channels ADD COLUMN max_users INTEGER NOT NULL DEFAULT 0")
        extras = {
            "bitrate": "INTEGER NOT NULL DEFAULT 64",
            "is_stage": "INTEGER NOT NULL DEFAULT 0",
            "is_temp_generator": "INTEGER NOT NULL DEFAULT 0",
            "is_temporary": "INTEGER NOT NULL DEFAULT 0",
            "owner_id": "TEXT NOT NULL DEFAULT ''",
            "chat_enabled": "INTEGER NOT NULL DEFAULT 1",
            "overrides": "TEXT NOT NULL DEFAULT '{}'",
        }
        for column, spec in extras.items():
            if column not in channel_cols:
                conn.execute(f"ALTER TABLE channels ADD COLUMN {column} {spec}")
        # Varsayılan kanallar yalnız ilk kurulumda eklenir; silinen kanal geri gelmez.
        if conn.execute("SELECT 1 FROM channels LIMIT 1").fetchone() is None:
            conn.executemany(
                "INSERT INTO channels (name, label, kind) VALUES (?, ?, ?)",
                (
                    ("genel", "genel", "text"),
                    ("projeler", "projeler", "text"),
                    ("room", "Genel", "voice"),
                ),
            )
    return migrate_users()


def migrate_users() -> int:
    """`kullanicilar.json` kayıtlarını users tablosuna taşır. Parola özeti olduğu gibi kalır."""
    if _pg() is not None:
        return 0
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
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "SELECT username, coalesce(name, '') AS name, coalesce(title, '') AS title, "
                "coalesce(password_hash, '') AS password_hash, coalesce(role, 'employee') AS role, "
                "CASE WHEN disabled THEN 1 ELSE 0 END AS disabled, "
                "coalesce(to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"+00:00\"'), '') AS created_at "
                "FROM app_users ORDER BY username"
            ).fetchall()
        return [dict(row) for row in rows]
    init_db()
    with connect() as conn:
        rows = conn.execute(
            "SELECT username, name, title, password_hash, role, disabled, created_at FROM users ORDER BY username"
        ).fetchall()
    return [dict(row) for row in rows]


# Kanal kataloğu her mesaj, ses ve kanal isteğinde okunur; nadiren değişir.
_catalog: dict[str, Any] = {"key": None, "rows": None}


def reset_channel_cache() -> None:
    _catalog.update(key=None, rows=None)


def _row_get(row: Any, key: str, default: Any = None) -> Any:
    try:
        if hasattr(row, "keys") and key in row.keys():
            return row[key]
        if isinstance(row, dict):
            return row.get(key, default)
    except Exception:
        return default
    return default


def _overrides_map(raw: Any) -> dict[str, Any]:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw or "{}")
        except json.JSONDecodeError:
            raw = {}
    return raw if isinstance(raw, dict) else {}


def _channel_access(row: Any) -> dict[str, Any]:
    """is_locked / allowed_roles / max_users + sesli oda meta alanları."""
    raw_roles = _row_get(row, "allowed_roles", [])
    if isinstance(raw_roles, str):
        try:
            raw_roles = json.loads(raw_roles or "[]")
        except json.JSONDecodeError:
            raw_roles = []
    if not isinstance(raw_roles, list):
        raw_roles = []
    roles = [str(item) for item in raw_roles if str(item or "").strip()]
    try:
        locked = bool(_row_get(row, "is_locked", False))
    except (TypeError, ValueError):
        locked = False
    try:
        limit = int(_row_get(row, "max_users", 0) or 0)
    except (TypeError, ValueError):
        limit = 0
    try:
        bitrate = int(_row_get(row, "bitrate", 64) or 64)
    except (TypeError, ValueError):
        bitrate = 64
    if bitrate not in (64, 128, 256, 384):
        bitrate = 64
    return {
        "is_locked": locked,
        "allowed_roles": roles,
        "max_users": max(0, min(99, limit)),
        "user_limit": max(0, min(99, limit)),
        "is_private": locked,
        "bitrate": bitrate,
        "is_stage": bool(_row_get(row, "is_stage", False)),
        "is_temp_generator": bool(_row_get(row, "is_temp_generator", False)),
        "is_temporary": bool(_row_get(row, "is_temporary", False)),
        "owner_id": str(_row_get(row, "owner_id", "") or ""),
        "chat_enabled": bool(_row_get(row, "chat_enabled", True)),
        "overrides": _overrides_map(_row_get(row, "overrides", {})),
    }


def _channel_dict(row: Any) -> dict[str, Any]:
    base = {"name": row["name"], "label": row["label"], "kind": row["kind"]}
    base.update(_channel_access(row))
    return base

VOICE_META_KEYS = (
    "bitrate", "is_stage", "is_temp_generator", "is_temporary", "owner_id", "chat_enabled",
)
CHANNEL_SELECT = (
    "name, label, kind, is_locked, allowed_roles, max_users, "
    "bitrate, is_stage, is_temp_generator, is_temporary, owner_id, chat_enabled, overrides"
)


def list_channels() -> list[dict[str, Any]]:
    key = (database_url(), str(DB_PATH))
    if _catalog["key"] == key and _catalog["rows"] is not None:
        return [dict(row) for row in _catalog["rows"]]
    rows = _read_channels()
    _catalog.update(key=key, rows=[dict(row) for row in rows])
    return rows


def _read_channels() -> list[dict[str, Any]]:
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                f"SELECT {CHANNEL_SELECT} FROM office_channels ORDER BY name"
            ).fetchall()
        return [_channel_dict(row) for row in rows]
    init_db()
    with connect() as conn:
        rows = conn.execute(
            f"SELECT {CHANNEL_SELECT} FROM channels ORDER BY name"
        ).fetchall()
    return [_channel_dict(row) for row in rows]


def create_channel(name: str, kind: str, **meta: Any) -> dict[str, Any]:
    try:
        return _create_channel(name, kind, **meta)
    finally:
        reset_channel_cache()


def _create_channel(name: str, kind: str, **meta: Any) -> dict[str, Any]:
    label = " ".join(str(name or "").split())[:40]
    slug = slugify(label)
    folded = " ".join(str(kind or "").split()).casefold()
    if folded in {"text", "metin", "metin kanalı"}:
        stored = "text"
    elif folded in {"voice", "sesli", "sesli kanal", "locked-voice", "stage", "generator", "temp-generator"}:
        stored = "voice"
    else:
        raise ValueError("Kanal türü metin veya sesli olmalı.")
    if len(slug) < 2:
        raise ValueError("Kanal adı en az 2 karakter olmalı.")
    locked = bool(meta.get("is_locked") or meta.get("is_private") or folded == "locked-voice")
    try:
        limit = max(0, min(99, int(meta.get("max_users") if meta.get("max_users") is not None else meta.get("user_limit") or 0)))
    except (TypeError, ValueError):
        limit = 0
    try:
        bitrate = int(meta.get("bitrate") or 64)
    except (TypeError, ValueError):
        bitrate = 64
    if bitrate not in (64, 128, 256, 384):
        bitrate = 64
    is_stage = bool(meta.get("is_stage") or folded == "stage")
    is_gen = bool(meta.get("is_temp_generator") or folded in {"generator", "temp-generator"})
    is_temp = bool(meta.get("is_temporary"))
    owner = str(meta.get("owner_id") or "")[:64]
    chat_on = True if meta.get("chat_enabled") is None else bool(meta.get("chat_enabled"))
    blank = {
        "name": slug, "label": label, "kind": stored,
        "is_locked": locked, "allowed_roles": list(meta.get("allowed_roles") or []),
        "max_users": limit, "user_limit": limit, "is_private": locked,
        "bitrate": bitrate, "is_stage": is_stage, "is_temp_generator": is_gen,
        "is_temporary": is_temp, "owner_id": owner, "chat_enabled": chat_on,
    }
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            created = conn.execute(
                "INSERT INTO office_channels (name, label, kind, is_locked, allowed_roles, max_users, "
                "bitrate, is_stage, is_temp_generator, is_temporary, owner_id, chat_enabled) "
                "VALUES (%s,%s,%s,%s,%s::jsonb,%s,%s,%s,%s,%s,%s,%s) "
                "ON CONFLICT (name) DO NOTHING RETURNING name",
                (
                    slug, label, stored, locked,
                    json.dumps(blank["allowed_roles"], ensure_ascii=False),
                    limit, bitrate, is_stage, is_gen, is_temp, owner, chat_on,
                ),
            ).fetchone()
        if created is None:
            raise FileExistsError(slug)
        return blank
    init_db()
    with connect() as conn:
        existing = conn.execute("SELECT name FROM channels WHERE name = ?", (slug,)).fetchone()
        if existing:
            raise FileExistsError(slug)
        conn.execute(
            "INSERT INTO channels (name, label, kind, is_locked, allowed_roles, max_users, "
            "bitrate, is_stage, is_temp_generator, is_temporary, owner_id, chat_enabled) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                slug, label, stored, 1 if locked else 0,
                json.dumps(blank["allowed_roles"], ensure_ascii=False),
                limit, bitrate, 1 if is_stage else 0, 1 if is_gen else 0,
                1 if is_temp else 0, owner, 1 if chat_on else 0,
            ),
        )
    return blank


def rename_channel(name: str, label: str) -> dict[str, Any]:
    """Kanalın görünen adını değiştirir; kimliği (name) ve mesajları aynı kalır."""
    try:
        pool = _pg()
        if pool is not None:
            with pool.connection() as conn:
                row = conn.execute(
                    f"UPDATE office_channels SET label = %s WHERE name = %s RETURNING {CHANNEL_SELECT}",
                    (label, name),
                ).fetchone()
            if row is None:
                raise LookupError(name)
            return _channel_dict(row)
        init_db()
        with connect() as conn:
            conn.execute("UPDATE channels SET label = ? WHERE name = ?", (label, name))
            row = conn.execute(
                f"SELECT {CHANNEL_SELECT} FROM channels WHERE name = ?",
                (name,),
            ).fetchone()
        if row is None:
            raise LookupError(name)
        return _channel_dict(row)
    finally:
        reset_channel_cache()


def update_channel_access(
    name: str,
    *,
    is_locked: bool | None = None,
    allowed_roles: list[str] | None = None,
    max_users: int | None = None,
    bitrate: int | None = None,
    is_stage: bool | None = None,
    is_temp_generator: bool | None = None,
    chat_enabled: bool | None = None,
    owner_id: str | None = None,
    overrides: dict | None = None,
) -> dict[str, Any]:
    """Sesli/metin kanalının kilit, rol, limit ve ses ayarlarını günceller."""
    try:
        roles_json = None if allowed_roles is None else json.dumps(list(allowed_roles), ensure_ascii=False)
        limit = None if max_users is None else max(0, min(99, int(max_users)))
        rate = None
        if bitrate is not None:
            rate = int(bitrate)
            if rate not in (64, 128, 256, 384):
                rate = 64
        pool = _pg()
        if pool is not None:
            with pool.connection() as conn:
                current = conn.execute(
                    f"SELECT {CHANNEL_SELECT} FROM office_channels WHERE name = %s",
                    (name,),
                ).fetchone()
                if current is None:
                    raise LookupError(name)
                locked = bool(current["is_locked"]) if is_locked is None else bool(is_locked)
                roles = current["allowed_roles"] if roles_json is None else json.loads(roles_json)
                users = int(current["max_users"] or 0) if limit is None else limit
                br = int(current["bitrate"] or 64) if rate is None else rate
                stage = bool(current["is_stage"]) if is_stage is None else bool(is_stage)
                gen = bool(current["is_temp_generator"]) if is_temp_generator is None else bool(is_temp_generator)
                chat = bool(current["chat_enabled"]) if chat_enabled is None else bool(chat_enabled)
                owner = str(current["owner_id"] or "") if owner_id is None else str(owner_id or "")[:64]
                over = _overrides_map(current["overrides"]) if overrides is None else overrides
                row = conn.execute(
                    "UPDATE office_channels SET is_locked = %s, allowed_roles = %s::jsonb, max_users = %s, "
                    "bitrate = %s, is_stage = %s, is_temp_generator = %s, chat_enabled = %s, owner_id = %s, "
                    "overrides = %s::jsonb "
                    f"WHERE name = %s RETURNING {CHANNEL_SELECT}",
                    (locked, json.dumps(roles, ensure_ascii=False), users, br, stage, gen, chat, owner, json.dumps(over, ensure_ascii=False), name),
                ).fetchone()
            return _channel_dict(row)
        init_db()
        with connect() as conn:
            current = conn.execute(
                f"SELECT {CHANNEL_SELECT} FROM channels WHERE name = ?",
                (name,),
            ).fetchone()
            if current is None:
                raise LookupError(name)
            locked = bool(current["is_locked"]) if is_locked is None else bool(is_locked)
            roles = current["allowed_roles"] if roles_json is None else roles_json
            users = int(current["max_users"] or 0) if limit is None else limit
            br = int(current["bitrate"] or 64) if rate is None else rate
            stage = bool(current["is_stage"]) if is_stage is None else bool(is_stage)
            gen = bool(current["is_temp_generator"]) if is_temp_generator is None else bool(is_temp_generator)
            chat = bool(current["chat_enabled"]) if chat_enabled is None else bool(chat_enabled)
            owner = str(current["owner_id"] or "") if owner_id is None else str(owner_id or "")[:64]
            over = _overrides_map(current["overrides"]) if overrides is None else overrides
            conn.execute(
                "UPDATE channels SET is_locked = ?, allowed_roles = ?, max_users = ?, bitrate = ?, "
                "is_stage = ?, is_temp_generator = ?, chat_enabled = ?, owner_id = ?, overrides = ? WHERE name = ?",
                (
                    1 if locked else 0,
                    roles if isinstance(roles, str) else json.dumps(roles, ensure_ascii=False),
                    users, br, 1 if stage else 0, 1 if gen else 0, 1 if chat else 0, owner,
                    json.dumps(over, ensure_ascii=False), name,
                ),
            )
            row = conn.execute(
                f"SELECT {CHANNEL_SELECT} FROM channels WHERE name = ?",
                (name,),
            ).fetchone()
        return _channel_dict(row)
    finally:
        reset_channel_cache()


def delete_channel(name: str) -> None:
    """Kanalı ve geçmiş mesajlarını kalıcı olarak siler."""
    try:
        pool = _pg()
        if pool is not None:
            with pool.connection() as conn:
                conn.execute("DELETE FROM office_messages WHERE channel = %s", (name,))
                conn.execute("DELETE FROM office_channels WHERE name = %s", (name,))
            return
        init_db()
        with connect() as conn:
            conn.execute("DELETE FROM messages WHERE channel = ?", (name,))
            conn.execute("DELETE FROM channels WHERE name = ?", (name,))
    finally:
        reset_channel_cache()


def delete_channel_messages(channel: str) -> None:
    """Topluluk kanalının (c-…:ad) mesaj geçmişini siler."""
    if not channel:
        return
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute("DELETE FROM office_messages WHERE channel = %s", (channel,))
        return
    init_db()
    with connect() as conn:
        conn.execute("DELETE FROM messages WHERE channel = ?", (channel,))


def save_message(item: dict[str, Any]) -> None:
    channel = str(item.get("channel") or "")
    text = str(item.get("text") or "")
    attachments = [entry for entry in (item.get("attachments") or []) if isinstance(entry, dict)]
    if not channel or (not text and not attachments):
        return
    pool = _pg()
    if pool is not None:
        from psycopg.types.json import Jsonb

        with pool.connection() as conn:
            conn.execute(
                "INSERT INTO office_messages (channel, author, name, text, mentions, agent, at, attachments, mid, author_user, user_mentions, reply_to) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                (
                    channel,
                    str(item.get("id") or ""),
                    str(item.get("name") or ""),
                    text,
                    Jsonb(list(item.get("mentions") or [])),
                    bool(item.get("agent")),
                    str(item.get("at") or ""),
                    Jsonb(attachments),
                    str(item.get("mid") or ""),
                    str(item.get("user") or ""),
                    Jsonb(dict(item.get("user_mentions") or {})),
                    Jsonb(dict(item.get("reply_to") or {})),
                ),
            )
            conn.execute(
                "DELETE FROM office_messages WHERE channel = %s AND id NOT IN "
                "(SELECT id FROM office_messages WHERE channel = %s ORDER BY id DESC LIMIT %s)",
                (channel, channel, MESSAGE_LIMIT),
            )
        return
    init_db()
    with connect() as conn:
        conn.execute(
            "INSERT INTO messages (channel, author, name, text, mentions, agent, at, attachments, mid, author_user, user_mentions, reply_to) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                channel,
                str(item.get("id") or ""),
                str(item.get("name") or ""),
                text,
                json.dumps(item.get("mentions") or [], ensure_ascii=False),
                1 if item.get("agent") else 0,
                str(item.get("at") or ""),
                json.dumps(attachments, ensure_ascii=False),
                str(item.get("mid") or ""),
                str(item.get("user") or ""),
                json.dumps(item.get("user_mentions") or {}, ensure_ascii=False),
                json.dumps(item.get("reply_to") or {}, ensure_ascii=False),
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


def rename_author(old: str, new: str) -> None:
    """Kullanıcı adı değişince ofis mesajlarının sahibi (silme yetkisi) yeni ada geçer."""
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute("UPDATE office_messages SET author_user = %s WHERE lower(author_user) = lower(%s)", (new, old))
        return
    init_db()
    with connect() as conn:
        conn.execute("UPDATE messages SET author_user = ? WHERE lower(author_user) = lower(?)", (new, old))


def update_message(channel: str, mid: str, changes: dict[str, Any]) -> None:
    """Düzenleme (text, edited_at) veya tepki (reactions) değişikliğini kalıcı yazar."""
    allowed = {key: value for key, value in changes.items() if key in {"text", "edited_at", "reactions"}}
    if not channel or not mid or not allowed:
        return
    pool = _pg()
    if pool is not None:
        from psycopg.types.json import Jsonb

        sets = ", ".join(f"{key} = %s" for key in allowed)
        values = [Jsonb(value) if key == "reactions" else value for key, value in allowed.items()]
        with pool.connection() as conn:
            conn.execute(f"UPDATE office_messages SET {sets} WHERE channel = %s AND mid = %s", (*values, channel, mid))
        return
    init_db()
    sets = ", ".join(f"{key} = ?" for key in allowed)
    values = [json.dumps(value, ensure_ascii=False) if key == "reactions" else value for key, value in allowed.items()]
    with connect() as conn:
        conn.execute(f"UPDATE messages SET {sets} WHERE channel = ? AND mid = ?", (*values, channel, mid))


def _extras(message: dict[str, Any], reactions: Any, reply_to: Any, edited_at: Any) -> None:
    for key, value in (("reactions", reactions), ("reply_to", reply_to)):
        if isinstance(value, str):
            try:
                value = json.loads(value or "{}")
            except json.JSONDecodeError:
                value = {}
        if isinstance(value, dict) and value:
            message[key] = value
    if edited_at:
        message["edited_at"] = str(edited_at)


def delete_message(channel: str, mid: str) -> None:
    if not channel or not mid:
        return
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute("DELETE FROM office_messages WHERE channel = %s AND mid = %s", (channel, mid))
        return
    init_db()
    with connect() as conn:
        conn.execute("DELETE FROM messages WHERE channel = ? AND mid = ?", (channel, mid))


def delete_user_messages_in_channels(channels: list[str], username: str) -> int:
    """Belirtilen kanallarda author_user eşleşen mesajları siler; silinen satır sayısını döner."""
    keys = [str(item) for item in (channels or []) if item]
    user = str(username or "").strip()
    if not keys or not user:
        return 0
    pool = _pg()
    if pool is not None:
        total = 0
        with pool.connection() as conn:
            for channel in keys:
                cur = conn.execute(
                    "DELETE FROM office_messages WHERE channel = %s AND lower(author_user) = lower(%s)",
                    (channel, user),
                )
                total += int(getattr(cur, "rowcount", 0) or 0)
        return total
    init_db()
    total = 0
    with connect() as conn:
        for channel in keys:
            cur = conn.execute(
                "DELETE FROM messages WHERE channel = ? AND lower(author_user) = lower(?)",
                (channel, user),
            )
            total += int(cur.rowcount or 0)
    return total


def load_messages() -> dict[str, list[dict[str, Any]]]:
    pool = _pg()
    if pool is not None:
        grouped_pg: dict[str, list[dict[str, Any]]] = {}
        with pool.connection() as conn:
            rows = conn.execute(
                "SELECT channel, author, name, text, mentions, agent, at, attachments, mid, author_user, user_mentions, "
                "reactions, reply_to, edited_at FROM office_messages ORDER BY id ASC"
            ).fetchall()
        for row in rows:
            mentions = row["mentions"]
            user_mentions = row.get("user_mentions")
            message = {
                "channel": row["channel"],
                "id": row["author"],
                "name": row["name"],
                "text": row["text"],
                "mentions": mentions if isinstance(mentions, list) else [],
                "user_mentions": user_mentions if isinstance(user_mentions, dict) else {},
                "agent": bool(row["agent"]),
                "at": row["at"],
            }
            if isinstance(row.get("attachments"), list) and row["attachments"]:
                message["attachments"] = row["attachments"]
            if row.get("mid"):
                message["mid"] = row["mid"]
                message["user"] = row.get("author_user") or ""
            _extras(message, row.get("reactions"), row.get("reply_to"), row.get("edited_at"))
            grouped_pg.setdefault(row["channel"], []).append(message)
        return grouped_pg
    init_db()
    grouped: dict[str, list[dict[str, Any]]] = {}
    with connect() as conn:
        rows = conn.execute(
            "SELECT channel, author, name, text, mentions, agent, at, attachments, mid, author_user, user_mentions, "
            "reactions, reply_to, edited_at FROM messages ORDER BY id ASC"
        ).fetchall()
    for row in rows:
        try:
            mentions = json.loads(row["mentions"] or "[]")
        except json.JSONDecodeError:
            mentions = []
        try:
            attachments = json.loads(row["attachments"] or "[]")
        except (json.JSONDecodeError, TypeError):
            attachments = []
        try:
            user_mentions = json.loads(row["user_mentions"] or "{}")
        except (json.JSONDecodeError, TypeError):
            user_mentions = {}
        message = {
            "channel": row["channel"],
            "id": row["author"],
            "name": row["name"],
            "text": row["text"],
            "mentions": mentions if isinstance(mentions, list) else [],
            "user_mentions": user_mentions if isinstance(user_mentions, dict) else {},
            "agent": bool(row["agent"]),
            "at": row["at"],
        }
        if isinstance(attachments, list) and attachments:
            message["attachments"] = attachments
        if row["mid"]:
            message["mid"] = row["mid"]
            message["user"] = row["author_user"] or ""
        _extras(message, row["reactions"], row["reply_to"], row["edited_at"])
        grouped.setdefault(row["channel"], []).append(message)
    return grouped


def channel_state() -> tuple[list[dict[str, str]], dict[str, list[dict[str, Any]]]]:
    return list_channels(), load_messages()
