"""Kanal sabitleme, bildirim tercihi ve sıralama API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from api.auth import effective_account
from tools import channel_meta as store
from tools import communities as communities_store

router = APIRouter(prefix="/api/channel-meta", tags=["kanal-meta"])


class PinBody(BaseModel):
    mid: str = Field(min_length=1, max_length=64)
    text: str = Field(default="", max_length=500)
    name: str = Field(default="", max_length=80)
    at: str = Field(default="", max_length=64)


class NotifyBody(BaseModel):
    # all | mentions | nothing | mute | mute_1h | mute_8h | mute_forever
    mode: str = Field(default="all", max_length=24)


class OrderItem(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    category_id: str = Field(default="", max_length=40)


class OrderBody(BaseModel):
    order: list[OrderItem] = Field(default_factory=list)
    community_id: str = Field(default="", max_length=40)


def _username(request: Request) -> str:
    account = effective_account(request.scope) or {}
    username = str(account.get("username") or "").strip()
    if not username:
        raise HTTPException(status_code=401, detail="Giriş gerekli.")
    return username


def _account(request: Request) -> dict:
    account = effective_account(request.scope)
    if not account or not account.get("username"):
        raise HTTPException(status_code=401, detail="Giriş gerekli.")
    return account


def _require_pin_layout(community_id: str, account: dict) -> dict:
    doc = communities_store.load(community_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Topluluk bulunamadı.")
    try:
        communities_store._require(doc, account, None)
    except communities_store.CommunityError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
    if not (
        communities_store.can(doc, account, "pin_channels")
        or communities_store.can(doc, account, "manage_channels")
        or communities_store.can(doc, account, "manage_server")
    ):
        raise HTTPException(status_code=403, detail="Kanal sabitleme yetkiniz yok.")
    return doc


async def _broadcast_layout(community_id: str) -> None:
    from api.presence import get_hub

    hub = get_hub()
    await hub.broadcast({
        "type": "channel_layout",
        "id": community_id,
        "pinned": store.get_pinned_channels(community_id),
    })
    await hub.broadcast_community(community_id)


def _pin_payload(channel: str, pins: list) -> dict:
    ids = [str(row.get("mid")) for row in pins if str(row.get("mid") or "").strip()]
    return {
        "type": "message_pins",
        "channel": channel,
        "pins": pins,
        "pinnedMessageIds": ids,
    }


async def _broadcast_message_pins(channel: str, pins: list) -> None:
    from api.presence import get_hub

    await get_hub().broadcast(_pin_payload(channel, pins))


def _audit_pin(channel: str, request: Request, action: str, verb: str) -> None:
    account = effective_account(request.scope) or {}
    community_id, name = communities_store.split_channel_key(channel)
    who = str(account.get("name") or account.get("username") or "Biri")
    communities_store.log_event(community_id, action, "channels", account, "#" + name, f"{who}, #{name} kanalında {verb}")


@router.get("/{channel}/pins")
async def get_pins(channel: str) -> dict:
    # Boş / geçersiz mid kayıtları store.list_pins içinde elenir.
    pins = store.list_pins(channel)
    return _pin_payload(channel, pins)


def _require_pin(channel: str, request: Request) -> None:
    account = effective_account(request.scope) or {}
    if not communities_store.actor_allows(
        channel,
        str(account.get("username") or ""),
        str(account.get("role") or ""),
        "pin",
        default=True,
    ):
        raise HTTPException(status_code=403, detail="Bu kanalda mesaj sabitleme izniniz yok.")


@router.post("/{channel}/pins")
async def add_pin(channel: str, body: PinBody, request: Request) -> dict:
    _require_pin(channel, request)
    mid = str(body.mid or "").strip()
    if not mid or mid.lower() in {"null", "undefined", "none"}:
        raise HTTPException(status_code=400, detail="Geçerli mesaj kimliği gerekli.")
    try:
        pins = store.pin_message(channel, body.model_dump(), _username(request))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await _broadcast_message_pins(channel, pins)
    _audit_pin(channel, request, "pin_add", "mesajı sabitledi")
    return _pin_payload(channel, pins)


@router.delete("/{channel}/pins/{mid}")
async def remove_pin(channel: str, mid: str, request: Request) -> dict:
    _require_pin(channel, request)
    _username(request)
    pins = store.unpin_message(channel, mid)
    await _broadcast_message_pins(channel, pins)
    _audit_pin(channel, request, "pin_remove", "sabitlenmiş mesajı kaldırdı")
    return _pin_payload(channel, pins)


@router.get("/{channel}/notify")
async def get_notify(channel: str, request: Request) -> dict:
    info = store.get_notify(_username(request), channel)
    if isinstance(info, str):
        return {"mode": info, "muted": info == "mute", "mute_until": ""}
    return info


@router.put("/{channel}/notify")
async def put_notify(channel: str, body: NotifyBody, request: Request) -> dict:
    info = store.set_notify(_username(request), channel, body.mode)
    if isinstance(info, str):
        return {"mode": info, "muted": info == "mute", "mute_until": ""}
    return info


@router.get("/order/{community_id}")
async def get_order(community_id: str) -> dict:
    return {"order": store.get_order(community_id)}


@router.put("/order/{community_id}")
async def put_order(community_id: str, body: OrderBody, request: Request) -> dict:
    # Eski uç: artık kişisel sıra istemcide tutulur; yazma yok sayılır.
    _account(request)
    return {"order": store.get_order(community_id)}


@router.post("/order")
async def post_order(body: OrderBody, request: Request) -> dict:
    """Eski global sıra yazımı — geriye uyum için yok sayılır."""
    _account(request)
    community_id = str(body.community_id or "").strip()
    if not community_id:
        raise HTTPException(status_code=400, detail="community_id gerekli.")
    return {"order": store.get_order(community_id), "community_id": community_id, "ignored": True}


@router.get("/layout/{community_id}")
async def get_layout(community_id: str) -> dict:
    return {
        "community_id": community_id,
        "pinned": store.get_pinned_channels(community_id),
        "order": store.get_order(community_id),
    }


@router.put("/layout/{community_id}")
async def put_layout(community_id: str, body: OrderBody, request: Request) -> dict:
    account = _account(request)
    _require_pin_layout(community_id, account)
    rows = [{"name": item.name, "category_id": item.category_id} for item in body.order]
    pinned = store.set_pinned_channels(community_id, rows)
    await _broadcast_layout(community_id)
    communities_store.log_event(community_id, "channel_pin_layout", "channels", account, "Kanal sabitleme", f"{(account or {}).get('name') or (account or {}).get('username') or 'Biri'}, sabitlenen kanalları güncelledi")
    return {"community_id": community_id, "pinned": pinned}


@router.post("/layout")
async def post_layout(body: OrderBody, request: Request) -> dict:
    community_id = str(body.community_id or "").strip()
    if not community_id:
        raise HTTPException(status_code=400, detail="community_id gerekli.")
    account = _account(request)
    _require_pin_layout(community_id, account)
    rows = [{"name": item.name, "category_id": item.category_id} for item in body.order]
    pinned = store.set_pinned_channels(community_id, rows)
    await _broadcast_layout(community_id)
    return {"community_id": community_id, "pinned": pinned}
