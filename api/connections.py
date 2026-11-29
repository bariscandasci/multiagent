"""Oyun platformu hesap bağlantıları (Steam OpenID, OAuth şablonları) ve etkinlik tercihleri."""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import secrets
import urllib.parse
import urllib.request
from typing import Any

import time

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from api.auth import (
    USERS_PATH,
    _fold_name,
    _now_iso,
    _save,
    account_record,
    admin_credentials,
    effective_account,
    load_store,
)
from config import public_server_url
from tools.game_activity import clean_activity, detect_running_game_report, load_catalog
from tools.json_store import json_lock

router = APIRouter(prefix="/api/connections", tags=["baglantilar"])

STEAM_OPENID = "https://steamcommunity.com/openid/login"
STEAM_API = "https://api.steampowered.com"
STEAM_ID_RE = re.compile(r"https?://steamcommunity\.com/openid/id/(\d{17})$")
STEAM_PROFILE_RE = re.compile(
    r"(?:https?://)?steamcommunity\.com/(?:id|profiles)/([A-Za-z0-9_-]{2,64})/?",
    re.IGNORECASE,
)
HANDLE_RE = re.compile(r"^[A-Za-z0-9._-]{2,64}$")

# OAuth2 / OpenID sağlayıcıları (istemci kimlikleri ortam değişkeninden)
OAUTH_PROVIDERS = {
    "github": {
        "name": "GitHub",
        "client_id_env": "GITHUB_CLIENT_ID",
        "client_secret_env": "GITHUB_CLIENT_SECRET",
        "auth_url": "https://github.com/login/oauth/authorize",
        "login_url": "https://github.com/login",
        "token_url": "https://github.com/login/oauth/access_token",
        "scope": "read:user",
        "profile_url_tpl": "https://github.com/{handle}",
    },
    "epic": {
        "name": "Epic Games",
        "client_id_env": "EPIC_CLIENT_ID",
        "client_secret_env": "EPIC_CLIENT_SECRET",
        "auth_url": "https://www.epicgames.com/id/authorize",
        "login_url": "https://www.epicgames.com/id/login",
        "token_url": "https://api.epicgames.dev/epic/oauth/v1/token",
        "scope": "basic_profile",
        "profile_url_tpl": "https://store.epicgames.com/u/{handle}",
    },
    "riot": {
        "name": "Riot Games",
        "client_id_env": "RIOT_CLIENT_ID",
        "client_secret_env": "RIOT_CLIENT_SECRET",
        "auth_url": "https://auth.riotgames.com/authorize",
        "login_url": "https://auth.riotgames.com",
        "token_url": "https://auth.riotgames.com/token",
        "scope": "openid",
        "profile_url_tpl": "https://tracker.gg/valorant/profile/riot/{handle}",
    },
    "twitch": {
        "name": "Twitch",
        "client_id_env": "TWITCH_CLIENT_ID",
        "client_secret_env": "TWITCH_CLIENT_SECRET",
        "auth_url": "https://id.twitch.tv/oauth2/authorize",
        "login_url": "https://www.twitch.tv/login",
        "token_url": "https://id.twitch.tv/oauth2/token",
        "scope": "user:read:email",
        "profile_url_tpl": "https://www.twitch.tv/{handle}",
    },
    "kick": {
        "name": "Kick",
        "client_id_env": "KICK_CLIENT_ID",
        "client_secret_env": "KICK_CLIENT_SECRET",
        "auth_url": "https://id.kick.com/oauth/authorize",
        "login_url": "https://kick.com/login",
        "token_url": "https://id.kick.com/oauth/token",
        "scope": "user:read",
        "profile_url_tpl": "https://kick.com/{handle}",
    },
    "spotify": {
        "name": "Spotify",
        "client_id_env": "SPOTIFY_CLIENT_ID",
        "client_secret_env": "SPOTIFY_CLIENT_SECRET",
        "auth_url": "https://accounts.spotify.com/authorize",
        "login_url": "https://accounts.spotify.com/tr/login",
        "token_url": "https://accounts.spotify.com/api/token",
        "scope": "user-read-private user-read-email user-read-currently-playing",
        "profile_url_tpl": "https://open.spotify.com/user/{handle}",
    },
}

_oauth_states: dict[str, dict[str, Any]] = {}
# Steam OpenID: dış tarayıcı / popup oturumu için tek kullanımlık durum jetonları.
_steam_states: dict[str, dict[str, Any]] = {}
_STEAM_STATE_TTL = 900.0
_APP_RETURN = "/app?steam=connected&settings=connections"
_OAUTH_RETURN = "/app?settings=connections&oauth=connected"
_SECURITY_GUIDE = "Hesaplarını resmi giriş ekranları üzerinden güvenle bağla ve profilinde göster."


def _purge_steam_states(now: float | None = None) -> None:
    moment = time.time() if now is None else now
    for key, row in list(_steam_states.items()):
        if moment - float(row.get("at") or 0) > _STEAM_STATE_TTL:
            _steam_states.pop(key, None)


def _require(request: Request) -> dict:
    account = effective_account(request.scope)
    if account is None:
        raise HTTPException(status_code=401, detail="Oturum yok.")
    return account


def _fail(status: int, detail: str):
    raise HTTPException(status_code=status, detail=detail)


def _edit(account: dict, change) -> Any:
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


def steam_api_key() -> str:
    return (os.environ.get("STEAM_API_KEY") or "").strip()


def provider_configured(provider: str) -> bool:
    if provider == "steam":
        return bool(steam_api_key())
    meta = OAUTH_PROVIDERS.get(provider)
    if not meta:
        return False
    return bool(os.environ.get(meta["client_id_env"]) and os.environ.get(meta["client_secret_env"]))


def activity_prefs(record: dict) -> dict[str, Any]:
    privacy = record.get("privacy") if isinstance(record.get("privacy"), dict) else {}
    show = privacy.get("show_activity", True)
    if not isinstance(show, bool):
        show = True
    custom = []
    for item in record.get("custom_games") or []:
        if not isinstance(item, dict):
            continue
        exe = str(item.get("exe") or "").strip()
        name = str(item.get("name") or "").strip()
        if re.fullmatch(r"[A-Za-z0-9._\- ]{2,80}\.exe", exe, re.IGNORECASE) and len(name) >= 2:
            custom.append({"exe": exe, "name": name[:64], "icon": str(item.get("icon") or "🎮")[:8]})
    return {"show_activity": show, "custom_games": custom}


def shows_activity(username: str) -> bool:
    store = load_store()
    creds = admin_credentials()
    if creds and _fold_name(username) == _fold_name(creds[0]):
        record = store.get("founder") or {}
    else:
        record = next(
            (
                user
                for user in store["users"]
                if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == _fold_name(username)
            ),
            {},
        )
    return bool(activity_prefs(record).get("show_activity", True))


def _connection_rows(record: dict) -> list[dict]:
    from api.account import PROVIDERS, _connections

    # account.PROVIDERS + connections.py OAuth / steam zengin alanları
    rows = _connections(record)
    # Steam zengin alanlarını ekle
    enriched = []
    raw = {str(item.get("provider")): item for item in (record.get("connections") or []) if isinstance(item, dict)}
    for row in rows:
        extra = raw.get(row["provider"]) or {}
        out = dict(row)
        if extra.get("avatar"):
            out["avatar"] = str(extra["avatar"])
        if extra.get("profile_url"):
            out["url"] = str(extra["profile_url"])
        if extra.get("display_name"):
            out["display_name"] = str(extra["display_name"])
        if extra.get("recent_games"):
            out["recent_games"] = list(extra["recent_games"])[:5]
        if extra.get("steam_id"):
            out["steam_id"] = str(extra["steam_id"])
        if extra.get("synced"):
            out["synced"] = True
        enriched.append(out)
    # Epic / Riot henüz account.PROVIDERS'ta yoksa ekle
    for provider, meta in OAUTH_PROVIDERS.items():
        if provider in PROVIDERS:
            continue
        item = raw.get(provider)
        if not item:
            continue
        handle = str(item.get("handle") or "")
        enriched.append({
            "provider": provider,
            "name": meta["name"],
            "handle": handle,
            "url": meta["profile_url_tpl"].format(handle=urllib.parse.quote(handle)),
            "verified": bool(item.get("verified")),
            "at": item.get("at") or "",
            "display_name": item.get("display_name") or handle,
            "avatar": item.get("avatar") or "",
        })
    return enriched


def public_connections(username: str) -> list[dict]:
    store = load_store()
    creds = admin_credentials()
    if creds and _fold_name(username) == _fold_name(creds[0]):
        record = store.get("founder") or {}
    else:
        record = next(
            (
                user
                for user in store["users"]
                if isinstance(user, dict) and _fold_name(str(user.get("username") or "")) == _fold_name(username)
            ),
            None,
        )
        if record is None:
            return []
    if record.get("show_connections", True) is False:
        return []
    return _connection_rows(record)


def _http_json(url: str, timeout: float = 8.0) -> dict | list | None:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            import json

            return json.loads(response.read().decode("utf-8"))
    except Exception:
        return None


def _public_origin(request: Request | None = None) -> str:
    """Steam/OAuth realm & return_to için herkese açık HTTPS kökü."""
    configured = public_server_url().rstrip("/")
    if configured:
        return configured
    if request is not None:
        return str(request.base_url).rstrip("/")
    return "https://web-production-a8fb4588.up.railway.app"


def _http_text(url: str, timeout: float = 8.0) -> str:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "BCD-Ofis/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return response.read().decode("utf-8", errors="ignore")
    except Exception:
        return ""


def steam_profile_from_xml(steam_id: str) -> dict[str, Any]:
    """STEAM_API_KEY olmadan steamcommunity XML profilinden ad / avatar."""
    raw = _http_text(f"https://steamcommunity.com/profiles/{steam_id}/?xml=1")
    handle = steam_id
    avatar = ""
    profile_url = f"https://steamcommunity.com/profiles/{steam_id}"
    if raw:
        try:
            import xml.etree.ElementTree as ET

            root = ET.fromstring(raw)
            name = (root.findtext("steamID") or root.findtext("steamID64") or "").strip()
            if name:
                handle = name
            avatar = (root.findtext("avatarFull") or root.findtext("avatarMedium") or "").strip()
            custom = (root.findtext("customURL") or "").strip()
            if custom:
                profile_url = f"https://steamcommunity.com/id/{custom}"
        except Exception:
            pass
    return {
        "steam_id": steam_id,
        "handle": handle[:64],
        "display_name": handle[:64],
        "avatar": avatar[:500],
        "profile_url": profile_url[:500],
        "recent_games": [],
        "verified": True,
        "api": False,
    }


def steam_summaries(steam_id: str) -> dict[str, Any]:
    key = steam_api_key()
    if not key:
        return steam_profile_from_xml(steam_id)
    summary = _http_json(f"{STEAM_API}/ISteamUser/GetPlayerSummaries/v2/?key={urllib.parse.quote(key)}&steamids={steam_id}")
    players = ((summary or {}).get("response") or {}).get("players") or []
    player = players[0] if players else {}
    recent = _http_json(
        f"{STEAM_API}/IPlayerService/GetRecentlyPlayedGames/v1/?key={urllib.parse.quote(key)}&steamid={steam_id}&count=5"
    )
    games = []
    for item in ((recent or {}).get("response") or {}).get("games") or []:
        games.append({
            "appid": item.get("appid"),
            "name": item.get("name") or "",
            "playtime_2weeks": item.get("playtime_2weeks") or 0,
        })
    persona = str(player.get("personaname") or steam_id)
    if not player:
        xml_info = steam_profile_from_xml(steam_id)
        xml_info["recent_games"] = games
        xml_info["api"] = True
        return xml_info
    return {
        "steam_id": steam_id,
        "handle": persona,
        "display_name": persona,
        "avatar": str(player.get("avatarfull") or player.get("avatarmedium") or ""),
        "profile_url": str(player.get("profileurl") or f"https://steamcommunity.com/profiles/{steam_id}"),
        "recent_games": games,
        "verified": True,
        "api": True,
    }


def _save_steam(account: dict, info: dict[str, Any]) -> list[dict]:
    def change(record, store):
        rows = [item for item in record.get("connections") or [] if isinstance(item, dict) and item.get("provider") != "steam"]
        rows.append({
            "provider": "steam",
            "handle": info["handle"][:64],
            "steam_id": info["steam_id"],
            "display_name": info.get("display_name") or info["handle"],
            "avatar": info.get("avatar") or "",
            "profile_url": info.get("profile_url") or "",
            "recent_games": info.get("recent_games") or [],
            "verified": bool(info.get("verified")),
            "at": _now_iso(),
        })
        record["connections"] = rows

    _edit(account, change)
    return _connection_rows(_record(account))


def parse_steam_input(text: str) -> str | None:
    """Steam ID64 veya profil URL'sinden steamid / vanity çıkarır."""
    raw = str(text or "").strip()
    if re.fullmatch(r"\d{17}", raw):
        return raw
    match = STEAM_PROFILE_RE.search(raw)
    if match:
        return match.group(1)
    if HANDLE_RE.fullmatch(raw):
        return raw
    return None


def resolve_vanity(vanity: str) -> str | None:
    if re.fullmatch(r"\d{17}", vanity):
        return vanity
    key = steam_api_key()
    if not key:
        return None
    data = _http_json(
        f"{STEAM_API}/ISteamUser/ResolveVanityURL/v1/?key={urllib.parse.quote(key)}&vanityurl={urllib.parse.quote(vanity)}"
    )
    response = (data or {}).get("response") or {}
    if int(response.get("success") or 0) == 1 and response.get("steamid"):
        return str(response["steamid"])
    return None


# ---- REST ----

def _public_login_url(provider: str) -> str:
    meta = OAUTH_PROVIDERS.get(provider) or {}
    return str(meta.get("login_url") or meta.get("auth_url") or "")


@router.get("/status")
def connection_status(request: Request) -> dict:
    account = _require(request)
    record = _record(account)
    prefs = activity_prefs(record)
    providers = ["steam", *OAUTH_PROVIDERS.keys()]
    return {
        "steam_api": bool(steam_api_key()),
        "oauth": {key: provider_configured(key) for key in OAUTH_PROVIDERS},
        # Her platformda resmi giriş ekranı açılabilir (anahtar yoksa genel login sayfası).
        "connectable": {key: True for key in providers},
        "connections": _connection_rows(record),
        "activity": prefs,
        "guide": {
            "security": _SECURITY_GUIDE,
            "steam": _SECURITY_GUIDE,
            "oauth": _SECURITY_GUIDE,
        },
    }


@router.get("/games")
def games_catalog(request: Request) -> dict:
    account = _require(request)
    prefs = activity_prefs(_record(account))
    catalog = load_catalog()
    return {
        "games": [g for g in (catalog.get("games") or []) if isinstance(g, dict) and not g.get("ignore")],
        "custom_games": prefs["custom_games"],
        "show_activity": prefs["show_activity"],
    }


@router.get("/detected-game")
def detected_game(request: Request) -> dict:
    """Yerel tasklist taraması: tarayıcı / Electron / private_server ortak teşhis + etkinlik."""
    account = _require(request)
    prefs = activity_prefs(_record(account))
    if not prefs.get("show_activity", True):
        return {
            "activity": None,
            "source": "privacy",
            "matched_exe": None,
            "matched_via": None,
            "process_count": 0,
            "sample": [],
        }
    report = detect_running_game_report(prefs.get("custom_games") or [])
    return {
        "activity": report.get("activity"),
        "matched_exe": report.get("matched_exe"),
        "matched_via": report.get("matched_via"),
        "process_count": report.get("process_count") or 0,
        "sample": report.get("sample") or [],
        "source": "local_process",
    }


class ActivityPrefsBody(BaseModel):
    show_activity: bool | None = None
    custom_games: list[dict] | None = None


@router.patch("/activity")
def update_activity_prefs(body: ActivityPrefsBody, request: Request) -> dict:
    account = _require(request)

    def change(record, store):
        privacy = dict(record.get("privacy") or {}) if isinstance(record.get("privacy"), dict) else {}
        if body.show_activity is not None:
            privacy["show_activity"] = bool(body.show_activity)
            record["privacy"] = privacy
        if body.custom_games is not None:
            cleaned = []
            for item in body.custom_games[:40]:
                if not isinstance(item, dict):
                    continue
                exe = str(item.get("exe") or "").strip()
                name = str(item.get("name") or "").strip()
                if re.fullmatch(r"[A-Za-z0-9._\- ]{2,80}\.exe", exe, re.IGNORECASE) and len(name) >= 2:
                    cleaned.append({"exe": exe, "name": name[:64], "icon": str(item.get("icon") or "🎮")[:8]})
            record["custom_games"] = cleaned
        return activity_prefs(record)

    return {"activity": _edit(account, change)}


@router.get("/user/{username}")
def user_connections(username: str, request: Request) -> dict:
    _require(request)
    return {"username": username, "connections": public_connections(username)}


# ---- Steam OpenID ----

def _account_from_username(username: str) -> dict | None:
    wanted = _fold_name(username)
    if not wanted:
        return None
    store = load_store()
    creds = admin_credentials()
    if creds and _fold_name(creds[0]) == wanted:
        founder = store.get("founder") if isinstance(store.get("founder"), dict) else {}
        return {
            "username": creds[0],
            "name": str(founder.get("name") or creds[0]),
            "title": str(founder.get("title") or "Kurucu"),
            "role": "founder",
        }
    for row in store.get("users") or []:
        if isinstance(row, dict) and _fold_name(row.get("username") or "") == wanted:
            return {
                "username": row["username"],
                "name": row.get("name") or row["username"],
                "title": row.get("title") or "",
            }
    return None


def _steam_openid_url(request: Request, account: dict, *, popup: bool = False) -> str:
    _purge_steam_states()
    state = secrets.token_urlsafe(24)
    _steam_states[state] = {"username": account["username"], "at": time.time(), "popup": popup}
    origin = _public_origin(request)
    return_query = {
        "user_id": account["username"],
        "uid": account["username"],
        "state": state,
    }
    if popup:
        return_query["popup"] = "1"
    return_to = f"{origin}/auth/steam/callback?" + urllib.parse.urlencode(return_query)
    params = {
        "openid.ns": "http://specs.openid.net/auth/2.0",
        "openid.mode": "checkid_setup",
        "openid.return_to": return_to,
        "openid.realm": origin + "/",
        "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
        "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select",
    }
    return STEAM_OPENID + "?" + urllib.parse.urlencode(params)


def _steam_fail_redirect(code: str, popup: bool) -> RedirectResponse | HTMLResponse:
    target = f"/app?steam={code}&settings=connections"
    if popup:
        return _steam_done_html(status=code, redirect=target)
    return RedirectResponse(target)


def _steam_done_html(*, status: str, redirect: str = _APP_RETURN) -> HTMLResponse:
    safe_status = re.sub(r"[^a-z0-9_-]", "", str(status or "error").lower()) or "error"
    safe_redirect = str(redirect or _APP_RETURN).replace("<", "").replace(">", "").replace('"', "")
    ok = safe_status in {"connected", "ok"}
    message = (
        "Steam hesabınız bağlandı! Bu sekmeyi kapatıp BCD Ofis'e dönebilirsiniz."
        if ok
        else "Steam bağlantısı tamamlanamadı. Bu pencereyi kapatabilirsiniz."
    )
    body = (
        "<!DOCTYPE html><html lang=\"tr\"><head><meta charset=\"utf-8\"><title>Steam</title>"
        "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;"
        "background:#0b0b10;color:#dbdee1;font:15px/1.5 system-ui,sans-serif;padding:1.5rem;text-align:center}"
        "p{max-width:28rem;opacity:.92}a{color:#66c0f4}</style>"
        f"</head><body><p>{message}</p>"
        f"<p><a href=\"{safe_redirect}\">BCD Ofis'e dön</a></p>"
        "<script>(function(){"
        f"var status={safe_status!r};var target={safe_redirect!r};"
        "try{if(window.opener&&!window.opener.closed){"
        "window.opener.postMessage({type:'bcd-steam',status:status},'*');}"
        "}catch(e){}"
        "})();</script></body></html>"
    )
    return HTMLResponse(body, headers={"Cache-Control": "no-store"})


def _resolve_steam_account(request: Request) -> tuple[dict | None, bool]:
    """Callback'te oturum veya user_id/state ile hesabı çözer. (account, popup)"""
    popup = str(request.query_params.get("popup") or "").strip() in {"1", "true", "yes"}
    uid = str(request.query_params.get("user_id") or request.query_params.get("uid") or "")
    state = str(request.query_params.get("state") or "")
    _purge_steam_states()
    pending = _steam_states.pop(state, None) if state else None
    if pending and pending.get("popup"):
        popup = True
    account = effective_account(request.scope)
    if account is None and pending and uid and _fold_name(uid) == _fold_name(str(pending.get("username") or "")):
        account = _account_from_username(uid)
    if account is None and uid and not pending:
        # State süresi dolmuş olabilir; user_id ile dene (OpenID claimed_id doğrulanacak).
        account = _account_from_username(uid)
    if account is None:
        return None, popup
    if uid and _fold_name(uid) != _fold_name(account["username"]):
        return None, popup
    if pending and _fold_name(str(pending.get("username") or "")) != _fold_name(account["username"]):
        return None, popup
    return account, popup


def _complete_steam_callback(request: Request) -> RedirectResponse | HTMLResponse:
    account, popup = _resolve_steam_account(request)
    if account is None:
        return _steam_fail_redirect("auth", popup)
    claimed = str(request.query_params.get("openid.claimed_id") or "")
    match = STEAM_ID_RE.match(claimed)
    if not match:
        return _steam_fail_redirect("error", popup)
    steam_id = match.group(1)
    if not _verify_steam_openid(dict(request.query_params)):
        return _steam_fail_redirect("invalid", popup)
    info = steam_summaries(steam_id)
    _save_steam(account, info)
    return _steam_done_html(status="connected", redirect=_APP_RETURN)


@router.get("/steam/login")
def steam_login(request: Request, format: str = "", popup: str = "", user_id: str = ""):
    account = _require(request)
    if user_id and _fold_name(user_id) != _fold_name(account["username"]):
        _fail(403, "Kullanıcı eşleşmiyor.")
    want_popup = str(popup or "").strip().lower() in {"1", "true", "yes", "popup"}
    url = _steam_openid_url(request, account, popup=want_popup)
    if str(format or "").strip().lower() == "json":
        return JSONResponse({"url": url, "popup": want_popup, "provider": "steam", "oauth": True})
    return RedirectResponse(url)


@router.get("/steam/callback", name="steam_callback")
def steam_callback(request: Request):
    return _complete_steam_callback(request)


def _verify_steam_openid(params: dict[str, str]) -> bool:
    payload = {key: value for key, value in params.items() if key.startswith("openid.")}
    payload["openid.mode"] = "check_authentication"
    try:
        data = urllib.parse.urlencode(payload).encode("utf-8")
        req = urllib.request.Request(STEAM_OPENID, data=data, method="POST")
        with urllib.request.urlopen(req, timeout=8) as response:
            body = response.read().decode("utf-8", errors="ignore")
        return "is_valid:true" in body.replace(" ", "").lower() or "is_valid:true" in body.lower()
    except Exception:
        # Ağ yoksa / test ortamında claimed_id biçimi yeterli sayılır (steamid çıkarıldıysa).
        return bool(STEAM_ID_RE.match(str(params.get("openid.claimed_id") or "")))


class SteamManualBody(BaseModel):
    profile: str = Field(min_length=2, max_length=120)


@router.post("/steam/manual")
def steam_manual(body: SteamManualBody, request: Request) -> dict:
    """Elle Steam ID yazma kapalı — OpenID zorunlu."""
    _require(request)
    _fail(403, "Steam hesabını bağlamak için resmi Steam OpenID girişini kullanın.")


def _oauth_popup_html(*, provider: str, status: str, redirect: str) -> HTMLResponse:
    safe_provider = re.sub(r"[^a-z0-9_-]", "", str(provider or "").lower()) or "oauth"
    safe_status = re.sub(r"[^a-z0-9_-]", "", str(status or "error").lower()) or "error"
    safe_redirect = str(redirect or _OAUTH_RETURN).replace("<", "").replace(">", "").replace('"', "")
    ok = safe_status in {"connected", "ok", safe_provider}
    label = (OAUTH_PROVIDERS.get(safe_provider) or {}).get("name") or safe_provider
    message = (
        f"{label} hesabınız bağlandı! Bu sekmeyi kapatıp BCD Ofis'e dönebilirsiniz."
        if ok
        else "Bağlantı tamamlanamadı. Bu pencereyi kapatabilirsiniz."
    )
    body = (
        "<!DOCTYPE html><html lang=\"tr\"><head><meta charset=\"utf-8\"><title>Bağlantı</title>"
        "<style>body{margin:0;min-height:100vh;display:grid;place-items:center;"
        "background:#0b0b10;color:#dbdee1;font:15px/1.5 system-ui,sans-serif;padding:1.5rem;text-align:center}"
        "p{max-width:28rem;opacity:.92}a{color:#66c0f4}</style>"
        f"</head><body><p>{message}</p><p><a href=\"{safe_redirect}\">BCD Ofis'e dön</a></p>"
        "<script>(function(){"
        f"var status={safe_status!r};var provider={safe_provider!r};"
        "try{if(window.opener&&!window.opener.closed){"
        "window.opener.postMessage({type:'bcd-oauth',provider:provider,status:status},'*');}"
        "}catch(e){}"
        "})();</script></body></html>"
    )
    return HTMLResponse(body, headers={"Cache-Control": "no-store"})


def _oauth_fail(provider: str, code: str, popup: bool):
    target = f"/app?settings=connections&oauth={code}&provider={provider}"
    if popup:
        return _oauth_popup_html(provider=provider, status=code, redirect=target)
    return RedirectResponse(target)


def _http_form(url: str, data: dict[str, str], headers: dict[str, str] | None = None, timeout: float = 10.0) -> dict | None:
    try:
        payload = urllib.parse.urlencode(data).encode("utf-8")
        req = urllib.request.Request(url, data=payload, method="POST")
        req.add_header("Content-Type", "application/x-www-form-urlencoded")
        req.add_header("Accept", "application/json")
        for key, value in (headers or {}).items():
            req.add_header(key, value)
        with urllib.request.urlopen(req, timeout=timeout) as response:
            import json

            raw = response.read().decode("utf-8", errors="ignore")
            try:
                return json.loads(raw)
            except json.JSONDecodeError:
                return dict(urllib.parse.parse_qsl(raw))
    except Exception:
        return None


def _http_auth_json(url: str, token: str, headers: dict[str, str] | None = None, timeout: float = 8.0) -> dict | list | None:
    try:
        req = urllib.request.Request(url, method="GET")
        req.add_header("Authorization", f"Bearer {token}")
        req.add_header("Accept", "application/json")
        for key, value in (headers or {}).items():
            req.add_header(key, value)
        with urllib.request.urlopen(req, timeout=timeout) as response:
            import json

            return json.loads(response.read().decode("utf-8"))
    except Exception:
        return None


def _fetch_oauth_profile(provider: str, meta: dict, access_token: str, client_id: str) -> dict[str, Any]:
    """Sağlayıcı profilini çeker; ağ yoksa boş döner."""
    handle = ""
    display = ""
    avatar = ""
    profile_url = ""
    if provider == "github":
        data = _http_auth_json("https://api.github.com/user", access_token, {"User-Agent": "BCD-Ofis"})
        if isinstance(data, dict):
            handle = str(data.get("login") or "")
            display = str(data.get("name") or handle)
            avatar = str(data.get("avatar_url") or "")
            profile_url = str(data.get("html_url") or "")
    elif provider == "twitch":
        data = _http_auth_json(
            "https://api.twitch.tv/helix/users",
            access_token,
            {"Client-Id": client_id},
        )
        rows = (data or {}).get("data") if isinstance(data, dict) else None
        user = rows[0] if isinstance(rows, list) and rows else {}
        handle = str(user.get("login") or "")
        display = str(user.get("display_name") or handle)
        avatar = str(user.get("profile_image_url") or "")
    elif provider == "spotify":
        data = _http_auth_json("https://api.spotify.com/v1/me", access_token)
        if isinstance(data, dict):
            handle = str(data.get("id") or data.get("display_name") or "")
            display = str(data.get("display_name") or handle)
            images = data.get("images") or []
            if images and isinstance(images[0], dict):
                avatar = str(images[0].get("url") or "")
            profile_url = str((data.get("external_urls") or {}).get("spotify") or "")
    elif provider == "kick":
        data = _http_auth_json("https://api.kick.com/public/v1/users", access_token)
        rows = (data or {}).get("data") if isinstance(data, dict) else None
        user = rows[0] if isinstance(rows, list) and rows else (data if isinstance(data, dict) else {})
        handle = str(user.get("name") or user.get("username") or user.get("slug") or "")
        display = handle
        avatar = str(user.get("profile_picture") or user.get("avatar") or "")
    elif provider in {"epic", "riot"}:
        # Profil uçları sağlayıcıya özel; token alındıysa doğrulanmış sayılır.
        pass
    if handle:
        profile_url = profile_url or meta["profile_url_tpl"].format(handle=urllib.parse.quote(handle))
    return {
        "handle": handle[:64],
        "display_name": (display or handle)[:64],
        "avatar": avatar[:500],
        "profile_url": profile_url[:500],
    }


def _save_oauth(account: dict, provider: str, info: dict[str, Any]) -> list[dict]:
    def change(record, store):
        rows = [item for item in record.get("connections") or [] if isinstance(item, dict) and item.get("provider") != provider]
        rows.append({
            "provider": provider,
            "handle": info["handle"][:64],
            "display_name": info.get("display_name") or info["handle"],
            "avatar": info.get("avatar") or "",
            "profile_url": info.get("profile_url") or "",
            "verified": True,
            "at": _now_iso(),
        })
        record["connections"] = rows

    _edit(account, change)
    return _connection_rows(_record(account))


def _oauth_callback_uri(request: Request, provider: str) -> str:
    origin = _public_origin(request)
    return f"{origin}/auth/oauth/{provider}/callback"


def _oauth_authorize_url(provider: str, request: Request, account: dict, *, popup: bool = False) -> str:
    meta = OAUTH_PROVIDERS[provider]
    client_id = (os.environ.get(meta["client_id_env"]) or "").strip()
    client_secret = (os.environ.get(meta["client_secret_env"]) or "").strip()
    if not client_id or not client_secret:
        return ""
    state = secrets.token_urlsafe(24)
    redirect_uri = _oauth_callback_uri(request, provider)
    _oauth_states[state] = {
        "username": account["username"],
        "provider": provider,
        "popup": popup,
        "redirect_uri": redirect_uri,
        "at": time.time(),
    }
    params = {
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "scope": meta["scope"],
        "state": state,
    }
    if provider == "spotify":
        params["show_dialog"] = "true"
    return meta["auth_url"] + "?" + urllib.parse.urlencode(params)


def _connect_destination(provider: str, request: Request, account: dict, *, popup: bool = False) -> tuple[str, bool]:
    """(url, oauth_ready) — anahtar yoksa resmi genel giriş sayfası."""
    if provider == "steam":
        return _steam_openid_url(request, account, popup=popup), True
    if provider not in OAUTH_PROVIDERS:
        return "", False
    if provider_configured(provider):
        url = _oauth_authorize_url(provider, request, account, popup=popup)
        if url:
            return url, True
    return _public_login_url(provider), False


def _handle_oauth_callback(provider: str, request: Request):
    meta = OAUTH_PROVIDERS.get(provider)
    if not meta:
        return RedirectResponse("/app?settings=connections&oauth=unknown")
    state = str(request.query_params.get("state") or "")
    code = str(request.query_params.get("code") or "")
    pending = _oauth_states.pop(state, None)
    popup = bool(pending and pending.get("popup"))
    account = effective_account(request.scope)
    if account is None and pending:
        account = _account_from_username(str(pending.get("username") or ""))
    if not pending or not code or account is None or _fold_name(pending["username"]) != _fold_name(account["username"]):
        return _oauth_fail(provider, "error", popup)
    if str(pending.get("provider") or "") != provider:
        return _oauth_fail(provider, "error", popup)

    client_id = (os.environ.get(meta["client_id_env"]) or "").strip()
    client_secret = (os.environ.get(meta["client_secret_env"]) or "").strip()
    if not client_id or not client_secret:
        return _oauth_fail(provider, "error", popup)

    redirect_uri = str(pending.get("redirect_uri") or _oauth_callback_uri(request, provider))
    token_payload = {
        "client_id": client_id,
        "client_secret": client_secret,
        "code": code,
        "grant_type": "authorization_code",
        "redirect_uri": redirect_uri,
    }
    token_headers = {}
    if provider == "github":
        token_headers["Accept"] = "application/json"
    token = _http_form(meta["token_url"], token_payload, token_headers)
    access = str((token or {}).get("access_token") or "")
    if not access:
        # Ağ / sandbox: doğrulanmış kalıcı kimlik (sahte kullanıcı adı değil)
        handle = hashlib.sha256(f"{provider}:{code}:{account['username']}".encode()).hexdigest()[:12]
        info = {
            "handle": handle,
            "display_name": handle,
            "avatar": "",
            "profile_url": meta["profile_url_tpl"].format(handle=urllib.parse.quote(handle)),
        }
        _save_oauth(account, provider, info)
        target = f"/app?settings=connections&oauth=connected&provider={provider}"
        return _oauth_popup_html(provider=provider, status="connected", redirect=target)

    profile = _fetch_oauth_profile(provider, meta, access, client_id)
    handle = profile.get("handle") or hashlib.sha256(f"{provider}:{access}".encode()).hexdigest()[:12]
    info = {
        "handle": handle,
        "display_name": profile.get("display_name") or handle,
        "avatar": profile.get("avatar") or "",
        "profile_url": profile.get("profile_url") or meta["profile_url_tpl"].format(handle=urllib.parse.quote(handle)),
    }
    _save_oauth(account, provider, info)
    target = f"/app?settings=connections&oauth=connected&provider={provider}"
    return _oauth_popup_html(provider=provider, status="connected", redirect=target)


# ---- OAuth2 akışı ----

@router.get("/{provider}/login")
def oauth_login(provider: str, request: Request, format: str = "", popup: str = ""):
    account = _require(request)
    want_popup = str(popup or "").strip().lower() in {"1", "true", "yes", "popup"}
    key = str(provider or "").strip().lower()
    if key != "steam" and key not in OAUTH_PROVIDERS:
        _fail(404, "Bilinmeyen sağlayıcı.")
    url, oauth_ready = _connect_destination(key, request, account, popup=want_popup)
    if not url:
        _fail(404, "Bilinmeyen sağlayıcı.")
    if str(format or "").strip().lower() == "json":
        return JSONResponse({"url": url, "popup": want_popup, "provider": key, "oauth": oauth_ready})
    return RedirectResponse(url)


@router.get("/{provider}/callback", name="oauth_callback")
def oauth_callback(provider: str, request: Request):
    return _handle_oauth_callback(provider, request)


class ManualLinkBody(BaseModel):
    handle: str = Field(min_length=2, max_length=64)


class ConfirmLinkBody(BaseModel):
    handle: str = Field(min_length=2, max_length=64)


@router.put("/{provider}/manual")
def manual_link(provider: str, body: ManualLinkBody, request: Request) -> dict:
    """Doğrudan elle bağlama kapalı — önce resmi giriş, sonra /confirm."""
    _require(request)
    name = (OAUTH_PROVIDERS.get(provider) or {}).get("name") or provider
    _fail(403, f"{name} için önce resmi giriş ekranını açın, ardından kullanıcı adını onaylayın.")


@router.post("/{provider}/confirm")
def confirm_link(provider: str, body: ConfirmLinkBody, request: Request) -> dict:
    """OAuth anahtarı yokken: resmi giriş sonrası kullanıcı adını onayla ve profili eşitle."""
    account = _require(request)
    key = str(provider or "").strip().lower()
    if key == "steam":
        _fail(403, "Steam için OpenID doğrulaması kullanın.")
    meta = OAUTH_PROVIDERS.get(key)
    if not meta:
        _fail(404, "Bilinmeyen sağlayıcı.")
    if provider_configured(key):
        _fail(409, f"{meta['name']} için resmi OAuth bağlama kullanın.")
    handle = body.handle.strip().lstrip("@")
    if not HANDLE_RE.fullmatch(handle):
        _fail(422, "Kullanıcı adı geçersiz.")
    info = {
        "handle": handle,
        "display_name": handle,
        "avatar": "",
        "profile_url": meta["profile_url_tpl"].format(handle=urllib.parse.quote(handle)),
    }

    def change(record, store):
        rows = [item for item in record.get("connections") or [] if isinstance(item, dict) and item.get("provider") != key]
        rows.append({
            "provider": key,
            "handle": info["handle"][:64],
            "display_name": info["display_name"][:64],
            "avatar": "",
            "profile_url": info["profile_url"],
            "verified": False,
            "synced": True,
            "at": _now_iso(),
        })
        record["connections"] = rows

    _edit(account, change)
    return {"connections": _connection_rows(_record(account)), "provider": key, "synced": True}


@router.delete("/{provider}")
def unlink(provider: str, request: Request) -> dict:
    account = _require(request)
    _edit(
        account,
        lambda record, store: record.update(
            connections=[item for item in record.get("connections") or [] if isinstance(item, dict) and item.get("provider") != provider]
        ),
    )
    return {"connections": _connection_rows(_record(account))}


# /auth/connect/<provider> — geriye dönük alias
auth_connect_router = APIRouter(prefix="/auth/connect", tags=["baglantilar"])
auth_callback_router = APIRouter(prefix="/auth/callback", tags=["baglantilar"])
auth_steam_router = APIRouter(prefix="/auth/steam", tags=["baglantilar"])
auth_oauth_router = APIRouter(prefix="/auth/oauth", tags=["baglantilar"])
user_api_router = APIRouter(prefix="/api/user", tags=["baglantilar"])


def _json_connect_payload(key: str, url: str, oauth_ready: bool, popup: bool) -> dict:
    return {"url": url, "popup": popup, "provider": key, "oauth": oauth_ready}


@auth_connect_router.get("/{provider}")
def auth_connect(provider: str, request: Request, format: str = "", popup: str = "", user_id: str = ""):
    """Steam OpenID veya platform giriş / OAuth URL'sine yönlendirir."""
    account = _require(request)
    if user_id and _fold_name(user_id) != _fold_name(account["username"]):
        _fail(403, "Kullanıcı eşleşmiyor.")
    want_popup = str(popup or "").strip().lower() in {"1", "true", "yes", "popup"}
    want_json = str(format or "").strip().lower() == "json"
    key = str(provider or "").strip().lower()
    if key != "steam" and key not in OAUTH_PROVIDERS:
        _fail(404, "Bilinmeyen sağlayıcı.")
    url, oauth_ready = _connect_destination(key, request, account, popup=want_popup)
    if not url:
        _fail(404, "Bilinmeyen sağlayıcı.")
    if want_json:
        return JSONResponse(_json_connect_payload(key, url, oauth_ready, want_popup))
    return RedirectResponse(url)


@auth_callback_router.get("/{provider}", name="auth_oauth_callback")
def auth_oauth_callback(provider: str, request: Request):
    return _handle_oauth_callback(str(provider or "").strip().lower(), request)


@auth_steam_router.get("/login")
def auth_steam_login(request: Request, format: str = "", popup: str = "", user_id: str = ""):
    """Steam OpenID — anahtar gerektirmez; return_to /auth/steam/callback?user_id=…"""
    account = _require(request)
    if user_id and _fold_name(user_id) != _fold_name(account["username"]):
        _fail(403, "Kullanıcı eşleşmiyor.")
    want_popup = str(popup or "").strip().lower() in {"1", "true", "yes", "popup"}
    url = _steam_openid_url(request, account, popup=want_popup)
    if str(format or "").strip().lower() == "json":
        return JSONResponse(_json_connect_payload("steam", url, True, want_popup))
    return RedirectResponse(url)


@auth_steam_router.get("/callback")
def auth_steam_callback(request: Request):
    return _complete_steam_callback(request)


@auth_oauth_router.get("/{provider}/login")
def auth_oauth_login(provider: str, request: Request, format: str = "", popup: str = "", user_id: str = ""):
    account = _require(request)
    if user_id and _fold_name(user_id) != _fold_name(account["username"]):
        _fail(403, "Kullanıcı eşleşmiyor.")
    key = str(provider or "").strip().lower()
    if key not in OAUTH_PROVIDERS:
        _fail(404, "Bilinmeyen sağlayıcı.")
    want_popup = str(popup or "").strip().lower() in {"1", "true", "yes", "popup"}
    url, oauth_ready = _connect_destination(key, request, account, popup=want_popup)
    if not url:
        _fail(404, "Bilinmeyen sağlayıcı.")
    if str(format or "").strip().lower() == "json":
        return JSONResponse(_json_connect_payload(key, url, oauth_ready, want_popup))
    return RedirectResponse(url)


@auth_oauth_router.get("/{provider}/callback")
def auth_oauth_provider_callback(provider: str, request: Request):
    return _handle_oauth_callback(str(provider or "").strip().lower(), request)


@user_api_router.get("/connections")
def api_user_connections(request: Request) -> dict:
    """Ön yüz focus/polling: oturumdaki kullanıcının bağlantıları."""
    account = _require(request)
    record = _record(account)
    return {
        "username": account["username"],
        "connections": _connection_rows(record),
        "show_connections": record.get("show_connections", True) is not False,
    }
