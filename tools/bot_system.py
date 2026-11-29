"""Bot Sistemi: resmi / topluluk bot kataloğu, sunucuya kurulum, XP ve özel botlar."""

from __future__ import annotations

import re
import secrets
import time
from pathlib import Path
from typing import Any

from tools.communities import (
    CommunityError,
    DEFAULT_ID,
    _require,
    _require_account,
    can,
    channel_key,
    load,
    split_channel_key,
)
from tools.communities import _save  # noqa: PLC2701 — kurulum kalıcılığı
from tools.json_store import json_lock, list_json, read_json, save_json_safe

ROOT = Path(__file__).resolve().parents[1]
CUSTOM_DIR = ROOT / "data" / "custom_bots"
XP_DIR = ROOT / "data" / "bot_xp"
MOD_DIR = ROOT / "data" / "bot_mod"

XP_PER_MESSAGE = 15
XP_COOLDOWN_SEC = 45
LEVEL_BASE = 100

OFFICIAL_BOTS: list[dict[str, Any]] = [
    {
        "id": "bcd-mod",
        "name": "BCD Mod",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Moderasyon",
        "short": "Uyarı, susturma ve mesaj temizleme ile sunucu düzenini korur.",
        "description": "Moderasyon komutlarıyla sohbeti yönetin: mesaj silme, uyarı ve susturma.",
        "banner": "#c0392b",
        "icon": "🛡️",
        "color": "#e74c3c",
        "commands": [
            {"name": "/temizle", "usage": "/temizle <sayı>", "desc": "Son N mesajı siler (1–100)."},
            {"name": "/uyar", "usage": "/uyar @kullanıcı <sebep>", "desc": "Üyeye uyarı kaydı ekler."},
            {"name": "/sustur", "usage": "/sustur @kullanıcı", "desc": "Üyeyi metin kanalında susturur."},
            {"name": "/yardım", "usage": "/yardım", "desc": "Komut listesini gösterir."},
        ],
        "permissions": ["Mesajları yönet", "Üyeleri yönet"],
    },
    {
        "id": "bcd-level",
        "name": "BCD Seviye",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "XP & Sıralama",
        "short": "Mesaj başına XP, seviye kartı ve sunucu sıralaması.",
        "description": "Aktif üyeleri XP ile ödüllendirir; /seviye ve /sıralama ile ilerlemeyi gösterir.",
        "banner": "#27ae60",
        "icon": "📈",
        "color": "#2ecc71",
        "commands": [
            {"name": "/seviye", "usage": "/seviye", "desc": "Rank kartı ve ilerleme çubuğu."},
            {"name": "/sıralama", "usage": "/sıralama", "desc": "Sunucu XP liderlik tablosu."},
        ],
        "permissions": ["Mesajları oku"],
    },
    {
        "id": "bcd-role",
        "name": "BCD Rol",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Otomatik Rol",
        "short": "Tepki ve kurallarla otomatik rol atama.",
        "description": "Üyelere tepki veya eşik kurallarıyla otomatik rol verir.",
        "banner": "#8e44ad",
        "icon": "🎭",
        "color": "#9b59b6",
        "commands": [
            {"name": "/roller", "usage": "/roller", "desc": "Otomatik rol kurallarını listeler."},
            {"name": "/roller katilim", "usage": "/roller katilim <rol>", "desc": "Yeni üyeye otomatik rol atar."},
            {"name": "/roller tepki", "usage": "/roller tepki <emoji> <rol>", "desc": "Tepki paneli açar; emojiye basınca rol verir."},
            {"name": "/roller sil", "usage": "/roller sil katilim|tepki <emoji>", "desc": "Kuralı kaldırır."},
        ],
        "permissions": ["Rolleri yönet"],
    },
    {
        "id": "bcd-support",
        "name": "BCD Destek",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Ticket",
        "short": "Destek bileti açma ve kapatma.",
        "description": "Kullanıcıların destek talebi açmasını sağlar.",
        "banner": "#2980b9",
        "icon": "🎫",
        "color": "#3498db",
        "commands": [
            {"name": "/ticket", "usage": "/ticket <konu>", "desc": "Yeni destek bileti açar."},
            {"name": "/kapat", "usage": "/kapat", "desc": "Açık bileti kapatır."},
        ],
        "permissions": ["Kanalları yönet"],
    },
    {
        "id": "bcd-giveaway",
        "name": "BCD Çekiliş",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Çekiliş",
        "short": "Süre ve ödülle çekiliş başlatır, kazananı seçer.",
        "description": "/çekiliş ile süre ve ödül tanımlayın; katılanlardan rastgele kazanan seçilir.",
        "banner": "#d35400",
        "icon": "🎉",
        "color": "#e67e22",
        "commands": [
            {"name": "/çekiliş", "usage": "/çekiliş <süre> <ödül>", "desc": "Çekiliş başlatır (örn. 1m, 30s)."},
        ],
        "permissions": ["Mesajları yönet"],
    },
    {
        "id": "bcd-music",
        "name": "BCD Müzik/Radyo",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Müzik",
        "short": "Sesli kanallarda müzik ve radyo komutları.",
        "description": "Müzik Botu ile entegre; /play ve ilgili komutlar sesli kanalda çalışır.",
        "banner": "#16a085",
        "icon": "🎵",
        "color": "#1abc9c",
        "commands": [
            {"name": "/play", "usage": "/play <şarkı>", "desc": "YouTube üzerinden çalar (Müzik Botu)."},
            {"name": "/yardım", "usage": "/yardım", "desc": "Müzik komutlarını listeler."},
        ],
        "permissions": ["Sesli kanalı kullan"],
    },
    {
        "id": "bcd-ai",
        "name": "BCD AI Asistan",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "AI",
        "short": "Sorularınıza bağlama uygun akıllı yanıt üretir.",
        "description": "/sor veya @AI Asistan ile sohbet kanalında yardım alın.",
        "banner": "#2c3e50",
        "icon": "🤖",
        "color": "#5865f2",
        "commands": [
            {"name": "/sor", "usage": "/sor <mesaj>", "desc": "AI asistana soru sorar."},
            {"name": "@AI Asistan", "usage": "@AI Asistan <mesaj>", "desc": "Etiketleyerek soru sorun."},
        ],
        "permissions": ["Mesajları oku"],
    },
]

_BY_ID = {bot["id"]: bot for bot in OFFICIAL_BOTS}

# Bellek içi: susturma, XP soğuma, aktif çekilişler
_muted: dict[str, dict[str, float]] = {}  # community -> user -> until
_xp_cool: dict[str, float] = {}  # community:user -> last award
_giveaways: dict[str, dict[str, Any]] = {}  # mid -> giveaway state


class BotSystemError(Exception):
    def __init__(self, status: int, detail: str):
        self.status = status
        self.detail = detail
        super().__init__(detail)


def _now() -> float:
    return time.time()


def _fold(value: str) -> str:
    return str(value or "").casefold()


def official_catalog() -> list[dict[str, Any]]:
    return [dict(bot) for bot in OFFICIAL_BOTS]


def get_bot(bot_id: str) -> dict[str, Any] | None:
    bot_id = str(bot_id or "")
    if bot_id in _BY_ID:
        return dict(_BY_ID[bot_id])
    custom = _load_custom(bot_id)
    return custom


def _custom_path(bot_id: str) -> Path:
    return CUSTOM_DIR / f"{bot_id}.json"


def _load_custom(bot_id: str) -> dict[str, Any] | None:
    if not re.fullmatch(r"[a-z0-9-]{4,40}", str(bot_id or "")):
        return None
    data = read_json(_custom_path(bot_id))
    if not isinstance(data, dict) or not data.get("id"):
        return None
    data.setdefault("tag", "Bağımsız geliştirici")
    data.setdefault("kind", "community")
    data.setdefault("commands", [])
    data.setdefault("permissions", [])
    return data


def community_catalog(query: str = "", category: str = "") -> list[dict[str, Any]]:
    CUSTOM_DIR.mkdir(parents=True, exist_ok=True)
    rows: list[dict[str, Any]] = []
    for name, payload in list_json(CUSTOM_DIR):
        if not isinstance(payload, dict) or not payload.get("published"):
            continue
        bot = _load_custom(str(payload.get("id") or name))
        if not bot:
            continue
        rows.append(bot)
    q = _fold(query)
    cat = _fold(category)
    if q:
        rows = [b for b in rows if q in _fold(b.get("name", "")) or q in _fold(b.get("short", "")) or q in _fold(b.get("description", ""))]
    if cat and cat not in {"all", "tümü", ""}:
        rows = [b for b in rows if _fold(b.get("category", "")) == cat]
    rows.sort(key=lambda b: _fold(b.get("name", "")))
    return rows


def catalog(query: str = "", category: str = "") -> dict[str, Any]:
    return {
        "official": official_catalog(),
        "community": community_catalog(query, category),
    }


def _ensure_installed(doc: dict) -> list[dict]:
    rows = doc.setdefault("installed_bots", [])
    if not isinstance(rows, list):
        doc["installed_bots"] = []
        return doc["installed_bots"]
    doc["installed_bots"] = [item for item in rows if isinstance(item, dict) and item.get("id")]
    return doc["installed_bots"]


def installed_ids(community_id: str) -> set[str]:
    doc = load(community_id)
    if not doc:
        return set()
    return {str(item["id"]) for item in _ensure_installed(doc)}


def installed_view(community_id: str) -> list[dict[str, Any]]:
    doc = load(community_id)
    if not doc:
        return []
    out = []
    for item in _ensure_installed(doc):
        bot = get_bot(str(item["id"]))
        if not bot:
            continue
        view = {key: bot.get(key) for key in ("id", "name", "tag", "kind", "icon", "color", "short", "banner")}
        view["installed_at"] = item.get("installed_at") or ""
        out.append(view)
    return out


def install(account: dict | None, community_id: str, bot_id: str) -> dict[str, Any]:
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    bot = get_bot(bot_id)
    if not bot:
        raise BotSystemError(404, "Bot bulunamadı.")
    if bot.get("kind") == "community" and not bot.get("published") and _fold(bot.get("owner")) != _fold(account.get("username")):
        raise BotSystemError(403, "Bu bot henüz yayınlanmamış.")
    with json_lock(_path_for(doc["id"])):
        fresh = load(doc["id"]) or doc
        rows = _ensure_installed(fresh)
        if any(str(item.get("id")) == bot["id"] for item in rows):
            raise BotSystemError(409, "Bot zaten bu sunucuda kurulu.")
        rows.append({"id": bot["id"], "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
        fresh["installed_bots"] = rows
        _save(fresh)
    return {"bot": {key: bot.get(key) for key in ("id", "name", "icon", "color", "tag", "kind")}, "community_id": community_id}


def uninstall(account: dict | None, community_id: str, bot_id: str) -> dict[str, Any]:
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    with json_lock(_path_for(doc["id"])):
        fresh = load(doc["id"]) or doc
        before = len(_ensure_installed(fresh))
        fresh["installed_bots"] = [item for item in _ensure_installed(fresh) if str(item.get("id")) != str(bot_id)]
        if len(fresh["installed_bots"]) == before:
            raise BotSystemError(404, "Bot bu sunucuda kurulu değil.")
        _save(fresh)
    return {"ok": True, "community_id": community_id, "bot_id": bot_id}


def _path_for(community_id: str) -> Path:
    from tools.communities import DIR

    return DIR / f"{community_id}.json"


def manageable_communities(account: dict | None) -> list[dict[str, Any]]:
    from tools.communities import list_for

    rows = list_for(account)
    return [
        {"id": row["id"], "name": row["name"], "icon": row.get("icon") or ""}
        for row in rows
        if "manage_server" in (row.get("permissions") or [])
    ]


def first_text_channel(community_id: str) -> str:
    doc = load(community_id)
    if not doc:
        return "genel" if community_id == DEFAULT_ID else ""
    if community_id == DEFAULT_ID:
        from api.db import list_channels

        text = next((item["name"] for item in list_channels() if item.get("kind") == "text"), "genel")
        return text
    text = next((item["name"] for item in doc.get("channels") or [] if item.get("kind") == "text"), "")
    return channel_key(community_id, text) if text else ""


def create_custom(
    account: dict | None,
    name: str,
    description: str = "",
    avatar: str = "",
    commands: list | None = None,
    auto_replies: list | None = None,
    publish: bool = False,
) -> dict[str, Any]:
    user = _require_account(account)
    label = str(name or "").strip()
    if len(label) < 2 or len(label) > 32:
        raise BotSystemError(422, "Bot adı 2–32 karakter olmalı.")
    bot_id = "c-" + secrets.token_hex(6)
    token = "bcd_" + secrets.token_hex(24)
    cmds = []
    for item in commands or []:
        if not isinstance(item, dict):
            continue
        cmd = str(item.get("name") or item.get("trigger") or "").strip()[:40]
        reply = str(item.get("response") or item.get("reply") or "").strip()[:500]
        if cmd and reply:
            cmds.append({"name": cmd if cmd.startswith(("/", "!")) else "/" + cmd, "response": reply, "desc": str(item.get("desc") or "")[:120]})
    replies = []
    for item in auto_replies or []:
        if not isinstance(item, dict):
            continue
        trigger = str(item.get("trigger") or "").strip()[:80]
        reply = str(item.get("response") or "").strip()[:500]
        if trigger and reply:
            replies.append({"trigger": trigger, "response": reply})
    row = {
        "id": bot_id,
        "name": label,
        "tag": "Bağımsız geliştirici",
        "kind": "community",
        "category": str((commands and "Özel") or "Topluluk")[:40],
        "short": (description or "Özel topluluk botu.")[:120],
        "description": (description or "")[:400],
        "banner": "#5865f2",
        "icon": (avatar or "🤖")[:8],
        "color": "#5865f2",
        "commands": [{"name": c["name"], "usage": c["name"], "desc": c.get("desc") or c["response"][:80]} for c in cmds],
        "custom_commands": cmds,
        "auto_replies": replies,
        "permissions": ["Mesajları oku"],
        "owner": user["username"],
        "token": token,
        "published": bool(publish),
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    CUSTOM_DIR.mkdir(parents=True, exist_ok=True)
    save_json_safe(_custom_path(bot_id), row)
    return {
        "id": bot_id,
        "name": label,
        "token": token,
        "published": bool(publish),
        "commands": row["commands"],
    }


def publish_custom(account: dict | None, bot_id: str, published: bool = True) -> dict[str, Any]:
    user = _require_account(account)
    bot = _load_custom(bot_id)
    if not bot:
        raise BotSystemError(404, "Bot bulunamadı.")
    if _fold(bot.get("owner")) != _fold(user.get("username")):
        raise BotSystemError(403, "Bu bot size ait değil.")
    bot["published"] = bool(published)
    save_json_safe(_custom_path(bot_id), bot)
    return {"id": bot_id, "published": bot["published"]}


def my_custom_bots(account: dict | None) -> list[dict[str, Any]]:
    user = _require_account(account)
    CUSTOM_DIR.mkdir(parents=True, exist_ok=True)
    rows = []
    for name, payload in list_json(CUSTOM_DIR):
        if not isinstance(payload, dict):
            continue
        if _fold(payload.get("owner")) != _fold(user.get("username")):
            continue
        bot = _load_custom(str(payload.get("id") or name))
        if bot:
            rows.append({
                "id": bot["id"], "name": bot["name"], "short": bot.get("short") or "",
                "published": bool(bot.get("published")), "token": bot.get("token") or "",
                "icon": bot.get("icon") or "🤖",
            })
    return rows


def commands_for_community(community_id: str) -> list[dict[str, Any]]:
    """Autocomplete için kurulu botların komutları."""
    out: list[dict[str, Any]] = []
    for bot_id in installed_ids(community_id):
        bot = get_bot(bot_id)
        if not bot:
            continue
        for cmd in bot.get("commands") or []:
            out.append({
                "bot_id": bot["id"],
                "bot_name": bot["name"],
                "icon": bot.get("icon") or "🤖",
                "name": cmd.get("name") or "",
                "usage": cmd.get("usage") or cmd.get("name") or "",
                "desc": cmd.get("desc") or "",
            })
        for cmd in bot.get("custom_commands") or []:
            out.append({
                "bot_id": bot["id"],
                "bot_name": bot["name"],
                "icon": bot.get("icon") or "🤖",
                "name": cmd.get("name") or "",
                "usage": cmd.get("name") or "",
                "desc": cmd.get("desc") or cmd.get("response", "")[:80],
            })
    return out


# ---- XP ----

def _xp_path(community_id: str) -> Path:
    return XP_DIR / f"{community_id}.json"


def _xp_store(community_id: str) -> dict[str, Any]:
    XP_DIR.mkdir(parents=True, exist_ok=True)
    data = read_json(_xp_path(community_id))
    return data if isinstance(data, dict) else {}


def _save_xp(community_id: str, store: dict) -> None:
    XP_DIR.mkdir(parents=True, exist_ok=True)
    save_json_safe(_xp_path(community_id), store)


def level_for(xp: int) -> int:
    level = 1
    need = LEVEL_BASE
    left = max(0, int(xp))
    while left >= need:
        left -= need
        level += 1
        need = LEVEL_BASE + (level - 1) * 50
    return level


def xp_progress(xp: int) -> dict[str, Any]:
    level = 1
    need = LEVEL_BASE
    left = max(0, int(xp))
    while left >= need:
        left -= need
        level += 1
        need = LEVEL_BASE + (level - 1) * 50
    return {"level": level, "xp": int(xp), "into": left, "need": need, "pct": int(100 * left / need) if need else 0}


def award_xp(community_id: str, username: str) -> dict[str, Any] | None:
    if not username:
        return None
    key = f"{community_id}:{_fold(username)}"
    now = _now()
    if now - _xp_cool.get(key, 0) < XP_COOLDOWN_SEC:
        return None
    _xp_cool[key] = now
    store = _xp_store(community_id)
    row = store.setdefault(_fold(username), {"username": username, "xp": 0})
    row["username"] = username
    row["xp"] = int(row.get("xp") or 0) + XP_PER_MESSAGE
    store[_fold(username)] = row
    _save_xp(community_id, store)
    return xp_progress(row["xp"])


def get_xp(community_id: str, username: str) -> dict[str, Any]:
    store = _xp_store(community_id)
    row = store.get(_fold(username)) or {"username": username, "xp": 0}
    progress = xp_progress(int(row.get("xp") or 0))
    progress["username"] = row.get("username") or username
    return progress


def leaderboard(community_id: str, limit: int = 10) -> list[dict[str, Any]]:
    store = _xp_store(community_id)
    rows = sorted(store.values(), key=lambda r: -int(r.get("xp") or 0))[: max(1, min(limit, 25))]
    out = []
    for i, row in enumerate(rows, 1):
        progress = xp_progress(int(row.get("xp") or 0))
        out.append({"rank": i, "username": row.get("username") or "", "xp": progress["xp"], "level": progress["level"]})
    return out


# ---- Moderasyon ----

def is_muted(community_id: str, username: str) -> bool:
    until = (_muted.get(community_id) or {}).get(_fold(username), 0)
    return until > _now()


def mute_user(community_id: str, username: str, seconds: float = 600) -> float:
    bucket = _muted.setdefault(community_id, {})
    until = _now() + max(60, seconds)
    bucket[_fold(username)] = until
    return until


def _mod_path(community_id: str) -> Path:
    return MOD_DIR / f"{community_id}.json"


def warn_user(community_id: str, username: str, by: str, reason: str) -> int:
    MOD_DIR.mkdir(parents=True, exist_ok=True)
    data = read_json(_mod_path(community_id))
    if not isinstance(data, dict):
        data = {"warns": {}}
    warns = data.setdefault("warns", {})
    key = _fold(username)
    rows = warns.setdefault(key, [])
    rows.append({"by": by, "reason": reason[:200], "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    warns[key] = rows
    data["warns"] = warns
    save_json_safe(_mod_path(community_id), data)
    return len(rows)


def warn_count(community_id: str, username: str) -> int:
    data = read_json(_mod_path(community_id))
    if not isinstance(data, dict):
        return 0
    return len((data.get("warns") or {}).get(_fold(username)) or [])


# ---- Çekiliş ----

def parse_duration(text: str) -> int | None:
    raw = str(text or "").strip().lower().replace(" ", "")
    match = re.fullmatch(r"(\d+)(s|sn|m|dk|h|sa|d|g)?", raw)
    if not match:
        return None
    amount = int(match.group(1))
    unit = match.group(2) or "m"
    mult = {"s": 1, "sn": 1, "m": 60, "dk": 60, "h": 3600, "sa": 3600, "d": 86400, "g": 86400}.get(unit, 60)
    seconds = amount * mult
    if seconds < 5 or seconds > 86400 * 7:
        return None
    return seconds


def start_giveaway(mid: str, channel: str, prize: str, seconds: int, host: str) -> dict[str, Any]:
    row = {
        "mid": mid,
        "channel": channel,
        "prize": prize[:120],
        "ends_at": _now() + seconds,
        "seconds": seconds,
        "host": host,
        "entrants": set(),
        "ended": False,
    }
    _giveaways[mid] = row
    return row


def join_giveaway(mid: str, username: str) -> tuple[bool, str, int]:
    row = _giveaways.get(mid)
    if not row or row.get("ended"):
        return False, "Çekiliş bulunamadı veya bitti.", 0
    if _now() >= float(row["ends_at"]):
        return False, "Çekiliş süresi doldu.", 0
    entrants: set = row["entrants"]
    key = _fold(username)
    if key in {_fold(x) for x in entrants}:
        return False, "Zaten katıldınız.", len(entrants)
    entrants.add(username)
    return True, "Çekilişe katıldınız!", len(entrants)


def finish_giveaway(mid: str) -> dict[str, Any] | None:
    row = _giveaways.get(mid)
    if not row or row.get("ended"):
        return None
    row["ended"] = True
    entrants = list(row["entrants"])
    winner = secrets.choice(entrants) if entrants else None
    return {"mid": mid, "channel": row["channel"], "prize": row["prize"], "winner": winner, "count": len(entrants)}


def giveaway_of(mid: str) -> dict[str, Any] | None:
    return _giveaways.get(mid)


# ---- Komut ayrıştırma ----

_CMD_RE = re.compile(r"^([/!])([\wçğıöşüÇĞİÖŞÜ-]+)\s*(.*)$", re.UNICODE)


def parse_command(text: str) -> tuple[str, str] | None:
    raw = str(text or "").strip()
    match = _CMD_RE.match(raw)
    if not match:
        return None
    name = match.group(2).casefold()
    # Türkçe normalize
    aliases = {
        "siralama": "sıralama",
        "cekilis": "çekiliş",
        "yardim": "yardım",
        "temizle": "temizle",
        "uyar": "uyar",
        "sustur": "sustur",
        "seviye": "seviye",
        "sor": "sor",
        "help": "yardım",
        "rank": "seviye",
        "leaderboard": "sıralama",
        "giveaway": "çekiliş",
        "clear": "temizle",
        "warn": "uyar",
        "mute": "sustur",
        "ban": "sustur",
    }
    name = aliases.get(name, name)
    return name, match.group(3).strip()


def mention_ai(text: str) -> str | None:
    raw = str(text or "")
    for pattern in (r"@AI\s*Asistan\b", r"@AI\b", r"@bcd-ai\b"):
        match = re.search(pattern, raw, re.IGNORECASE)
        if match:
            rest = (raw[: match.start()] + raw[match.end() :]).strip(" ,:")
            return rest or "Merhaba"
    return None


def ai_reply(prompt: str, username: str) -> str:
    """Çevrimdışı / anahtarsız akıllı şablon yanıt (test ve yerel kullanım)."""
    q = str(prompt or "").strip()
    low = q.casefold()
    if not q:
        return f"Merhaba {username}! Size nasıl yardımcı olabilirim? `/sor <mesaj>` yazabilirsiniz."
    if any(word in low for word in ("merhaba", "selam", "hey", "hi ")):
        return f"Merhaba {username}! BCD AI Asistan buradayım. Komutlar, sunucu ayarları veya fikirler için sorabilirsiniz."
    if any(word in low for word in ("komut", "yardım", "help", "ne yap")):
        return (
            "Kurulu botlara göre `/` yazarak komut önerilerini görebilirsiniz. "
            "Örnekler: `/seviye`, `/sıralama`, `/temizle 10`, `/çekiliş 1m Ödül`, `/sor …`."
        )
    if any(word in low for word in ("okey", "oyun", "müzik", "music")):
        return (
            "Oyun odasında Klasik Okey’i deneyebilir, sesli kanala katılıp Müzik Botu ile `/play` kullanabilirsiniz. "
            "Bot Sistemi’nden BCD Müzik/Radyo’yu sunucuya eklemeyi unutmayın."
        )
    if "?" in q or any(word in low for word in ("nasıl", "nedir", "ne ", "kim")):
        return (
            f"{username}, sorunuzu aldım: “{q[:180]}”. "
            "Kısa yanıt: sunucu ayarları sol menüden; bot komutları `/` ile; sesli sohbet 🔊 kanallarından açılır. "
            "Daha spesifik bir hedef yazarsanız adım adım yönlendirebilirim."
        )
    return (
        f"{username} için not: “{q[:200]}”. "
        "İsterseniz bunu bir görev maddesine çevirebilirim — hedefi, süreyi ve kimin sorumlu olacağını ekleyin."
    )


def progress_bar(pct: int, width: int = 12) -> str:
    filled = max(0, min(width, int(round(width * pct / 100))))
    return "█" * filled + "░" * (width - filled)


def reset_runtime() -> None:
    """Testler için bellek durumunu temizler."""
    _muted.clear()
    _xp_cool.clear()
    _giveaways.clear()
