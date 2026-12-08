"""Rust sunucusu için iç köprü: WebSocket hub'ı hâlâ Python'dadır (bellekteki bağlantılar).

`INTERNAL_TOKEN` boşsa uçlar yoktur (404). Rust ön sunucusu `/internal/*` isteklerini dışarıdan
asla iletmez; yalnız kendisi bu uçları çağırır.
"""

from __future__ import annotations

import hmac
import os

from fastapi import APIRouter, Header, HTTPException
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
