"""Topluluktan bağımsız arkadaşlık ve birebir özel mesajlar (DM).

`DATABASE_URL` doluysa `friendships` / `direct_messages` tabloları (storage/schema.sql),
değilse ofis SQLite dosyası (api/db.py) kullanılır. Kullanıcılar kullanıcı adıyla eklenir.
"""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timezone

MAX_TEXT = 2000
PAGE = 50

_SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS friendships (
    user_a TEXT NOT NULL,
    user_b TEXT NOT NULL,
    requester TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT '',
    accepted_at TEXT,
    PRIMARY KEY (user_a, user_b)
);
CREATE TABLE IF NOT EXISTS direct_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pair TEXT NOT NULL,
    sender TEXT NOT NULL,
    recipient TEXT NOT NULL,
    text TEXT NOT NULL,
    mid TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS direct_messages_pair ON direct_messages (pair, id);
CREATE TABLE IF NOT EXISTS user_blocks (
    blocker TEXT NOT NULL,
    blocked TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (blocker, blocked)
);
"""


class SocialError(ValueError):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _key(username: str) -> str:
    return str(username or "").strip().casefold()


def _pair(one: str, two: str) -> tuple[str, str]:
    a, b = sorted((_key(one), _key(two)))
    return a, b


def _pg():
    from api.db import _pg as pool

    return pool()


def _sqlite():
    from api.db import connect

    conn = connect()
    conn.executescript(_SQLITE_SCHEMA)
    columns = {row[1] for row in conn.execute("PRAGMA table_info(direct_messages)").fetchall()}
    if "reactions" not in columns:
        conn.execute("ALTER TABLE direct_messages ADD COLUMN reactions TEXT NOT NULL DEFAULT '{}'")
    if "edited_at" not in columns:
        conn.execute("ALTER TABLE direct_messages ADD COLUMN edited_at TEXT NOT NULL DEFAULT ''")
    if "reply_to" not in columns:
        conn.execute("ALTER TABLE direct_messages ADD COLUMN reply_to TEXT NOT NULL DEFAULT ''")
    return conn


def _directory() -> dict[str, dict]:
    from api.auth import list_directory

    return {_key(person["username"]): person for person in list_directory() if person.get("username")}


def _person(people: dict[str, dict], username: str, online: set[str], statuses: dict[str, str] | None = None) -> dict:
    person = people.get(_key(username)) or {}
    status = (statuses or {}).get(_key(username)) or ("online" if _key(username) in online else "offline")
    return {
        "username": str(person.get("username") or username),
        "name": str(person.get("name") or username),
        "title": str(person.get("title") or ""),
        "avatar": str(person.get("avatar") or ""),
        "online": _key(username) in online,
        "status": status,
    }


# ---- veri erişimi ----


def _rows_for(user: str) -> list[dict]:
    me = _key(user)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select user_a, user_b, requester, status from friendships where user_a = %s or user_b = %s",
                (me, me),
            ).fetchall()
        return [dict(row) for row in rows]
    with _sqlite() as conn:
        rows = conn.execute(
            "SELECT user_a, user_b, requester, status FROM friendships WHERE user_a = ? OR user_b = ?",
            (me, me),
        ).fetchall()
    return [dict(row) for row in rows]


def _row(one: str, two: str) -> dict | None:
    a, b = _pair(one, two)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute(
                "select user_a, user_b, requester, status from friendships where user_a = %s and user_b = %s", (a, b)
            ).fetchone()
        return dict(row) if row else None
    with _sqlite() as conn:
        row = conn.execute(
            "SELECT user_a, user_b, requester, status FROM friendships WHERE user_a = ? AND user_b = ?", (a, b)
        ).fetchone()
    return dict(row) if row else None


def _write(sql_pg: str, sql_lite: str, args: tuple, lite_args: tuple | None = None) -> None:
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute(sql_pg, args)
        return
    with _sqlite() as conn:
        conn.execute(sql_lite, args if lite_args is None else lite_args)


# ---- arkadaşlık ----


def overview(user: str, online: set[str] | None = None, statuses: dict[str, str] | None = None) -> dict:
    """Arkadaşlar (son mesaj önizlemesiyle), gelen ve giden istekler."""
    me = _key(user)
    online = {_key(name) for name in (online or set())}
    statuses = {_key(name): value for name, value in (statuses or {}).items()}
    people = _directory()
    friends, incoming, outgoing = [], [], []
    for row in _rows_for(me):
        other = row["user_b"] if row["user_a"] == me else row["user_a"]
        if other not in people:
            continue  # silinmiş veya kapatılmış hesap
        view = _person(people, other, online, statuses)
        if row["status"] == "accepted":
            friends.append(view)
        elif _key(row["requester"]) == me:
            outgoing.append(view)
        else:
            incoming.append(view)
    last = _last_messages(me)
    for view in friends:
        view["last"] = last.get(_key(view["username"]))
    # Son yazışılan üstte; mesajlaşılmamışlar çevrimiçi olanlar önde, ada göre.
    friends.sort(key=lambda item: (-(item["last"] or {}).get("id", 0), not item["online"], item["name"].casefold()))
    blocked = [_person(people, name, online) for name in blocked_by(me) if name in people]
    return {"friends": friends, "incoming": incoming, "outgoing": outgoing, "blocked": blocked}


def request(user: str, target: str) -> str:
    """Arkadaşlık isteği gönderir. Karşı taraf zaten istek gönderdiyse doğrudan kabul edilir."""
    me, other = _key(user), _key(target)
    if not other:
        raise SocialError(422, "Kullanıcı adı yazın.")
    if other == me:
        raise SocialError(422, "Kendinizi arkadaş olarak ekleyemezsiniz.")
    if other not in _directory():
        raise SocialError(404, "Bu kullanıcı adıyla bir hesap yok.")
    if is_blocked(me, other):
        raise SocialError(403, "Bu kişiyle aranızda engelleme var.")
    row = _row(me, other)
    if row and row["status"] == "accepted":
        raise SocialError(409, "Zaten arkadaşsınız.")
    if row and _key(row["requester"]) == me:
        raise SocialError(409, "İstek zaten gönderildi.")
    if row:
        accept(me, other)
        return "accepted"
    from api.account import allows

    if not allows(other, "friend_requests"):
        raise SocialError(403, "Bu kişi arkadaşlık isteklerini kapattı.")
    a, b = _pair(me, other)
    _write(
        "insert into friendships (user_a, user_b, requester, status) values (%s, %s, %s, 'pending') on conflict do nothing",
        "INSERT OR IGNORE INTO friendships (user_a, user_b, requester, status, created_at) VALUES (?, ?, ?, 'pending', ?)",
        (a, b, me),
        (a, b, me, _now()),
    )
    return "pending"


def accept(user: str, target: str) -> None:
    me = _key(user)
    row = _row(me, target)
    if not row or row["status"] != "pending" or _key(row["requester"]) == me:
        raise SocialError(404, "Bekleyen istek bulunamadı.")
    a, b = _pair(me, target)
    _write(
        "update friendships set status = 'accepted', accepted_at = now() where user_a = %s and user_b = %s",
        "UPDATE friendships SET status = 'accepted', accepted_at = ? WHERE user_a = ? AND user_b = ?",
        (a, b),
        (_now(), a, b),
    )


def remove(user: str, target: str) -> None:
    """İsteği reddeder / geri çeker ya da arkadaşlıktan çıkarır."""
    if _row(user, target) is None:
        raise SocialError(404, "Kayıt bulunamadı.")
    a, b = _pair(user, target)
    _write(
        "delete from friendships where user_a = %s and user_b = %s",
        "DELETE FROM friendships WHERE user_a = ? AND user_b = ?",
        (a, b),
    )


def are_friends(one: str, two: str) -> bool:
    row = _row(one, two)
    return bool(row and row["status"] == "accepted")


# ---- engelleme ----


def blocked_by(user: str) -> list[str]:
    me = _key(user)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute("select blocked from user_blocks where blocker = %s order by created_at", (me,)).fetchall()
        return [row["blocked"] for row in rows]
    with _sqlite() as conn:
        rows = conn.execute("SELECT blocked FROM user_blocks WHERE blocker = ? ORDER BY created_at", (me,)).fetchall()
    return [row["blocked"] for row in rows]


def block_state(user: str, target: str) -> str:
    """"blocked": ben engelledim, "blocked_by": o beni engelledi, "": yok."""
    me, other = _key(user), _key(target)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select blocker from user_blocks where (blocker = %s and blocked = %s) or (blocker = %s and blocked = %s)",
                (me, other, other, me),
            ).fetchall()
    else:
        with _sqlite() as conn:
            rows = conn.execute(
                "SELECT blocker FROM user_blocks WHERE (blocker = ? AND blocked = ?) OR (blocker = ? AND blocked = ?)",
                (me, other, other, me),
            ).fetchall()
    blockers = {row["blocker"] for row in rows}
    if me in blockers:
        return "blocked"
    return "blocked_by" if other in blockers else ""


def is_blocked(one: str, two: str) -> bool:
    return bool(block_state(one, two))


def block(user: str, target: str) -> None:
    """Engellenen kişiyle arkadaşlık/istek silinir; iki yönde de istek ve DM kapanır."""
    me, other = _key(user), _key(target)
    if not other or other == me:
        raise SocialError(422, "Kendinizi engelleyemezsiniz.")
    if other not in _directory():
        raise SocialError(404, "Bu kullanıcı adıyla bir hesap yok.")
    _write(
        "insert into user_blocks (blocker, blocked) values (%s, %s) on conflict do nothing",
        "INSERT OR IGNORE INTO user_blocks (blocker, blocked, created_at) VALUES (?, ?, ?)",
        (me, other),
        (me, other, _now()),
    )
    a, b = _pair(me, other)
    _write(
        "delete from friendships where user_a = %s and user_b = %s",
        "DELETE FROM friendships WHERE user_a = ? AND user_b = ?",
        (a, b),
    )


def unblock(user: str, target: str) -> None:
    me, other = _key(user), _key(target)
    if block_state(me, other) != "blocked":
        raise SocialError(404, "Bu kişi engellenmemiş.")
    _write(
        "delete from user_blocks where blocker = %s and blocked = %s",
        "DELETE FROM user_blocks WHERE blocker = ? AND blocked = ?",
        (me, other),
    )


def relation(user: str, target: str) -> str:
    """Profil kartı için: self / friend / incoming / outgoing / blocked / blocked_by / none."""
    me, other = _key(user), _key(target)
    if not me or me == other:
        return "self"
    state = block_state(me, other)
    if state:
        return state
    row = _row(me, other)
    if not row:
        return "none"
    if row["status"] == "accepted":
        return "friend"
    return "outgoing" if _key(row["requester"]) == me else "incoming"


# ---- özel mesajlar ----


def _require_friend(user: str, target: str) -> str:
    if not are_friends(user, target):
        raise SocialError(403, "Yalnız arkadaşlarınızla özel mesajlaşabilirsiniz.")
    a, b = _pair(user, target)
    return f"{a}|{b}"


def messages(user: str, target: str, before: int = 0) -> list[dict]:
    pair = _require_friend(user, target)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select id, sender, recipient, text, mid, at, reactions, edited_at, reply_to from direct_messages where pair = %s and (%s = 0 or id < %s) "
                "order by id desc limit %s",
                (pair, before, before, PAGE),
            ).fetchall()
        found = [dict(row) for row in rows]
        for row in found:
            row["at"] = row["at"].isoformat(timespec="seconds") if hasattr(row["at"], "isoformat") else str(row["at"])
    else:
        with _sqlite() as conn:
            rows = conn.execute(
                "SELECT id, sender, recipient, text, mid, at, reactions, edited_at, reply_to FROM direct_messages WHERE pair = ? AND (? = 0 OR id < ?) "
                "ORDER BY id DESC LIMIT ?",
                (pair, before, before, PAGE),
            ).fetchall()
        found = [dict(row) for row in rows]
    found.reverse()
    for row in found:
        _clean_extras(row)
    return found


def _clean_extras(row: dict) -> None:
    reactions = row.get("reactions")
    if isinstance(reactions, str):
        try:
            reactions = json.loads(reactions or "{}")
        except json.JSONDecodeError:
            reactions = {}
    row["reactions"] = reactions if isinstance(reactions, dict) else {}
    if not row["reactions"]:
        row.pop("reactions")
    if not row.get("edited_at"):
        row.pop("edited_at", None)
    if not row.get("reply_to"):
        row.pop("reply_to", None)


def _dm_row(pair: str, mid: str) -> dict | None:
    pool = _pg()
    sql = "select id, sender, recipient, text, mid, at, reactions, edited_at, reply_to from direct_messages where pair = {m} and mid = {m}"
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute(sql.format(m="%s"), (pair, mid)).fetchone()
    else:
        with _sqlite() as conn:
            row = conn.execute(sql.format(m="?"), (pair, mid)).fetchone()
    if not row:
        return None
    found = dict(row)
    if hasattr(found.get("at"), "isoformat"):
        found["at"] = found["at"].isoformat(timespec="seconds")
    _clean_extras(found)
    return found


def edit(user: str, target: str, mid: str, text: str) -> dict:
    """Yalnız gönderen kendi özel mesajını düzenler."""
    pair = _require_friend(user, target)
    row = _dm_row(pair, mid)
    if row is None:
        raise SocialError(404, "Mesaj bulunamadı.")
    if _key(row["sender"]) != _key(user):
        raise SocialError(403, "Yalnız kendi mesajını düzenleyebilirsin.")
    body = str(text or "").strip()
    if not body:
        raise SocialError(422, "Mesaj boş olamaz.")
    if len(body) > MAX_TEXT:
        raise SocialError(422, f"Mesaj en fazla {MAX_TEXT} karakter olabilir.")
    stamp = _now()
    _write(
        "update direct_messages set text = %s, edited_at = %s where pair = %s and mid = %s",
        "UPDATE direct_messages SET text = ?, edited_at = ? WHERE pair = ? AND mid = ?",
        (body, stamp, pair, mid),
    )
    row.update(text=body, edited_at=stamp)
    return row


def delete(user: str, target: str, mid: str) -> dict:
    """Yalnız gönderen kendi özel mesajını siler (iki taraftan da kalkar)."""
    pair = _require_friend(user, target)
    row = _dm_row(pair, mid)
    if row is None:
        raise SocialError(404, "Mesaj bulunamadı.")
    if _key(row["sender"]) != _key(user):
        raise SocialError(403, "Yalnız kendi mesajını silebilirsin.")
    _write("delete from direct_messages where pair = %s and mid = %s", "DELETE FROM direct_messages WHERE pair = ? AND mid = ?", (pair, mid))
    return row


def _last_messages(me: str) -> dict[str, dict]:
    """Her arkadaşla son mesaj: liste önizlemesi için (gönderen, kısa metin, saat, id)."""
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = [dict(row) for row in conn.execute(
                "select distinct on (pair) pair, id, sender, recipient, text, at from direct_messages "
                "where sender = %s or recipient = %s order by pair, id desc", (me, me)).fetchall()]
    else:
        with _sqlite() as conn:
            rows = [dict(row) for row in conn.execute(
                "SELECT pair, id, sender, recipient, text, at FROM direct_messages WHERE id IN ("
                "SELECT MAX(id) FROM direct_messages WHERE sender = ? OR recipient = ? GROUP BY pair)", (me, me)).fetchall()]
    out = {}
    for row in rows:
        other = row["recipient"] if row["sender"] == me else row["sender"]
        at = row["at"].isoformat(timespec="seconds") if hasattr(row["at"], "isoformat") else str(row["at"])
        out[other] = {"id": row["id"], "sender": row["sender"], "text": str(row["text"])[:140], "at": at}
    return out


def react(user: str, target: str, mid: str, emoji: str) -> dict:
    """Özel mesajda tepki aç/kapa."""
    pair = _require_friend(user, target)
    row = _dm_row(pair, mid)
    if row is None:
        raise SocialError(404, "Mesaj bulunamadı.")
    mark = " ".join(str(emoji or "").split())[:16]
    if not mark or any(char.isalnum() for char in mark):
        raise SocialError(422, "Geçersiz tepki.")
    me = _key(user)
    reactions = {key: list(value) for key, value in (row.get("reactions") or {}).items()}
    people = reactions.get(mark, [])
    if me in people:
        people.remove(me)
    else:
        people.append(me)
    if people:
        reactions[mark] = people
    else:
        reactions.pop(mark, None)
    pool = _pg()
    if pool is not None:
        from psycopg.types.json import Jsonb

        with pool.connection() as conn:
            conn.execute("update direct_messages set reactions = %s where pair = %s and mid = %s", (Jsonb(reactions), pair, mid))
    else:
        with _sqlite() as conn:
            conn.execute("UPDATE direct_messages SET reactions = ? WHERE pair = ? AND mid = ?", (json.dumps(reactions, ensure_ascii=False), pair, mid))
    row["reactions"] = reactions
    return row


def send(user: str, target: str, text: str, nonce: str = "", reply_to: str = "") -> dict:
    pair = _require_friend(user, target)
    if is_blocked(user, target):
        raise SocialError(403, "Bu kişiyle aranızda engelleme var.")
    from api.account import allows

    if not allows(target, "direct_messages"):
        raise SocialError(403, "Bu kişi doğrudan mesajları kapattı.")
    body = " ".join(str(text or "").split()) if "\n" not in str(text or "") else str(text or "").strip()
    if not body:
        raise SocialError(422, "Mesaj boş olamaz.")
    if len(body) > MAX_TEXT:
        raise SocialError(422, f"Mesaj en fazla {MAX_TEXT} karakter olabilir.")
    reply = str(reply_to or "")[:32]
    item = {"sender": _key(user), "recipient": _key(target), "text": body, "mid": secrets.token_hex(8), "at": _now()}
    if reply:
        item["reply_to"] = reply
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute(
                "insert into direct_messages (pair, sender, recipient, text, mid, at, reply_to) values (%s, %s, %s, %s, %s, %s, %s) returning id",
                (pair, item["sender"], item["recipient"], body, item["mid"], item["at"], reply),
            ).fetchone()
        item["id"] = row["id"]
    else:
        with _sqlite() as conn:
            cursor = conn.execute(
                "INSERT INTO direct_messages (pair, sender, recipient, text, mid, at, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (pair, item["sender"], item["recipient"], body, item["mid"], item["at"], reply),
            )
            item["id"] = cursor.lastrowid
    if nonce:
        item["nonce"] = str(nonce)[:32]
    return item


def rename_user(old: str, new: str) -> None:
    """Kullanıcı adı değişince arkadaşlıklar ve özel mesajlar yeni ada taşınır (anahtarlar küçük harflidir)."""
    was, now = _key(old), _key(new)
    if not was or not now or was == now:
        return
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select user_a, user_b, requester, status, created_at, accepted_at from friendships where user_a = %s or user_b = %s", (was, was)
            ).fetchall()
            for row in rows:
                other = row["user_b"] if row["user_a"] == was else row["user_a"]
                a, b = _pair(now, other)
                requester = now if row["requester"] == was else row["requester"]
                conn.execute("delete from friendships where user_a = %s and user_b = %s", (row["user_a"], row["user_b"]))
                conn.execute(
                    "insert into friendships (user_a, user_b, requester, status, created_at, accepted_at) values (%s, %s, %s, %s, %s, %s) on conflict do nothing",
                    (a, b, requester, row["status"], row["created_at"], row["accepted_at"]),
                )
            _rename_messages(conn, was, now, "%s")
            conn.execute("update user_blocks set blocker = %s where blocker = %s", (now, was))
            conn.execute("update user_blocks set blocked = %s where blocked = %s", (now, was))
        return
    with _sqlite() as conn:
        rows = conn.execute(
            "SELECT user_a, user_b, requester, status, created_at, accepted_at FROM friendships WHERE user_a = ? OR user_b = ?", (was, was)
        ).fetchall()
        for row in rows:
            other = row["user_b"] if row["user_a"] == was else row["user_a"]
            a, b = _pair(now, other)
            requester = now if row["requester"] == was else row["requester"]
            conn.execute("DELETE FROM friendships WHERE user_a = ? AND user_b = ?", (row["user_a"], row["user_b"]))
            conn.execute(
                "INSERT OR IGNORE INTO friendships (user_a, user_b, requester, status, created_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?)",
                (a, b, requester, row["status"], row["created_at"], row["accepted_at"]),
            )
        _rename_messages(conn, was, now, "?")
        conn.execute("UPDATE OR IGNORE user_blocks SET blocker = ? WHERE blocker = ?", (now, was))
        conn.execute("UPDATE OR IGNORE user_blocks SET blocked = ? WHERE blocked = ?", (now, was))


def _rename_messages(conn, was: str, now: str, mark: str) -> None:
    conn.execute(f"UPDATE direct_messages SET sender = {mark} WHERE sender = {mark}", (now, was))
    conn.execute(f"UPDATE direct_messages SET recipient = {mark} WHERE recipient = {mark}", (now, was))
    rows = conn.execute(f"SELECT DISTINCT pair FROM direct_messages WHERE sender = {mark} OR recipient = {mark}", (now, now)).fetchall()
    for row in rows:
        pair = row["pair"]
        a, _, b = pair.partition("|")
        if was not in (a, b):
            continue
        other = b if a == was else a
        x, y = _pair(now, other)
        conn.execute(f"UPDATE direct_messages SET pair = {mark} WHERE pair = {mark}", (f"{x}|{y}", pair))
