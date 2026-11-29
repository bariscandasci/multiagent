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
ECON_DIR = ROOT / "data" / "bot_economy"

XP_PER_MESSAGE = 15
XP_PER_VOICE = 8
XP_COOLDOWN_SEC = 45
XP_VOICE_COOLDOWN_SEC = 120
LEVEL_BASE = 100
DAILY_REWARD = 150

STANDARD_PERMS = [
    "Kanal görüntüle", "Bağlantıları yerleştir", "Mesaj geçmişini oku", "Tepki ekle",
    "Konuş", "Mesaj gönder", "Dosya ekle", "Harici emojileri kullan", "Sese bağlan", "Ses etkinliğini kullan",
]
DATA_ACCESS = [
    {"title": "Mesaj metni", "desc": "Komutları işlemek ve otomatik yanıt vermek için gönderdiğiniz mesajları okur."},
    {"title": "Üye listesi", "desc": "Rol atama, sıralama ve destek taleplerinde üye adlarını görür."},
    {"title": "Çevrimiçi durum ve etkinlik", "desc": "Ses odası yoklaması ve aktiflik istatistikleri için durum bilgisini kullanabilir."},
]

OFFICIAL_BOTS: list[dict[str, Any]] = [
    {
        "id": "bcd-bot",
        "name": "BCD Bot",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Moderasyon",
        "filter": "Moderasyon",
        "short": "Hoş geldin, otomatik rol, tepki rolleri ve XP iskeleti.",
        "description": "Yeni üyelere hoş geldin kartı, otomatik rol, tepkiyle rol panelleri ve seviye botuyla birlikte çalışan temel otomasyon paketi.",
        "banner": "linear-gradient(135deg,#5865f2,#9b59b6)",
        "icon": "✨",
        "color": "#5865f2",
        "servers": 12840,
        "commands": [
            {"name": "/yardım", "usage": "/yardım", "desc": "Kurulu bot komutlarını listeler."},
            {"name": "/hosgeldin", "usage": "/hosgeldin", "desc": "Hoş geldin kartı önizlemesi."},
            {"name": "/rol-paneli", "usage": "/rol-paneli <emoji> <rol>", "desc": "Tepkiyle rol paneli oluşturur."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-roster",
        "name": "BCD Roster",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Seviye & Ekonomi",
        "filter": "Seviye & Ekonomi",
        "short": "Saatlik kadro, aktif üye sırası ve ses odası yoklaması.",
        "description": "Sesli kanallardaki aktif üyeleri listeler, saatlik etkinlik kadrosu çıkarır ve yoklama kartı üretir.",
        "banner": "linear-gradient(135deg,#0ea5e9,#6366f1)",
        "icon": "📋",
        "color": "#38bdf8",
        "servers": 4120,
        "commands": [
            {"name": "/kadro", "usage": "/kadro", "desc": "Çevrimiçi / aktif üye kadrosu."},
            {"name": "/yoklama", "usage": "/yoklama", "desc": "Sesli odalardaki üyeleri listeler."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-mod",
        "name": "BCD Mod",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Moderasyon",
        "filter": "Moderasyon",
        "short": "Ban, susturma, uyarı, temizleme ve denetim kaydı.",
        "description": "Moderasyon komutlarıyla sohbeti yönetin: mesaj silme, uyarı, susturma ve denetim özeti.",
        "banner": "linear-gradient(135deg,#c0392b,#e74c3c)",
        "icon": "🛡️",
        "color": "#e74c3c",
        "servers": 15600,
        "commands": [
            {"name": "/sil", "usage": "/sil <sayı>", "desc": "Son N mesajı siler (1–100)."},
            {"name": "/temizle", "usage": "/temizle <sayı>", "desc": "/sil ile aynı."},
            {"name": "/uyar", "usage": "/uyar @kullanıcı <sebep>", "desc": "Üyeye uyarı kaydı ekler."},
            {"name": "/sustur", "usage": "/sustur @kullanıcı", "desc": "Üyeyi metin kanalında susturur."},
            {"name": "/yardım", "usage": "/yardım", "desc": "Komut listesini gösterir."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-role",
        "name": "BCD Rol",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Moderasyon",
        "filter": "Moderasyon",
        "short": "Otomatik rol ve emoji tepkisiyle rol panelleri.",
        "description": "Katılım rolü ve tepki panelleriyle üyelere self-serve rol verir. /rol-paneli veya /roller tepki kullanın.",
        "banner": "linear-gradient(135deg,#8e44ad,#9b59b6)",
        "icon": "🎭",
        "color": "#9b59b6",
        "servers": 9340,
        "commands": [
            {"name": "/roller", "usage": "/roller", "desc": "Otomatik rol kurallarını listeler."},
            {"name": "/rol-paneli", "usage": "/rol-paneli <emoji> <rol>", "desc": "Tepki rol paneli açar."},
            {"name": "/roller katilim", "usage": "/roller katilim <rol>", "desc": "Yeni üyeye otomatik rol."},
            {"name": "/roller tepki", "usage": "/roller tepki <emoji> <rol>", "desc": "Tepki paneli."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-support",
        "name": "BCD Destek",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Destek & Çekiliş",
        "filter": "Destek & Çekiliş",
        "short": "Butonla ticket kanalı, transcript ve kapatma.",
        "description": "/ticket-kur ile Destek Talebi Aç paneli bırakın; basıldığında özel destek kanalı açılır. /kapat ile kapatın.",
        "banner": "linear-gradient(135deg,#2980b9,#3498db)",
        "icon": "🎫",
        "color": "#3498db",
        "servers": 7210,
        "commands": [
            {"name": "/ticket-kur", "usage": "/ticket-kur", "desc": "Destek paneli kartı bırakır."},
            {"name": "/ticket", "usage": "/ticket <konu>", "desc": "Manuel destek bileti açar."},
            {"name": "/kapat", "usage": "/kapat", "desc": "Açık bileti kapatır / duyurur."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-giveaway",
        "name": "BCD Çekiliş",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Destek & Çekiliş",
        "filter": "Destek & Çekiliş",
        "short": "Süreli çekiliş, Katıl butonu ve otomatik kazanan.",
        "description": "/cekilis veya /çekiliş ile geri sayımlı çekiliş başlatın; süre bitince kazanan otomatik seçilir.",
        "banner": "linear-gradient(135deg,#d35400,#e67e22)",
        "icon": "🎉",
        "color": "#e67e22",
        "servers": 11020,
        "commands": [
            {"name": "/cekilis", "usage": "/cekilis <süre> <ödül>", "desc": "Çekiliş başlatır (örn. 1m, 30s)."},
            {"name": "/çekiliş", "usage": "/çekiliş <süre> <ödül>", "desc": "Aynı komut (Türkçe)."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-level",
        "name": "BCD Seviye",
        "tag": "Resmi Bot",
        "kind": "official",
        "category": "Seviye & Ekonomi",
        "filter": "Seviye & Ekonomi",
        "short": "Mesaj/ses XP, sıralama tablosu ve seviye kartı.",
        "description": "Mesaj attıkça XP kazanın; /siralama ile liderlik tablosu, /seviye ile kendi kartınız.",
        "banner": "linear-gradient(135deg,#27ae60,#2ecc71)",
        "icon": "📈",
        "color": "#2ecc71",
        "servers": 18900,
        "commands": [
            {"name": "/seviye", "usage": "/seviye", "desc": "Rank kartı ve ilerleme çubuğu."},
            {"name": "/siralama", "usage": "/siralama", "desc": "Sunucu XP liderlik tablosu."},
            {"name": "/sıralama", "usage": "/sıralama", "desc": "Aynı komut (Türkçe)."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
]

FEATURED_COMMUNITY_BOTS: list[dict[str, Any]] = [
    {
        "id": "bcd-music",
        "name": "BCD Music",
        "tag": "Topluluk Botu",
        "kind": "community",
        "published": True,
        "category": "Müzik",
        "filter": "Müzik",
        "short": "Sesli kanalda müzik ve radyo.",
        "description": "Sesli kanala katılıp Müzik Botu paneli veya /play ile şarkı çalın.",
        "banner": "linear-gradient(135deg,#16a085,#1abc9c)",
        "icon": "🎵",
        "color": "#1abc9c",
        "servers": 22100,
        "commands": [
            {"name": "/play", "usage": "/play <şarkı>", "desc": "YouTube üzerinden çalar."},
            {"name": "/yardım", "usage": "/yardım", "desc": "Müzik komutları."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-guard",
        "name": "BCD Guard",
        "tag": "Topluluk Botu",
        "kind": "community",
        "published": True,
        "category": "Moderasyon",
        "filter": "Moderasyon",
        "short": "Anti-raid ve link koruması.",
        "description": "Şüpheli davet spam’i ve istenmeyen linkleri süzerek sunucuyu korur. /guard durum ile özet alın.",
        "banner": "linear-gradient(135deg,#1f2937,#ef4444)",
        "icon": "🔒",
        "color": "#f87171",
        "servers": 6400,
        "commands": [
            {"name": "/guard", "usage": "/guard durum", "desc": "Koruma durum özeti."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-stream",
        "name": "Stream Notify",
        "tag": "Topluluk Botu",
        "kind": "community",
        "published": True,
        "category": "Destek & Çekiliş",
        "filter": "Destek & Çekiliş",
        "short": "Kick / Twitch / YouTube canlı yayın bildirimi.",
        "description": "Bağlı yayıncı hesapları canlıya geçince kanala bildirim kartı düşürür. /yayin-ekle ile kanal bağlayın.",
        "banner": "linear-gradient(135deg,#7c3aed,#ec4899)",
        "icon": "📡",
        "color": "#c084fc",
        "servers": 3800,
        "commands": [
            {"name": "/yayin-ekle", "usage": "/yayin-ekle <platform> <ad>", "desc": "Yayıncı takibi ekler."},
            {"name": "/yayinlar", "usage": "/yayinlar", "desc": "Takip listesi."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-statup",
        "name": "StatUp",
        "tag": "Topluluk Botu",
        "kind": "community",
        "published": True,
        "category": "Seviye & Ekonomi",
        "filter": "Seviye & Ekonomi",
        "short": "Sunucu analiz ve grafik özeti.",
        "description": "Mesaj ve ses aktivitesini özetler. /istatistik ile haftalık özet kartı alın.",
        "banner": "linear-gradient(135deg,#0f766e,#22d3ee)",
        "icon": "📊",
        "color": "#2dd4bf",
        "servers": 2950,
        "commands": [
            {"name": "/istatistik", "usage": "/istatistik", "desc": "Haftalık aktivite özeti."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-economy",
        "name": "BCD Economy",
        "tag": "Topluluk Botu",
        "kind": "community",
        "published": True,
        "category": "Seviye & Ekonomi",
        "filter": "Seviye & Ekonomi",
        "short": "Sanal para, günlük ödül ve market.",
        "description": "Sunucu içi ekonomi: /gunluk ödül, /bakiye ve basit market alışverişi.",
        "banner": "linear-gradient(135deg,#ca8a04,#facc15)",
        "icon": "🪙",
        "color": "#fbbf24",
        "servers": 5100,
        "commands": [
            {"name": "/gunluk", "usage": "/gunluk", "desc": "Günlük ödül alır."},
            {"name": "/bakiye", "usage": "/bakiye", "desc": "Bakiyeyi gösterir."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
    {
        "id": "bcd-ai",
        "name": "BCD AI Studio",
        "tag": "Topluluk Botu",
        "kind": "community",
        "published": True,
        "category": "Yapay Zeka",
        "filter": "Yapay Zeka",
        "short": "LangGraph destekli özet, çeviri ve kod asistanı.",
        "description": "/sor, /ozet ve @AI Asistan ile kanal içinde yardım alın.",
        "banner": "linear-gradient(135deg,#1e3a5f,#5865f2)",
        "icon": "🤖",
        "color": "#818cf8",
        "servers": 8700,
        "commands": [
            {"name": "/sor", "usage": "/sor <mesaj>", "desc": "AI asistana soru sorar."},
            {"name": "/ozet", "usage": "/ozet", "desc": "Son mesajları özetler."},
            {"name": "@AI Asistan", "usage": "@AI Asistan <mesaj>", "desc": "Etiketleyerek sorun."},
        ],
        "permissions": STANDARD_PERMS,
        "data_access": DATA_ACCESS,
    },
]

_BY_ID = {bot["id"]: bot for bot in OFFICIAL_BOTS + FEATURED_COMMUNITY_BOTS}

# Bellek içi: susturma, XP soğuma, aktif çekilişler
_muted: dict[str, dict[str, float]] = {}  # community -> user -> until
_xp_cool: dict[str, float] = {}  # community:user -> last award
_xp_voice_cool: dict[str, float] = {}  # community:user -> last voice award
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


def _match_filter(bot: dict[str, Any], query: str, category: str) -> bool:
    q = _fold(query)
    cat = _fold(category)
    if q:
        blob = " ".join(str(bot.get(key) or "") for key in ("name", "short", "description", "category", "filter"))
        if q not in _fold(blob):
            return False
    if cat and cat not in {"all", "tümü", "tumu", ""}:
        aliases = {
            "moderasyon": ("moderasyon",),
            "müzik": ("müzik", "muzik"),
            "muzik": ("müzik", "muzik"),
            "seviye & ekonomi": ("seviye", "ekonomi", "xp"),
            "destek & çekiliş": ("destek", "çekiliş", "cekilis", "ticket"),
            "yapay zeka": ("yapay", "ai", "zeka"),
        }
        hay = _fold(str(bot.get("filter") or bot.get("category") or ""))
        wanted = aliases.get(cat, (cat,))
        if not any(token in hay or hay in token for token in wanted) and cat not in hay:
            return False
    return True


def official_catalog(query: str = "", category: str = "") -> list[dict[str, Any]]:
    return [dict(bot) for bot in OFFICIAL_BOTS if _match_filter(bot, query, category)]


def featured_catalog(query: str = "", category: str = "") -> list[dict[str, Any]]:
    return [dict(bot) for bot in FEATURED_COMMUNITY_BOTS if _match_filter(bot, query, category)]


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
        bot.setdefault("filter", bot.get("category") or "Topluluk")
        if _match_filter(bot, query, category):
            rows.append(bot)
    rows.sort(key=lambda b: _fold(b.get("name", "")))
    return rows


def catalog(query: str = "", category: str = "") -> dict[str, Any]:
    featured = featured_catalog(query, category)
    custom = community_catalog(query, category)
    # Öne çıkan + kullanıcı botları; id çakışmasında featured öncelikli
    seen = {bot["id"] for bot in featured}
    community = featured + [bot for bot in custom if bot.get("id") not in seen]
    return {
        "official": official_catalog(query, category),
        "community": community,
        "filters": ["Tümü", "Moderasyon", "Müzik", "Seviye & Ekonomi", "Destek & Çekiliş", "Yapay Zeka"],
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
    banner: str = "",
    system_prompt: str = "",
    permissions: list | None = None,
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
    prompt = str(system_prompt or "").strip()[:800]
    if prompt and not any(c["name"].casefold() in {"/sor", "!sor"} for c in cmds):
        cmds.append({"name": "/sor", "response": prompt[:200], "desc": "Sistem promptuna göre yanıtlar"})
    perms = [str(p)[:60] for p in (permissions or []) if str(p).strip()][:12] or list(STANDARD_PERMS[:6])
    banner_css = str(banner or "").strip()[:120] or "linear-gradient(135deg,#5865f2,#9b59b6)"
    row = {
        "id": bot_id,
        "name": label,
        "tag": "Bağımsız geliştirici",
        "kind": "community",
        "category": "Topluluk",
        "filter": "Topluluk",
        "short": (description or "Özel topluluk botu.")[:120],
        "description": (description or "")[:400],
        "system_prompt": prompt,
        "banner": banner_css,
        "icon": (avatar or "🤖")[:8],
        "color": "#5865f2",
        "servers": 1,
        "commands": [{"name": c["name"], "usage": c["name"], "desc": c.get("desc") or c["response"][:80]} for c in cmds],
        "custom_commands": cmds,
        "auto_replies": replies,
        "permissions": perms,
        "data_access": DATA_ACCESS,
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


def _bump_xp(community_id: str, username: str, amount: int) -> dict[str, Any]:
    store = _xp_store(community_id)
    row = store.setdefault(_fold(username), {"username": username, "xp": 0})
    row["username"] = username
    row["xp"] = int(row.get("xp") or 0) + max(0, int(amount))
    store[_fold(username)] = row
    _save_xp(community_id, store)
    return xp_progress(row["xp"])


def award_xp(community_id: str, username: str) -> dict[str, Any] | None:
    if not username:
        return None
    key = f"{community_id}:{_fold(username)}"
    now = _now()
    if now - _xp_cool.get(key, 0) < XP_COOLDOWN_SEC:
        return None
    _xp_cool[key] = now
    return _bump_xp(community_id, username, XP_PER_MESSAGE)


def award_voice_xp(community_id: str, username: str) -> dict[str, Any] | None:
    """Sesli odada kalan üyeler için daha seyrek XP."""
    if not username:
        return None
    key = f"{community_id}:{_fold(username)}"
    now = _now()
    if now - _xp_voice_cool.get(key, 0) < XP_VOICE_COOLDOWN_SEC:
        return None
    _xp_voice_cool[key] = now
    return _bump_xp(community_id, username, XP_PER_VOICE)


# ---- Ekonomi ----

def _econ_path(community_id: str) -> Path:
    return ECON_DIR / f"{community_id}.json"


def _econ_store(community_id: str) -> dict[str, Any]:
    ECON_DIR.mkdir(parents=True, exist_ok=True)
    data = read_json(_econ_path(community_id))
    return data if isinstance(data, dict) else {}


def economy_balance(community_id: str, username: str) -> int:
    store = _econ_store(community_id)
    row = store.get(_fold(username)) or {}
    return int(row.get("coins") or 0)


def economy_daily(community_id: str, username: str) -> tuple[bool, int, int]:
    """(ok, balance, gained). ok=False ise bugün zaten alınmış."""
    store = _econ_store(community_id)
    key = _fold(username)
    row = store.get(key) or {"username": username, "coins": 0, "daily_at": ""}
    day = time.strftime("%Y-%m-%d", time.gmtime())
    if str(row.get("daily_at") or "") == day:
        return False, int(row.get("coins") or 0), 0
    row["username"] = username
    row["coins"] = int(row.get("coins") or 0) + DAILY_REWARD
    row["daily_at"] = day
    store[key] = row
    ECON_DIR.mkdir(parents=True, exist_ok=True)
    save_json_safe(_econ_path(community_id), store)
    return True, int(row["coins"]), DAILY_REWARD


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
        "sil": "temizle",
        "uyar": "uyar",
        "sustur": "sustur",
        "seviye": "seviye",
        "sor": "sor",
        "ozet": "ozet",
        "help": "yardım",
        "rank": "seviye",
        "leaderboard": "sıralama",
        "giveaway": "çekiliş",
        "clear": "temizle",
        "warn": "uyar",
        "mute": "sustur",
        "ban": "sustur",
        "ticket-kur": "ticket-kur",
        "ticketkur": "ticket-kur",
        "rol-paneli": "rol-paneli",
        "rolpaneli": "rol-paneli",
        "hosgeldin": "hosgeldin",
        "kadro": "kadro",
        "yoklama": "yoklama",
        "gunluk": "gunluk",
        "bakiye": "bakiye",
        "guard": "guard",
        "istatistik": "istatistik",
        "yayin-ekle": "yayin-ekle",
        "yayinlar": "yayinlar",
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


def similar_bots(bot_id: str, limit: int = 3) -> list[dict[str, Any]]:
    bot = get_bot(bot_id)
    if not bot:
        return []
    cat = _fold(bot.get("filter") or bot.get("category") or "")
    pool = [dict(b) for b in OFFICIAL_BOTS + FEATURED_COMMUNITY_BOTS if b["id"] != bot_id]
    same = [b for b in pool if cat and cat in _fold(b.get("filter") or b.get("category") or "")]
    rest = [b for b in pool if b not in same]
    out = (same + rest)[: max(1, min(limit, 6))]
    for item in out:
        item.pop("data_access", None)
    return out


def reset_runtime() -> None:
    """Testler için bellek durumunu temizler."""
    _muted.clear()
    _xp_cool.clear()
    _xp_voice_cool.clear()
    _giveaways.clear()
