"""Sosyal akış: gönderiler, beğeniler, yorumlar, takipler ve kişisel notlar.

DATABASE_URL doluysa storage/schema.sql tabloları; değilse ofis SQLite (api/db.connect).
"""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timezone
from typing import Any

TOPICS = (
    "Futbol", "Basketbol", "Voleybol", "CS2", "LoL", "Oyun",
    "Müzik", "Dizi & Film", "Araba", "Teknoloji", "Mizah", "Hayvanlar",
    "Valorant", "Yazılım", "3D Ofis", "Tasarım", "Spor", "Bilim",
)
MAX_TEXT = 4000
MAX_COMMENT = 1000
PAGE = 30

_SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS social_posts (
    id TEXT PRIMARY KEY,
    author TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    media_url TEXT NOT NULL DEFAULT '',
    media_kind TEXT NOT NULL DEFAULT '',
    link_url TEXT NOT NULL DEFAULT '',
    invite_code TEXT NOT NULL DEFAULT '',
    community_id TEXT NOT NULL DEFAULT '',
    likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT '',
    seed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS social_posts_created ON social_posts (created_at DESC);
CREATE INDEX IF NOT EXISTS social_posts_topic ON social_posts (topic, created_at DESC);
CREATE TABLE IF NOT EXISTS social_post_likes (
    post_id TEXT NOT NULL,
    username TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (post_id, username)
);
CREATE TABLE IF NOT EXISTS social_post_comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS social_post_comments_post ON social_post_comments (post_id, created_at);
CREATE TABLE IF NOT EXISTS user_follows (
    follower TEXT NOT NULL,
    following TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (follower, following)
);
CREATE INDEX IF NOT EXISTS user_follows_following ON user_follows (following);
CREATE TABLE IF NOT EXISTS social_notes (
    username TEXT PRIMARY KEY,
    text TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
);
"""


class FeedError(ValueError):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _key(username: str) -> str:
    return str(username or "").strip().casefold()


def _pg():
    from api.db import _pg as pool

    return pool()


def _sqlite():
    from api.db import connect

    conn = connect()
    conn.executescript(_SQLITE_SCHEMA)
    return conn


def _directory() -> dict[str, dict]:
    from api.auth import list_directory

    return {_key(person["username"]): person for person in list_directory() if person.get("username")}


def _person(people: dict[str, dict], username: str, online: set[str] | None = None) -> dict:
    person = people.get(_key(username)) or {}
    online = online or set()
    return {
        "username": str(person.get("username") or username),
        "name": str(person.get("name") or username),
        "title": str(person.get("title") or ""),
        "avatar": str(person.get("avatar") or ""),
        "online": _key(username) in online,
    }


def _seed_rows() -> list[dict]:
    stamp = _now()
    samples = [
        ("seed-tech-1", "bcd", "Yeni nesil AI ofis botları ile 3D masaüstü deneyimi hızlanıyor. #Teknoloji", "Teknoloji", ""),
        ("seed-futbol-1", "bcd", "Derbi gecesi tribün coşkusu: son dakika golüyle stadyum inledi. #Futbol", "Futbol", ""),
        ("seed-basket-1", "bcd", "Son saniye üçlüğüyle maç uzatmaya gitti — basketbol gecesi efsane.", "Basketbol", ""),
        ("seed-voley-1", "bcd", "Smaç, blok, liberonun kurtarışı… Voleybol seti nefeste bitti.", "Voleybol", ""),
        ("seed-cs2-1", "bcd", "Mirage A execute sonrası clutch. CS2 ranked bugün ateşli.", "CS2", ""),
        ("seed-lol-1", "bcd", "Baron steal + elder ile teamfight çevrildi. LoL ranked hikayesi.", "LoL", ""),
        ("seed-game-1", "bcd", "101 Okey masasında botlarla oturup oynuyoruz — taşlar artık 3D ıstakada. Kim meydan okur?", "Oyun", ""),
        ("seed-music-1", "bcd", "Ofiste lo-fi radyo açıkken kod yazmak başka bir şey. Bugünün çalma listesi: odak + kahve.", "Müzik", ""),
        ("seed-film-1", "bcd", "Bu haftanın dizi & film önerisi: kısa ama yoğun bir bilimkurgu dizisi.", "Dizi & Film", ""),
        ("seed-car-1", "bcd", "Pist günü notları: lastik sıcaklığı ve çizgi disiplini her şeyi değiştiriyor. #Araba", "Araba", ""),
        ("seed-fun-1", "bcd", "Bugünün mizahı: 'sadece küçük bir refactor' diyerek 47 dosya değiştirmek.", "Mizah", ""),
        ("seed-pets-1", "bcd", "Ofis masasında uyuyan kedi, stand-up toplantısının gerçek patronu. #Hayvanlar", "Hayvanlar", ""),
    ]
    rows = []
    for pid, author, text, topic, media in samples:
        rows.append({
            "id": pid,
            "author": author,
            "text": text,
            "topic": topic,
            "media_url": media,
            "media_kind": "",
            "link_url": "",
            "invite_code": "",
            "community_id": "bcd",
            "likes": 3 + (hash(pid) % 40),
            "comments": hash(pid) % 5,
            "views": 20 + (hash(pid) % 200),
            "created_at": stamp,
            "seed": 1,
        })
    return rows


_SEEDED: Any = None  # tohum kontrolü başarıyla bitince veritabanı kimliği


def _db_identity() -> tuple:
    """Postgres için DSN; SQLite için dosya yolu + inode (dosya silinip yeniden kurulursa tohum yeniden kontrol edilir)."""
    from api import db

    url = db.database_url()
    if url:
        return ("pg", url)
    try:
        inode = db.DB_PATH.stat().st_ino
    except OSError:
        inode = 0
    return ("sqlite", str(db.DB_PATH), inode)


def ensure_seed() -> None:
    """Örnek gönderileri bir kez ekler. Sonuç süreç başına önbelleğe alınır: her istekte `count(*)` (uzak
    veritabanında bir ağ turu + tablo taraması) çalışmaz."""
    global _SEEDED
    identity = _db_identity()
    if _SEEDED == identity:
        return
    _seed_if_empty()
    _SEEDED = _db_identity()


def _seed_if_empty() -> None:
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            count = conn.execute("select count(*) as c from social_posts").fetchone()["c"]
            if count:
                return
            for row in _seed_rows():
                conn.execute(
                    "insert into social_posts (id, author, text, topic, media_url, media_kind, link_url, invite_code, "
                    "community_id, likes, comments, views, created_at, seed) "
                    "values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) on conflict (id) do nothing",
                    (
                        row["id"], row["author"], row["text"], row["topic"], row["media_url"], row["media_kind"],
                        row["link_url"], row["invite_code"], row["community_id"], row["likes"], row["comments"],
                        row["views"], row["created_at"], row["seed"],
                    ),
                )
        return
    with _sqlite() as conn:
        count = conn.execute("SELECT COUNT(*) FROM social_posts").fetchone()[0]
        if count:
            return
        for row in _seed_rows():
            conn.execute(
                "INSERT OR IGNORE INTO social_posts "
                "(id, author, text, topic, media_url, media_kind, link_url, invite_code, community_id, likes, comments, views, created_at, seed) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    row["id"], row["author"], row["text"], row["topic"], row["media_url"], row["media_kind"],
                    row["link_url"], row["invite_code"], row["community_id"], row["likes"], row["comments"],
                    row["views"], row["created_at"], row["seed"],
                ),
            )


def _liked_set(username: str, post_ids: list[str]) -> set[str]:
    if not username or not post_ids:
        return set()
    me = _key(username)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select post_id from social_post_likes where username = %s and post_id = any(%s)",
                (me, list(post_ids)),
            ).fetchall()
        return {str(row["post_id"]) for row in rows}
    placeholders = ",".join("?" for _ in post_ids)
    with _sqlite() as conn:
        rows = conn.execute(
            f"SELECT post_id FROM social_post_likes WHERE username = ? AND post_id IN ({placeholders})",
            [me, *post_ids],
        ).fetchall()
    return {str(row[0]) for row in rows}


def _following_set(username: str) -> set[str]:
    if not username:
        return set()
    me = _key(username)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute("select following from user_follows where follower = %s", (me,)).fetchall()
        return {str(row["following"]) for row in rows}
    with _sqlite() as conn:
        rows = conn.execute("SELECT following FROM user_follows WHERE follower = ?", (me,)).fetchall()
    return {str(row[0]) for row in rows}


def _row_view(row: dict, people: dict, liked: set[str], following: set[str], online: set[str]) -> dict:
    author = str(row.get("author") or "")
    pid = str(row.get("id") or "")
    return {
        "id": pid,
        "author": _person(people, author, online),
        "text": str(row.get("text") or ""),
        "topic": str(row.get("topic") or ""),
        "media_url": str(row.get("media_url") or ""),
        "media_kind": str(row.get("media_kind") or ""),
        "link_url": str(row.get("link_url") or ""),
        "invite_code": str(row.get("invite_code") or ""),
        "community_id": str(row.get("community_id") or ""),
        "likes": int(row.get("likes") or 0),
        "comments": int(row.get("comments") or 0),
        "views": int(row.get("views") or 0),
        "created_at": str(row.get("created_at") or ""),
        "liked": pid in liked,
        "following_author": _key(author) in following,
    }


def list_posts(
    username: str | None,
    tab: str = "all",
    sort: str = "new",
    topic: str = "",
    before: str = "",
    online: set[str] | None = None,
) -> dict:
    ensure_seed()
    me = _key(username or "")
    tab = tab if tab in {"all", "mine", "following", "discover"} else "all"
    sort = "popular" if sort == "popular" else "new"
    topic = str(topic or "").strip()
    if topic and topic not in TOPICS:
        topic = ""
    online = {_key(x) for x in (online or set())}
    people = _directory()
    following = _following_set(me) if me else set()

    order_pg = "likes desc, created_at desc" if sort == "popular" else "created_at desc"
    order_lite = "likes DESC, created_at DESC" if sort == "popular" else "created_at DESC"
    where = ["1=1"]
    args: list = []
    if topic:
        where.append("topic = %s" if _pg() else "topic = ?")
        args.append(topic)
    if tab == "mine" and me:
        where.append("author = %s" if _pg() else "author = ?")
        args.append(me)
    elif tab == "following" and me:
        if not following:
            return {"posts": [], "topics": list(TOPICS), "has_more": False}
        # following authors
        pass
    if before:
        where.append("created_at < %s" if _pg() else "created_at < ?")
        args.append(before)

    pool = _pg()
    rows: list[dict] = []
    if pool is not None:
        sql = f"select * from social_posts where {' and '.join(where)} order by {order_pg} limit %s"
        args_pg = list(args) + [PAGE + 1]
        with pool.connection() as conn:
            fetched = [dict(r) for r in conn.execute(sql, args_pg).fetchall()]
        if tab == "following" and me:
            fetched = [r for r in fetched if _key(r.get("author")) in following]
        rows = fetched
    else:
        where_lite = [w.replace("%s", "?") for w in where]
        sql = f"SELECT * FROM social_posts WHERE {' AND '.join(where_lite)} ORDER BY {order_lite} LIMIT ?"
        with _sqlite() as conn:
            fetched = [dict(r) for r in conn.execute(sql, [*args, PAGE + 1]).fetchall()]
        if tab == "following" and me:
            fetched = [r for r in fetched if _key(r.get("author")) in following]
        rows = fetched

    has_more = len(rows) > PAGE
    rows = rows[:PAGE]
    liked = _liked_set(me, [str(r["id"]) for r in rows])
    posts = [_row_view(r, people, liked, following, online) for r in rows]
    return {"posts": posts, "topics": list(TOPICS), "has_more": has_more}


def create_post(
    username: str,
    text: str,
    topic: str = "",
    media_url: str = "",
    media_kind: str = "",
    link_url: str = "",
    invite_code: str = "",
    community_id: str = "",
) -> dict:
    me = _key(username)
    if not me:
        raise FeedError(401, "Giriş yapın.")
    body = " ".join(str(text or "").split())
    if not body and not media_url and not invite_code:
        raise FeedError(422, "Gönderi metni veya medya gerekli.")
    if len(body) > MAX_TEXT:
        raise FeedError(422, "Gönderi çok uzun.")
    topic = str(topic or "").strip()
    if topic and topic not in TOPICS:
        raise FeedError(422, "Geçersiz konu.")
    media_url = str(media_url or "").strip()[:200]
    media_kind = str(media_kind or "").strip()[:20]
    if media_url.startswith("att-"):
        media_kind = media_kind or "image"
        media_url = "/api/attachments/" + media_url
    link_url = str(link_url or "").strip()[:400]
    invite_code = str(invite_code or "").strip()[:40]
    community_id = str(community_id or "").strip()[:24]
    pid = "p-" + secrets.token_hex(8)
    stamp = _now()
    row = {
        "id": pid, "author": me, "text": body, "topic": topic, "media_url": media_url,
        "media_kind": media_kind, "link_url": link_url, "invite_code": invite_code,
        "community_id": community_id, "likes": 0, "comments": 0, "views": 0,
        "created_at": stamp, "seed": 0,
    }
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute(
                "insert into social_posts (id, author, text, topic, media_url, media_kind, link_url, invite_code, "
                "community_id, likes, comments, views, created_at, seed) "
                "values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (
                    row["id"], row["author"], row["text"], row["topic"], row["media_url"], row["media_kind"],
                    row["link_url"], row["invite_code"], row["community_id"], 0, 0, 0, stamp, 0,
                ),
            )
    else:
        with _sqlite() as conn:
            conn.execute(
                "INSERT INTO social_posts "
                "(id, author, text, topic, media_url, media_kind, link_url, invite_code, community_id, likes, comments, views, created_at, seed) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    row["id"], row["author"], row["text"], row["topic"], row["media_url"], row["media_kind"],
                    row["link_url"], row["invite_code"], row["community_id"], 0, 0, 0, stamp, 0,
                ),
            )
    people = _directory()
    return _row_view(row, people, set(), _following_set(me), set())


def toggle_like(username: str, post_id: str) -> dict:
    me = _key(username)
    pid = str(post_id or "").strip()
    if not me or not pid:
        raise FeedError(401, "Giriş yapın.")
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            exists = conn.execute("select 1 from social_posts where id = %s", (pid,)).fetchone()
            if not exists:
                raise FeedError(404, "Gönderi bulunamadı.")
            liked = conn.execute(
                "select 1 from social_post_likes where post_id = %s and username = %s", (pid, me)
            ).fetchone()
            if liked:
                conn.execute("delete from social_post_likes where post_id = %s and username = %s", (pid, me))
                conn.execute("update social_posts set likes = greatest(likes - 1, 0) where id = %s", (pid,))
                on = False
            else:
                conn.execute(
                    "insert into social_post_likes (post_id, username, created_at) values (%s,%s,%s) on conflict do nothing",
                    (pid, me, _now()),
                )
                conn.execute("update social_posts set likes = likes + 1 where id = %s", (pid,))
                on = True
            likes = conn.execute("select likes from social_posts where id = %s", (pid,)).fetchone()["likes"]
        return {"liked": on, "likes": int(likes)}
    with _sqlite() as conn:
        exists = conn.execute("SELECT 1 FROM social_posts WHERE id = ?", (pid,)).fetchone()
        if not exists:
            raise FeedError(404, "Gönderi bulunamadı.")
        liked = conn.execute(
            "SELECT 1 FROM social_post_likes WHERE post_id = ? AND username = ?", (pid, me)
        ).fetchone()
        if liked:
            conn.execute("DELETE FROM social_post_likes WHERE post_id = ? AND username = ?", (pid, me))
            conn.execute("UPDATE social_posts SET likes = CASE WHEN likes > 0 THEN likes - 1 ELSE 0 END WHERE id = ?", (pid,))
            on = False
        else:
            conn.execute(
                "INSERT OR IGNORE INTO social_post_likes (post_id, username, created_at) VALUES (?,?,?)",
                (pid, me, _now()),
            )
            conn.execute("UPDATE social_posts SET likes = likes + 1 WHERE id = ?", (pid,))
            on = True
        likes = conn.execute("SELECT likes FROM social_posts WHERE id = ?", (pid,)).fetchone()[0]
    return {"liked": on, "likes": int(likes)}


def list_comments(post_id: str, online: set[str] | None = None) -> dict:
    pid = str(post_id or "").strip()
    people = _directory()
    online = {_key(x) for x in (online or set())}
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            rows = conn.execute(
                "select id, post_id, author, text, created_at from social_post_comments "
                "where post_id = %s order by created_at asc limit 100",
                (pid,),
            ).fetchall()
        comments = [dict(r) for r in rows]
    else:
        with _sqlite() as conn:
            rows = conn.execute(
                "SELECT id, post_id, author, text, created_at FROM social_post_comments "
                "WHERE post_id = ? ORDER BY created_at ASC LIMIT 100",
                (pid,),
            ).fetchall()
        comments = [dict(r) for r in rows]
    return {
        "comments": [
            {
                "id": c["id"],
                "author": _person(people, c["author"], online),
                "text": c["text"],
                "created_at": c["created_at"],
            }
            for c in comments
        ]
    }


def add_comment(username: str, post_id: str, text: str) -> dict:
    me = _key(username)
    pid = str(post_id or "").strip()
    body = " ".join(str(text or "").split())
    if not me:
        raise FeedError(401, "Giriş yapın.")
    if not body or len(body) > MAX_COMMENT:
        raise FeedError(422, "Yorum geçersiz.")
    cid = "c-" + secrets.token_hex(6)
    stamp = _now()
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            if not conn.execute("select 1 from social_posts where id = %s", (pid,)).fetchone():
                raise FeedError(404, "Gönderi bulunamadı.")
            conn.execute(
                "insert into social_post_comments (id, post_id, author, text, created_at) values (%s,%s,%s,%s,%s)",
                (cid, pid, me, body, stamp),
            )
            conn.execute("update social_posts set comments = comments + 1 where id = %s", (pid,))
    else:
        with _sqlite() as conn:
            if not conn.execute("SELECT 1 FROM social_posts WHERE id = ?", (pid,)).fetchone():
                raise FeedError(404, "Gönderi bulunamadı.")
            conn.execute(
                "INSERT INTO social_post_comments (id, post_id, author, text, created_at) VALUES (?,?,?,?,?)",
                (cid, pid, me, body, stamp),
            )
            conn.execute("UPDATE social_posts SET comments = comments + 1 WHERE id = ?", (pid,))
    people = _directory()
    return {"id": cid, "author": _person(people, me), "text": body, "created_at": stamp}


def bump_views(post_id: str) -> dict:
    pid = str(post_id or "").strip()
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute("update social_posts set views = views + 1 where id = %s", (pid,))
            row = conn.execute("select views from social_posts where id = %s", (pid,)).fetchone()
        return {"views": int(row["views"]) if row else 0}
    with _sqlite() as conn:
        conn.execute("UPDATE social_posts SET views = views + 1 WHERE id = ?", (pid,))
        row = conn.execute("SELECT views FROM social_posts WHERE id = ?", (pid,)).fetchone()
    return {"views": int(row[0]) if row else 0}


def follow(username: str, target: str) -> dict:
    me = _key(username)
    other = _key(target)
    if not me or not other or me == other:
        raise FeedError(422, "Geçersiz takip.")
    people = _directory()
    if other not in people and other != "bcd":
        raise FeedError(404, "Kullanıcı bulunamadı.")
    stamp = _now()
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute(
                "insert into user_follows (follower, following, created_at) values (%s,%s,%s) on conflict do nothing",
                (me, other, stamp),
            )
    else:
        with _sqlite() as conn:
            conn.execute(
                "INSERT OR IGNORE INTO user_follows (follower, following, created_at) VALUES (?,?,?)",
                (me, other, stamp),
            )
    return {"following": True, "username": people.get(other, {}).get("username") or target}


def unfollow(username: str, target: str) -> dict:
    me = _key(username)
    other = _key(target)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute("delete from user_follows where follower = %s and following = %s", (me, other))
    else:
        with _sqlite() as conn:
            conn.execute("DELETE FROM user_follows WHERE follower = ? AND following = ?", (me, other))
    return {"following": False}


def suggestions(username: str | None, online: set[str] | None = None) -> dict:
    ensure_seed()
    me = _key(username or "")
    online = {_key(x) for x in (online or set())}
    people = _directory()
    following = _following_set(me)
    # Önerilen kullanıcılar
    users = []
    for key, person in list(people.items())[:24]:
        if key == me:
            continue
        users.append({
            **_person(people, person["username"], online),
            "following": key in following,
            "bio": "İçerik üreticisi",
            "title": str(person.get("title") or "İçerik üreticisi"),
        })
        if len(users) >= 6:
            break
    # Önerilen sunucular — discover kartları + örnekler
    servers = []
    try:
        from tools import communities as store

        account = people.get(me)
        cards = store.discover(account, online).get("communities") or []
        for card in cards[:8]:
            servers.append({
                "id": card.get("id"),
                "name": card.get("name"),
                "icon": card.get("icon") or "",
                "verified": bool(card.get("verified")),
                "members": int(card.get("members") or 0),
                "online": int(card.get("online") or 0),
                "joined": bool(card.get("joined")),
                "description": card.get("description") or "",
                "category": card.get("category") or "",
            })
    except Exception:
        servers = []
    demos = [
        {"id": "demo-valorant", "name": "Valorant Türkiye", "icon": "", "verified": True, "members": 45160, "online": 1089, "joined": False, "description": "Ranked, VCT ve takım bulma", "category": "Gaming", "example": True},
        {"id": "demo-fb", "name": "Fenerbahçe SK", "icon": "", "verified": True, "members": 89200, "online": 4200, "joined": False, "description": "Maç günü, tribün ve haberler", "category": "Sports", "example": True},
        {"id": "demo-tech", "name": "Teknoloji Merkezi", "icon": "", "verified": True, "members": 1280, "online": 84, "joined": False, "description": "AI, bulut ve ürün sohbetleri", "category": "Technology", "example": True},
    ]
    have = {s["id"] for s in servers}
    for demo in demos:
        if demo["id"] not in have and len(servers) < 6:
            servers.append(demo)
    return {"users": users, "servers": servers[:6], "topics": list(TOPICS)[:12]}


def get_notes(username: str) -> dict:
    me = _key(username)
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            row = conn.execute("select text, updated_at from social_notes where username = %s", (me,)).fetchone()
        if not row:
            return {"text": "", "updated_at": ""}
        return {"text": row["text"] or "", "updated_at": str(row["updated_at"] or "")}
    with _sqlite() as conn:
        row = conn.execute("SELECT text, updated_at FROM social_notes WHERE username = ?", (me,)).fetchone()
    if not row:
        return {"text": "", "updated_at": ""}
    return {"text": row[0] or "", "updated_at": row[1] or ""}


def save_notes(username: str, text: str) -> dict:
    me = _key(username)
    body = str(text or "")[:8000]
    stamp = _now()
    pool = _pg()
    if pool is not None:
        with pool.connection() as conn:
            conn.execute(
                "insert into social_notes (username, text, updated_at) values (%s,%s,%s) "
                "on conflict (username) do update set text = excluded.text, updated_at = excluded.updated_at",
                (me, body, stamp),
            )
    else:
        with _sqlite() as conn:
            conn.execute(
                "INSERT INTO social_notes (username, text, updated_at) VALUES (?,?,?) "
                "ON CONFLICT(username) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at",
                (me, body, stamp),
            )
    return {"text": body, "updated_at": stamp}
