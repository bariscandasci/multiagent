"""Davet kodlu çalışan hesapları ve imzalı oturum çerezi.

Şifreler PBKDF2 ile `data/kullanicilar.json` içine yazılır. Düz metin tutulmaz.
Testler `USERS_PATH` yolunu geçici bir dosyaya çevirir.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import threading
import copy
import os
import re
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path

from config import ROOT, admin_credentials, get_settings
from tools.json_store import database_url, json_lock, read_json, save_json_safe

USERS_PATH = ROOT / "data" / "kullanicilar.json"
COOKIE = "bcd_session"
MAX_AGE = 14 * 24 * 3600
ITERATIONS = 260_000
USER_RE = re.compile(r"^[A-Za-z0-9._-]{3,32}$")
FOUNDER_NAME = "Barış Can Daşcı"
FOUNDER_TITLE = "Kurucu (Admin)"


class AuthError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        self.status = status
        self.detail = detail
        super().__init__(detail)


def _blank_store() -> dict:
    return {
        "invite_code": "",
        "founder": {"name": FOUNDER_NAME, "title": FOUNDER_TITLE},
        "users": [],
    }


# Kullanıcı kaydı her istekte (oturum doğrulama) okunur. Uzak veritabanında bu her seferinde
# birkaç ağ turu demektir; tek süreçli sunucuda yazmalar da buradan geçtiği için bellekte tutulur.
STORE_TTL = 30.0
_store_cache: dict = {"key": None, "at": 0.0, "value": None}
_store_guard = threading.Lock()


def reset_store_cache() -> None:
    with _store_guard:
        _store_cache.update(key=None, at=0.0, value=None)


def load_store() -> dict:
    key = (database_url(), str(USERS_PATH))
    with _store_guard:
        if _store_cache["key"] == key and time.monotonic() - _store_cache["at"] < STORE_TTL:
            return copy.deepcopy(_store_cache["value"])
    payload = _read_store()
    with _store_guard:
        _store_cache.update(key=key, at=time.monotonic(), value=copy.deepcopy(payload))
    return payload


def read_store() -> dict:
    """Salt okunur görünüm: önbellekteki kaydı KOPYALAMADAN döndürür; çağıran değiştirmemelidir.

    Her kimlikli istek (oturum doğrulama, dizin, profil) kayıtı yalnızca okur; load_store()'un derin kopyası
    kullanıcı sayısıyla büyüyen boşa CPU'ydu. Yazan yollar load_store() + _save() kullanmaya devam eder.
    """
    key = (database_url(), str(USERS_PATH))
    with _store_guard:
        if _store_cache["key"] == key and time.monotonic() - _store_cache["at"] < STORE_TTL:
            return _store_cache["value"]
    payload = _read_store()
    with _store_guard:
        _store_cache.update(key=key, at=time.monotonic(), value=payload)
    return payload


def _read_store() -> dict:
    try:
        payload = read_json(USERS_PATH)
    except (OSError, json.JSONDecodeError) as exc:
        raise AuthError(500, "Kullanıcı kaydı okunamadı.") from exc
    if payload is None:
        return _blank_store()
    if not isinstance(payload, dict):
        raise AuthError(500, "Kullanıcı kaydı okunamadı.")
    payload.setdefault("invite_code", "")
    founder = payload.get("founder")
    if not isinstance(founder, dict):
        payload["founder"] = {"name": FOUNDER_NAME, "title": FOUNDER_TITLE}
    users = payload.get("users")
    payload["users"] = users if isinstance(users, list) else []
    return payload


def _save(store: dict) -> None:
    save_json_safe(USERS_PATH, store)
    reset_store_cache()


def current_invite_code() -> str:
    stored = str(read_store().get("invite_code") or "").strip()
    if stored:
        return stored
    return get_settings().team_invite_code


AVATAR_RE = re.compile(r"^/api/attachments/att-[a-f0-9]{24}$")


def clean_avatar(value: object) -> str:
    """Profil fotoğrafı yalnız uygulamaya yüklenmiş bir görselin adresi olabilir (ya da boş)."""
    text = str(value or "").strip()
    return text if AVATAR_RE.fullmatch(text) else ""


def founder_profile() -> dict[str, str]:
    founder = read_store().get("founder") or {}
    name = str(founder.get("name") or FOUNDER_NAME).strip() or FOUNDER_NAME
    title = str(founder.get("title") or FOUNDER_TITLE).strip() or FOUNDER_TITLE
    return {
        "name": name,
        "title": title,
        "avatar": clean_avatar(founder.get("avatar")),
        "style": clean_style(founder.get("style")),
    }


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _fold_name(value: str) -> str:
    return value.casefold()


def find_user(username: str) -> dict | None:
    wanted = _fold_name(username.strip())
    if not wanted:
        return None
    for user in read_store()["users"]:
        if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == wanted:
            return dict(user)  # paylaşılan kaydın üst düzey kopyası: çağıran önbelleği bozamaz
    return None


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, rounds, salt, digest = str(stored).split("$", 3)
        count = int(rounds)
    except (ValueError, AttributeError):
        return False
    if scheme != "pbkdf2_sha256" or count < 1 or count > 1_000_000:
        return False
    check = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), count).hex()
    return secrets.compare_digest(check, digest)


def _same(left: str, right: str) -> bool:
    return secrets.compare_digest(
        hashlib.sha256(left.encode("utf-8")).digest(),
        hashlib.sha256(right.encode("utf-8")).digest(),
    )


def _label(value: str, field: str) -> str:
    text = " ".join(str(value or "").split())
    if len(text) < 2 or len(text) > 80 or any(ord(char) < 32 for char in text):
        raise AuthError(422, f"{field} 2 ile 80 karakter arasında olmalı.")
    return text


def clean_style(value: object) -> dict:
    raw = value if isinstance(value, dict) else {}
    font = str(raw.get("font") or "yuvarlak")[:32]
    accent = str(raw.get("accent") or "#5865f2")[:7]
    name_color = str(raw.get("nameColor") or "#FFFFFF")[:7]
    theme = str(raw.get("theme") or accent)[:7]
    pronouns = " ".join(str(raw.get("pronouns") or "").split())[:40]
    handle = str(raw.get("handle") or "").strip()[:32]
    return {
        "font": font,
        "accent": accent if accent.startswith("#") else "#5865f2",
        "nameColor": name_color if name_color.startswith("#") else "#FFFFFF",
        "nameGradient": bool(raw.get("nameGradient")),
        "theme": theme if theme.startswith("#") else "#5865f2",
        "pronouns": pronouns,
        "handle": handle,
        "bannerColor": str(raw.get("bannerColor") or theme)[:7],
        "bannerImage": str(raw.get("bannerImage") or "")[:120],
        "bio": " ".join(str(raw.get("bio") or "").split())[:190],
    }


def _public(account: dict) -> dict:
    return {
        "authenticated": True,
        "username": account["username"],
        "name": account["name"],
        "title": account["title"],
        "role": account["role"],
        "avatar": clean_avatar(account.get("avatar")),
        "style": clean_style(account.get("style")),
        # AI Departmanları / Canlı Finans / Kayıtlı Projeler: kurucu ve kurucunun izin verdikleri
        "private_access": has_private_access(account),
    }


def has_private_access(account: dict | None) -> bool:
    """Özel bölümlere (AI departmanları, finans defteri, kayıtlı projeler) erişim: kurucu ya da kurucunun izin verdiği üye."""
    if not account:
        return False
    if account.get("role") == "founder":
        return True
    user = find_user(str(account.get("username") or ""))
    return bool(user and not user.get("disabled") and user.get("private_access") is True)


def set_private_access(username: str, allowed: bool) -> dict:
    creds = admin_credentials()
    if creds and _fold_name(username) == _fold_name(creds[0]):
        raise AuthError(403, "Kurucunun erişimi her zaman açıktır.")
    with json_lock(USERS_PATH):
        store = load_store()
        for user in store["users"]:
            if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == _fold_name(username.strip()):
                user["private_access"] = bool(allowed)
                _save(store)
                return {"username": user["username"], "private_access": bool(allowed)}
    raise AuthError(404, "Çalışan bulunamadı.")


def _referrer(ref: str) -> str:
    """Davet bağlantısındaki ?ref= kullanıcı adı; geçerli bir hesap değilse boş."""
    wanted = str(ref or "").strip()
    if not wanted or not USER_RE.fullmatch(wanted):
        return ""
    creds = admin_credentials()
    if creds and _fold_name(wanted) == _fold_name(creds[0]):
        return creds[0]
    user = find_user(wanted)
    return str(user.get("username")) if user and not user.get("disabled") else ""


def register_user(invite_code: str, name: str, title: str, username: str, password: str, ref: str = "", check_invite: bool = True) -> dict:
    # Davet kodu isteğe bağlıdır: boşsa kayıt olur (hiçbir topluluğa girmeden); doluysa ekip kodu ya da bir topluluk
    # koduyla eşleşmelidir. Topluluk kodu app.py'de doğrulanır (check_invite=False ile çağrılır).
    given = str(invite_code or "").strip()
    if check_invite and given and not _same(given, current_invite_code()):
        raise AuthError(403, "Davet kodu hatalı.")
    cleaned = str(username or "").strip()
    if not USER_RE.fullmatch(cleaned):
        raise AuthError(422, "Kullanıcı adı 3-32 karakter olmalı ve harf, rakam, nokta, alt çizgi veya tire içerebilir.")
    if not isinstance(password, str) or len(password) < 8 or len(password) > 128:
        raise AuthError(422, "Şifre en az 8 karakter olmalı.")
    person = _label(name, "Ad soyad")
    job = _label(title, "Unvan")
    creds = admin_credentials()
    if creds and _fold_name(cleaned) == _fold_name(creds[0]):
        raise AuthError(409, "Bu kullanıcı adı alınmış.")
    with json_lock(USERS_PATH):
        store = load_store()
        for user in store["users"]:
            if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == _fold_name(cleaned):
                raise AuthError(409, "Bu kullanıcı adı alınmış.")
        if len(store["users"]) >= 200:
            raise AuthError(403, "Ekip listesi dolu.")
        record = {
            "username": cleaned,
            "name": person,
            "title": job,
            "password_hash": hash_password(password),
            "role": "employee",
            "disabled": False,
            "created_at": _now_iso(),
        }
        referrer = _referrer(ref)
        if referrer and _fold_name(referrer) != _fold_name(cleaned):
            record["referred_by"] = referrer
            owner = account_record(store, {"username": referrer, "role": "founder" if creds and _fold_name(referrer) == _fold_name(creds[0]) else "employee"})
            if owner is not None:
                owner.setdefault("referrals", []).append({"username": cleaned, "at": record["created_at"]})
        store["users"].append(record)
        _save(store)
    return {"username": cleaned, "name": person, "title": job, "role": "employee"}


def authenticate(username: str, password: str) -> dict | None:
    """Kurucu hesabı veya etkin çalışan. Devre dışı ve hatalı giriş None döner."""
    given = str(username or "").strip()
    secret = password if isinstance(password, str) else ""
    creds = admin_credentials()
    if creds and _same(given, creds[0]) and _same(secret, creds[1]):
        profile = founder_profile()
        return {
            "username": creds[0],
            "name": profile["name"],
            "title": profile["title"],
            "role": "founder",
            "avatar": profile["avatar"],
            "style": profile.get("style") or clean_style(None),
        }
    user = find_user(given)
    if not user or user.get("disabled"):
        return None
    if not verify_password(secret, str(user.get("password_hash") or "")):
        return None
    return {
        "username": str(user.get("username") or given),
        "name": str(user.get("name") or given),
        "title": str(user.get("title") or ""),
        "role": "employee",
        "avatar": clean_avatar(user.get("avatar")),
        "style": clean_style(user.get("style")),
    }


OTP_REQUIRED = "İki adımlı doğrulama kodu gerekli."


def login_account(username: str, password: str, otp: str = "") -> dict:
    given = str(username or "").strip()
    secret = password if isinstance(password, str) else ""
    user = find_user(given)
    if user and user.get("disabled") and verify_password(secret, str(user.get("password_hash") or "")):
        raise AuthError(403, "Hesap devre dışı.")
    account = authenticate(given, secret)
    if account is None:
        raise AuthError(401, "Kullanıcı adı veya şifre hatalı.")
    from api.account import totp_secret, verify_totp

    shared = totp_secret(account)
    if shared:
        if not str(otp or "").strip():
            raise AuthError(428, OTP_REQUIRED)
        if not verify_totp(shared, otp):
            raise AuthError(401, "Doğrulama kodu hatalı.")
    _touch_login(account)
    return account


def account_record(store: dict, account: dict) -> dict | None:
    """Hesabın değiştirilebilir kaydı: kurucu (ve giriş kapalıyken yerel kurucu) için store["founder"]."""
    if account.get("role") == "founder":
        founder = store.get("founder")
        if not isinstance(founder, dict):
            founder = {"name": FOUNDER_NAME, "title": FOUNDER_TITLE}
            store["founder"] = founder
        return founder
    wanted = _fold_name(str(account.get("username") or ""))
    for user in store["users"]:
        if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == wanted:
            return user
    return None


def _touch_login(account: dict) -> None:
    with json_lock(USERS_PATH):
        store = load_store()
        record = account_record(store, account)
        if record is not None:
            record["last_login"] = _now_iso()
            _save(store)


def _session_key() -> bytes:
    secret = os.getenv("SESSION_SECRET", "").strip()
    if not secret:
        creds = admin_credentials()
        secret = creds[1] if creds else "bcd-local"
    return hashlib.sha256(b"bcd-session:" + secret.encode("utf-8")).digest()


MAX_SESSIONS = 10


def _register_session(account: dict, agent: str, ip: str) -> str:
    """Oturumu hesap kaydına yazar; Hesap > Güvenlik'te listelenir ve tek tek kapatılabilir."""
    sid = secrets.token_hex(8)
    with json_lock(USERS_PATH):
        store = load_store()
        record = account_record(store, account)
        if record is None:
            return ""
        sessions = [item for item in (record.get("sessions") or []) if isinstance(item, dict) and item.get("id")]
        sessions.append({"id": sid, "created_at": _now_iso(), "agent": str(agent or "")[:160], "ip": str(ip or "")[:64]})
        record["sessions"] = sessions[-MAX_SESSIONS:]
        _save(store)
    return sid


def _session_alive(record: dict | None, sid: str) -> bool:
    return bool(record) and any(isinstance(item, dict) and item.get("id") == sid for item in record.get("sessions") or [])


def issue_token(account: dict, agent: str = "", ip: str = "") -> str:
    payload = {
        "u": account["username"],
        "r": account["role"],
        "exp": int(time.time()) + MAX_AGE,
    }
    sid = _register_session(account, agent, ip)
    if sid:
        payload["s"] = sid
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    signature = hmac.new(_session_key(), body.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{body}.{signature}"


def read_token(token: str) -> dict | None:
    body, separator, signature = str(token or "").partition(".")
    if not separator or not body or not signature:
        return None
    expected = hmac.new(_session_key(), body.encode("ascii"), hashlib.sha256).hexdigest()
    if len(signature) != len(expected) or not secrets.compare_digest(signature, expected):
        return None
    try:
        payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
    except (ValueError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    try:
        expires = int(payload.get("exp") or 0)
    except (TypeError, ValueError):
        return None
    if expires < time.time():
        return None
    return payload


def cookie_from_scope(scope) -> str:
    for key, value in scope.get("headers") or []:
        if key.lower() != b"cookie":
            continue
        for part in value.decode("latin-1").split(";"):
            name, separator, raw = part.strip().partition("=")
            if separator and name == COOKIE:
                return raw
    return ""


def account_from_token(token: str) -> dict | None:
    payload = read_token(token)
    if payload is None:
        return None
    username = str(payload.get("u") or "")
    role = str(payload.get("r") or "")
    sid = str(payload.get("s") or "")
    creds = admin_credentials()
    if role == "founder":
        if creds is None or not _same(username, creds[0]):
            return None
        # Oturum kimliği olmayan eski çerezler kabul edilir; kimlikliler kapatılabilir.
        if sid and not _session_alive(read_store().get("founder"), sid):
            return None
        profile = founder_profile()
        return {
            "username": creds[0],
            "name": profile["name"],
            "title": profile["title"],
            "role": "founder",
            "avatar": profile["avatar"],
            "style": profile.get("style") or clean_style(None),
            "sid": sid,
        }
    if role != "employee":
        return None
    user = find_user(username)
    if not user or user.get("disabled"):
        return None
    if sid and not _session_alive(user, sid):
        return None
    return {
        "username": str(user.get("username") or username),
        "name": str(user.get("name") or username),
        "title": str(user.get("title") or ""),
        "role": "employee",
        "avatar": clean_avatar(user.get("avatar")),
        "style": clean_style(user.get("style")),
        "sid": sid,
    }


def _basic_pair(scope) -> tuple[str, str]:
    header = ""
    for key, value in scope.get("headers") or []:
        if key.lower() == b"authorization":
            header = value.decode("latin-1")
            break
    if not header.lower().startswith("basic "):
        return "", ""
    try:
        decoded = base64.b64decode(header.split(" ", 1)[1].strip(), validate=True).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        return "", ""
    username, separator, password = decoded.partition(":")
    if not separator:
        return "", ""
    return username, password


def identity_from_scope(scope) -> dict | None:
    account = account_from_token(cookie_from_scope(scope))
    if account is not None:
        return account
    username, password = _basic_pair(scope)
    if not username:
        return None
    account = authenticate(username, password)
    if account is not None:
        from api.account import totp_secret

        # Basic Auth her istekte yalnız parola taşır; 2FA açık hesap bu yolla giremez.
        if totp_secret(account):
            return None
    return account


LOCAL_USERNAME = "yerel"


def effective_account(scope) -> dict | None:
    """Giriş yapan hesap. Kimlik doğrulaması kapalıysa (yerel geliştirme) yerel kurucu."""
    account = identity_from_scope(scope)
    if account is not None:
        return account
    if admin_credentials() is None:
        profile = founder_profile()
        return {"username": LOCAL_USERNAME, "name": profile["name"], "title": profile["title"], "role": "founder"}
    return None


def update_profile(account: dict, name: str, title: str, avatar: str | None = None, style: object | None = None) -> dict:
    person = _label(name, "Ad soyad")
    job = _label(title, "Unvan")
    styled = clean_style(style) if style is not None else None
    with json_lock(USERS_PATH):
        store = load_store()
        if account["role"] == "founder":
            founder = dict(store.get("founder") or {})
            founder.update({"name": person, "title": job})
            if avatar is not None:
                founder["avatar"] = clean_avatar(avatar)
            if styled is not None:
                founder["style"] = styled
            store["founder"] = founder
            _save(store)
            return {
                **account,
                "name": person,
                "title": job,
                "avatar": clean_avatar(founder.get("avatar")),
                "style": clean_style(founder.get("style")),
            }
        for user in store["users"]:
            if isinstance(user, dict) and user.get("username") == account["username"]:
                user["name"] = person
                user["title"] = job
                if avatar is not None:
                    user["avatar"] = clean_avatar(avatar)
                if styled is not None:
                    user["style"] = styled
                _save(store)
                return {
                    **account,
                    "name": person,
                    "title": job,
                    "avatar": clean_avatar(user.get("avatar")),
                    "style": clean_style(user.get("style")),
                }
    raise AuthError(404, "Hesap bulunamadı.")


def set_invite_code(code: str) -> str:
    cleaned = str(code or "").strip()
    if len(cleaned) < 4 or len(cleaned) > 40 or any(ord(char) < 32 for char in cleaned):
        raise AuthError(422, "Davet kodu 4 ile 40 karakter arasında olmalı.")
    with json_lock(USERS_PATH):
        store = load_store()
        store["invite_code"] = cleaned
        _save(store)
    return cleaned


def set_disabled(username: str, disabled: bool = True) -> dict:
    creds = admin_credentials()
    if creds and _fold_name(username) == _fold_name(creds[0]):
        raise AuthError(403, "Kurucu hesabı kapatılamaz.")
    with json_lock(USERS_PATH):
        store = load_store()
        for user in store["users"]:
            if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == _fold_name(username.strip()):
                user["disabled"] = bool(disabled)
                _save(store)
                return {
                    "username": user["username"],
                    "name": user.get("name") or "",
                    "title": user.get("title") or "",
                    "disabled": bool(user["disabled"]),
                }
    raise AuthError(404, "Çalışan bulunamadı.")


def delete_user(username: str) -> dict:
    creds = admin_credentials()
    if creds and _fold_name(username) == _fold_name(creds[0]):
        raise AuthError(403, "Kurucu hesabı silinemez.")
    with json_lock(USERS_PATH):
        store = load_store()
        kept = []
        removed = None
        for user in store["users"]:
            if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == _fold_name(username.strip()):
                removed = user
                continue
            kept.append(user)
        if removed is None:
            raise AuthError(404, "Çalışan bulunamadı.")
        store["users"] = kept
        _save(store)
    return {"username": str(removed.get("username") or username), "deleted": True}


def _online_index() -> tuple[set[str], set[str]]:
    users: set[str] = set()
    names: set[str] = set()
    try:
        from api.presence import get_hub

        for peer in get_hub().peers.values():
            key = str(peer.get("user_key") or "").casefold()
            name = str(peer.get("name") or "").strip()
            if key:
                users.add(key)
            elif name:
                names.add(name)
    except Exception:
        return set(), set()
    return users, names


def _person_online(username: str, name: str, online_users: set[str], online_names: set[str]) -> bool:
    if username and _fold_name(username) in online_users:
        return True
    return not username and bool(name) and name in online_names


def team_view() -> dict:
    store = read_store()
    online_users, online_names = _online_index()
    users = []
    creds = admin_credentials()
    if creds:
        profile = founder_profile()
        users.append(
            {
                "username": creds[0],
                "name": profile["name"],
                "title": profile["title"],
                "role": "founder",
                "avatar": clean_avatar(profile.get("avatar")),
                "created_at": "",
                "disabled": False,
                "private_access": True,
                "locked": True,
                "online": _person_online(creds[0], profile["name"], online_users, online_names),
            }
        )
    for user in store["users"]:
        if not isinstance(user, dict):
            continue
        username = str(user.get("username") or "")
        name = str(user.get("name") or "")
        users.append(
            {
                "username": username,
                "name": name,
                "title": user.get("title") or "",
                "role": "employee",
                "avatar": clean_avatar(user.get("avatar")),
                "created_at": user.get("created_at") or "",
                "disabled": bool(user.get("disabled")),
                "private_access": user.get("private_access") is True,
                "locked": False,
                "online": _person_online(username, name, online_users, online_names),
            }
        )
    return {"invite_code": current_invite_code(), "users": users}


def list_directory() -> list[dict]:
    people: list[dict] = []
    creds = admin_credentials()
    if creds is not None:
        profile = founder_profile()
        people.append(
            {
                "username": creds[0],
                "name": profile["name"],
                "title": profile["title"],
                "role": "founder",
                "avatar": profile["avatar"],
            }
        )
    for user in read_store()["users"]:
        if not isinstance(user, dict) or user.get("disabled"):
            continue
        people.append(
            {
                "username": str(user.get("username") or ""),
                "name": str(user.get("name") or user.get("username") or ""),
                "title": str(user.get("title") or ""),
                "role": "employee",
                "avatar": clean_avatar(user.get("avatar")),
            }
        )
    online_users, online_names = _online_index()
    for person in people:
        person["online"] = _person_online(person["username"], person["name"], online_users, online_names)
    return people


def public_account(account: dict) -> dict:
    return _public(account)
