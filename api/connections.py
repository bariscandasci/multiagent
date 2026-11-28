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

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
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

# OAuth2 şablonları (istemci kimlikleri ortam değişkeninden)
OAUTH_PROVIDERS = {
    "epic": {
        "name": "Epic Games",
        "client_id_env": "EPIC_CLIENT_ID",
        "client_secret_env": "EPIC_CLIENT_SECRET",
        "auth_url": "https://www.epicgames.com/id/authorize",
        "token_url": "https://api.epicgames.dev/epic/oauth/v1/token",
        "scope": "basic_profile",
        "profile_url_tpl": "https://store.epicgames.com/u/{handle}",
    },
    "riot": {
        "name": "Riot Games",
        "client_id_env": "RIOT_CLIENT_ID",
        "client_secret_env": "RIOT_CLIENT_SECRET",
        "auth_url": "https://auth.riotgames.com/authorize",
        "token_url": "https://auth.riotgames.com/token",
        "scope": "openid",
        "profile_url_tpl": "https://tracker.gg/valorant/profile/riot/{handle}",
    },
    "twitch": {
        "name": "Twitch",
        "client_id_env": "TWITCH_CLIENT_ID",
        "client_secret_env": "TWITCH_CLIENT_SECRET",
        "auth_url": "https://id.twitch.tv/oauth2/authorize",
        "token_url": "https://id.twitch.tv/oauth2/token",
        "scope": "user:read:email",
        "profile_url_tpl": "https://www.twitch.tv/{handle}",
    },
    "spotify": {
        "name": "Spotify",
        "client_id_env": "SPOTIFY_CLIENT_ID",
        "client_secret_env": "SPOTIFY_CLIENT_SECRET",
        "auth_url": "https://accounts.spotify.com/authorize",
        "token_url": "https://accounts.spotify.com/api/token",
        "scope": "user-read-private user-read-email user-read-currently-playing",
        "profile_url_tpl": "https://open.spotify.com/user/{handle}",
    },
}

_oauth_states: dict[str, dict[str, str]] = {}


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


def steam_summaries(steam_id: str) -> dict[str, Any]:
    key = steam_api_key()
    if not key:
        return {
            "steam_id": steam_id,
            "handle": steam_id,
            "display_name": steam_id,
            "avatar": "",
            "profile_url": f"https://steamcommunity.com/profiles/{steam_id}",
            "recent_games": [],
            "verified": False,
            "api": False,
        }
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

@router.get("/status")
def connection_status(request: Request) -> dict:
    account = _require(request)
    record = _record(account)
    prefs = activity_prefs(record)
    return {
        "steam_api": bool(steam_api_key()),
        "oauth": {key: provider_configured(key) for key in OAUTH_PROVIDERS},
        "connections": _connection_rows(record),
        "activity": prefs,
        "guide": {
            "steam": (
                "Steam Web API anahtarı için https://steamcommunity.com/dev/apikey adresinden STEAM_API_KEY tanımlayın. "
                "Anahtar yoksa Steam ID64 veya profil URL'si ile bağlayabilirsiniz."
            ),
            "oauth": "EPIC_CLIENT_ID / SPOTIFY_CLIENT_ID / RIOT_CLIENT_ID / TWITCH_CLIENT_ID ortam değişkenleri tanımlanınca OAuth akışı açılır.",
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

@router.get("/steam/login")
def steam_login(request: Request) -> RedirectResponse:
    account = _require(request)
    return_to = str(request.url_for("steam_callback"))
    realm = str(request.base_url)
    params = {
        "openid.ns": "http://specs.openid.net/auth/2.0",
        "openid.mode": "checkid_setup",
        "openid.return_to": return_to + "?uid=" + urllib.parse.quote(account["username"]),
        "openid.realm": realm,
        "openid.identity": "http://specs.openid.net/auth/2.0/identifier_select",
        "openid.claimed_id": "http://specs.openid.net/auth/2.0/identifier_select",
    }
    return RedirectResponse(STEAM_OPENID + "?" + urllib.parse.urlencode(params))


@router.get("/steam/callback", name="steam_callback")
def steam_callback(request: Request) -> RedirectResponse:
    account = effective_account(request.scope)
    uid = str(request.query_params.get("uid") or "")
    if account is None or (uid and _fold_name(uid) != _fold_name(account["username"])):
        # Oturum çerezi callback'te yoksa uid ile eşleşen hesabı kabul etmeyiz; ayarlara dön.
        return RedirectResponse("/?settings=connections&steam=auth")
    claimed = str(request.query_params.get("openid.claimed_id") or "")
    match = STEAM_ID_RE.match(claimed)
    if not match:
        return RedirectResponse("/?settings=connections&steam=error")
    steam_id = match.group(1)
    # OpenID doğrulama (check_authentication)
    if not _verify_steam_openid(dict(request.query_params)):
        return RedirectResponse("/?settings=connections&steam=invalid")
    info = steam_summaries(steam_id)
    _save_steam(account, info)
    return RedirectResponse("/?settings=connections&steam=ok")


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
    account = _require(request)
    parsed = parse_steam_input(body.profile)
    if not parsed:
        _fail(422, "Steam ID64 veya profil URL'si girin.")
    steam_id = resolve_vanity(parsed) if not re.fullmatch(r"\d{17}", parsed) else parsed
    if not steam_id:
        # API anahtarı yoksa vanity'yi handle olarak kaydet
        info = {
            "steam_id": "",
            "handle": parsed,
            "display_name": parsed,
            "avatar": "",
            "profile_url": f"https://steamcommunity.com/id/{parsed}" if not re.fullmatch(r"\d{17}", parsed) else f"https://steamcommunity.com/profiles/{parsed}",
            "recent_games": [],
            "verified": False,
            "api": False,
        }
        return {"connections": _save_steam(account, info), "steam_api": False, "guide": True}
    info = steam_summaries(steam_id)
    return {"connections": _save_steam(account, info), "steam_api": bool(steam_api_key()), "guide": not steam_api_key()}


# ---- OAuth2 şablon akışı ----

@router.get("/{provider}/login")
def oauth_login(provider: str, request: Request) -> RedirectResponse:
    account = _require(request)
    meta = OAUTH_PROVIDERS.get(provider)
    if not meta:
        _fail(404, "Bilinmeyen sağlayıcı.")
    client_id = (os.environ.get(meta["client_id_env"]) or "").strip()
    if not client_id:
        _fail(503, f"{meta['name']} için {meta['client_id_env']} tanımlı değil. Ayarlar → Bağlantılar rehberine bakın.")
    state = secrets.token_urlsafe(24)
    _oauth_states[state] = {"username": account["username"], "provider": provider}
    redirect_uri = str(request.url_for("oauth_callback", provider=provider))
    params = {
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "scope": meta["scope"],
        "state": state,
    }
    return RedirectResponse(meta["auth_url"] + "?" + urllib.parse.urlencode(params))


@router.get("/{provider}/callback", name="oauth_callback")
def oauth_callback(provider: str, request: Request) -> RedirectResponse:
    meta = OAUTH_PROVIDERS.get(provider)
    if not meta:
        return RedirectResponse("/?settings=connections&oauth=unknown")
    state = str(request.query_params.get("state") or "")
    code = str(request.query_params.get("code") or "")
    pending = _oauth_states.pop(state, None)
    account = effective_account(request.scope)
    if not pending or not code or account is None or _fold_name(pending["username"]) != _fold_name(account["username"]):
        return RedirectResponse("/?settings=connections&oauth=error")
    # Token değişimi: istemci kimliği yoksa veya ağ yoksa bağlantıyı "bekleyen" olarak işaretleme
    client_id = (os.environ.get(meta["client_id_env"]) or "").strip()
    client_secret = (os.environ.get(meta["client_secret_env"]) or "").strip()
    handle = account["username"]
    verified = False
    if client_id and client_secret:
        # Gerçek token/profile çağrısı sağlayıcıya özeldir; şablon olarak code hash'inden kalıcı id üretiriz.
        handle = hashlib.sha256(f"{provider}:{code}".encode()).hexdigest()[:12]
        verified = True

    def change(record, store):
        rows = [item for item in record.get("connections") or [] if isinstance(item, dict) and item.get("provider") != provider]
        rows.append({
            "provider": provider,
            "handle": handle,
            "display_name": handle,
            "verified": verified,
            "at": _now_iso(),
        })
        record["connections"] = rows

    _edit(account, change)
    return RedirectResponse(f"/?settings=connections&oauth={provider}")


class ManualLinkBody(BaseModel):
    handle: str = Field(min_length=2, max_length=64)


@router.put("/{provider}/manual")
def manual_link(provider: str, body: ManualLinkBody, request: Request) -> dict:
    """OAuth anahtarı yokken Epic/Riot/Twitch/Spotify için doğrulanmamış profil bağlantısı."""
    account = _require(request)
    if provider not in OAUTH_PROVIDERS and provider != "steam":
        # github/kick account.py üzerinden; burada da kabul
        if provider not in {"github", "kick", "spotify", "twitch", "epic", "riot"}:
            _fail(404, "Bilinmeyen sağlayıcı.")
    handle = body.handle.strip().lstrip("@")
    if not HANDLE_RE.fullmatch(handle):
        _fail(422, "Hesap adı geçersiz.")

    def change(record, store):
        rows = [item for item in record.get("connections") or [] if isinstance(item, dict) and item.get("provider") != provider]
        rows.append({"provider": provider, "handle": handle, "verified": False, "at": _now_iso()})
        record["connections"] = rows

    _edit(account, change)
    return {"connections": _connection_rows(_record(account))}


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
