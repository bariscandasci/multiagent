"""Topluluklar (sunucular), roller ve yetkiler.

Her topluluk bir belgedir: `data/topluluklar/<id>.json` (DATABASE_URL doluysa
communities / community_roles / community_members / community_channels tabloları).
Varsayılan topluluk "bcd" (ComWit): mevcut kanallar ona aittir, kurucu
hesabı onun sahibidir ve kayıtlı her çalışan otomatik olarak üyesidir.

Yetki kuralları:
- Bir işlem, kullanıcının o topluluktaki rolünün yetkisine bakar.
- Kimse kendi rütbesine eşit ya da üstündeki birine dokunamaz, kendi rütbesine
  eşit ya da üstünde bir rol veremez. Sahip (owner) rolü devredilemez.
"""

from __future__ import annotations

import hashlib
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

from config import ROOT, admin_credentials
from tools.json_store import json_lock, list_json, read_json, save_json_safe

DIR = ROOT / "data" / "topluluklar"
# all_communities() için bilinen topluluk kimlikleri (ilk çağrıda okunur).
_known_ids: set[str] | None = None
DEFAULT_ID = "bcd"
DEFAULT_NAME = "ComWit"
ID_RE = re.compile(r"^(bcd|c-[a-f0-9]{10})$")
CHANNEL_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,31}$")
SEPARATOR = ":"
MAX_COMMUNITIES_PER_USER = 10
MAX_CHANNELS = 40
MAX_ROLES = 20
# 3D odada bot masası için ayrılmış yer sayısı.
MAX_BOTS = 8
BOT_COLORS = ("#7dd3fc", "#c4b5fd", "#86efac", "#fca5a5", "#fcd34d", "#f9a8d4", "#a5b4fc", "#5eead4")
# Topluluk takviye eşikleri: Seviye 1/2/3
BOOST_GOALS = (2, 7, 14)
MAX_BOOST_LEVEL = 3


def boost_level_for(count: int) -> int:
    level = 0
    for index, goal in enumerate(BOOST_GOALS, start=1):
        if int(count or 0) >= goal:
            level = index
    return min(level, MAX_BOOST_LEVEL)


# Seviyeye göre gerçek avantajlar (sunucu ve istemci aynı tabloyu kullanır).
BOOST_PERKS = {
    0: {"upload_mb": 25, "audio_kbps": 64, "video": "480p/30fps", "video_height": 480, "fps": 30, "share_kbps": 1500, "animated_icon": False, "role_gradient": False, "office_pack": False, "animated_banner": False, "custom_invite": False},
    1: {"upload_mb": 25, "audio_kbps": 128, "video": "720p/60fps", "video_height": 720, "fps": 60, "share_kbps": 3000, "animated_icon": True, "role_gradient": False, "office_pack": False, "animated_banner": False, "custom_invite": False},
    2: {"upload_mb": 50, "audio_kbps": 256, "video": "1080p/60fps", "video_height": 1080, "fps": 60, "share_kbps": 6000, "animated_icon": True, "role_gradient": True, "office_pack": True, "animated_banner": False, "custom_invite": False},
    3: {"upload_mb": 100, "audio_kbps": 384, "video": "1080p/60fps", "video_height": 1080, "fps": 60, "share_kbps": 8000, "animated_icon": True, "role_gradient": True, "office_pack": True, "animated_banner": True, "custom_invite": True},
}


def perks_for_level(level: int) -> dict:
    return dict(BOOST_PERKS[max(0, min(MAX_BOOST_LEVEL, int(level or 0)))])


def perks_for(community_id: str) -> dict:
    doc = load(community_id)
    return perks_for_level(boost_level_for(int((doc or {}).get("boost_count") or 0)) if doc else 0)


def boost_total(doc: dict) -> int:
    return sum(max(0, int(row.get("count") or 0)) for row in (doc.get("boosts") or {}).values() if isinstance(row, dict))


def boost_view(doc: dict) -> dict:
    count = max(0, int(doc.get("boost_count") or 0))
    level = boost_level_for(count)
    next_goal = BOOST_GOALS[level] if level < MAX_BOOST_LEVEL else BOOST_GOALS[-1]
    prev_goal = BOOST_GOALS[level - 1] if level > 0 else 0
    span = max(1, next_goal - prev_goal)
    progress = 1.0 if level >= MAX_BOOST_LEVEL else max(0.0, min(1.0, (count - prev_goal) / span))
    return {
        "boost_count": count,
        "boost_level": level,
        "boost_goals": list(BOOST_GOALS),
        "boost_next": next_goal if level < MAX_BOOST_LEVEL else None,
        "boost_progress": round(progress, 4),
        "boosters": sorted(
            ({"username": row["username"], "name": row.get("name") or row["username"], "avatar": row.get("avatar") or "", "count": int(row.get("count") or 0), "at": row.get("at") or ""}
             for row in (doc.get("boosts") or {}).values() if isinstance(row, dict) and int(row.get("count") or 0) > 0),
            key=lambda row: row["at"], reverse=True,
        )[:60],
        "boost_perks": perks_for_level(level),
    }

PERMISSION_GROUPS = (
    ("Genel Sunucu Yönetimi", (
        ("manage_server", "Sunucu ayarları", "Sunucu adı, ikonu ve genel ayarları düzenleme"),
        ("manage_channels", "Kanal oluşturma / silme", "Metin, ses ve 3D oda kanallarını yönetme"),
        ("manage_roles", "Rol atama ve rol yönetimi", "Kendi sırasının altındaki rolleri oluşturma ve üyelere verme"),
        ("create_invites", "Davet bağlantısı oluşturma", "Sunucuya yeni üye davet etme"),
        ("view_audit_log", "Etkinlik günlüğünü görüntüleme", "Sunucu moderasyon kayıtlarını inceleme"),
    )),
    ("Üye Moderasyonu", (
        ("kick_members", "Üye atma (Kick)", "Üyeyi sunucudan çıkarma"),
        ("ban_members", "Üye yasaklama (Ban)", "Üyeyi sunucudan kalıcı yasaklama"),
        ("timeout_members", "Üye susturma (Timeout / Mute)", "Üyeyi süreli susturma"),
        ("view_members", "Üye listesini görüntüleme", "Sunucu üyelerini ve rollerini görme"),
    )),
    ("Metin & Sohbet İzinleri", (
        ("send_messages", "Mesaj gönderme ve dosya/görsel paylaşma", "Metin kanallarına yazma ve dosya ekleme"),
        ("delete_messages", "Mesaj silme", "Başkalarının mesajlarını temizleme"),
        ("pin_channels", "Mesaj ve kanal sabitleme (Pin)", "Mesajları ve kanalları herkese görünür sabitleme"),
    )),
    ("Ses, Ekran Paylaşımı & Botlar", (
        ("connect_voice", "Sesli kanallara katılma ve konuşma", "Sesli kanallara girme ve mikrofonla konuşma"),
        ("share_screen", "Ekran paylaşımı ve kamera açma", "Sesli kanalda ekran paylaşma ve kamera yayını"),
        ("moderate_voice", "Sesli kanal moderasyonu", "Üyeleri seslide susturma, sağırlaştırma veya odadan taşıma"),
        ("use_bot_commands", "Bot komutlarını kullanma", "/randevu, müzik botu vb. komutları çalıştırma"),
        ("manage_bots", "Bot ve randevu yönetimi", "Berber randevu taleplerini onaylama/reddetme ve bot ayarlarını yönetme"),
    )),
)
PERMISSIONS = tuple(key for _, rows in PERMISSION_GROUPS for key, _, _ in rows)
PERMISSION_LABELS = {key: label for _, rows in PERMISSION_GROUPS for key, label, _ in rows}
PERMISSION_INFO = {key: info for _, rows in PERMISSION_GROUPS for key, _, info in rows}
# Herkese varsayılan açık temel yetkiler (üyeler sohbet eder, seste konuşur, bot komutu kullanır).
BASIC_PERMISSIONS = ("send_messages", "connect_voice", "share_screen", "use_bot_commands")
BUILTIN_ROLES = (
    {"id": "owner", "name": "Kurucu", "color": "#e8c99a", "rank": 100, "permissions": list(PERMISSIONS), "builtin": True},
    {"id": "admin", "name": "Yönetici", "color": "#f04747", "rank": 80, "permissions": list(PERMISSIONS), "builtin": True},
    {"id": "moderator", "name": "Moderatör", "color": "#3ba55d", "rank": 50, "permissions": ["kick_members", "timeout_members", "delete_messages", "view_members", "moderate_voice", *BASIC_PERMISSIONS], "builtin": True},
    {"id": "member", "name": "Üye", "color": "#b5bac1", "rank": 10, "permissions": list(BASIC_PERMISSIONS), "builtin": True},
)
_guard = threading.RLock()
_cache: dict[str, dict] = {}

# ---- Keşfet ----
CATEGORIES = (
    "Education", "Technology", "Gaming", "Community",
    "Music", "Entertainment", "Science & Technology",
    "Content Creator", "Anime & Manga", "Movies & TV", "Other",
)
MAX_DESCRIPTION = 300
# Vitrinde bu sayıdan az gerçek topluluk varsa örnek topluluklar da gösterilir.
SHOWCASE_MIN = 8
# Örnek topluluklar ilk "Katıl"da gerçek (herkese açık) topluluğa dönüşür; kimlik sabittir.
FEATURED = (
    {"slug": "yazilim-ai", "name": "Yazılım & AI Geliştiricileri", "category": "Science & Technology",
     "description": "Python, JavaScript ve yapay zeka projeleri üzerine kod incelemesi, mimari tartışmaları ve haftalık hackathon'lar.",
     "banner": "linear-gradient(135deg, #5865f2, #00a8fc)", "seed_members": 1284, "seed_online": 213},
    {"slug": "okey-kulubu", "name": "Oyun & Okey Kulübü", "category": "Gaming",
     "description": "Akşam Okey masaları, turnuvalar ve masa oyunu sohbetleri. Yeni başlayanlara kurallar kanalında yardım edilir.",
     "banner": "linear-gradient(135deg, #248046, #57f287)", "seed_members": 842, "seed_online": 97},
    {"slug": "espor-fps", "name": "E-Spor & FPS Topluluğu", "category": "Gaming",
     "description": "Valorant, CS2 ve diğer FPS oyunlarında takım arkadaşı bulun, maç analizleri yapın, haftalık lig maçlarına katılın.",
     "banner": "linear-gradient(135deg, #ed4245, #faa61a)", "seed_members": 2310, "seed_online": 388},
    {"slug": "muzik-ureticileri", "name": "Müzik Üreticileri", "category": "Music",
     "description": "Beat yapımı, miks ve mastering ipuçları; parçanızı paylaşın, geri bildirim alın, ortak projeler başlatın.",
     "banner": "linear-gradient(135deg, #eb459e, #9b84ee)", "seed_members": 615, "seed_online": 54},
    {"slug": "anime-manga", "name": "Anime & Manga Kulübü", "category": "Anime & Manga",
     "description": "Sezonun animeleri, manga önerileri ve izleme partileri. Spoiler kanalları ayrı tutulur.",
     "banner": "linear-gradient(135deg, #9b84ee, #f47fff)", "seed_members": 978, "seed_online": 121},
    {"slug": "film-dizi", "name": "Film & Dizi Sohbeti", "category": "Movies & TV",
     "description": "Vizyondaki filmler, dizi teorileri ve haftalık ortak izleme geceleri.",
     "banner": "linear-gradient(135deg, #faa61a, #ed4245)", "seed_members": 433, "seed_online": 38},
    {"slug": "ogrenme-alani", "name": "Birlikte Öğrenme Alanı", "category": "Education",
     "description": "Sınav hazırlığı, dil öğrenme ve pomodoro odaları. Sesli kanallarda sessiz çalışma seansları.",
     "banner": "linear-gradient(135deg, #00a8fc, #23a55a)", "seed_members": 721, "seed_online": 66},
    {"slug": "icerik-ureticileri", "name": "İçerik Üreticileri", "category": "Content Creator",
     "description": "YouTube, Twitch ve podcast üreticileri için kurgu, küçük resim ve büyüme taktikleri.",
     "banner": "linear-gradient(135deg, #f0b232, #eb459e)", "seed_members": 356, "seed_online": 29},
)


class CommunityError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        self.status = status
        self.detail = detail
        super().__init__(detail)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _fold(value: object) -> str:
    return str(value or "").strip().casefold()


def _path(community_id: str) -> Path:
    return DIR / f"{community_id}.json"


def _invite() -> str:
    return "BCD-" + secrets.token_hex(4).upper()


def _label(value: object, field: str, low: int = 2, high: int = 40) -> str:
    text = " ".join(str(value or "").split())
    if len(text) < low or len(text) > high or any(ord(char) < 32 for char in text):
        raise CommunityError(422, f"{field} {low} ile {high} karakter arasında olmalı.")
    return text


def _slug(value: str) -> str:
    folds = str.maketrans({"ı": "i", "İ": "i", "ş": "s", "Ş": "s", "ğ": "g", "Ğ": "g", "ü": "u", "Ü": "u", "ö": "o", "Ö": "o", "ç": "c", "Ç": "c"})
    text = " ".join(str(value or "").split()).translate(folds).casefold()
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")[:32]


def reset_cache() -> None:
    global _known_ids
    with _guard:
        _cache.clear()
        _known_ids = None


LEGACY_DEFAULT_NAMES = {"bcd technologies", "bcd technologies resmi"}


def _normalize(doc: dict) -> dict:
    # Ana topluluğun eski kayıtlı adı (BCD TECHNOLOGIES) yeni ürün adıyla değişir; başka toplulukların adlarına dokunulmaz.
    if doc.get("id") == DEFAULT_ID and str(doc.get("name") or "").strip().casefold() in LEGACY_DEFAULT_NAMES:
        doc["name"] = DEFAULT_NAME
    doc.setdefault("roles", [])
    doc.setdefault("members", [])
    doc.setdefault("channels", [])
    doc.setdefault("bots", [])
    doc.setdefault("installed_bots", [])
    doc.setdefault("categories", [])
    # Ana topluluk: davet kodu olmadan kaydolanlar (otomatik üyelik yok). Boş liste = herkes üye (eski davranış).
    doc["restricted"] = [str(item) for item in (doc.get("restricted") or []) if str(item or "").strip()] if isinstance(doc.get("restricted"), list) else []
    doc.setdefault("member_settings", {})
    doc.setdefault("role_rules", {"join_role": "", "reactions": []})
    boosts = doc.get("boosts") if isinstance(doc.get("boosts"), dict) else None
    if boosts is None:  # eski kayıtlar: yalnız kullanıcı bazlı takviye olayları taşınır; sabit sayaç (örn. 55) yok sayılır
        boosts = {}
        for row in doc.get("boosters") if isinstance(doc.get("boosters"), list) else []:
            if not isinstance(row, dict) or not str(row.get("username") or "").strip():
                continue
            key = str(row["username"]).casefold()
            entry = boosts.setdefault(key, {"username": str(row["username"]), "name": str(row.get("name") or row["username"])[:60], "avatar": "", "count": 0, "at": str(row.get("at") or "")[:40]})
            entry["count"] += max(1, int(row.get("amount") or 1))
    doc["boosts"] = {
        str(k): {"username": str(v.get("username") or k)[:40], "name": str(v.get("name") or v.get("username") or k)[:60], "avatar": str(v.get("avatar") or "")[:300],
                 "count": max(0, int(v.get("count") or 0)), "at": str(v.get("at") or "")[:40]}
        for k, v in boosts.items() if isinstance(v, dict) and int(v.get("count") or 0) > 0
    }
    doc["boost_count"] = boost_total(doc)
    doc["boost_level"] = boost_level_for(doc["boost_count"])
    boosters = doc.get("boosters") if isinstance(doc.get("boosters"), list) else []
    cleaned_boosters = []
    for row in boosters[-80:]:
        if not isinstance(row, dict):
            continue
        user = str(row.get("username") or "").strip()[:40]
        if not user:
            continue
        cleaned_boosters.append({
            "username": user,
            "name": str(row.get("name") or user).strip()[:60],
            "at": str(row.get("at") or "")[:40],
            "amount": max(1, int(row.get("amount") or 1)),
        })
    doc["boosters"] = cleaned_boosters
    builtin = {role["id"]: role for role in BUILTIN_ROLES}
    custom = [role for role in doc["roles"] if isinstance(role, dict) and role.get("id") not in builtin]
    overrides = doc.get("role_overrides") if isinstance(doc.get("role_overrides"), dict) else {}
    roles = []
    for base in BUILTIN_ROLES:
        role = dict(base)
        patch = overrides.get(base["id"]) if base["id"] != "owner" and isinstance(overrides.get(base["id"]), dict) else None
        if patch:  # hazır rollerin renk / ad / yetki düzenlemeleri kalıcıdır
            if re.fullmatch(r"#[0-9a-fA-F]{6}", str(patch.get("color") or "")):
                role["color"] = patch["color"]
            if re.fullmatch(r"#[0-9a-fA-F]{6}", str(patch.get("color2") or "")):
                role["color2"] = patch["color2"]
            if isinstance(patch.get("name"), str) and 2 <= len(patch["name"]) <= 24:
                role["name"] = patch["name"]
            if isinstance(patch.get("permissions"), list):
                role["permissions"] = [perm for perm in PERMISSIONS if perm in patch["permissions"]]
        roles.append(role)
    for role in custom:  # yeni temel yetkiler eski özel rollere bir kez eklenir; sonra ayarlanabilir
        if not role.get("basic_v"):
            role["permissions"] = [perm for perm in PERMISSIONS if perm in set(role.get("permissions") or []) | set(BASIC_PERMISSIONS)]
            role["basic_v"] = 1
    doc["role_overrides"] = overrides
    doc["roles"] = roles + custom
    doc["audit"] = [row for row in (doc.get("audit") if isinstance(doc.get("audit"), list) else []) if isinstance(row, dict) and row.get("id")][-AUDIT_MAX:]
    doc["automod"] = clean_automod(doc.get("automod"))
    from tools import events_bot as _events

    _events.clean_state(doc)
    doc["bans"] = [
        {"username": str(row["username"]), "name": str(row.get("name") or row["username"])[:60], "reason": str(row.get("reason") or "")[:200],
         "by": str(row.get("by") or "")[:40], "at": str(row.get("at") or "")[:40]}
        for row in (doc.get("bans") if isinstance(doc.get("bans"), list) else []) if isinstance(row, dict) and row.get("username")
    ]
    timeouts = doc.get("timeouts") if isinstance(doc.get("timeouts"), dict) else {}
    doc["timeouts"] = {str(k): v for k, v in timeouts.items() if isinstance(v, dict) and float(v.get("until") or 0) > 0}
    doc["members"] = [item for item in doc["members"] if isinstance(item, dict) and item.get("username")]
    doc["channels"] = [
        _access_view(item) for item in doc["channels"] if isinstance(item, dict) and item.get("name")
    ]
    doc["bots"] = [item for item in doc["bots"] if isinstance(item, dict) and item.get("id")]
    doc["installed_bots"] = [item for item in doc["installed_bots"] if isinstance(item, dict) and item.get("id")]
    cats = []
    for item in doc.get("categories") or []:
        if not isinstance(item, dict) or not item.get("id") or not item.get("name"):
            continue
        cats.append({
            "id": str(item["id"])[:24],
            "name": str(item["name"]).strip()[:40],
            "collapsed": bool(item.get("collapsed")),
        })
    doc["categories"] = cats
    rules = doc.get("role_rules") if isinstance(doc.get("role_rules"), dict) else {}
    reactions = rules.get("reactions") if isinstance(rules.get("reactions"), list) else []
    doc["role_rules"] = {
        "join_role": str(rules.get("join_role") or "").strip()[:20],
        "reactions": [
            {
                "mid": str(row.get("mid") or "")[:40],
                "emoji": str(row.get("emoji") or "")[:16],
                "role_id": str(row.get("role_id") or "")[:20],
                "channel": str(row.get("channel") or "")[:80],
            }
            for row in reactions
            if isinstance(row, dict) and row.get("emoji") and row.get("role_id")
        ][:40],
    }
    prefs = doc.get("member_settings") if isinstance(doc.get("member_settings"), dict) else {}
    cleaned_prefs = {}
    for key, value in prefs.items():
        if not isinstance(value, dict):
            continue
        notify = str(value.get("notify") or "all")
        if notify not in {"all", "mentions", "mute"}:
            notify = "all"
        cleaned_prefs[str(key)] = {
            "notify": notify,
            "allow_dm": bool(value.get("allow_dm", True)),
            "show_activity": bool(value.get("show_activity", True)),
        }
    doc["member_settings"] = cleaned_prefs
    return doc


def _access_view(row: dict) -> dict:
    """Kanal erişim alanlarını (kilit / roller / limit / ses meta) tutarlı hale getirir."""
    import json as _json

    roles = row.get("allowed_roles") or []
    if isinstance(roles, str):
        try:
            roles = _json.loads(roles or "[]")
        except Exception:
            roles = []
    if not isinstance(roles, list):
        roles = []
    try:
        limit = int(row.get("max_users") if row.get("max_users") is not None else row.get("user_limit") or 0)
    except (TypeError, ValueError):
        limit = 0
    try:
        bitrate = int(row.get("bitrate") or 64)
    except (TypeError, ValueError):
        bitrate = 64
    if bitrate not in (64, 128, 256, 384):
        bitrate = 64
    locked = bool(row.get("is_locked") or row.get("is_private"))
    out = dict(row)
    out["is_locked"] = locked
    out["is_private"] = locked
    out["allowed_roles"] = [str(item) for item in roles if str(item or "").strip()]
    out["max_users"] = max(0, min(99, limit))
    out["user_limit"] = out["max_users"]
    out["bitrate"] = bitrate
    out["is_stage"] = bool(row.get("is_stage"))
    out["is_temp_generator"] = bool(row.get("is_temp_generator"))
    out["is_temporary"] = bool(row.get("is_temporary"))
    out["owner_id"] = str(row.get("owner_id") or "")[:64]
    out["chat_enabled"] = True if row.get("chat_enabled") is None else bool(row.get("chat_enabled"))
    out["category_id"] = str(row.get("category_id") or "").strip()[:24]
    out["overrides"] = clean_overrides(row.get("overrides"))
    return out


CHANNEL_PUBLIC_KEYS = (
    "key", "name", "label", "kind", "is_locked", "is_private", "allowed_roles",
    "max_users", "user_limit", "bitrate", "is_stage", "is_temp_generator",
    "is_temporary", "owner_id", "chat_enabled", "category_id", "overrides",
)

# Kanal ayarlarındaki üç durumlu izinler. 1 = izin ver, -1 = reddet, 0 = miras.
CHANNEL_PERM_IDS = frozenset({
    "view", "members", "invite", "manage", "perms", "hooks",
    "send", "manage_msg", "pin", "embed", "attach", "history", "mention",
    "emoji", "sticker", "react", "slow_bypass", "thread", "private_thread",
    "thread_send", "thread_manage",
})
# Kurucu kanalı kaybetmesin diye yalnız bunlar kanal reddini aşar.
CHANNEL_PERM_BYPASS = frozenset({"view", "manage", "perms", "hooks", "invite"})


def channel_public(row: dict) -> dict:
    """İstemciye giden kanal özeti."""
    view = _access_view(row)
    return {key: view.get(key) for key in CHANNEL_PUBLIC_KEYS if key in view or key in {"key", "name", "label", "kind"}}


def _default_doc() -> dict:
    creds = admin_credentials()
    return _normalize({
        "id": DEFAULT_ID,
        "name": DEFAULT_NAME,
        "icon": "",
        "invite_code": "",
        "owner": creds[0] if creds else "",
        "agents_enabled": True,
        "created_at": "",
        "members": [],
        "channels": [],
    })


def load(community_id: str) -> dict | None:
    if not ID_RE.fullmatch(str(community_id or "")):
        return None
    with _guard:
        if community_id in _cache:
            return _cache[community_id]
        doc = read_json(_path(community_id))
        if not isinstance(doc, dict):
            doc = _default_doc() if community_id == DEFAULT_ID else None
        if doc is not None:
            doc = _normalize(doc)
            if community_id == DEFAULT_ID:
                creds = admin_credentials()
                doc["owner"] = creds[0] if creds else doc.get("owner", "")
            _cache[community_id] = doc
        return doc


def _save(doc: dict) -> None:
    with _guard:
        stored = dict(doc)
        stored["roles"] = [role for role in doc["roles"] if not role.get("builtin")]
        save_json_safe(_path(doc["id"]), stored)
        _cache[doc["id"]] = doc
        if _known_ids is not None:
            _known_ids.add(doc["id"])


def all_communities() -> list[dict]:
    global _known_ids
    with _guard:
        # Topluluk listesi bir kez okunur; yeni topluluklar _save ile eklenir.
        if _known_ids is None:
            found = {DEFAULT_ID}
            for name, payload in list_json(DIR):
                if isinstance(payload, dict) and ID_RE.fullmatch(str(payload.get("id") or name)):
                    found.add(str(payload.get("id") or name))
            _known_ids = found
        ids = set(_known_ids)
        return [doc for doc in (load(item) for item in sorted(ids, key=lambda value: (value != DEFAULT_ID, value))) if doc]


# ---- Üyelik ve yetki ----

def _role(doc: dict, role_id: str) -> dict:
    for role in doc["roles"]:
        if role["id"] == role_id:
            return role
    return next(role for role in doc["roles"] if role["id"] == "member")


def member_role(doc: dict, account: dict | None) -> dict | None:
    """Kullanıcının bu topluluktaki rolü; üye değilse None."""
    if not account:
        return None
    username = str(account.get("username") or "")
    if not username:
        return None
    if _fold(username) == _fold(doc.get("owner")) or (doc["id"] == DEFAULT_ID and account.get("role") == "founder"):
        return _role(doc, "owner")
    for item in doc["members"]:
        if _fold(item["username"]) == _fold(username):
            return _role(doc, str(item.get("role") or "member"))
    if doc["id"] == DEFAULT_ID:
        if any(_fold(name) == _fold(username) for name in doc.get("restricted", [])):
            return None  # davet kodsuz kayıt: ana topluluğa otomatik girmez
        return _role(doc, "member")
    return None


def default_blocked(username: str, role: str = "") -> bool:
    """Kullanıcı ana topluluktan dışlanmış mı (davet kodsuz kayıt, henüz kodla girmedi)? Kurucu hiçbir zaman."""
    if role == "founder" or not str(username or "").strip():
        return False
    doc = load(DEFAULT_ID)
    return bool(doc) and any(_fold(name) == _fold(username) for name in doc.get("restricted", []))


def set_default_access(username: str, allowed: bool) -> None:
    """Ana topluluğa girişi kapatır (allowed=False) ya da açar."""
    name = str(username or "").strip()
    if not name:
        return
    with json_lock(_path(DEFAULT_ID)):
        doc = load(DEFAULT_ID)
        if doc is None:
            return
        kept = [item for item in doc.get("restricted", []) if _fold(item) != _fold(name)]
        if not allowed:
            kept.append(name)
        if kept != doc.get("restricted", []):
            doc["restricted"] = kept
            _save(doc)


def find_by_invite(code: str) -> dict | None:
    """Davet koduna uyan (ana topluluk dışı) topluluk; yoksa None."""
    wanted = str(code or "").strip().upper()
    if len(wanted) < 4:
        return None
    for doc in all_communities():
        if doc["id"] == DEFAULT_ID or not doc.get("invite_code"):
            continue
        if secrets.compare_digest(doc["invite_code"].upper(), wanted):
            return doc
    return None


def can(doc: dict, account: dict | None, permission: str) -> bool:
    role = member_role(doc, account)
    return bool(role) and (role["id"] == "owner" or permission in role.get("permissions", []))


def lacks(community_id: str, account: dict | None, permission: str) -> bool:
    """Üyeyse ve rolünde bu yetki yoksa True. Üye olmayanlar başka kontrollerle zaten elenir."""
    doc = load(community_id)
    if doc is None:
        return False
    role = member_role(doc, account)
    return role is not None and not can(doc, account, permission)


def _require(doc: dict | None, account: dict | None, permission: str | None = None) -> tuple[dict, dict]:
    if doc is None:
        raise CommunityError(404, "Topluluk bulunamadı.")
    role = member_role(doc, account)
    if role is None:
        raise CommunityError(403, "Bu topluluğun üyesi değilsiniz.")
    if permission and not can(doc, account, permission):
        raise CommunityError(403, "Bu işlem için yetkiniz yok.")
    return doc, role


def _require_account(account: dict | None) -> dict:
    if not account or not account.get("username"):
        raise CommunityError(401, "Topluluklar için giriş yapın.")
    return account


def is_member_username(community_id: str, username: str, role: str = "") -> bool:
    doc = load(community_id)
    if doc is None:
        return False
    return member_role(doc, {"username": username, "role": role}) is not None


# ---- Kanal anahtarları (gerçek zamanlı sohbet) ----

def channel_key(community_id: str, name: str) -> str:
    return name if community_id == DEFAULT_ID else f"{community_id}{SEPARATOR}{name}"


def split_channel_key(key: str) -> tuple[str, str]:
    text = str(key or "")
    if SEPARATOR in text:
        community_id, _, name = text.partition(SEPARATOR)
        return community_id, name
    return DEFAULT_ID, text


def channel_kind(key: str) -> str:
    """Kanal türü ("text" / "voice"); yoksa boş."""
    community_id, name = split_channel_key(key)
    if community_id == DEFAULT_ID:
        if name == "room":
            return "voice"
        from api.db import list_channels

        return next((item["kind"] for item in list_channels() if item["name"] == name), "")
    doc = load(community_id)
    if doc is None:
        return ""
    return next((item["kind"] for item in doc["channels"] if item["name"] == name), "")


def may_delete_message(key: str, username: str, role: str = "") -> bool:
    community_id, _ = split_channel_key(key)
    doc = load(community_id)
    return doc is not None and can(doc, {"username": username, "role": role}, "delete_messages")


def channel_row(key: str) -> dict | None:
    """Kanal kaydı (erişim alanlarıyla); yoksa None."""
    community_id, name = split_channel_key(key)
    if community_id == DEFAULT_ID:
        from api.db import list_channels

        row = next((item for item in list_channels() if item["name"] == name), None)
        return _access_view(row) if row else None
    doc = load(community_id)
    if doc is None:
        return None
    row = next((item for item in doc["channels"] if item["name"] == name), None)
    return _access_view({**row, "key": channel_key(doc["id"], name)}) if row else None


def may_use_channel(key: str, username: str, role: str = "") -> bool:
    community_id, name = split_channel_key(key)
    account = {"username": username, "role": role}
    if community_id == DEFAULT_ID:
        if default_blocked(username, role):
            return False
        row = channel_row(key)
        doc = load(DEFAULT_ID)
        member = member_role(doc, account) if doc else None
        if member is None and role != "founder":
            if row and (row.get("allowed_roles") or row.get("is_locked") or explicit_perm(row, None, "view") is False):
                return False
        return may_view_channel_row(row, member, account)
    doc = load(community_id)
    if doc is None or not any(channel["name"] == name for channel in doc["channels"]):
        return False
    member = member_role(doc, account)
    if member is None:
        return False
    row = next((item for item in doc["channels"] if item["name"] == name), None)
    return may_view_channel_row(_access_view(row or {}), member, account)


def clean_overrides(raw: object) -> dict:
    """Rol → izin → -1|1. Sıfır (miras) ve bilinmeyen anahtarlar saklanmaz."""
    import json as _json

    if isinstance(raw, str):
        try:
            raw = _json.loads(raw or "{}")
        except Exception:
            raw = {}
    if not isinstance(raw, dict):
        return {}
    cleaned: dict[str, dict[str, int]] = {}
    for role_id, perms in raw.items():
        rid = str(role_id or "").strip()[:24]
        if not rid or rid == "owner" or not isinstance(perms, dict):
            continue
        bucket: dict[str, int] = {}
        for perm, value in perms.items():
            pid = str(perm or "").strip()
            if pid not in CHANNEL_PERM_IDS:
                continue
            try:
                flag = int(value)
            except (TypeError, ValueError):
                continue
            if flag in (-1, 1):
                bucket[pid] = flag
        if bucket:
            cleaned[rid] = bucket
    return cleaned


def explicit_perm(row: dict | None, member: dict | None, perm: str):
    """Kanal geçersiz kılması: True izin, False ret, None miras."""
    overrides = (row or {}).get("overrides") or {}
    if not isinstance(overrides, dict):
        overrides = {}
    role_id = str((member or {}).get("id") or "")
    role_map = overrides.get(role_id) if role_id else None
    if isinstance(role_map, dict) and perm in role_map:
        return int(role_map[perm]) == 1
    everyone = overrides.get("@everyone")
    if isinstance(everyone, dict) and perm in everyone:
        return int(everyone[perm]) == 1
    return None


def _overwrites_bypass(member: dict | None, account: dict | None) -> bool:
    if account and str(account.get("role") or "") == "founder":
        return True
    return bool(member and member.get("id") == "owner")


def channel_allows(row: dict | None, member: dict | None, account: dict | None, perm: str, default: bool = True) -> bool:
    """Kanal izni. Kurucu görünürlük ve ayar izinlerinde reddi aşar; mesaj izinlerinde aşmaz."""
    if perm in CHANNEL_PERM_BYPASS and _overwrites_bypass(member, account):
        return True
    decision = explicit_perm(row, member, perm)
    if decision is None:
        return default
    return decision


def may_view_channel_row(row: dict | None, member: dict | None, account: dict | None) -> bool:
    if _overwrites_bypass(member, account):
        return True
    decision = explicit_perm(row, member, "view")
    if decision is False:
        return False
    if decision is True:
        return True
    if not row:
        return True
    allowed = row.get("allowed_roles") or []
    if allowed:
        return _role_allowed(row, member or {})
    if row.get("is_locked"):
        return False
    return True


def actor_allows(key: str, username: str, role: str, perm: str, default: bool = True) -> bool:
    community_id, _ = split_channel_key(key)
    doc = load(community_id)
    account = {"username": username, "role": role}
    member = member_role(doc, account) if doc and username else None
    return channel_allows(channel_row(key) or {}, member, account, perm, default=default)


def view_lock_from_raw(raw: object, doc: dict) -> tuple[bool | None, list[str] | None]:
    """@everyone görüntüleme ret/izin ise kilit ve rol listesini üretir."""
    if not isinstance(raw, dict):
        return None, None
    everyone = raw.get("@everyone")
    if not isinstance(everyone, dict) or "view" not in everyone:
        return None, None
    try:
        flag = int(everyone.get("view") or 0)
    except (TypeError, ValueError):
        flag = 0
    if flag != -1:
        return False, []
    allowed: list[str] = []
    for role_id, perms in raw.items():
        rid = str(role_id or "").strip()
        if not rid or rid in {"@everyone", "owner"} or not isinstance(perms, dict):
            continue
        try:
            view = int(perms.get("view") or 0)
        except (TypeError, ValueError):
            view = 0
        if view == 1:
            allowed.append(rid)
    return True, _clean_roles(allowed, doc)


def _role_allowed(row: dict, member: dict) -> bool:
    """allowed_roles boşsa herkese açık; aksi halde seçili roller (+ kurucu her zaman)."""
    if not row:
        return True
    allowed = row.get("allowed_roles") or []
    if not allowed:
        return True
    if member.get("id") == "owner":
        return True
    return member.get("id") in allowed


def may_manage_channel_access(account: dict | None, community_id: str) -> bool:
    """Kilit / izin / limit ayarlamak için manage_channels veya kurucu gerekir."""
    doc = load(community_id)
    if doc is None or not account:
        return False
    return can(doc, account, "manage_channels")


# ---- Görünüm ----

def _role_view(role: dict) -> dict:
    return {key: role.get(key) for key in ("id", "name", "color", "color2", "rank", "permissions", "builtin")}


def summary(doc: dict, account: dict | None) -> dict:
    role = member_role(doc, account)
    view = {
        "id": doc["id"],
        "name": doc["name"],
        "icon": doc.get("icon") or "",
        "default": doc["id"] == DEFAULT_ID,
        "agents_enabled": bool(doc.get("agents_enabled")),
        "is_public": bool(doc.get("is_public")),
        "category": doc.get("category") or "Other",
        "description": doc.get("description") or "",
        "banner_url": doc.get("banner_url") or "",
        "member_count": _member_count(doc),
        "role": _role_view(role) if role else None,
        "permissions": [perm for perm in PERMISSIONS if can(doc, account, perm)],
    }
    view.update(boost_view(doc))
    return view


def _channels(doc: dict) -> list[dict]:
    if doc["id"] == DEFAULT_ID:
        from api.db import list_channels

        return [{**_access_view(item), "key": item["name"]} for item in list_channels()]
    return [{**_access_view(item), "key": channel_key(doc["id"], item["name"])} for item in doc["channels"]]


def _people(doc: dict) -> list[dict]:
    from api.auth import clean_avatar, founder_profile, load_store

    creds = admin_credentials()
    accounts: dict[str, dict] = {}
    if creds:
        profile = founder_profile()
        accounts[_fold(creds[0])] = {
            "username": creds[0], "name": profile["name"], "title": profile["title"], "role": "founder",
            "avatar": clean_avatar(profile.get("avatar")),
        }
    for user in load_store()["users"]:
        if isinstance(user, dict) and user.get("username") and not user.get("disabled"):
            accounts[_fold(user["username"])] = {
                "username": user["username"], "name": user.get("name") or user["username"], "title": user.get("title") or "", "role": "employee",
                "avatar": clean_avatar(user.get("avatar")),
            }
    if doc["id"] == DEFAULT_ID:
        blocked = {_fold(name) for name in doc.get("restricted", [])}
        candidates = [item for key, item in accounts.items() if key not in blocked]
    else:
        names = [doc.get("owner")] + [item["username"] for item in doc["members"]]
        candidates = [accounts[_fold(name)] for name in names if _fold(name) in accounts]
    people = []
    seen = set()
    for account in candidates:
        if _fold(account["username"]) in seen:
            continue
        seen.add(_fold(account["username"]))
        role = member_role(doc, account)
        if role:
            people.append({
                "username": account["username"], "name": account["name"], "title": account["title"],
                "avatar": account.get("avatar") or "", "role": role["id"], "rank": role["rank"],
            })
    people.sort(key=lambda item: (-item["rank"], item["name"].casefold()))
    return people


def detail(community_id: str, account: dict | None) -> dict:
    doc, _ = _require(load(community_id), _require_account(account) if community_id != DEFAULT_ID else account)
    view = summary(doc, account)
    people = _people(doc)
    can_view = can(doc, account, "view_members") or can(doc, account, "manage_roles") or can(doc, account, "kick_members")
    if can_view:
        members = people
    else:
        # Yetkisiz üye yalnız kendini görür; tam liste API yanıtına konmaz.
        me = _fold((account or {}).get("username") or "")
        members = [row for row in people if _fold(row.get("username")) == me] if me else []
    me_key = _fold((account or {}).get("username") or "")
    my_settings = (doc.get("member_settings") or {}).get(me_key) or {
        "notify": "all", "allow_dm": True, "show_activity": True,
    }
    view.update({
        "channels": _channels(doc),
        "categories": list(doc.get("categories") or []),
        "roles": [_role_view(role) for role in sorted(doc["roles"], key=lambda item: -item["rank"])],
        "members": members,
        "members_hidden": not can_view,
        "permission_labels": PERMISSION_LABELS,
        "permission_info": PERMISSION_INFO,
        "permission_groups": [{"title": title, "items": [{"key": key, "label": label, "info": info} for key, label, info in rows]} for title, rows in PERMISSION_GROUPS],
        "my_settings": my_settings,
        "role_rules": dict(doc.get("role_rules") or {"join_role": "", "reactions": []}),
    })
    if can(doc, account, "manage_bots") and any(str(item.get("id")) == "bcd-barber" for item in doc.get("installed_bots", [])):
        from tools import barber as _barber

        view["barber_pending"] = _barber.pending_count(doc["id"])  # kalıcı bekleyen talepler (berber çevrimdışıyken gelenler dahil)
    now = time.time()
    boost_by_user = {key: int(row.get("count") or 0) for key, row in (doc.get("boosts") or {}).items()}
    for row in view["members"]:
        count = boost_by_user.get(_fold(row.get("username")), 0)
        if count:
            row["booster"] = count
    if can(doc, account, "manage_server"):
        view["automod"] = dict(doc["automod"])
        from tools import events_bot as _events

        view["events"] = [_events.event_view(row) for row in doc["events"]]
        view["events_bot"] = _events.bot_status(doc)
    if can(doc, account, "ban_members") or can(doc, account, "manage_server"):
        view["bans"] = [dict(row) for row in doc.get("bans") or []]
    timeouts = doc.get("timeouts") or {}
    if can_view:
        for row in view["members"]:
            until = float((timeouts.get(_fold(row.get("username"))) or {}).get("until") or 0)
            if until > now:
                row["timeout_until"] = until
    mine_until = float((timeouts.get(me_key) or {}).get("until") or 0)
    view["my_timeout_until"] = mine_until if mine_until > now else 0
    managing = can(doc, account, "manage_server")
    view["bots"] = [_bot_view(bot, managing) for bot in doc["bots"]]
    try:
        from tools.bot_system import installed_view

        view["installed_bots"] = installed_view(doc["id"])
    except Exception:
        view["installed_bots"] = []
    if managing:
        code = doc.get("invite_code") or ""
        if doc["id"] == DEFAULT_ID:
            # Ana topluluğun daveti ekip davet koludur (belgede saklanmaz).
            from api.auth import current_invite_code

            code = current_invite_code().strip()
        elif not code:
            # Kodu olmayan eski topluluğa tembelce yeni kod ver; böylece Davetler sayfası boş kalmaz.
            with json_lock(_path(doc["id"])):
                doc["invite_code"] = code = _invite()
                _save(doc)
        view["invite_code"] = code
    return view


def _bot_view(bot: dict, with_prompt: bool) -> dict:
    view = {key: str(bot.get(key) or "") for key in ("id", "name", "role", "color")}
    if with_prompt:
        view["prompt"] = str(bot.get("prompt") or "")
    return view


def add_bot(account: dict | None, community_id: str, name: str, role: str = "", prompt: str = "") -> dict:
    """Topluluğa 3D odada masası olan bir yapay zeka botu ekler (sahip/yönetici)."""
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    label = _label(name, "Bot adı", 2, 32)
    job = str(role or "").strip()[:48]
    directive = str(prompt or "").strip()[:2000]
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        if len(doc["bots"]) >= MAX_BOTS:
            raise CommunityError(422, f"Bir toplulukta en fazla {MAX_BOTS} bot olabilir.")
        if any(_fold(bot.get("name")) == _fold(label) for bot in doc["bots"]):
            raise CommunityError(409, "Bu adla bir bot zaten var.")
        used = {bot.get("color") for bot in doc["bots"]}
        color = next((item for item in BOT_COLORS if item not in used), BOT_COLORS[len(doc["bots"]) % len(BOT_COLORS)])
        bot = {"id": "bot-" + secrets.token_hex(5), "name": label, "role": job, "prompt": directive, "color": color, "created_at": _now()}
        doc["bots"].append(bot)
        _save(doc)
    return _bot_view(bot, True)


def remove_bot(account: dict | None, community_id: str, bot_id: str) -> None:
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        remaining = [bot for bot in doc["bots"] if bot.get("id") != bot_id]
        if len(remaining) == len(doc["bots"]):
            raise CommunityError(404, "Bot bulunamadı.")
        doc["bots"] = remaining
        _save(doc)


def list_for(account: dict | None) -> list[dict]:
    return [summary(doc, account) for doc in all_communities() if member_role(doc, account) is not None]


# ---- İşlemler ----

def create(account: dict | None, name: str, icon: str = "") -> dict:
    account = _require_account(account)
    label = _label(name, "Topluluk adı")
    owned = [doc for doc in all_communities() if doc["id"] != DEFAULT_ID and _fold(doc.get("owner")) == _fold(account["username"])]
    if len(owned) >= MAX_COMMUNITIES_PER_USER:
        raise CommunityError(403, "En fazla 10 topluluk oluşturabilirsiniz.")
    doc = _normalize({
        "id": "c-" + secrets.token_hex(5),
        "name": label,
        "icon": _icon(icon),
        "invite_code": _invite(),
        "owner": account["username"],
        # Ajanlar ortak API kotasını kullanır; yeni toplulukta kapalı başlar, BCD kurucusu açar.
        "agents_enabled": False,
        "created_at": _now(),
        "members": [{"username": account["username"], "role": "owner", "joined_at": _now()}],
        "channels": [
            {"name": "genel", "label": "genel", "kind": "text"},
            {"name": "sohbet", "label": "Sohbet", "kind": "voice"},
        ],
    })
    with json_lock(_path(doc["id"])):
        _save(doc)
    return summary(doc, account)


def _is_animated(attachment_ref: str) -> bool:
    from tools.attachments import load_attachment

    record = load_attachment(attachment_ref) or {}
    return str(record.get("mime") or "").lower() == "image/gif" or str(record.get("name") or "").lower().endswith(".gif")


def _icon(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    from tools.attachments import load_attachment

    record = load_attachment(text)
    if not record or record.get("kind") != "image":
        raise CommunityError(422, "İkon bir görsel olmalı.")
    return text


def join(account: dict | None, code: str) -> dict:
    account = _require_account(account)
    wanted = str(code or "").strip().upper()
    if len(wanted) < 4:
        raise CommunityError(422, "Davet kodu geçersiz.")
    doc = find_by_invite(wanted)
    if doc is not None:
        add_member(doc, account)
        return summary(doc, account)
    # Ekip davet kodu ana topluluğa girişi açar (davet kodsuz kaydolanlar sonradan da girebilir).
    from api.auth import current_invite_code

    if secrets.compare_digest(wanted, current_invite_code().strip().upper()):
        set_default_access(account["username"], True)
        return summary(load(DEFAULT_ID), account)
    raise CommunityError(404, "Bu davet koduyla bir topluluk bulunamadı.")


def add_member(doc: dict, account: dict) -> None:
    """Hesabı topluluğa üye yapar (zaten üyeyse dokunmaz)."""
    if is_banned(doc, account.get("username")):
        raise CommunityError(403, "Bu topluluktan yasaklandınız.")
    with json_lock(_path(doc["id"])):
        if member_role(doc, account) is None:
            doc["members"].append({"username": account["username"], "role": "member", "joined_at": _now()})
            apply_join_role(doc, account["username"])
            _save(doc)


def apply_boost(account: dict | None, community_id: str, amount: int = 1) -> dict:
    """Üye cüzdanındaki takviye hakkını bu topluluğa basar; seviye atlanırsa leveled_up=True döner."""
    from tools import boost_wallet

    user = _require_account(account)
    doc, _ = _require(load(community_id), user)
    add = max(1, min(14, int(amount or 1)))
    try:
        boost_wallet.take(user["username"], add)
    except boost_wallet.WalletError as exc:
        raise CommunityError(exc.status, exc.detail) from exc
    try:
        with json_lock(_path(doc["id"])):
            doc = load(community_id) or doc
            before = int(doc.get("boost_level") or 0)
            row = doc["boosts"].setdefault(_fold(user["username"]), {"username": user["username"], "name": str(user.get("name") or user["username"]), "avatar": str(user.get("avatar") or ""), "count": 0, "at": ""})
            row["count"] = int(row.get("count") or 0) + add
            row["name"] = str(user.get("name") or user["username"])
            row["avatar"] = str(user.get("avatar") or "")
            row["at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
            doc["boost_count"] = boost_total(doc)
            doc["boost_level"] = boost_level_for(doc["boost_count"])
            _save(doc)
    except Exception:
        boost_wallet.give_back(user["username"], add)  # kayıt başarısızsa hak iade edilir
        raise
    log_event(community_id, "boost_add", "settings", user, "Takviye", f"{_by(user)}, sunucuya {add} takviye yaptı", {"adet": add, "toplam": doc["boost_count"]})
    view = summary(doc, user)
    view["leveled_up"] = doc["boost_level"] > before
    view["previous_level"] = before
    return view


def withdraw_boost(account: dict | None, community_id: str, amount: int | None = None) -> dict:
    """Üye kendi aktif takviyesini geri çeker (hak cüzdana döner); seviye düşebilir."""
    from tools import boost_wallet

    user = _require_account(account)
    doc, _ = _require(load(community_id), user)
    with json_lock(_path(doc["id"])):
        doc = load(community_id) or doc
        row = doc["boosts"].get(_fold(user["username"]))
        have = int((row or {}).get("count") or 0)
        if have <= 0:
            raise CommunityError(404, "Bu sunucuda aktif takviyeniz yok.")
        take = have if not amount else max(1, min(have, int(amount)))
        row["count"] = have - take
        if row["count"] <= 0:
            doc["boosts"].pop(_fold(user["username"]), None)
        doc["boost_count"] = boost_total(doc)
        doc["boost_level"] = boost_level_for(doc["boost_count"])
        _save(doc)
    boost_wallet.give_back(user["username"], take)
    log_event(community_id, "boost_remove", "settings", user, "Takviye", f"{_by(user)}, sunucudan {take} takviyesini geri çekti", {"adet": take, "toplam": doc["boost_count"]})
    return summary(doc, user)


def upload_limit_bytes(community_id: str | None) -> int:
    """Topluluk seviyesine göre dosya yükleme sınırı (topluluk bağlamı yoksa genel sınır)."""
    from tools.attachments import MAX_BYTES

    if not community_id:
        return MAX_BYTES
    return int(perks_for(community_id)["upload_mb"]) * 1024 * 1024


def update(
    account: dict | None,
    community_id: str,
    name: str | None = None,
    icon: str | None = None,
    is_public: bool | None = None,
    category: str | None = None,
    description: str | None = None,
    banner_url: str | None = None,
) -> dict:
    doc, _ = _require(load(community_id), account, "manage_server")
    with json_lock(_path(doc["id"])):
        if name is not None:
            if doc["id"] == DEFAULT_ID:
                raise CommunityError(403, "Ana topluluğun adı değiştirilemez.")
            doc["name"] = _label(name, "Topluluk adı")
        if icon is not None:
            new_icon = _icon(icon)
            if new_icon and _is_animated(new_icon) and not perks_for_level(int(doc.get("boost_level") or 0))["animated_icon"]:
                raise CommunityError(403, "Hareketli sunucu logosu için sunucunun Seviye 1'e ulaşması gerekir.")
            doc["icon"] = new_icon
        if category is not None:
            if category not in CATEGORIES:
                raise CommunityError(422, "Geçersiz kategori.")
            doc["category"] = category
        if description is not None:
            doc["description"] = " ".join(str(description).split())[:MAX_DESCRIPTION]
        if banner_url is not None:
            new_banner = _icon(banner_url)
            if new_banner and _is_animated(new_banner) and not perks_for_level(int(doc.get("boost_level") or 0))["animated_banner"]:
                raise CommunityError(403, "Hareketli sunucu afişi için sunucunun Seviye 3'e ulaşması gerekir.")
            doc["banner_url"] = new_banner
        if is_public is not None:
            if is_public and len(doc.get("description") or "") < 10:
                raise CommunityError(422, "Keşfet'te yayınlamak için en az 10 karakterlik bir açıklama yazın.")
            doc["is_public"] = bool(is_public)
        _save(doc)
    return summary(doc, account)


def _featured_id(slug: str) -> str:
    return "c-" + hashlib.sha1(("featured:" + slug).encode("utf-8")).hexdigest()[:10]


def _member_count(doc: dict) -> int:
    if doc["id"] == DEFAULT_ID:
        # Giriş kapalıyken kayıtlı kişi olmayabilir; kurucu her zaman üyedir.
        return max(1, len(_people(doc)))
    names = {_fold(doc.get("owner"))} | {_fold(item["username"]) for item in doc["members"]}
    return len(names - {""})


def _online_count(doc: dict, online: set[str]) -> int:
    if doc["id"] == DEFAULT_ID:
        return sum(1 for person in _people(doc) if _fold(person["username"]) in online)
    names = {_fold(doc.get("owner"))} | {_fold(item["username"]) for item in doc["members"]}
    return len(names & online)


def _card(doc: dict, account: dict | None, online: set[str]) -> dict:
    return {
        "id": doc["id"],
        "name": doc["name"],
        "icon": doc.get("icon") or "",
        "banner_url": doc.get("banner_url") or "",
        "banner": "",
        "description": doc.get("description") or "",
        "category": doc.get("category") or "Other",
        "verified": doc["id"] == DEFAULT_ID or bool(doc.get("featured")),
        "members": _member_count(doc),
        "online": _online_count(doc, online),
        "joined": member_role(doc, account) is not None,
        "example": False,
    }


def discover(account: dict | None, online: set[str] | None = None) -> dict:
    """Keşfet vitrini: herkese açık topluluklar; azsa örnek topluluklarla tamamlanır."""
    online = {_fold(name) for name in (online or set())}
    cards = [_card(doc, account, online) for doc in all_communities() if doc.get("is_public") or doc["id"] == DEFAULT_ID]
    official = next((card for card in cards if card["id"] == DEFAULT_ID), None)
    if official:
        official["name"] = "ComWit Resmi"
        official["category"] = "Science & Technology"
        official["description"] = official["description"] or (
            "ComWit resmi topluluğu: duyurular, AI ajanlarıyla çalışma, sesli toplantılar ve 3D ofis."
        )
        official["banner"] = "linear-gradient(135deg, #1e1f22, #5865f2)"
    if len(cards) < SHOWCASE_MIN:
        present = {card["id"] for card in cards}
        for item in FEATURED:
            if len(cards) >= SHOWCASE_MIN:
                break
            community_id = _featured_id(item["slug"])
            if community_id in present:
                continue
            cards.append({
                "id": community_id, "name": item["name"], "icon": "", "banner_url": "", "banner": item["banner"],
                "description": item["description"], "category": item["category"], "verified": True,
                "members": item["seed_members"], "online": item["seed_online"], "joined": False, "example": True,
            })
    cards.sort(key=lambda card: (card["id"] != DEFAULT_ID, card["example"], -card["online"], -card["members"], card["name"].casefold()))
    return {"categories": list(CATEGORIES), "communities": cards}


def join_public(account: dict | None, community_id: str) -> dict:
    """Keşfet'ten katılım: herkese açık topluluğa davet kodu olmadan üye olur.

    Örnek topluluk ilk katılımda gerçek, herkese açık bir topluluk olarak kurulur.
    """
    account = _require_account(account)
    doc = load(community_id)
    created = doc is None
    if doc is None:
        template = next((item for item in FEATURED if _featured_id(item["slug"]) == community_id), None)
        if template is None:
            raise CommunityError(404, "Topluluk bulunamadı.")
        creds = admin_credentials()
        doc = _normalize({
            "id": community_id, "name": template["name"], "icon": "", "invite_code": _invite(),
            "owner": creds[0] if creds else account["username"], "agents_enabled": False, "created_at": _now(),
            "members": [], "is_public": True, "featured": True, "category": template["category"],
            "description": template["description"], "banner_url": "",
            "channels": [
                {"name": "genel", "label": "genel", "kind": "text"},
                {"name": "sohbet", "label": "Sohbet", "kind": "voice"},
            ],
        })
    elif doc["id"] != DEFAULT_ID and not doc.get("is_public") and member_role(doc, account) is None:
        raise CommunityError(403, "Bu topluluk Keşfet'te yayınlanmıyor; davet koduyla katılın.")
    if is_banned(doc, account.get("username")):
        raise CommunityError(403, "Bu topluluktan yasaklandınız.")
    with json_lock(_path(doc["id"])):
        joining = doc["id"] != DEFAULT_ID and member_role(doc, account) is None
        if joining:
            doc["members"].append({"username": account["username"], "role": "member", "joined_at": _now()})
            apply_join_role(doc, account["username"])
        if joining or created:
            _save(doc)
    return summary(doc, account)


def regenerate_invite(account: dict | None, community_id: str) -> str:
    doc, _ = _require(load(community_id), account, None)
    if not (can(doc, account, "manage_server") or can(doc, account, "create_invites")):
        raise CommunityError(403, "Bu işlem için yetkiniz yok.")
    if doc["id"] == DEFAULT_ID:
        raise CommunityError(422, "Ana topluluğa katılım ekip davet koduyla yapılır.")
    with json_lock(_path(doc["id"])):
        doc["invite_code"] = _invite()
        _save(doc)
    return doc["invite_code"]


def set_agents(account: dict | None, community_id: str, enabled: bool) -> dict:
    if not account or account.get("role") != "founder":
        raise CommunityError(403, "Ajanları yalnız BCD kurucusu açıp kapatabilir.")
    doc = load(community_id)
    if doc is None:
        raise CommunityError(404, "Topluluk bulunamadı.")
    with json_lock(_path(doc["id"])):
        doc["agents_enabled"] = bool(enabled) or doc["id"] == DEFAULT_ID
        _save(doc)
    return summary(doc, account)


def _category_id(doc: dict, category_id: str | None) -> str:
    wanted = str(category_id or "").strip()
    if not wanted:
        return ""
    known = {item["id"] for item in doc.get("categories") or []}
    if wanted not in known:
        raise CommunityError(422, "Kategori bulunamadı.")
    return wanted


def add_category(account: dict | None, community_id: str, name: str) -> dict:
    doc, _ = _require(load(community_id), account, "manage_channels")
    if doc["id"] == DEFAULT_ID:
        raise CommunityError(403, "Ana toplulukta kategori yönetilmez.")
    label = _label(name, "Kategori adı", 2, 40)
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        if len(doc.get("categories") or []) >= 20:
            raise CommunityError(403, "Kategori sınırına ulaşıldı.")
        row = {"id": "cat-" + secrets.token_hex(4), "name": label, "collapsed": False}
        doc.setdefault("categories", []).append(row)
        _save(doc)
    return row


def patch_category(account: dict | None, community_id: str, category_id: str, name: str | None = None, collapsed: bool | None = None) -> dict:
    doc, _ = _require(load(community_id), account, "manage_channels")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        row = next((item for item in doc.get("categories") or [] if item["id"] == category_id), None)
        if row is None:
            raise CommunityError(404, "Kategori bulunamadı.")
        if name is not None:
            row["name"] = _label(name, "Kategori adı", 2, 40)
        if collapsed is not None:
            row["collapsed"] = bool(collapsed)
        _save(doc)
        return dict(row)


def remove_category(account: dict | None, community_id: str, category_id: str) -> None:
    doc, _ = _require(load(community_id), account, "manage_channels")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        before = len(doc.get("categories") or [])
        doc["categories"] = [item for item in doc.get("categories") or [] if item["id"] != category_id]
        if len(doc["categories"]) == before:
            raise CommunityError(404, "Kategori bulunamadı.")
        for channel in doc.get("channels") or []:
            if channel.get("category_id") == category_id:
                channel["category_id"] = ""
        _save(doc)


def update_my_settings(
    account: dict | None,
    community_id: str,
    notify: str | None = None,
    allow_dm: bool | None = None,
    show_activity: bool | None = None,
) -> dict:
    user = _require_account(account)
    doc, _ = _require(load(community_id), user)
    key = _fold(user["username"])
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        current = dict((doc.get("member_settings") or {}).get(key) or {
            "notify": "all", "allow_dm": True, "show_activity": True,
        })
        if notify is not None:
            value = str(notify).strip().lower()
            if value not in {"all", "mentions", "mute"}:
                raise CommunityError(422, "Bildirim ayarı geçersiz.")
            current["notify"] = value
        if allow_dm is not None:
            current["allow_dm"] = bool(allow_dm)
        if show_activity is not None:
            current["show_activity"] = bool(show_activity)
        doc.setdefault("member_settings", {})[key] = current
        _save(doc)
        return dict(current)


def apply_join_role(doc: dict, username: str) -> None:
    """Yeni üyeye role_rules.join_role atanır (varsa)."""
    role_id = str((doc.get("role_rules") or {}).get("join_role") or "").strip()
    if not role_id or role_id in {"owner", "member"}:
        return
    if not any(role.get("id") == role_id for role in doc.get("roles") or []):
        return
    for member in doc.get("members") or []:
        if _fold(member.get("username")) == _fold(username) and member.get("role") != "owner":
            member["role"] = role_id
            return


def apply_reaction_role(community_id: str, channel: str, mid: str, emoji: str, username: str) -> str | None:
    """Tepki kuralına uyan rolü üyeye verir; atanan rol id'sini döner."""
    doc = load(community_id)
    if doc is None or not username:
        return None
    rules = (doc.get("role_rules") or {}).get("reactions") or []
    match = next(
        (
            row for row in rules
            if row.get("emoji") == emoji
            and (not row.get("mid") or row.get("mid") == mid)
            and (not row.get("channel") or row.get("channel") == channel)
        ),
        None,
    )
    if not match:
        return None
    role_id = str(match.get("role_id") or "")
    if not role_id or role_id == "owner":
        return None
    if not any(role.get("id") == role_id for role in doc.get("roles") or []):
        return None
    with json_lock(_path(doc["id"])):
        fresh = load(doc["id"]) or doc
        for member in fresh.get("members") or []:
            if _fold(member.get("username")) == _fold(username) and member.get("role") != "owner":
                if member.get("role") == role_id:
                    return role_id
                member["role"] = role_id
                _save(fresh)
                return role_id
        # Ana toplulukta members listesi olmayabilir
        if fresh["id"] == DEFAULT_ID:
            return None
    return None


def set_role_rules(
    account: dict | None,
    community_id: str,
    join_role: str | None = None,
    reactions: list | None = None,
) -> dict:
    doc, _ = _require(load(community_id), account, "manage_roles")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        rules = dict(doc.get("role_rules") or {"join_role": "", "reactions": []})
        if join_role is not None:
            value = str(join_role or "").strip()
            if value and value != "member" and not any(role.get("id") == value for role in doc["roles"]):
                raise CommunityError(422, "Katılım rolü bulunamadı.")
            if value == "owner":
                raise CommunityError(422, "Kurucu rolü otomatik atanamaz.")
            rules["join_role"] = "" if value in {"", "member"} else value
        if reactions is not None:
            cleaned = []
            for row in reactions:
                if not isinstance(row, dict):
                    continue
                role_id = str(row.get("role_id") or "").strip()
                emoji = str(row.get("emoji") or "").strip()[:16]
                if not role_id or not emoji or role_id == "owner":
                    continue
                if not any(role.get("id") == role_id for role in doc["roles"]):
                    raise CommunityError(422, f"Bilinmeyen rol: {role_id}")
                cleaned.append({
                    "mid": str(row.get("mid") or "")[:40],
                    "emoji": emoji,
                    "role_id": role_id,
                    "channel": str(row.get("channel") or "")[:80],
                })
            rules["reactions"] = cleaned[:40]
        doc["role_rules"] = rules
        _save(doc)
        return dict(rules)


def _parse_channel_kind(kind: object) -> tuple[str, dict]:
    """Tür string'inden stored kind + meta bayrakları."""
    folded = " ".join(str(kind or "").split()).casefold()
    meta: dict = {}
    if folded in {"text", "metin", "metin kanalı"}:
        return "text", meta
    if folded in {"locked-voice", "kilitli sesli", "kilitli sesli oda"}:
        meta["is_locked"] = True
        meta["is_private"] = True
        return "voice", meta
    if folded in {"generator", "temp-generator", "özel oda oluşturucu", "ozel oda olusturucu"}:
        meta["is_temp_generator"] = True
        return "voice", meta
    if folded in {"stage", "sahne", "yayın", "yayin"}:
        meta["is_stage"] = True
        return "voice", meta
    if folded in {"voice", "sesli", "sesli kanal", "sesli oda"}:
        return "voice", meta
    raise CommunityError(422, "Kanal türü metin veya sesli olmalı.")


def add_channel(
    account: dict | None,
    community_id: str,
    name: str,
    kind: str,
    category_id: str | None = None,
    **meta: object,
) -> dict:
    doc, _ = _require(load(community_id), account, "manage_channels")
    stored, kind_meta = _parse_channel_kind(kind)
    flags = {**kind_meta, **{key: value for key, value in meta.items() if value is not None}}
    if doc["id"] == DEFAULT_ID:
        from api.db import create_channel

        try:
            row = create_channel(name, stored, **flags)
        except FileExistsError as exc:
            raise CommunityError(409, "Bu kanal zaten var.") from exc
        except ValueError as exc:
            raise CommunityError(422, str(exc)) from exc
        return {**channel_public({**row, "key": row["name"], "category_id": ""}), "key": row["name"], "category_id": ""}
    label = _label(name, "Kanal adı", 2, 40)
    slug = _slug(label)
    if not CHANNEL_RE.fullmatch(slug):
        raise CommunityError(422, "Kanal adı en az 2 harf veya rakam içermeli.")
    cat = _category_id(doc, category_id)
    try:
        limit = max(0, min(99, int(flags.get("max_users") if flags.get("max_users") is not None else flags.get("user_limit") or 0)))
    except (TypeError, ValueError):
        limit = 0
    try:
        bitrate = int(flags.get("bitrate") or 64)
    except (TypeError, ValueError):
        bitrate = 64
    if bitrate not in (64, 128, 256, 384):
        bitrate = 64
    locked = bool(flags.get("is_locked") or flags.get("is_private"))
    roles = flags.get("allowed_roles") if isinstance(flags.get("allowed_roles"), list) else []
    with json_lock(_path(doc["id"])):
        if any(item["name"] == slug for item in doc["channels"]):
            raise CommunityError(409, "Bu kanal zaten var.")
        if len(doc["channels"]) >= MAX_CHANNELS:
            raise CommunityError(403, "Kanal sınırına ulaşıldı.")
        row = {
            "name": slug, "label": label, "kind": stored,
            "is_locked": locked, "allowed_roles": [str(item) for item in roles if str(item or "").strip()],
            "max_users": limit, "bitrate": bitrate,
            "is_stage": bool(flags.get("is_stage")),
            "is_temp_generator": bool(flags.get("is_temp_generator")),
            "is_temporary": bool(flags.get("is_temporary")),
            "owner_id": str(flags.get("owner_id") or "")[:64],
            "chat_enabled": True if flags.get("chat_enabled") is None else bool(flags.get("chat_enabled")),
            "category_id": cat,
        }
        doc["channels"].append(row)
        _save(doc)
    return {**channel_public(row), "key": channel_key(doc["id"], slug)}


def _channel_label(value: object) -> str:
    """Kullanıcının yazdığı ad: baştaki # atılır (arayüz # işaretini kendisi gösterir)."""
    return _label(str(value or "").strip().lstrip("#").strip(), "Kanal adı", 2, 40)


def _clean_roles(values: object, doc: dict) -> list[str]:
    known = {str(role.get("id") or "") for role in doc.get("roles") or []}
    if not isinstance(values, list):
        raise CommunityError(422, "Rol listesi geçersiz.")
    cleaned = []
    for item in values:
        role_id = str(item or "").strip()
        if not role_id:
            continue
        if role_id not in known:
            raise CommunityError(422, f"Bilinmeyen rol: {role_id}")
        if role_id not in cleaned:
            cleaned.append(role_id)
    return cleaned


def rename_channel(account: dict | None, community_id: str, name: str, label: object) -> dict:
    """Kanalın görünen adını değiştirir; kanal anahtarı ve mesaj geçmişi korunur."""
    return patch_channel(account, community_id, name, label=label)


def _may_patch_channel(doc: dict, account: dict | None, row: dict) -> bool:
    """Yönetici veya geçici oda sahibi düzenleyebilir."""
    if not account or not row:
        return False
    if can(doc, account, "manage_channels"):
        return True
    owner = str(row.get("owner_id") or "").casefold()
    user = str(account.get("username") or "").casefold()
    return bool(row.get("is_temporary") and owner and owner == user)


def patch_channel(
    account: dict | None,
    community_id: str,
    name: str,
    *,
    label: object = None,
    is_locked: bool | None = None,
    allowed_roles: object = None,
    max_users: object = None,
    user_limit: object = None,
    category_id: object = None,
    bitrate: object = None,
    is_stage: bool | None = None,
    is_temp_generator: bool | None = None,
    chat_enabled: bool | None = None,
    overrides: object = None,
) -> dict:
    """Kanal adı ve/veya erişim / ses ayarlarını günceller."""
    doc = load(community_id)
    if doc is None:
        raise CommunityError(404, "Topluluk bulunamadı.")
    existing = channel_row(channel_key(doc["id"], name) if doc["id"] != DEFAULT_ID else name)
    if existing is None and doc["id"] == DEFAULT_ID:
        from api.db import list_channels

        existing = next((item for item in list_channels() if item["name"] == name), None)
    if existing is None and doc["id"] != DEFAULT_ID:
        existing = next((item for item in doc["channels"] if item["name"] == name), None)
    if existing is None:
        raise CommunityError(404, "Kanal bulunamadı.")
    if not _may_patch_channel(doc, account, existing):
        raise CommunityError(403, "Bu kanalı düzenleme yetkiniz yok.")
    text = None if label is None else _channel_label(label)
    roles = None if allowed_roles is None else _clean_roles(allowed_roles, doc)
    cat = None if category_id is None else _category_id(doc, str(category_id))
    limit_src = max_users if max_users is not None else user_limit
    limit = None
    if limit_src is not None:
        try:
            limit = int(limit_src)
        except (TypeError, ValueError) as exc:
            raise CommunityError(422, "Kullanıcı limiti sayı olmalı.") from exc
        if limit < 0 or limit > 99:
            raise CommunityError(422, "Kullanıcı limiti 0–99 arasında olmalı (0 = sınırsız).")
    rate = None
    if bitrate is not None:
        try:
            rate = int(bitrate)
        except (TypeError, ValueError) as exc:
            raise CommunityError(422, "Bitrate sayı olmalı.") from exc
        if rate not in (64, 128, 256, 384):
            raise CommunityError(422, "Bitrate 64, 128, 256 veya 384 olmalı.")
    stored_overrides = None if overrides is None else clean_overrides(overrides)
    lock_from_view, roles_from_view = view_lock_from_raw(overrides, doc)
    if lock_from_view is not None and is_locked is None:
        is_locked = lock_from_view
    if roles_from_view is not None and roles is None:
        roles = roles_from_view
    voice_touch = any(v is not None for v in (is_locked, roles, limit, rate, is_stage, is_temp_generator, chat_enabled, stored_overrides))
    if text is None and not voice_touch and cat is None:
        raise CommunityError(422, "Güncellenecek alan yok.")
    if doc["id"] == DEFAULT_ID:
        from api.db import rename_channel as rename_row
        from api.db import update_channel_access

        row = None
        try:
            if text is not None:
                row = rename_row(name, text)
            if voice_touch:
                row = update_channel_access(
                    name,
                    is_locked=is_locked,
                    allowed_roles=roles,
                    max_users=limit,
                    bitrate=rate,
                    is_stage=is_stage,
                    is_temp_generator=is_temp_generator,
                    chat_enabled=chat_enabled,
                    overrides=stored_overrides,
                )
            if row is None:
                from api.db import list_channels

                row = next((item for item in list_channels() if item["name"] == name), None)
                if row is None:
                    raise LookupError(name)
        except LookupError as exc:
            raise CommunityError(404, "Kanal bulunamadı.") from exc
        return {**channel_public({**row, "key": row["name"]}), "key": row["name"]}
    with json_lock(_path(doc["id"])):
        row = next((item for item in doc["channels"] if item["name"] == name), None)
        if row is None:
            raise CommunityError(404, "Kanal bulunamadı.")
        if text is not None:
            row["label"] = text
        if is_locked is not None:
            row["is_locked"] = bool(is_locked)
        if roles is not None:
            row["allowed_roles"] = roles
        if limit is not None:
            row["max_users"] = limit
        if rate is not None:
            row["bitrate"] = rate
        if is_stage is not None:
            row["is_stage"] = bool(is_stage)
        if is_temp_generator is not None:
            row["is_temp_generator"] = bool(is_temp_generator)
        if chat_enabled is not None:
            row["chat_enabled"] = bool(chat_enabled)
        if stored_overrides is not None:
            row["overrides"] = stored_overrides
        if cat is not None:
            row["category_id"] = cat
        _save(doc)
    return {**channel_public(row), "key": channel_key(doc["id"], name)}


def spawn_temp_voice(account: dict | None, community_id: str, generator_name: str) -> dict:
    """Özel oda oluşturucuya tıklanınca kullanıcının geçici odasını açar."""
    doc = load(community_id)
    if doc is None or not account:
        raise CommunityError(404, "Topluluk bulunamadı.")
    member = member_role(doc, account)
    if member is None and str(account.get("role") or "") != "founder":
        raise CommunityError(403, "Bu sunucuya üye değilsiniz.")
    username = str(account.get("username") or "").strip()
    if not username:
        raise CommunityError(401, "Oturum gerekli.")
    gen_key = generator_name if doc["id"] == DEFAULT_ID else channel_key(doc["id"], generator_name)
    gen = channel_row(gen_key)
    if gen is None and doc["id"] != DEFAULT_ID:
        raw = next((item for item in doc["channels"] if item["name"] == generator_name), None)
        gen = _access_view({**raw, "key": channel_key(doc["id"], generator_name)}) if raw else None
    if gen is None or not gen.get("is_temp_generator"):
        raise CommunityError(404, "Özel oda oluşturucu bulunamadı.")
    for item in _channels(doc):
        if item.get("is_temporary") and str(item.get("owner_id") or "").casefold() == username.casefold():
            return {**channel_public(item), "key": item.get("key") or item["name"]}
    display = str(account.get("name") or username).strip() or username
    label = f"{display}'nın Odası"[:40]
    cat = str(gen.get("category_id") or "") or None
    # Üye de oluşturabilsin diye kurucu vekiliyle ekle; owner_id gerçek kullanıcı.
    actor = account if can(doc, account, "manage_channels") else {"username": doc.get("owner"), "role": "founder"}
    for attempt in range(1, 48):
        try_label = label if attempt == 1 else f"Özel Oda #{attempt}"[:40]
        try:
            return add_channel(
                actor,
                community_id,
                try_label,
                "voice",
                cat,
                is_temporary=True,
                owner_id=username,
                max_users=int(gen.get("max_users") or 0),
                bitrate=int(gen.get("bitrate") or 64),
                chat_enabled=True if gen.get("chat_enabled") is None else bool(gen.get("chat_enabled")),
            )
        except CommunityError as exc:
            if exc.status != 409:
                raise
    raise CommunityError(403, "Geçici oda oluşturulamadı.")


def delete_empty_temp_channel(channel_key_value: str) -> dict | None:
    """Geçici oda boşaldığında siler; silinen satırı döner."""
    community_id, name = split_channel_key(channel_key_value)
    row = channel_row(channel_key_value)
    if row is None and community_id != DEFAULT_ID:
        doc = load(community_id)
        raw = next((item for item in (doc or {}).get("channels") or [] if item["name"] == name), None)
        row = _access_view(raw) if raw else None
    if not row or not row.get("is_temporary"):
        return None
    doc = load(community_id)
    if doc is None:
        return None
    owner_account = {"username": doc.get("owner"), "role": "founder"}
    try:
        removed = remove_channel(owner_account, community_id, name)
    except CommunityError:
        return None
    return removed


def remove_channel(account: dict | None, community_id: str, name: str) -> dict:
    """Kanalı ve mesaj geçmişini siler. En az bir metin kanalı kalmalı; varsayılan sesli oda silinmez."""
    doc = load(community_id)
    if doc is None:
        raise CommunityError(404, "Topluluk bulunamadı.")
    existing = None
    if doc["id"] == DEFAULT_ID:
        from api.db import list_channels

        existing = next((item for item in list_channels() if item["name"] == name), None)
    else:
        existing = next((item for item in doc["channels"] if item["name"] == name), None)
    if existing is None:
        raise CommunityError(404, "Kanal bulunamadı.")
    if not _may_patch_channel(doc, account, existing) and not can(doc, account or {}, "manage_channels"):
        raise CommunityError(403, "Bu kanalı silme yetkiniz yok.")
    if doc["id"] == DEFAULT_ID:
        from api.db import delete_channel, list_channels

        rows = list_channels()
        row = next((item for item in rows if item["name"] == name), None)
        if row is None:
            raise CommunityError(404, "Kanal bulunamadı.")
        if name == "room":
            raise CommunityError(422, "Varsayılan sesli kanal silinemez; adını değiştirebilirsiniz.")
        if row["kind"] == "text" and not any(item["kind"] == "text" and item["name"] != name for item in rows):
            raise CommunityError(422, "En az bir metin kanalı kalmalı.")
        delete_channel(name)
        return {**row, "key": name}
    with json_lock(_path(doc["id"])):
        row = next((item for item in doc["channels"] if item["name"] == name), None)
        kept = [item for item in doc["channels"] if item["name"] != name]
        if row is None:
            raise CommunityError(404, "Kanal bulunamadı.")
        if not any(item["kind"] == "text" for item in kept):
            raise CommunityError(422, "En az bir metin kanalı kalmalı.")
        doc["channels"] = kept
        _save(doc)
    key = channel_key(doc["id"], name)
    from api.db import delete_channel_messages

    delete_channel_messages(key)
    return {**row, "key": key}


def _clean_permissions(values: object) -> list[str]:
    return [perm for perm in PERMISSIONS if isinstance(values, list) and perm in values]


def _clean_color2(doc: dict, value: object) -> str:
    """İkinci rol rengi (gradyan): yalnız Seviye 2 ve üstü sunucularda."""
    text = str(value or "").strip()
    if not text:
        return ""
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", text):
        raise CommunityError(422, "İkinci renk geçersiz.")
    if not perks_for_level(int(doc.get("boost_level") or 0))["role_gradient"]:
        raise CommunityError(403, "İki renkli rol gradyanı için sunucunun Seviye 2'ye ulaşması gerekir.")
    return text


def add_role(account: dict | None, community_id: str, name: str, color: str = "", permissions: object = None, rank: object = None, color2: str = "") -> dict:
    doc, actor = _require(load(community_id), account, "manage_roles")
    second = _clean_color2(doc, color2)
    label = _label(name, "Rol adı", 2, 24)
    try:
        wanted_rank = int(rank) if rank is not None else 30
    except (TypeError, ValueError) as exc:
        raise CommunityError(422, "Rol sırası sayı olmalı.") from exc
    if wanted_rank < 11 or wanted_rank >= actor["rank"]:
        raise CommunityError(403, "Kendi rolünüzden yüksek ya da ona eşit bir rol oluşturamazsınız.")
    perms = _clean_permissions(permissions)
    if actor["id"] != "owner" and not set(perms) <= set(actor.get("permissions", [])):
        raise CommunityError(403, "Sahip olmadığınız bir yetkiyi veremezsiniz.")
    color_value = str(color or "").strip()
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", color_value):
        color_value = "#9b84ee"
    with json_lock(_path(doc["id"])):
        if len([role for role in doc["roles"] if not role.get("builtin")]) >= MAX_ROLES:
            raise CommunityError(403, "Rol sınırına ulaşıldı.")
        role = {"id": "r-" + secrets.token_hex(4), "name": label, "color": color_value, "color2": second, "rank": wanted_rank, "permissions": perms, "builtin": False, "basic_v": 1}
        doc["roles"].append(role)
        _save(doc)
    return _role_view(role)


def remove_role(account: dict | None, community_id: str, role_id: str) -> None:
    doc, actor = _require(load(community_id), account, "manage_roles")
    with json_lock(_path(doc["id"])):
        role = next((item for item in doc["roles"] if item["id"] == role_id), None)
        if role is None:
            raise CommunityError(404, "Rol bulunamadı.")
        if role.get("builtin"):
            raise CommunityError(422, "Hazır roller silinemez.")
        if role["rank"] >= actor["rank"]:
            raise CommunityError(403, "Kendi rolünüzden yüksek ya da ona eşit bir rolü silemezsiniz.")
        doc["roles"] = [item for item in doc["roles"] if item["id"] != role_id]
        for member in doc["members"]:
            if member.get("role") == role_id:
                member["role"] = "member"
        _save(doc)


def _target(doc: dict, username: str) -> tuple[dict, dict | None]:
    entry = next((item for item in doc["members"] if _fold(item["username"]) == _fold(username)), None)
    role = member_role(doc, {"username": username})
    if role is None:
        raise CommunityError(404, "Üye bulunamadı.")
    return role, entry


def set_member_role(account: dict | None, community_id: str, username: str, role_id: str) -> dict:
    doc, actor = _require(load(community_id), account, "manage_roles")
    with json_lock(_path(doc["id"])):
        current, entry = _target(doc, username)
        wanted = next((item for item in doc["roles"] if item["id"] == role_id), None)
        if wanted is None or wanted["id"] == "owner":
            raise CommunityError(422, "Bu rol atanamaz.")
        if _fold(username) == _fold(account.get("username")):
            raise CommunityError(403, "Kendi rolünüzü değiştiremezsiniz.")
        if current["rank"] >= actor["rank"] or wanted["rank"] >= actor["rank"]:
            raise CommunityError(403, "Kendi rolünüze eşit ya da üstündeki rollere dokunamazsınız.")
        if entry is None:
            entry = {"username": username, "role": "member", "joined_at": _now()}
            doc["members"].append(entry)
        entry["role"] = wanted["id"]
        _save(doc)
    return {"username": username, "role": wanted["id"]}


def kick(account: dict | None, community_id: str, username: str) -> None:
    doc, actor = _require(load(community_id), account, "kick_members")
    if doc["id"] == DEFAULT_ID:
        raise CommunityError(422, "Ana topluluktan çıkarma Ekip ayarlarından hesabı kapatarak yapılır.")
    with json_lock(_path(doc["id"])):
        current, _ = _target(doc, username)
        if current["rank"] >= actor["rank"]:
            raise CommunityError(403, "Kendi rolünüze eşit ya da üstündeki birini atamazsınız.")
        doc["members"] = [item for item in doc["members"] if _fold(item["username"]) != _fold(username)]
        _save(doc)


def is_banned(doc: dict, username: str | None) -> bool:
    return any(_fold(row["username"]) == _fold(username) for row in doc.get("bans") or [])


MAX_TIMEOUT_SECONDS = 28 * 24 * 3600


def timeout_left(community_id: str, username: str) -> float:
    """Susturmadan kalan saniye (0 = susturulmamış)."""
    doc = load(community_id)
    if doc is None:
        return 0.0
    row = (doc.get("timeouts") or {}).get(_fold(username))
    left = float((row or {}).get("until") or 0) - time.time()
    return left if left > 0 else 0.0


def ban(account: dict | None, community_id: str, username: str, reason: str = "") -> dict:
    """Üyeyi atar ve yasak listesine ekler; yasaklı biri davetle de Keşfet'ten de geri giremez."""
    doc, actor = _require(load(community_id), account, "ban_members")
    if doc["id"] == DEFAULT_ID:
        raise CommunityError(422, "Ana topluluktan yasaklama Ekip ayarlarından hesap yönetimiyle yapılır.")
    if _fold(username) == _fold((account or {}).get("username")):
        raise CommunityError(403, "Kendinizi yasaklayamazsınız.")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        current, _ = _target(doc, username)
        if current["id"] == "owner" or current["rank"] >= actor["rank"]:
            raise CommunityError(403, "Kendi rolünüze eşit ya da üstündeki birini yasaklayamazsınız.")
        people = {_fold(row["username"]): row for row in _people(doc)}
        person = people.get(_fold(username)) or {}
        doc["members"] = [item for item in doc["members"] if _fold(item["username"]) != _fold(username)]
        if not is_banned(doc, username):
            doc["bans"].append({"username": username, "name": person.get("name") or username, "reason": str(reason or "").strip()[:200], "by": str((account or {}).get("username") or ""), "at": _now()})
        doc["timeouts"].pop(_fold(username), None)
        _save(doc)
    return {"username": username, "banned": True}


def unban(account: dict | None, community_id: str, username: str) -> None:
    doc, _ = _require(load(community_id), account, "ban_members")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        before = len(doc["bans"])
        doc["bans"] = [row for row in doc["bans"] if _fold(row["username"]) != _fold(username)]
        if len(doc["bans"]) == before:
            raise CommunityError(404, "Yasaklı üye bulunamadı.")
        _save(doc)


def set_timeout(account: dict | None, community_id: str, username: str, seconds: int) -> dict:
    """Üyeyi süreli susturur (metin mesajı ve bot komutu); 0 susturmayı kaldırır."""
    doc, actor = _require(load(community_id), account, "timeout_members")
    if _fold(username) == _fold((account or {}).get("username")):
        raise CommunityError(403, "Kendinizi susturamazsınız.")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        current, _ = _target(doc, username)
        if current["id"] == "owner" or current["rank"] >= actor["rank"]:
            raise CommunityError(403, "Kendi rolünüze eşit ya da üstündeki birini susturamazsınız.")
        key = _fold(username)
        wanted = max(0, min(int(seconds or 0), MAX_TIMEOUT_SECONDS))
        if wanted <= 0:
            doc["timeouts"].pop(key, None)
            until = 0.0
        else:
            until = time.time() + wanted
            doc["timeouts"][key] = {"until": until, "by": str((account or {}).get("username") or ""), "at": _now()}
        _save(doc)
    return {"username": username, "until": until}


def rename_member(old: str, new: str) -> None:
    """Kullanıcı adı değişince sahiplik ve üyelik kayıtları yeni ada geçer."""
    for doc in all_communities():
        if doc["id"] == DEFAULT_ID:
            continue
        touched = False
        with json_lock(_path(doc["id"])):
            if _fold(doc.get("owner")) == _fold(old):
                doc["owner"] = new
                touched = True
            for item in doc["members"]:
                if _fold(item["username"]) == _fold(old):
                    item["username"] = new
                    touched = True
            if touched:
                _save(doc)


def leave(account: dict | None, community_id: str) -> None:
    doc, role = _require(load(community_id), _require_account(account))
    if doc["id"] == DEFAULT_ID:
        raise CommunityError(422, "Ana topluluktan ayrılamazsınız.")
    if role["id"] == "owner":
        raise CommunityError(422, "Kurucu topluluktan ayrılamaz.")
    with json_lock(_path(doc["id"])):
        doc["members"] = [item for item in doc["members"] if _fold(item["username"]) != _fold(account["username"])]
        _save(doc)


def delete_community(account: dict | None, community_id: str) -> None:
    """Yalnız kurucu; ana BCD topluluğu silinemez."""
    doc, role = _require(load(community_id), _require_account(account))
    if doc["id"] == DEFAULT_ID:
        raise CommunityError(403, "Ana topluluk silinemez.")
    if role["id"] != "owner":
        raise CommunityError(403, "Topluluğu yalnız kurucu silebilir.")
    path = _path(doc["id"])
    with json_lock(path):
        try:
            path.unlink(missing_ok=True)
        except TypeError:
            if path.exists():
                path.unlink()
        _cache.pop(doc["id"], None)


def clear_my_messages(account: dict | None, community_id: str) -> dict:
    """Kullanıcının bu topluluktaki metin kanalı mesajlarını siler."""
    user = _require_account(account)
    doc, _ = _require(load(community_id), user)
    from api.db import delete_user_messages_in_channels

    keys = []
    if doc["id"] == DEFAULT_ID:
        from api.db import list_channels

        keys = [item["name"] for item in list_channels() if item.get("kind") == "text"]
    else:
        keys = [channel_key(doc["id"], item["name"]) for item in doc["channels"] if item.get("kind") == "text"]
    removed = delete_user_messages_in_channels(keys, user["username"])
    return {"deleted": removed, "channels": len(keys)}


def update_role(
    account: dict | None,
    community_id: str,
    role_id: str,
    name: str | None = None,
    color: str | None = None,
    permissions: list[str] | None = None,
    rank: int | None = None,
    color2: str | None = None,
) -> dict:
    doc, actor = _require(load(community_id), _require_account(account), "manage_roles")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        role = next((item for item in doc["roles"] if item.get("id") == role_id), None)
        if role is None:
            raise CommunityError(404, "Rol bulunamadı.")
        if role_id == "owner":
            raise CommunityError(403, "Kurucu rolü düzenlenemez.")
        if int(role.get("rank") or 0) >= int(actor.get("rank") or 0):
            raise CommunityError(403, "Kendi rütbenizden yüksek veya eşit rolleri düzenleyemezsiniz.")
        if name is not None:
            role["name"] = _label(name, "Rol adı", 2, 24)
        if color is not None:
            color_value = str(color or "").strip()
            if re.fullmatch(r"#[0-9a-fA-F]{6}", color_value):
                role["color"] = color_value
        if color2 is not None:
            role["color2"] = _clean_color2(doc, color2)
        if permissions is not None:
            perms = _clean_permissions(permissions)
            if actor["id"] != "owner" and not set(perms) <= set(actor.get("permissions") or []):
                raise CommunityError(403, "Sahip olmadığınız bir yetkiyi veremezsiniz.")
            role["permissions"] = perms
        if role.get("builtin"):  # hazır rol: düzenleme role_overrides içinde kalıcı tutulur
            doc.setdefault("role_overrides", {})[role_id] = {key: role.get(key) or "" for key in ("name", "color", "color2")} | {"permissions": role["permissions"]}
        else:
            role["basic_v"] = 1
        if rank is not None and not role.get("builtin"):
            wanted = int(rank)
            if wanted < 11 or wanted >= actor["rank"]:
                raise CommunityError(403, "Geçersiz rol sırası.")
            role["rank"] = wanted
        _save(doc)
        return _role_view(role)



# ---- Denetim günlüğü (Audit Log) ----
AUDIT_MAX = 500
AUDIT_CATEGORIES = ("roles", "channels", "members", "settings")


def log_event(community_id: str, action: str, category: str, account: dict | None, target: str = "", summary: str = "", details: dict | None = None) -> None:
    """Merkezi denetim kaydı (logAuditEvent): kim, neyi, kime yaptı. Hata verse de asıl işlemi bozmaz."""
    try:
        doc = load(community_id)
        if doc is None:
            return
        who = account or {}
        username = str(who.get("username") or "")
        name = str(who.get("name") or username or "Sistem")
        entry = {
            "id": secrets.token_hex(6), "at": _now(), "ts": time.time(),
            "category": category if category in AUDIT_CATEGORIES else "settings", "action": action,
            "actor": {"username": username, "name": name, "avatar": str(who.get("avatar") or "")[:300]},
            "target": str(target or "")[:80], "summary": str(summary or "")[:240], "details": details or {},
        }
        with json_lock(_path(doc["id"])):
            fresh = load(doc["id"]) or doc
            fresh["audit"] = (list(fresh.get("audit") or []) + [entry])[-AUDIT_MAX:]
            _save(fresh)
    except Exception:  # noqa: BLE001 — günlük hatası işlemi engellemez
        return


def audit_list(account: dict | None, community_id: str, category: str = "", query: str = "", limit: int = 200) -> list[dict]:
    doc, _ = _require(load(community_id), _require_account(account), None)
    if not (can(doc, account, "view_audit_log") or can(doc, account, "manage_server")):
        raise CommunityError(403, "Etkinlik günlüğünü görüntüleme yetkiniz yok.")
    needle = _fold(query)
    rows = []
    for row in reversed(doc.get("audit") or []):
        if category and row.get("category") != category:
            continue
        if needle and needle not in _fold(" ".join([row.get("summary", ""), row.get("target", ""), (row.get("actor") or {}).get("name", ""), (row.get("actor") or {}).get("username", ""), row.get("action", "")])):
            continue
        rows.append(row)
        if len(rows) >= max(1, min(int(limit or 200), AUDIT_MAX)):
            break
    return rows


def _by(account: dict | None) -> str:
    return str((account or {}).get("name") or (account or {}).get("username") or "Biri")


def _role_name(community_id: str, role_id: str) -> str:
    doc = load(community_id)
    role = next((item for item in (doc or {}).get("roles", []) if item.get("id") == role_id), None)
    return str((role or {}).get("name") or role_id)


def _snap_role(community_id: str, role_id: str) -> dict:
    doc = load(community_id)
    role = next((item for item in (doc or {}).get("roles", []) if item.get("id") == role_id), None)
    return {key: role.get(key) for key in ("name", "color", "rank", "permissions")} if role else {}


def _perm_names(values: object) -> list[str]:
    return [PERMISSION_LABELS.get(key, key) for key in (values or [])]


def _audited(name: str, snapshot=None):
    """Genel işlem fonksiyonunu sarar: başarıyla biterse bir denetim kaydı yazar. build(args, kwargs, before, result)."""
    def decorate(build):
        original = globals()[name]

        def wrapper(*args, **kwargs):
            account = args[0] if args else kwargs.get("account")
            community_id = args[1] if len(args) > 1 else kwargs.get("community_id")
            before = None
            if snapshot:
                try:
                    before = snapshot(community_id, *args[2:], **kwargs)
                except Exception:  # noqa: BLE001
                    before = None
            result = original(*args, **kwargs)
            try:
                event = build(community_id, account, args[2:], kwargs, before, result)
            except Exception:  # noqa: BLE001
                event = None
            if event:
                log_event(community_id, event["action"], event["category"], account, event.get("target", ""), event["summary"], event.get("details"))
            return result

        wrapper.__name__ = original.__name__
        globals()[name] = wrapper
        return build
    return decorate


@_audited("add_role")
def _a_add_role(cid, acc, args, kw, before, result):
    name = result.get("name") if isinstance(result, dict) else (args[0] if args else "")
    return {"action": "role_create", "category": "roles", "target": name, "summary": f"{_by(acc)}, '{name}' rolünü oluşturdu",
            "details": {"yeni": {"yetkiler": _perm_names(result.get("permissions")), "renk": result.get("color")}}}


@_audited("update_role", snapshot=lambda cid, role_id, *a, **k: _snap_role(cid, role_id))
def _a_update_role(cid, acc, args, kw, before, result):
    old = before or {}
    new = {key: result.get(key) for key in ("name", "color", "rank", "permissions")}
    changes = {}
    if old.get("permissions") != new["permissions"]:
        changes["yetkiler"] = {"eski": _perm_names(old.get("permissions")), "yeni": _perm_names(new["permissions"])}
    for key, label in (("name", "ad"), ("color", "renk"), ("rank", "sıra")):
        if old.get(key) != new[key]:
            changes[label] = {"eski": old.get(key), "yeni": new[key]}
    if not changes:
        return None
    what = "yetkilerini güncelledi" if "yetkiler" in changes else "ayarlarını güncelledi"
    return {"action": "role_update", "category": "roles", "target": new["name"], "summary": f"{_by(acc)}, '{new['name']}' rolünün {what}", "details": changes}


@_audited("remove_role", snapshot=lambda cid, role_id, *a, **k: _snap_role(cid, role_id))
def _a_remove_role(cid, acc, args, kw, before, result):
    name = (before or {}).get("name") or (args[0] if args else "")
    return {"action": "role_delete", "category": "roles", "target": name, "summary": f"{_by(acc)}, '{name}' rolünü sildi",
            "details": {"eski": {"yetkiler": _perm_names((before or {}).get("permissions"))}}}


def _member_role_of(community_id: str, username: str) -> str:
    doc = load(community_id)
    entry = next((m for m in (doc or {}).get("members", []) if _fold(m.get("username")) == _fold(username)), None)
    return _role_name(community_id, str((entry or {}).get("role") or "member"))


@_audited("set_member_role", snapshot=lambda cid, username, *a, **k: {"role": _member_role_of(cid, username)})
def _a_member_role(cid, acc, args, kw, before, result):
    username = args[0] if args else ""
    new_name = _role_name(cid, str(result.get("role") or ""))
    taken = result.get("role") == "member"
    summary = f"{_by(acc)}, @{username} kullanıcısının '{(before or {}).get('role', '')}' rolünü aldı" if taken else f"{_by(acc)}, @{username} kullanıcısına '{new_name}' rolünü verdi"
    return {"action": "member_role", "category": "roles", "target": "@" + username, "summary": summary,
            "details": {"eski rol": (before or {}).get("role"), "yeni rol": new_name}}


def _channel_label_of(community_id: str, name: str) -> str:
    doc = load(community_id)
    row = next((c for c in (doc or {}).get("channels", []) if c.get("name") == name), None)
    return str((row or {}).get("label") or name)


@_audited("add_channel")
def _a_add_channel(cid, acc, args, kw, before, result):
    label = str((result or {}).get("label") or (result or {}).get("name") or (args[0] if args else ""))
    return {"action": "channel_create", "category": "channels", "target": "#" + label, "summary": f"{_by(acc)}, '#{label}' kanalını oluşturdu",
            "details": {"tür": (result or {}).get("kind")}}


@_audited("patch_channel", snapshot=lambda cid, name, *a, **k: {"label": _channel_label_of(cid, name)})
def _a_patch_channel(cid, acc, args, kw, before, result):
    label = str((result or {}).get("label") or (result or {}).get("name") or (args[0] if args else ""))
    changed = sorted(key for key in kw if key not in {"account", "community_id"} and kw[key] is not None)
    return {"action": "channel_update", "category": "channels", "target": "#" + label, "summary": f"{_by(acc)}, '#{label}' kanalını düzenledi",
            "details": {"eski ad": (before or {}).get("label"), "yeni ad": label, "değişen alanlar": changed}}


@_audited("remove_channel", snapshot=lambda cid, name, *a, **k: {"label": _channel_label_of(cid, name)})
def _a_remove_channel(cid, acc, args, kw, before, result):
    label = (before or {}).get("label") or (args[0] if args else "")
    return {"action": "channel_delete", "category": "channels", "target": "#" + str(label), "summary": f"{_by(acc)}, '#{label}' kanalını sildi"}


@_audited("kick")
def _a_kick(cid, acc, args, kw, before, result):
    username = args[0] if args else ""
    return {"action": "member_kick", "category": "members", "target": "@" + username, "summary": f"{_by(acc)}, @{username} kullanıcısını sunucudan attı"}


@_audited("ban")
def _a_ban(cid, acc, args, kw, before, result):
    username = args[0] if args else ""
    reason = args[1] if len(args) > 1 else kw.get("reason", "")
    return {"action": "member_ban", "category": "members", "target": "@" + username, "summary": f"{_by(acc)}, @{username} kullanıcısını yasakladı",
            "details": {"sebep": reason or "Belirtilmedi"}}


@_audited("unban")
def _a_unban(cid, acc, args, kw, before, result):
    username = args[0] if args else ""
    return {"action": "member_unban", "category": "members", "target": "@" + username, "summary": f"{_by(acc)}, @{username} kullanıcısının yasağını kaldırdı"}


@_audited("set_timeout")
def _a_timeout(cid, acc, args, kw, before, result):
    username = args[0] if args else ""
    seconds = int(args[1] if len(args) > 1 else kw.get("seconds", 0) or 0)
    if seconds <= 0:
        return {"action": "member_unmute", "category": "members", "target": "@" + username, "summary": f"{_by(acc)}, @{username} kullanıcısının susturmasını kaldırdı"}
    minutes = max(1, seconds // 60)
    return {"action": "member_mute", "category": "members", "target": "@" + username, "summary": f"{_by(acc)}, @{username} kullanıcısını {minutes} dakika susturdu",
            "details": {"süre (dk)": minutes}}


@_audited("regenerate_invite")
def _a_invite(cid, acc, args, kw, before, result):
    return {"action": "invite_regenerate", "category": "members", "target": "Davet bağlantısı", "summary": f"{_by(acc)}, davet bağlantısını yeniledi"}


@_audited("update")
def _a_update(cid, acc, args, kw, before, result):
    changed = sorted(key for key, value in kw.items() if value is not None and key not in {"account", "community_id"})
    labels = {"name": "ad", "icon": "ikon", "is_public": "Keşfet görünürlüğü", "category": "kategori", "description": "açıklama", "banner_url": "afiş"}
    names = [labels.get(key, key) for key in changed] or ["genel ayarlar"]
    return {"action": "server_update", "category": "settings", "target": "Sunucu ayarları", "summary": f"{_by(acc)}, sunucu ayarlarını güncelledi ({', '.join(names)})",
            "details": {"değişen": names}}


# ---- AutoMod ayarları ----
AUTOMOD_DEFAULT = {
    "profanity": {"enabled": False, "action": "block", "words": []},
    "spam": {"enabled": False, "slowmode": 0},
    "links": {"enabled": False},
    "verification": "none",
}
SLOWMODES = (0, 5, 10, 30, 60)


def clean_automod(raw: object) -> dict:
    src = raw if isinstance(raw, dict) else {}
    prof = src.get("profanity") if isinstance(src.get("profanity"), dict) else {}
    spam = src.get("spam") if isinstance(src.get("spam"), dict) else {}
    links = src.get("links") if isinstance(src.get("links"), dict) else {}
    words_raw = prof.get("words") if isinstance(prof.get("words"), list) else []
    words = []
    for item in words_raw:
        word = " ".join(str(item or "").split()).casefold()[:30]
        if word and word not in words:
            words.append(word)
    try:
        slow = int(spam.get("slowmode") or 0)
    except (TypeError, ValueError):
        slow = 0
    verification = str(src.get("verification") or "none")
    return {
        "profanity": {"enabled": bool(prof.get("enabled")), "action": "censor" if prof.get("action") == "censor" else "block", "words": words[:200]},
        "spam": {"enabled": bool(spam.get("enabled")), "slowmode": slow if slow in SLOWMODES else 0},
        "links": {"enabled": bool(links.get("enabled"))},
        "verification": verification if verification in {"none", "low", "medium"} else "none",
    }


def set_automod(account: dict | None, community_id: str, patch: dict) -> dict:
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        old = clean_automod(doc.get("automod"))
        merged = {key: (dict(value) if isinstance(value, dict) else value) for key, value in old.items()}
        for key, value in (patch or {}).items():
            if key in merged and isinstance(merged[key], dict) and isinstance(value, dict):
                merged[key].update(value)
            elif key in merged:
                merged[key] = value
        doc["automod"] = new = clean_automod(merged)
        _save(doc)
    diff = {}
    labels = {"profanity": "küfür filtresi", "spam": "spam koruması", "links": "bağlantı engeli", "verification": "yeni üye doğrulaması"}
    for key, label in labels.items():
        if old[key] != new[key]:
            diff[label] = {"eski": old[key], "yeni": new[key]}
    if diff:
        log_event(community_id, "automod_update", "settings", account, "AutoMod", f"{_by(account)}, AutoMod ayarlarını güncelledi ({', '.join(diff)})", diff)
    return new


def set_custom_invite(account: dict | None, community_id: str, code: str) -> str:
    """Özel kalıcı davet kodu (Seviye 3): 4-24 karakter harf / rakam / tire, başka toplulukta kullanılmıyor olmalı."""
    doc, _ = _require(load(community_id), _require_account(account), "manage_server")
    if doc["id"] == DEFAULT_ID:
        raise CommunityError(422, "Ana topluluğa katılım ekip davet koduyla yapılır.")
    if not perks_for_level(int(doc.get("boost_level") or 0))["custom_invite"]:
        raise CommunityError(403, "Özel kalıcı davet bağlantısı için sunucunun Seviye 3'e ulaşması gerekir.")
    wanted = str(code or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9-]{4,24}", wanted):
        raise CommunityError(422, "Davet kodu 4-24 karakter; yalnız harf, rakam ve tire.")
    other = find_by_invite(wanted)
    if other is not None and other["id"] != doc["id"]:
        raise CommunityError(409, "Bu davet kodu başka bir toplulukta kullanılıyor.")
    with json_lock(_path(doc["id"])):
        fresh = load(doc["id"]) or doc
        fresh["invite_code"] = wanted
        _save(fresh)
    log_event(community_id, "invite_custom", "members", account, "Davet bağlantısı", f"{_by(account)}, özel davet kodunu ayarladı")
    return wanted
