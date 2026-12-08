"""PostgreSQL (Supabase) arka ucu.

Uygulama kodu veriyi hâlâ "belge" olarak okur ve yazar: `load(path)` bir sözlük,
`save(path, payload)` aynı sözlüğü alır. Bu modül belgeyi gerçek tablolara açar.
Tanınan alanlar sütunlara, kalan alanlar satırın `extra` JSONB alanına yazılır.
"""

from __future__ import annotations

import atexit
import threading
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterable

SCHEMA_PATH = Path(__file__).with_name("schema.sql")

_pool = None
_pool_url = ""
_pool_lock = threading.Lock()


def _jsonb(value: Any):
    from psycopg.types.json import Jsonb

    return Jsonb(value)


def get_pool(url: str):
    global _pool, _pool_url
    with _pool_lock:
        if _pool is None or _pool_url != url:
            from psycopg.rows import dict_row
            from psycopg_pool import ConnectionPool

            if _pool is not None:
                _pool.close()
            # prepare_threshold=None: Supabase işlem havuzu (6543) hazırlanmış ifadeyi taşımaz.
            _pool = ConnectionPool(
                url,
                min_size=1,
                max_size=5,
                # Veritabanına ulaşılamazsa istek dakikalarca asılı kalmasın.
                timeout=10,
                kwargs={
                    "row_factory": dict_row,
                    "prepare_threshold": None,
                    "options": "-c timezone=UTC",
                    "connect_timeout": 5,
                },
                open=True,
            )
            _pool_url = url
            atexit.register(close_pool)
        return _pool


_saver = None
_saver_pool = None
_saver_url = ""


def get_checkpointer(url: str):
    """LangGraph konuşma durumunu Postgres'te tutan checkpointer. Süreçte bir kez kurulur."""
    global _saver, _saver_pool, _saver_url
    with _pool_lock:
        if _saver is None or _saver_url != url:
            from langgraph.checkpoint.postgres import PostgresSaver
            from psycopg.rows import dict_row
            from psycopg_pool import ConnectionPool

            if _saver_pool is not None:
                _saver_pool.close()
            # PostgresSaver autocommit ister; ayrı ve küçük bir havuz kullanılır.
            _saver_pool = ConnectionPool(
                url,
                min_size=1,
                max_size=3,
                timeout=10,
                kwargs={
                    "autocommit": True,
                    "row_factory": dict_row,
                    "prepare_threshold": None,
                    "options": "-c timezone=UTC",
                    "connect_timeout": 5,
                },
                open=True,
            )
            saver = PostgresSaver(_saver_pool)
            # Tablolar schema.sql ile kurulur; yeni paket sürümü göç eklerse burada uygulanır.
            saver.setup()
            _saver = saver
            _saver_url = url
            atexit.register(close_pool)
        return _saver


def close_pool() -> None:
    global _pool, _pool_url, _saver, _saver_pool, _saver_url
    with _pool_lock:
        if _pool is not None:
            _pool.close()
        if _saver_pool is not None:
            _saver_pool.close()
        _pool = None
        _pool_url = ""
        _saver = None
        _saver_pool = None
        _saver_url = ""


def apply_schema(url: str) -> None:
    sql = SCHEMA_PATH.read_text(encoding="utf-8")
    with get_pool(url).connection() as conn:
        conn.execute(sql)


# --- değer dönüşümü -------------------------------------------------------


def _parse_ts(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip())
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed


def _encode(kind: str, value: Any) -> tuple[bool, Any]:
    """Sütuna yazılabiliyorsa (True, değer). Yazılamıyorsa alan extra içinde kalır."""
    if value is None:
        return False, None
    if kind == "text":
        return (True, value) if isinstance(value, str) else (False, None)
    if kind in {"num", "float"}:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return False, None
        return True, value
    if kind == "bool":
        return (True, value) if isinstance(value, bool) else (False, None)
    if kind == "ts":
        parsed = _parse_ts(value)
        return (True, parsed) if parsed is not None else (False, None)
    if kind == "json":
        return True, _jsonb(value)
    raise ValueError(kind)


def _decode(kind: str, value: Any) -> Any:
    if kind == "num" and isinstance(value, Decimal):
        return float(value)
    if kind == "ts" and isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat(timespec="seconds")
    return value


def _split(columns: tuple[tuple[str, str], ...], item: dict) -> tuple[list[Any], dict]:
    values: list[Any] = []
    extra: dict = {}
    names = {name for name, _ in columns}
    for name, kind in columns:
        ok, encoded = _encode(kind, item.get(name)) if name in item else (False, None)
        values.append(encoded if ok else None)
        if name in item and not ok:
            extra[name] = item[name]
    for key, value in item.items():
        if key not in names:
            extra[key] = value
    return values, extra


def _join(columns: tuple[tuple[str, str], ...], row: dict) -> dict:
    item = dict(row.get("extra") or {})
    for name, kind in columns:
        value = row.get(name)
        if value is not None:
            item[name] = _decode(kind, value)
    return item


# --- tekil belgeler (satır listesi + üst alanlar) --------------------------


@dataclass(frozen=True)
class TableDoc:
    """Bir belge = üst alanlar (app_settings) + bir veya birkaç satır listesi (tablo)."""

    name: str
    table: str
    columns: tuple[tuple[str, str], ...]
    buckets: tuple[str, ...]
    bucketed: bool = False

    def load(self, conn) -> dict:
        meta = conn.execute("select value from app_settings where key = %s", (f"doc:{self.name}",)).fetchone()
        payload: dict = dict(meta["value"]) if meta and isinstance(meta["value"], dict) else {}
        cols = ", ".join(name for name, _ in self.columns)
        bucket_col = ", bucket" if self.bucketed else ""
        rows = conn.execute(
            f"select {cols}{bucket_col}, extra from {self.table} order by position"
        ).fetchall()
        lists: dict[str, list] = {bucket: [] for bucket in self.buckets}
        for row in rows:
            bucket = row["bucket"] if self.bucketed else self.buckets[0]
            lists.setdefault(bucket, []).append(_join(self.columns, row))
        for bucket, items in lists.items():
            if items or bucket in payload.get("__lists__", ()):
                payload[bucket] = items
        present = payload.pop("__lists__", None)
        if present is None and not rows and not meta:
            return {}
        return payload

    def save(self, conn, payload: dict) -> None:
        meta = {key: value for key, value in payload.items() if key not in self.buckets}
        meta["__lists__"] = [bucket for bucket in self.buckets if isinstance(payload.get(bucket), list)]
        conn.execute(
            """
            insert into app_settings (key, value, updated_at) values (%s, %s, now())
            on conflict (key) do update set value = excluded.value, updated_at = now()
            """,
            (f"doc:{self.name}", _jsonb(meta)),
        )
        conn.execute(f"delete from {self.table}")
        names = [name for name, _ in self.columns]
        bucket_cols = ["bucket"] if self.bucketed else []
        sql = (
            f"insert into {self.table} ({', '.join(bucket_cols + names)}, position, extra) "
            f"values ({', '.join(['%s'] * (len(bucket_cols) + len(names) + 2))})"
        )
        rows = []
        position = 0
        for bucket in self.buckets:
            items = payload.get(bucket)
            if not isinstance(items, list):
                continue
            for item in items:
                if not isinstance(item, dict):
                    continue
                values, extra = _split(self.columns, item)
                rows.append(([bucket] if self.bucketed else []) + values + [position, _jsonb(extra)])
                position += 1
        if rows:
            with conn.cursor() as cur:
                cur.executemany(sql, rows)


USERS = TableDoc(
    "users",
    "app_users",
    (
        ("username", "text"),
        ("name", "text"),
        ("title", "text"),
        ("password_hash", "text"),
        ("role", "text"),
        ("disabled", "bool"),
        ("created_at", "ts"),
    ),
    ("users",),
)
LEDGER = TableDoc(
    "ledger",
    "expenses",
    (
        ("id", "text"),
        ("name", "text"),
        ("category", "text"),
        ("amount", "num"),
        ("project", "text"),
        ("source", "text"),
    ),
    ("fixed_monthly", "project_costs", "income"),
    bucketed=True,
)
CRM = TableDoc(
    "crm",
    "crm_opportunities",
    (
        ("id", "text"),
        ("musteri_adi", "text"),
        ("proje_basligi", "text"),
        ("teklif_tutari", "num"),
        ("para_birimi", "text"),
        ("durum", "text"),
        ("olusturma_tarihi", "ts"),
        ("notlar", "text"),
    ),
    ("opportunities",),
)
AGENTS = TableDoc(
    "agents",
    "agent_settings",
    (("id", "text"), ("directive", "text"), ("temperature", "float")),
    ("agents",),
)
MEMORY = TableDoc(
    "memory",
    "memory_notes",
    (("id", "text"), ("text", "text"), ("created_at", "ts")),
    ("notes",),
)
KNOWLEDGE = TableDoc(
    "knowledge",
    "knowledge_documents",
    (
        ("id", "text"),
        ("title", "text"),
        ("filename", "text"),
        ("department", "text"),
        ("summary", "text"),
        ("chunks", "json"),
        ("created_at", "ts"),
    ),
    ("documents",),
)

_SINGLETONS = {
    "kullanicilar.json": USERS,
    "giderler.json": LEDGER,
    "crm.json": CRM,
    "ajan_ayarlari.json": AGENTS,
    "hafiza.json": MEMORY,
}

# --- oturumlar ve projeler (dizindeki çok sayıda belge) -------------------

SESSION_COLUMNS = (("title", "text"), ("created_at", "ts"), ("updated_at", "ts"), ("pending_plan", "json"))
MESSAGE_COLUMNS = (("role", "text"), ("text", "text"), ("created_at", "ts"))


def _load_sessions(conn, ids: Iterable[str] | None = None) -> list[tuple[str, dict]]:
    if ids is None:
        heads = conn.execute(
            "select id, title, created_at, updated_at, pending_plan, extra from chat_sessions order by stored_at, id"
        ).fetchall()
    else:
        heads = conn.execute(
            "select id, title, created_at, updated_at, pending_plan, extra from chat_sessions where id = any(%s)",
            (list(ids),),
        ).fetchall()
    if not heads:
        return []
    wanted = [row["id"] for row in heads]
    messages: dict[str, list] = {key: [] for key in wanted}
    for row in conn.execute(
        "select session_id, role, text, created_at, extra from chat_messages where session_id = any(%s) "
        "order by session_id, position",
        (wanted,),
    ).fetchall():
        messages[row["session_id"]].append(_join(MESSAGE_COLUMNS, row))
    found = []
    for row in heads:
        session = _join(SESSION_COLUMNS, row)
        if "pending_plan" not in session and "pending_plan" in (row.get("extra") or {}):
            session["pending_plan"] = row["extra"]["pending_plan"]
        session["id"] = row["id"]
        session["messages"] = messages[row["id"]]
        found.append((row["id"], session))
    return found


def _save_session(conn, session_id: str, payload: dict) -> None:
    head = {key: value for key, value in payload.items() if key not in {"id", "messages"}}
    values, extra = _split(SESSION_COLUMNS, head)
    if "pending_plan" in head and head["pending_plan"] is None:
        extra["pending_plan"] = None
    conn.execute(
        """
        insert into chat_sessions (id, title, created_at, updated_at, pending_plan, extra, stored_at)
        values (%s, %s, %s, %s, %s, %s, now())
        on conflict (id) do update set
            title = excluded.title,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            pending_plan = excluded.pending_plan,
            extra = excluded.extra,
            stored_at = now()
        """,
        (session_id, *values, _jsonb(extra)),
    )
    conn.execute("delete from chat_messages where session_id = %s", (session_id,))
    rows = []
    for position, item in enumerate(payload.get("messages") or []):
        if not isinstance(item, dict):
            continue
        message_values, message_extra = _split(MESSAGE_COLUMNS, item)
        rows.append((session_id, position, *message_values, _jsonb(message_extra)))
    if rows:
        with conn.cursor() as cur:
            cur.executemany(
                "insert into chat_messages (session_id, position, role, text, created_at, extra) "
                "values (%s, %s, %s, %s, %s, %s)",
                rows,
            )


def _save_project(conn, slug: str, record: dict) -> None:
    def text(key: str) -> str | None:
        value = record.get(key)
        return value if isinstance(value, str) else None

    conn.execute(
        """
        insert into projects (slug, owner, repo, url, description, fetched_at, record, updated_at)
        values (%s, %s, %s, %s, %s, %s, %s, clock_timestamp())
        on conflict (slug) do update set
            owner = excluded.owner,
            repo = excluded.repo,
            url = excluded.url,
            description = excluded.description,
            fetched_at = excluded.fetched_at,
            record = excluded.record,
            updated_at = clock_timestamp()
        """,
        (slug, text("owner"), text("repo"), text("url"), text("description"), _parse_ts(record.get("fetched_at")), _jsonb(record)),
    )


# --- topluluklar (communities + roller + üyeler + kanallar) ----------------


def _load_communities(conn, ids: list[str] | None = None) -> list[tuple[str, dict]]:
    if ids is None:
        heads = conn.execute(
            "select id, name, icon, invite_code, owner, agents_enabled, created_at, extra, is_public, category, banner_url, description, "
            "coalesce(boost_count, 0) as boost_count, coalesce(boost_level, 0) as boost_level "
            "from communities order by created_at nulls first, id"
        ).fetchall()
    else:
        heads = conn.execute(
            "select id, name, icon, invite_code, owner, agents_enabled, created_at, extra, is_public, category, banner_url, description, "
            "coalesce(boost_count, 0) as boost_count, coalesce(boost_level, 0) as boost_level "
            "from communities where id = any(%s)",
            (list(ids),),
        ).fetchall()
    if not heads:
        return []
    wanted = [row["id"] for row in heads]
    roles: dict[str, list] = {key: [] for key in wanted}
    members: dict[str, list] = {key: [] for key in wanted}
    channels: dict[str, list] = {key: [] for key in wanted}
    for row in conn.execute(
        "select community_id, id, name, color, rank, permissions from community_roles where community_id = any(%s) order by rank desc, id",
        (wanted,),
    ).fetchall():
        roles[row["community_id"]].append({
            "id": row["id"], "name": row["name"], "color": row["color"], "rank": row["rank"],
            "permissions": row["permissions"] or [], "builtin": False,
        })
    for row in conn.execute(
        "select community_id, username, role_id, joined_at from community_members where community_id = any(%s) order by joined_at nulls first, username",
        (wanted,),
    ).fetchall():
        members[row["community_id"]].append({
            "username": row["username"], "role": row["role_id"], "joined_at": _decode("ts", row["joined_at"]) or "",
        })
    for row in conn.execute(
        "select community_id, name, label, kind from community_channels where community_id = any(%s) order by position",
        (wanted,),
    ).fetchall():
        channels[row["community_id"]].append({"name": row["name"], "label": row["label"], "kind": row["kind"]})
    found = []
    for row in heads:
        doc = dict(row.get("extra") or {})
        doc.update({
            "id": row["id"], "name": row["name"], "icon": row["icon"] or "", "invite_code": row["invite_code"] or "",
            "owner": row["owner"] or "", "agents_enabled": bool(row["agents_enabled"]),
            "created_at": _decode("ts", row["created_at"]) or "",
            "is_public": bool(row["is_public"]), "category": row["category"] or "Other",
            "banner_url": row["banner_url"] or "", "description": row["description"] or "",
            "boost_count": int(row["boost_count"] or 0), "boost_level": int(row["boost_level"] or 0),
            "roles": roles[row["id"]], "members": members[row["id"]], "channels": channels[row["id"]],
        })
        found.append((row["id"], doc))
    return found


COMMUNITIES_STAMP = "communities:stamp"


def bump_communities_stamp(conn) -> None:
    """Topluluk belgeleri değişti: diğer süreçler (Rust sunucusu) önbelleğini atsın."""
    conn.execute(
        "insert into app_settings (key, value, updated_at) values (%s, '{}'::jsonb, clock_timestamp()) "
        "on conflict (key) do update set updated_at = clock_timestamp()",
        (COMMUNITIES_STAMP,),
    )


def communities_stamp(url: str) -> str:
    with get_pool(url).connection() as conn:
        row = conn.execute("select updated_at::text as at from app_settings where key = %s", (COMMUNITIES_STAMP,)).fetchone()
    return row["at"] if row else ""


def _save_community(conn, community_id: str, doc: dict) -> None:
    conn.execute("select pg_advisory_xact_lock(hashtext(%s))", ("community:" + community_id,))
    known = {
        "id", "name", "icon", "invite_code", "owner", "agents_enabled", "created_at", "roles", "members", "channels",
        "is_public", "category", "banner_url", "description", "boost_count", "boost_level",
    }
    extra = {key: value for key, value in doc.items() if key not in known}
    conn.execute(
        """
        insert into communities (id, name, icon, invite_code, owner, agents_enabled, created_at, extra,
                                 is_public, category, banner_url, description, boost_count, boost_level)
        values (%s, %s, %s, nullif(%s, ''), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        on conflict (id) do update set
            name = excluded.name, icon = excluded.icon, invite_code = excluded.invite_code, owner = excluded.owner,
            agents_enabled = excluded.agents_enabled, created_at = excluded.created_at, extra = excluded.extra,
            is_public = excluded.is_public, category = excluded.category, banner_url = excluded.banner_url,
            description = excluded.description, boost_count = excluded.boost_count, boost_level = excluded.boost_level
        """,
        (
            community_id, str(doc.get("name") or ""), str(doc.get("icon") or ""), str(doc.get("invite_code") or ""),
            str(doc.get("owner") or ""), bool(doc.get("agents_enabled")), _parse_ts(doc.get("created_at")), _jsonb(extra),
            bool(doc.get("is_public")), str(doc.get("category") or "Other"), str(doc.get("banner_url") or ""),
            str(doc.get("description") or ""),
            max(0, int(doc.get("boost_count") or 0)), max(0, int(doc.get("boost_level") or 0)),
        ),
    )
    for table in ("community_roles", "community_members", "community_channels"):
        conn.execute(f"delete from {table} where community_id = %s", (community_id,))
    with conn.cursor() as cur:
        roles = [
            (community_id, role["id"], role.get("name") or "", role.get("color") or "", int(role.get("rank") or 0), _jsonb(list(role.get("permissions") or [])))
            for role in doc.get("roles") or [] if isinstance(role, dict) and role.get("id") and not role.get("builtin")
        ]
        if roles:
            cur.executemany(
                "insert into community_roles (community_id, id, name, color, rank, permissions) values (%s, %s, %s, %s, %s, %s)", roles
            )
        members = [
            (community_id, item["username"], str(item.get("role") or "member"), _parse_ts(item.get("joined_at")))
            for item in doc.get("members") or [] if isinstance(item, dict) and item.get("username")
        ]
        if members:
            cur.executemany(
                "insert into community_members (community_id, username, role_id, joined_at) values (%s, %s, %s, %s)", members
            )
        channels = [
            (community_id, item["name"], str(item.get("label") or item["name"]), str(item.get("kind") or "text"), position)
            for position, item in enumerate(doc.get("channels") or []) if isinstance(item, dict) and item.get("name")
        ]
        if channels:
            cur.executemany(
                "insert into community_channels (community_id, name, label, kind, position) values (%s, %s, %s, %s, %s)", channels
            )


# --- belge yolu → depolama --------------------------------------------------


def _route(path: Path) -> tuple[str, Any]:
    from tools.workspace import area_key

    area = area_key(path)
    if area:
        return "document", area
    parent = path.parent.name
    if parent == "oturumlar":
        return "session", path.stem
    if parent == "projeler":
        return "project", path.stem
    if parent == "topluluklar":
        return "community", path.stem
    if parent == "bilgi_bankasi" and path.name == "index.json":
        return "table", KNOWLEDGE
    if path.name in _SINGLETONS:
        return "table", _SINGLETONS[path.name]
    return "document", f"{parent}/{path.name}"


def load(url: str, path: Path) -> Any | None:
    kind, target = _route(path)
    with get_pool(url).connection() as conn:
        if kind == "table":
            payload = target.load(conn)
            return payload or None
        if kind == "session":
            found = _load_sessions(conn, [target])
            return found[0][1] if found else None
        if kind == "project":
            row = conn.execute("select record from projects where slug = %s", (target,)).fetchone()
            return row["record"] if row else None
        if kind == "community":
            found = _load_communities(conn, [target])
            return found[0][1] if found else None
        row = conn.execute("select body from documents where key = %s", (target,)).fetchone()
        return row["body"] if row else None


def save(url: str, path: Path, payload: Any) -> None:
    kind, target = _route(path)
    with get_pool(url).connection() as conn:
        with conn.transaction():
            if kind == "table":
                target.save(conn, payload if isinstance(payload, dict) else {})
            elif kind == "session":
                _save_session(conn, target, payload)
            elif kind == "project":
                _save_project(conn, target, payload)
            elif kind == "community":
                _save_community(conn, target, payload)
                bump_communities_stamp(conn)
            else:
                conn.execute(
                    """
                    insert into documents (key, body, updated_at) values (%s, %s, now())
                    on conflict (key) do update set body = excluded.body, updated_at = now()
                    """,
                    (target, _jsonb(payload)),
                )


def list_dir(url: str, directory: Path) -> list[tuple[str, Any]]:
    """Dizindeki belgeleri eskiden yeniye (dosya mtime sırası gibi) döndürür."""
    from tools.workspace import area_key

    name = directory.name
    area = area_key(directory / "_")
    with get_pool(url).connection() as conn:
        if area:
            prefix = area.removesuffix("_")
            rows = conn.execute(
                "select key, body from documents where key like %s order by updated_at, key",
                (prefix.replace("%", r"\%").replace("_", r"\_") + "%",),
            ).fetchall()
            return [
                (row["key"][len(prefix):].removesuffix(".json"), row["body"])
                for row in rows if "/" not in row["key"][len(prefix):]
            ]
        if name == "oturumlar":
            return _load_sessions(conn)
        if name == "topluluklar":
            return _load_communities(conn)
        if name == "projeler":
            rows = conn.execute("select slug, record from projects order by updated_at, slug").fetchall()
            return [(row["slug"], row["record"]) for row in rows]
        rows = conn.execute(
            "select key, body from documents where key like %s order by updated_at, key",
            (f"{name}/%",),
        ).fetchall()
        return [(row["key"].split("/", 1)[1].removesuffix(".json"), row["body"]) for row in rows]


TABLES = (
    "direct_messages",
    "user_blocks",
    "friendships",
    "community_channels",
    "community_members",
    "community_roles",
    "communities",
    "checkpoint_writes",
    "checkpoint_blobs",
    "checkpoints",
    "office_messages",
    "office_channels",
    "documents",
    "projects",
    "chat_messages",
    "chat_sessions",
    "knowledge_documents",
    "memory_notes",
    "agent_settings",
    "crm_opportunities",
    "expenses",
    "app_users",
    "app_settings",
)


def truncate_all(url: str) -> None:
    """Yalnız testler için: bütün uygulama tablolarını boşaltır ve varsayılan kanalları geri yazar."""
    with get_pool(url).connection() as conn:
        conn.execute("truncate " + ", ".join(TABLES) + " restart identity cascade")
        conn.execute(
            "insert into office_channels (name, label, kind) values "
            "('genel','genel','text'), ('projeler','projeler','text'), ('room','Genel','voice') "
            "on conflict (name) do nothing"
        )
