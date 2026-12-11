"""Kullanıcı Ayarları: profil süsleri, 3D oda karakteri, referans, hesap güvenliği, gizlilik, bağlantılar.

Veriler hesap kaydının ek alanlarında durur (JSON dosyası ya da Postgres `app_users.extra`);
kurucu için `store["founder"]`. Kurucu parolası ve kullanıcı adı ortam değişkenindedir
(ADMIN_USERNAME / ADMIN_PASSWORD); bu yüzden bu ikisi buradan değiştirilemez.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import struct
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from api.auth import (
    COOKIE,
    MAX_AGE,
    USER_RE,
    USERS_PATH,
    AuthError,
    _fold_name,
    _now_iso,
    _save,
    account_record,
    admin_credentials,
    effective_account,
    hash_password,
    issue_token,
    load_store,
    verify_password,
)
from tools.json_store import json_lock

router = APIRouter(prefix="/api/account", tags=["hesap"])

# ---- Katalog ----
COSMETIC_SLOTS = ("frame", "plate", "effect")
COSMETICS: dict[str, list[dict[str, Any]]] = {
    "frame": [
        {"id": "none", "name": "Yok"},
        {"id": "gece-taci", "name": "Gece Tacı"},
        {"id": "sakura", "name": "Sakura"},
        {"id": "neon-altin", "name": "Neon Altın"},
        {"id": "aurora", "name": "Kuzey Işıkları"},
        {"id": "obsidyen", "name": "Obsidyen"},
        {"id": "ember", "name": "Köz Alevi"},
        {"id": "elci", "name": "Elçi Çerçevesi", "referrals": 1},
    ],
    "plate": [
        {"id": "none", "name": "Yok"},
        {"id": "gece-taci", "name": "Gece Tacı"},
        {"id": "sakura", "name": "Sakura"},
        {"id": "neon-altin", "name": "Neon Altın"},
        {"id": "aurora", "name": "Kuzey Işıkları"},
        {"id": "obsidyen", "name": "Obsidyen"},
        {"id": "ember", "name": "Köz Alevi"},
        {"id": "elci", "name": "Elçi Plakası", "referrals": 5},
    ],
    "effect": [
        {"id": "none", "name": "Yok"},
        {"id": "gece-taci", "name": "Yıldız Tozu"},
        {"id": "sakura", "name": "Sakura Yaprakları"},
        {"id": "neon-altin", "name": "Neon Parıltı"},
        {"id": "aurora", "name": "Aurora Dalgası"},
        {"id": "obsidyen", "name": "Karanlık Kıvılcım"},
        {"id": "ember", "name": "Köz Yağmuru"},
        {"id": "elci", "name": "Elçi Aurası", "referrals": 10},
    ],
}
REFERRAL_TIERS = (
    {"goal": 1, "slot": "frame", "reward": "Elçi Çerçevesi"},
    {"goal": 5, "slot": "plate", "reward": "Elçi Plakası"},
    {"goal": 10, "slot": "effect", "reward": "Elçi Aurası"},
)
APPEARANCE_DEFAULT = {
    "face": "#f0c2a0", "hair": "#1f1610", "top": "#2563eb", "bottom": "#262a36", "shoes": "#17120e",
    "hat": "none", "glasses": "none", "outfit": "hoodie", "headphones": "none",
    "hair_style": "short", "backpack": "none", "cape": "none", "face_mark": "none",
    "beard": "none", "eyes": "#2c2018", "accent": "", "trim": "",
}
APPEARANCE_COLORS = ("face", "hair", "top", "bottom", "shoes", "eyes")
# Boş bırakılabilen renkler: boşsa parçanın kendi varsayılan rengi kullanılır.
APPEARANCE_OPTIONAL_COLORS = ("accent", "trim")
APPEARANCE_MODELS = {
    "hat": ("none", "cap", "beanie", "bucket", "tophat", "fedora", "cowboy", "wizard", "headband", "crown", "halo", "horns"),
    "glasses": ("none", "round", "shades", "square", "aviator", "monocle", "goggles", "visor"),
    # 3D odadaki modern avatarın kıyafet tarzı ve kulaklığı (static/office.js).
    "outfit": ("hoodie", "jacket", "tee", "suit", "vest", "polo", "sweater", "bomber"),
    "headphones": ("none", "on", "neon", "gaming", "cat"),
    "hair_style": ("short", "long", "bun", "fade", "spikes", "bald", "crop", "buzz", "quiff", "undercut", "mohawk", "afro", "curly", "bob", "ponytail", "braid"),
    "beard": ("none", "stubble", "mustache", "goatee", "full", "chinstrap"),
    "backpack": ("none", "pack", "sling"),
    "cape": ("none", "short", "long"),
    "face_mark": ("none", "blush", "freckles", "scar"),
}
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
PRIVACY_DEFAULT = {
    "visibility": "communities",
    "friend_requests": True,
    "direct_messages": True,
    "calls": "friends",
    "show_activity": True,
}
VISIBILITY = ("public", "communities", "friends", "private")
CALLS = ("everyone", "friends", "nobody")
PROVIDERS = {
    "steam": {"name": "Steam", "url": "https://steamcommunity.com/id/{}"},
    "github": {"name": "GitHub", "url": "https://github.com/{}"},
    "epic": {"name": "Epic Games", "url": "https://store.epicgames.com/u/{}"},
    "riot": {"name": "Riot Games", "url": "https://tracker.gg/valorant/profile/riot/{}"},
    "twitch": {"name": "Twitch", "url": "https://www.twitch.tv/{}"},
    "kick": {"name": "Kick", "url": "https://kick.com/{}"},
    "spotify": {"name": "Spotify", "url": "https://open.spotify.com/user/{}"},
}
HANDLE = re.compile(r"^[A-Za-z0-9._-]{2,40}$")
EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,24}$")
USERNAME_COOLDOWN = timedelta(days=30)
TOTP_ISSUER = "ComWit"


# ---- Yardımcılar ----

def _require(request: Request) -> dict:
    account = effective_account(request.scope)
    if account is None:
        raise HTTPException(status_code=401, detail="Oturum yok.")
    return account


def _fail(status: int, detail: str):
    raise HTTPException(status_code=status, detail=detail)


def _edit(account: dict, change) -> Any:
    """Hesap kaydını kilit altında okur, `change(record, store)` uygular ve kaydeder."""
    with json_lock(USERS_PATH):
        store = load_store()
        record = account_record(store, account)
        if record is None:
            _fail(404, "Hesap bulunamadı.")
        result = change(record, store)
        _save(store)
        return result


def _record(account: dict) -> dict:
    return account_record(load_store(), account) or {}


def _is_employee(account: dict) -> bool:
    return account.get("role") == "employee"


def _check_password(account: dict, record: dict, password: str) -> None:
    if _is_employee(account):
        ok = verify_password(password or "", str(record.get("password_hash") or ""))
    else:
        creds = admin_credentials()
        ok = bool(creds) and hmac.compare_digest(str(password or ""), creds[1])
    if not ok:
        _fail(403, "Parola hatalı.")


# ---- 2FA (RFC 6238 TOTP, ek paket yok) ----

def _hotp(secret: str, counter: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return f"{value % 1_000_000:06d}"


def totp_now(secret: str, at: float | None = None) -> str:
    return _hotp(secret, int((time.time() if at is None else at) // 30))


def verify_totp(secret: str, code: object) -> bool:
    text = re.sub(r"\s", "", str(code or ""))
    if not re.fullmatch(r"\d{6}", text):
        return False
    step = int(time.time() // 30)
    return any(hmac.compare_digest(_hotp(secret, step + drift), text) for drift in (-1, 0, 1))


def totp_secret(account: dict) -> str:
    """Girişte kod istenecekse etkin 2FA sırrı; değilse boş."""
    totp = _record(account).get("totp") or {}
    return str(totp.get("secret") or "") if totp.get("enabled") else ""


# ---- Görünüm, süs, gizlilik okuyucuları (başka modüller de kullanır) ----

def clean_appearance(value: object) -> dict:
    raw = value if isinstance(value, dict) else {}
    result = dict(APPEARANCE_DEFAULT)
    for key in APPEARANCE_COLORS:
        if HEX.fullmatch(str(raw.get(key) or "")):
            result[key] = str(raw[key]).lower()
    for key in APPEARANCE_OPTIONAL_COLORS:
        text = str(raw.get(key) or "")
        result[key] = text.lower() if HEX.fullmatch(text) else ""
    for key, options in APPEARANCE_MODELS.items():
        if raw.get(key) in options:
            result[key] = raw[key]
    return result


def _referral_rows(record: dict) -> list[dict]:
    """Davet edilen kişiler ve durumları: beklemede / geçerli / reddedildi."""
    users = {_fold_name(str(user.get("username") or "")): user for user in load_store()["users"] if isinstance(user, dict)}
    rows = []
    for item in record.get("referrals") or []:
        if not isinstance(item, dict) or not item.get("username"):
            continue
        user = users.get(_fold_name(str(item["username"])))
        if user is None or user.get("disabled"):
            status = "rejected"
        elif user.get("last_login"):
            status = "valid"
        else:
            status = "pending"
        rows.append({"username": item["username"], "name": (user or {}).get("name") or item["username"], "at": item.get("at") or "", "status": status})
    return rows


def _valid_referrals(record: dict) -> int:
    return sum(1 for row in _referral_rows(record) if row["status"] == "valid")


def _unlocked(record: dict, slot: str, item_id: str) -> bool:
    item = next((entry for entry in COSMETICS[slot] if entry["id"] == item_id), None)
    return item is not None and _valid_referrals(record) >= int(item.get("referrals") or 0)


def _cosmetics(record: dict) -> dict:
    raw = record.get("cosmetics") if isinstance(record.get("cosmetics"), dict) else {}
    return {slot: raw.get(slot) if any(item["id"] == raw.get(slot) for item in COSMETICS[slot]) else "none" for slot in COSMETIC_SLOTS}


def privacy_of(record: dict) -> dict:
    raw = record.get("privacy") if isinstance(record.get("privacy"), dict) else {}
    result = dict(PRIVACY_DEFAULT)
    if raw.get("visibility") in VISIBILITY:
        result["visibility"] = raw["visibility"]
    if raw.get("calls") in CALLS:
        result["calls"] = raw["calls"]
    for key in ("friend_requests", "direct_messages", "show_activity"):
        if isinstance(raw.get(key), bool):
            result[key] = raw[key]
    return result


def allows(username: str, permission: str) -> bool:
    """Gizlilik tercihi: arkadaşlık isteği ve doğrudan mesaj alınabilir mi (tools/social.py)."""
    store = load_store()
    creds = admin_credentials()
    if creds and _fold_name(username) == _fold_name(creds[0]):
        record = store.get("founder") or {}
    else:
        record = next((user for user in store["users"] if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == _fold_name(username)), {})
    return bool(privacy_of(record).get(permission, True))


def _connections(record: dict) -> list[dict]:
    rows = []
    for item in record.get("connections") or []:
        provider = PROVIDERS.get(str((item or {}).get("provider") or ""))
        if not provider:
            continue
        rows.append({
            "provider": item["provider"], "name": provider["name"], "handle": item["handle"],
            "url": provider["url"].format(item["handle"]), "verified": bool(item.get("verified")), "at": item.get("at") or "",
        })
    return rows


def public_extras(account: dict) -> dict:
    """/api/auth/me ve profil kartı için süsler, karakter ve (izin verilmişse) bağlantılar."""
    record = _record(account)
    show = record.get("show_connections", True) is not False
    return {
        "cosmetics": _cosmetics(record),
        "appearance": clean_appearance(record.get("appearance")),
        "connections": _connections(record) if show else [],
    }


def appearance_of(account: dict | None) -> dict:
    return clean_appearance(_record(account).get("appearance")) if account else dict(APPEARANCE_DEFAULT)


def _mask(email: str) -> str:
    if not email:
        return ""
    local, _, domain = email.partition("@")
    host, _, tld = domain.rpartition(".")
    return (local[:1] + "•" * max(2, len(local) - 1)) + "@" + (host[:1] + "•" * max(2, len(host) - 1)) + "." + tld


def end_session(account: dict | None) -> None:
    """Çıkışta oturum kaydı listeden düşer."""
    sid = str((account or {}).get("sid") or "")
    if not sid:
        return
    _edit(account, lambda record, store: record.update(sessions=[item for item in record.get("sessions") or [] if item.get("id") != sid]))


# ---- Görünüm (GET) ----

def _view(account: dict) -> dict:
    record = _record(account)
    valid = _valid_referrals(record)
    referrals = _referral_rows(record)
    counts = {status: sum(1 for row in referrals if row["status"] == status) for status in ("pending", "valid", "rejected")}
    changed = str(record.get("username_changed_at") or "")
    next_change = ""
    if changed:
        try:
            next_change = (datetime.fromisoformat(changed) + USERNAME_COOLDOWN).isoformat(timespec="seconds")
        except ValueError:
            next_change = ""
    sid = str(account.get("sid") or "")
    totp = record.get("totp") or {}
    email = str(record.get("email") or "")
    return {
        "username": account["username"],
        "role": account["role"],
        "managed_by_env": not _is_employee(account),
        "cosmetics": {
            "equipped": _cosmetics(record),
            "catalog": {slot: [{**item, "unlocked": valid >= int(item.get("referrals") or 0)} for item in items] for slot, items in COSMETICS.items()},
        },
        "appearance": clean_appearance(record.get("appearance")),
        "appearance_options": {"models": {key: list(value) for key, value in APPEARANCE_MODELS.items()}},
        "referral": {
            "code": account["username"],
            "counts": counts,
            "tiers": [{**tier, "progress": min(valid, tier["goal"]), "done": valid >= tier["goal"]} for tier in REFERRAL_TIERS],
            "people": referrals[-20:],
        },
        "email": {"masked": _mask(email), "set": bool(email), "verified": bool(record.get("email_verified"))},
        "security": {
            "totp_enabled": bool(totp.get("enabled")),
            "sessions": [{**item, "current": item.get("id") == sid} for item in reversed(record.get("sessions") or []) if isinstance(item, dict)],
            "username_next_change": next_change if next_change > _now_iso() else "",
        },
        "privacy": privacy_of(record),
        "connections": _connections(record),
        "show_connections": record.get("show_connections", True) is not False,
        "providers": [{"id": key, "name": value["name"]} for key, value in PROVIDERS.items()],
    }


@router.get("")
def read_account(request: Request) -> dict:
    return _view(_require(request))


# ---- Profil süsleri & oda karakteri ----

class CosmeticsBody(BaseModel):
    frame: str | None = Field(default=None, max_length=32)
    plate: str | None = Field(default=None, max_length=32)
    effect: str | None = Field(default=None, max_length=32)


@router.patch("/cosmetics")
async def update_cosmetics(body: CosmeticsBody, request: Request) -> dict:
    account = _require(request)

    def change(record, store):
        equipped = _cosmetics(record)
        for slot in COSMETIC_SLOTS:
            wanted = getattr(body, slot)
            if wanted is None:
                continue
            if not any(item["id"] == wanted for item in COSMETICS[slot]):
                _fail(422, "Geçersiz süs.")
            if not _unlocked(record, slot, wanted):
                _fail(403, "Bu süs henüz kilitli; Referans ödüllerinden açılır.")
            equipped[slot] = wanted
        record["cosmetics"] = equipped
        return equipped

    equipped = _edit(account, change)
    await _announce(account)
    return {"equipped": equipped}


class AppearanceBody(BaseModel):
    face: str | None = None
    hair: str | None = None
    top: str | None = None
    bottom: str | None = None
    shoes: str | None = None
    hat: str | None = None
    glasses: str | None = None
    outfit: str | None = None
    headphones: str | None = None
    hair_style: str | None = None
    backpack: str | None = None
    cape: str | None = None
    face_mark: str | None = None
    beard: str | None = None
    eyes: str | None = None
    accent: str | None = None
    trim: str | None = None


@router.patch("/appearance")
async def update_appearance(body: AppearanceBody, request: Request) -> dict:
    account = _require(request)
    wanted = {key: value for key, value in body.model_dump().items() if value is not None}
    for key, value in wanted.items():
        if key in APPEARANCE_OPTIONAL_COLORS and value and not HEX.fullmatch(value):
            _fail(422, "Renk #rrggbb biçiminde olmalı.")
        if key in APPEARANCE_COLORS and not HEX.fullmatch(value):
            _fail(422, "Renk #rrggbb biçiminde olmalı.")
        if key in APPEARANCE_MODELS and value not in APPEARANCE_MODELS[key]:
            _fail(422, "Geçersiz model.")

    def change(record, store):
        record["appearance"] = clean_appearance({**clean_appearance(record.get("appearance")), **wanted})
        return record["appearance"]

    appearance = _edit(account, change)
    from api.presence import get_hub

    await get_hub().update_appearance(account["username"], appearance)
    return {"appearance": appearance}


# ---- Hesap: oturum açma ayrıntıları ----

class EmailBody(BaseModel):
    email: str = Field(min_length=0, max_length=120)
    password: str = Field(default="", max_length=128)


@router.get("/email")
def reveal_email(request: Request) -> dict:
    return {"email": str(_record(_require(request)).get("email") or "")}


@router.put("/email")
def update_email(body: EmailBody, request: Request) -> dict:
    account = _require(request)
    email = body.email.strip()
    if email and not EMAIL.fullmatch(email):
        _fail(422, "Geçerli bir e-posta adresi yazın.")

    def change(record, store):
        if record.get("email"):
            _check_password(account, record, body.password)
        record["email"] = email
        record["email_verified"] = False

    _edit(account, change)
    return {"masked": _mask(email), "set": bool(email), "verified": False}


class PasswordBody(BaseModel):
    current: str = Field(min_length=1, max_length=128)
    new: str = Field(min_length=1, max_length=128)


@router.post("/password")
def change_password(body: PasswordBody, request: Request) -> dict:
    account = _require(request)
    if not _is_employee(account):
        _fail(403, "Kurucu parolası sunucu ortamındaki ADMIN_PASSWORD ile yönetilir.")
    if len(body.new) < 8:
        _fail(422, "Yeni parola en az 8 karakter olmalı.")
    sid = str(account.get("sid") or "")

    def change(record, store):
        _check_password(account, record, body.current)
        record["password_hash"] = hash_password(body.new)
        # Parola değişince bu cihaz dışındaki oturumlar kapanır.
        record["sessions"] = [item for item in record.get("sessions") or [] if item.get("id") == sid]

    _edit(account, change)
    return {"changed": True}


class UsernameBody(BaseModel):
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=128)


@router.post("/username")
async def change_username(body: UsernameBody, request: Request) -> JSONResponse:
    account = _require(request)
    if not _is_employee(account):
        _fail(403, "Kurucu kullanıcı adı sunucu ortamındaki ADMIN_USERNAME ile yönetilir.")
    new = body.username.strip()
    old = account["username"]
    if not USER_RE.fullmatch(new):
        _fail(422, "Kullanıcı adı 3-32 karakter olmalı; harf, rakam, nokta, alt çizgi veya tire içerebilir.")
    creds = admin_credentials()
    if (creds and _fold_name(new) == _fold_name(creds[0])) or _fold_name(new) == "yerel":
        _fail(409, "Bu kullanıcı adı alınmış.")
    if new == old:
        _fail(422, "Yeni kullanıcı adı eskisiyle aynı.")

    def change(record, store):
        _check_password(account, record, body.password)
        changed = str(record.get("username_changed_at") or "")
        if changed:
            try:
                if datetime.fromisoformat(changed) + USERNAME_COOLDOWN > datetime.now(timezone.utc):
                    _fail(429, "Kullanıcı adı 30 günde bir değiştirilebilir.")
            except ValueError:
                pass
        for user in store["users"]:
            if isinstance(user, dict) and user is not record and _fold_name(str(user.get("username") or "")) == _fold_name(new):
                _fail(409, "Bu kullanıcı adı alınmış.")
        record["username"] = new
        record["username_changed_at"] = _now_iso()
        # Bu cihazın oturumu yeni kullanıcı adıyla yeniden verilir; diğerleri kapanır.
        record["sessions"] = []
        for user in store["users"]:
            if isinstance(user, dict) and _fold_name(str(user.get("referred_by") or "")) == _fold_name(old):
                user["referred_by"] = new
            for item in user.get("referrals") or [] if isinstance(user, dict) else []:
                if isinstance(item, dict) and _fold_name(str(item.get("username") or "")) == _fold_name(old):
                    item["username"] = new
        return record

    _edit(account, change)
    await _rename_everywhere(old, new)
    renamed = {**account, "username": new}
    response = JSONResponse({"username": new})
    client = request.client.host if request.client else ""
    response.set_cookie(COOKIE, issue_token(renamed, request.headers.get("user-agent", ""), client), max_age=MAX_AGE,
                        httponly=True, samesite="lax", secure=request.url.scheme == "https", path="/")
    return response


async def _rename_everywhere(old: str, new: str) -> None:
    """Kullanıcı adının anahtar olduğu her yer: topluluk üyelikleri, arkadaşlık/DM, ofis mesajları, açık oturum."""
    from api.db import rename_author
    from api.presence import get_hub
    from tools.communities import rename_member
    from tools.social import rename_user

    rename_member(old, new)
    rename_user(old, new)
    rename_author(old, new)
    await get_hub().rename_user(old, new)


# ---- Hesap: güvenlik (2FA, oturumlar) ----

class CodeBody(BaseModel):
    code: str = Field(min_length=1, max_length=12)


@router.post("/2fa/setup")
def setup_totp(request: Request) -> dict:
    account = _require(request)
    secret = base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")

    def change(record, store):
        totp = dict(record.get("totp") or {})
        if totp.get("enabled"):
            _fail(409, "İki adımlı doğrulama zaten açık.")
        totp["pending"] = secret
        record["totp"] = totp

    _edit(account, change)
    label = f"{TOTP_ISSUER}:{account['username']}".replace(" ", "%20")
    return {"secret": secret, "otpauth": f"otpauth://totp/{label}?secret={secret}&issuer={TOTP_ISSUER.replace(' ', '%20')}&digits=6&period=30"}


@router.post("/2fa/enable")
def enable_totp(body: CodeBody, request: Request) -> dict:
    account = _require(request)

    def change(record, store):
        totp = dict(record.get("totp") or {})
        pending = str(totp.get("pending") or "")
        if not pending:
            _fail(409, "Önce kurulumu başlatın.")
        if not verify_totp(pending, body.code):
            _fail(422, "Kod doğrulanamadı; uygulamadaki güncel 6 haneli kodu yazın.")
        record["totp"] = {"enabled": True, "secret": pending, "enabled_at": _now_iso()}

    _edit(account, change)
    return {"totp_enabled": True}


@router.post("/2fa/disable")
def disable_totp(body: CodeBody, request: Request) -> dict:
    account = _require(request)

    def change(record, store):
        totp = record.get("totp") or {}
        if not totp.get("enabled"):
            _fail(409, "İki adımlı doğrulama zaten kapalı.")
        if not verify_totp(str(totp.get("secret") or ""), body.code):
            _fail(422, "Kod doğrulanamadı.")
        record["totp"] = {}

    _edit(account, change)
    return {"totp_enabled": False}


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: str, request: Request) -> dict:
    account = _require(request)
    _edit(account, lambda record, store: record.update(sessions=[item for item in record.get("sessions") or [] if item.get("id") != session_id]))
    return {"revoked": True}


@router.post("/sessions/revoke-others")
def revoke_other_sessions(request: Request) -> dict:
    account = _require(request)
    sid = str(account.get("sid") or "")
    _edit(account, lambda record, store: record.update(sessions=[item for item in record.get("sessions") or [] if item.get("id") == sid]))
    return {"revoked": True}


# ---- Hesap: tehlike bölgesi ----

class DangerBody(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    confirm: str = Field(default="", max_length=32)


async def _signed_out(account: dict) -> JSONResponse:
    from api.presence import get_hub

    await get_hub().kick(account["username"])
    response = JSONResponse({"ok": True})
    response.delete_cookie(COOKIE, path="/")
    return response


@router.post("/disable")
async def disable_account(body: DangerBody, request: Request) -> JSONResponse:
    account = _require(request)
    if not _is_employee(account):
        _fail(403, "Kurucu hesabı devre dışı bırakılamaz.")

    def change(record, store):
        _check_password(account, record, body.password)
        record["disabled"] = True
        record["sessions"] = []

    _edit(account, change)
    return await _signed_out(account)


@router.post("/delete")
async def delete_account(body: DangerBody, request: Request) -> JSONResponse:
    account = _require(request)
    if not _is_employee(account):
        _fail(403, "Kurucu hesabı silinemez.")
    if _fold_name(body.confirm) != _fold_name(account["username"]):
        _fail(422, "Onay için kullanıcı adınızı yazın.")

    def change(record, store):
        _check_password(account, record, body.password)
        store["users"] = [user for user in store["users"] if user is not record]

    _edit(account, change)
    return await _signed_out(account)


# ---- Gizlilik ----

class PrivacyBody(BaseModel):
    visibility: str | None = None
    friend_requests: bool | None = None
    direct_messages: bool | None = None
    calls: str | None = None
    show_activity: bool | None = None


@router.patch("/privacy")
async def update_privacy(body: PrivacyBody, request: Request) -> dict:
    account = _require(request)
    if body.visibility is not None and body.visibility not in VISIBILITY:
        _fail(422, "Geçersiz görünürlük.")
    if body.calls is not None and body.calls not in CALLS:
        _fail(422, "Geçersiz arama tercihi.")

    def change(record, store):
        merged = {**privacy_of(record), **{key: value for key, value in body.model_dump().items() if value is not None}}
        record["privacy"] = merged
        return merged

    saved = _edit(account, change)
    await _announce(account)
    return {"privacy": saved}


@router.get("/export")
def export_data(request: Request) -> Response:
    account = _require(request)
    record = _record(account)
    hidden = {"password_hash", "totp", "sessions"}
    from tools import communities, social

    payload = {
        "exported_at": _now_iso(),
        "account": {key: value for key, value in record.items() if key not in hidden},
        "username": account["username"],
        "role": account["role"],
        "security": {"totp_enabled": bool((record.get("totp") or {}).get("enabled")), "sessions": len(record.get("sessions") or [])},
        "communities": [{"id": item["id"], "name": item["name"], "role": (item.get("role") or {}).get("name")} for item in communities.list_for(account)],
        "friends": social.overview(account["username"]),
    }
    body = json.dumps(payload, ensure_ascii=False, indent=2, default=str)
    name = f"bcd-veri-{account['username']}.json"
    return Response(body, media_type="application/json", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ---- Bağlantılar ----

class ConnectionBody(BaseModel):
    handle: str = Field(min_length=1, max_length=60)


@router.put("/connections/{provider}")
async def connect_account(provider: str, body: ConnectionBody, request: Request) -> dict:
    """Elle kullanıcı adı yazarak bağlama kapalı — resmi OAuth / OpenID kullanın."""
    _require(request)
    if provider not in PROVIDERS:
        _fail(404, "Bilinmeyen hizmet.")
    _fail(
        403,
        f"{PROVIDERS[provider]['name']} hesabını bağlamak için Ayarlar → Bağlantılar’dan resmi giriş ekranını kullanın.",
    )


@router.delete("/connections/{provider}")
async def disconnect_account(provider: str, request: Request) -> dict:
    account = _require(request)
    _edit(account, lambda record, store: record.update(connections=[item for item in record.get("connections") or [] if isinstance(item, dict) and item.get("provider") != provider]))
    await _announce(account)
    return {"connections": _connections(_record(account))}


class ShowBody(BaseModel):
    show: bool


@router.patch("/connections")
async def show_connections(body: ShowBody, request: Request) -> dict:
    account = _require(request)
    _edit(account, lambda record, store: record.update(show_connections=body.show))
    await _announce(account)
    return {"show_connections": body.show}


def _referral_link(request: Request, account: dict) -> str:
    return f"{request.base_url}giris?ref={account['username']}"


@router.get("/referral-link")
def referral_link(request: Request) -> dict:
    account = _require(request)
    from api.auth import current_invite_code

    return {"link": _referral_link(request, account) + "&davet=" + current_invite_code()}


# ---- Profil kartı (başka kullanıcının profili) ----

async def _announce(account: dict) -> None:
    """Profil kartını etkileyen her değişiklikte açık istemcilerin kart önbelleği tazelenir."""
    from api.presence import get_hub

    await get_hub().announce_profile(account["username"])


def _target(username: str) -> tuple[dict, dict] | None:
    """Kullanıcı adından (hesap, kayıt). Kapatılmış hesaplar bulunmaz."""
    from api.auth import LOCAL_USERNAME, founder_profile

    store = load_store()
    creds = admin_credentials()
    wanted = _fold_name(username.strip())
    founder_name = creds[0] if creds else LOCAL_USERNAME
    if wanted and wanted == _fold_name(founder_name):
        profile = founder_profile()
        record = store.get("founder") if isinstance(store.get("founder"), dict) else {}
        return {"username": founder_name, "role": "founder", "name": profile["name"], "title": profile["title"],
                "avatar": profile["avatar"], "style": profile["style"]}, record
    for user in store["users"]:
        if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == wanted and not user.get("disabled"):
            from api.auth import clean_avatar, clean_style

            return {"username": str(user["username"]), "role": "employee", "name": str(user.get("name") or user["username"]),
                    "title": str(user.get("title") or ""), "avatar": clean_avatar(user.get("avatar")),
                    "style": clean_style(user.get("style"))}, user
    return None


def _mutual_communities(viewer: dict, target: dict) -> list[dict]:
    from tools.communities import all_communities, member_role

    rows = []
    for doc in all_communities():
        if member_role(doc, viewer) is not None and member_role(doc, target) is not None:
            rows.append({"id": doc["id"], "name": doc.get("name") or doc["id"], "icon": doc.get("icon") or ""})
    return rows


def _activity_of(username: str) -> dict | None:
    """Kartın "Şu an oynuyor" bilgisi: masaüstü Rich Presence (peer.activity), yoksa 3D oyun masası."""
    from api.presence import get_hub
    from api.table_games import get_table_games

    key = _fold_name(username)
    peers = {peer_id: peer for peer_id, peer in get_hub().peers.items() if _fold_name(str(peer.get("user_id") or "")) == key}
    for peer in peers.values():
        activity = peer.get("activity")
        if isinstance(activity, dict) and activity.get("game_name"):
            return dict(activity)
    table = get_table_games().activity_of(set(peers)) if peers else None
    if not table:
        return None
    return {"source": "table", "game_name": table["name"], "game": table["game"], "state": table["state"],
            "players": table["players"], "seats": table["seats"]}


def _status_of(username: str) -> str:
    from api.presence import get_hub

    key = _fold_name(username)
    for peer in get_hub().peers.values():
        if _fold_name(str(peer.get("user_id") or "")) == key:
            status = str(peer.get("status") or "online")
            return "offline" if status == "invisible" else status
    return "offline"


@router.get("/card/{username}")
def profile_card(username: str, request: Request) -> dict:
    from tools.social import relation

    viewer = _require(request)
    found = _target(username)
    if not found:
        _fail(404, "Kullanıcı bulunamadı.")
    target, record = found
    me = _fold_name(viewer["username"]) == _fold_name(target["username"])
    link = "self" if me else relation(viewer["username"], target["username"])
    mutual = [] if me else _mutual_communities(viewer, target)
    visibility = privacy_of(record)["visibility"]
    allowed = me or visibility == "public" or (visibility == "communities" and (mutual or link == "friend")) or (
        visibility == "friends" and link == "friend")
    base = {
        "username": target["username"], "name": target["name"], "avatar": target["avatar"],
        "status": _status_of(target["username"]), "relation": link, "limited": not allowed,
    }
    if not allowed:
        return {**base, "visibility": visibility}
    show = record.get("show_connections", True) is not False
    return {
        **base,
        "title": target["title"], "role": target["role"], "style": target["style"],
        "cosmetics": _cosmetics(record),
        "connections": _connections(record) if show else [],
        "mutual_communities": mutual,
        "created_at": str(record.get("created_at") or ""),
        "activity": _activity_of(target["username"]) if privacy_of(record).get("show_activity", True) else None,
    }


# ---- Uygulama tercihleri (tema, hızlı CSS): hesapta saklanır, yalnız sahibine uygulanır ----
THEMES = (
    "koyu-gece", "saf-siyah", "siber-neon", "zumrut-arena", "kizil-kusatma",
    "terminal-matrix", "gece-ide", "lofi-studio", "synthwave-80", "odak-kutuphane",
    "doodle-espor", "doodle-arcade", "doodle-code", "doodle-pcb", "doodle-rhythm",
    "doodle-jazz", "doodle-library", "doodle-space", "doodle-coffee", "doodle-origami",
    "new-year",
    "acik", "mor-lounge",  # geriye dönük uyumluluk
)
MAX_CSS = 20000


class PrefsBody(BaseModel):
    theme: str | None = None
    custom_css: str | None = Field(default=None, max_length=MAX_CSS)
    app: dict | None = None


# Görünüm / sohbet tercihleri (static/appsettings.js): hesapta saklanır, her cihazda aynı açılır.
APP_PREF_RULES = {
    "zoom": (int, 50, 200), "chatFont": (int, 0, 24),
    "wallpaper": (bool,), "unreadBadges": (bool,), "linkPreviews": (bool,), "reactions": (bool,), "emoticons": (bool,),
    "spoilers": (str, ("click", "always")),
}


def _clean_app_prefs(raw) -> dict:
    out: dict = {}
    if not isinstance(raw, dict):
        return out
    for key, rule in APP_PREF_RULES.items():
        if key not in raw:
            continue
        value = raw[key]
        if rule[0] is int and isinstance(value, (int, float)) and not isinstance(value, bool):
            out[key] = max(rule[1], min(rule[2], int(value)))
        elif rule[0] is bool and isinstance(value, bool):
            out[key] = value
        elif rule[0] is str and value in rule[1]:
            out[key] = value
    return out


def _prefs_of(record: dict) -> dict:
    raw = record.get("app_prefs") if isinstance(record.get("app_prefs"), dict) else {}
    return {
        "theme": raw.get("theme") if raw.get("theme") in THEMES else "koyu-gece",
        "custom_css": str(raw.get("custom_css") or "")[:MAX_CSS],
        "app": _clean_app_prefs(raw.get("app")),
    }


@router.get("/prefs")
def read_prefs(request: Request) -> dict:
    return _prefs_of(_record(_require(request)))


@router.put("/prefs")
def save_prefs(body: PrefsBody, request: Request) -> dict:
    account = _require(request)
    if body.theme is not None and body.theme not in THEMES:
        _fail(422, "Geçersiz tema.")

    def change(record, store):
        current = _prefs_of(record)
        update = {key: value for key, value in body.model_dump().items() if value is not None and key != "app"}
        merged = {**current, **update}
        if body.app is not None:
            merged["app"] = {**current["app"], **_clean_app_prefs(body.app)}
        record["app_prefs"] = merged
        return merged

    return _edit(account, change)
