"""Rust sunucusu için iç köprü: WebSocket hub'ı hâlâ Python'dadır (bellekteki bağlantılar).

`INTERNAL_TOKEN` boşsa uçlar yoktur (404). Rust ön sunucusu `/internal/*` isteklerini dışarıdan
asla iletmez; yalnız kendisi bu uçları çağırır.
"""

from __future__ import annotations

import hmac
import os

from fastapi import APIRouter, Header, HTTPException, WebSocket
from pydantic import BaseModel, Field

router = APIRouter(prefix="/internal/hub", include_in_schema=False)


def _check(token: str | None) -> None:
    expected = os.getenv("INTERNAL_TOKEN", "").strip()
    if not expected:
        raise HTTPException(status_code=404, detail="Not Found")
    if not token or not hmac.compare_digest(token, expected):
        raise HTTPException(status_code=403, detail="Yetkisiz.")


class NotifyBody(BaseModel):
    users: list[str] = Field(default_factory=list, max_length=20)
    payload: dict


def _hub():
    from api.presence import get_hub

    return get_hub()


@router.post("/notify")
async def notify(body: NotifyBody, x_internal_token: str | None = Header(default=None)) -> dict:
    _check(x_internal_token)
    await _hub().notify_users(body.users, body.payload)
    return {"ok": True}


@router.get("/presence")
async def presence(x_internal_token: str | None = Header(default=None)) -> dict:
    _check(x_internal_token)
    hub = _hub()
    return {"online": sorted(hub.online_usernames()), "statuses": hub.user_statuses()}


class ChannelEventBody(BaseModel):
    event: str
    community_id: str
    row: dict
    renamed: bool = False
    access: bool = False
    office: bool = False  # eski /api/channels uçları: topluluk yayını yok, oluşturma herkese bildirilir


@router.post("/channel")
async def channel_event(body: ChannelEventBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Topluluk kanalı yazmalarının (Rust) hub yan etkileri; Python `api/app.py` / `api/communities.py` ile aynı sıra."""
    _check(x_internal_token)
    hub = _hub()
    row = body.row
    key = str(row.get("key") or "")
    if body.community_id == "bcd":
        # Ana topluluk kanalları ofis veritabanında; Rust yazdı, Python kataloğu önbellekte tutuyor.
        from api.db import reset_channel_cache

        reset_channel_cache()
    if body.event == "created":
        if row.get("kind") == "text":
            hub.ensure_text_channel(key)
        if body.office:
            await hub.broadcast({"type": "channel", "channel": row})
    elif body.event == "spawned":
        await hub.broadcast({"type": "channel", "channel": row}, audience=hub._channel_audience(key))
    elif body.event == "patched":
        if body.renamed:
            await hub.channel_renamed(row)
        if body.access:
            await hub.channel_updated(row)
    elif body.event == "removed":
        await hub.channel_removed(row, body.community_id)
    if not body.office:
        await hub.broadcast_community(body.community_id)
    return {"ok": True}


class CardLiveBody(BaseModel):
    username: str


@router.post("/card-live")
async def card_live(body: CardLiveBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Profil kartının canlı kısmı: durum ve "şu an oynuyor" (hub belleği)."""
    _check(x_internal_token)
    from api.account import _activity_of, _status_of

    return {"status": _status_of(body.username), "activity": _activity_of(body.username)}


class RenameBody(BaseModel):
    old: str
    new: str


@router.post("/rename")
async def rename(body: RenameBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Kullanıcı adı değişti: açık oturum ve hafızadaki mesaj sahipliği yeni ada geçer."""
    _check(x_internal_token)
    await _hub().rename_user(body.old, body.new)
    return {"ok": True}


class KickBody(BaseModel):
    username: str


@router.post("/kick")
async def kick(body: KickBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Hesabı kapanan kişinin açık sekmelerini odadan düşürür."""
    _check(x_internal_token)
    await _hub().kick(body.username)
    return {"ok": True}


class BroadcastBody(BaseModel):
    payload: dict


@router.post("/broadcast")
async def broadcast(body: BroadcastBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Herkese (sunucudaki tüm açık bağlantılara) gerçek zamanlı olay."""
    _check(x_internal_token)
    await _hub().broadcast(body.payload)
    return {"ok": True}


class CommunityBody(BaseModel):
    community_id: str = Field(min_length=1, max_length=40)


@router.post("/community")
async def community(body: CommunityBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Topluluk görünümünü üyelere yeniden gönderir (`broadcast_community`)."""
    _check(x_internal_token)
    await _hub().broadcast_community(body.community_id)
    return {"ok": True}


class DropBody(BaseModel):
    community_id: str = Field(min_length=1, max_length=40)
    username: str = Field(min_length=1, max_length=64)


@router.post("/drop")
async def drop(body: DropBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Topluluktan çıkarılan kişinin ofis/oturum durumunu düzeltir."""
    _check(x_internal_token)
    await _hub().drop_from_community(body.community_id, body.username)
    return {"ok": True}


class JoinedBody(BaseModel):
    community_id: str = Field(min_length=1, max_length=40)
    display: str = Field(default="Üye", max_length=120)


@router.post("/after-join")
async def after_join(body: JoinedBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Yeni üye için BCD Bot / Mod karşılama kartı (Python bot motoru)."""
    _check(x_internal_token)
    try:
        from api.bot_system import maybe_welcome_member, spawn as bot_spawn

        bot_spawn(maybe_welcome_member(_hub(), body.community_id, body.display))
    except Exception:
        pass
    return {"ok": True}


class BoostSayBody(BaseModel):
    community_id: str = Field(min_length=1, max_length=40)
    name: str = Field(default="Topluluk", max_length=120)
    level: int = 0
    boost_count: int = 0


@router.post("/boost-say")
async def boost_say(body: BoostSayBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Seviye atlayan topluluk için takviye botu duyurusu."""
    _check(x_internal_token)
    try:
        from api.bot_system import bot_say
        from tools.bot_system import first_text_channel

        channel = first_text_channel(body.community_id)
        if channel and body.level:
            await bot_say(
                _hub(),
                channel,
                "BCD Takviye",
                "bcd-boost",
                f"🎉 {body.name} Seviye {body.level}'e yükseldi! Takviyeler için teşekkürler.",
                {
                    "kind": "boost",
                    "title": f"Seviye {body.level} açıldı",
                    "description": f"{body.boost_count} takviye ile yeni avantajlar aktif.",
                },
            )
    except Exception:
        pass
    return {"ok": True}


class AnnounceBody(BaseModel):
    username: str = Field(min_length=1, max_length=64)


@router.post("/announce")
async def announce(body: AnnounceBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Profil kartı değişti: istemciler kart önbelleğini tazeler."""
    _check(x_internal_token)
    await _hub().announce_profile(body.username)
    return {"ok": True}


class AppearanceBody(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    appearance: dict


@router.post("/appearance")
async def appearance(body: AppearanceBody, x_internal_token: str | None = Header(default=None)) -> dict:
    """Oda karakteri değişti: 3D sahnedeki avatar güncellenir."""
    _check(x_internal_token)
    await _hub().update_appearance(body.username, body.appearance)
    return {"ok": True}


@router.websocket("/link")
async def link(websocket: WebSocket) -> None:
    """Rust ön sunucusunun çoğullanmış istemci hattı (bkz. api/hub_link.py)."""
    expected = os.getenv("INTERNAL_TOKEN", "").strip()
    token = websocket.headers.get("x-internal-token", "")
    if not expected or not hmac.compare_digest(token, expected):
        await websocket.close(code=1008)
        return
    from api.hub_link import serve_link

    await serve_link(websocket)
