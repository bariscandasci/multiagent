"""Kanal sabitleme, bildirim tercihi ve sıralama API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from api.auth import effective_account
from tools import channel_meta as store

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


@router.get("/{channel}/pins")
async def get_pins(channel: str) -> dict:
    # Boş / geçersiz mid kayıtları store.list_pins içinde elenir.
    pins = store.list_pins(channel)
    ids = [str(row.get("mid")) for row in pins if str(row.get("mid") or "").strip()]
    return {"pins": pins, "pinnedMessageIds": ids}


@router.post("/{channel}/pins")
async def add_pin(channel: str, body: PinBody, request: Request) -> dict:
    mid = str(body.mid or "").strip()
    if not mid or mid.lower() in {"null", "undefined", "none"}:
        raise HTTPException(status_code=400, detail="Geçerli mesaj kimliği gerekli.")
    try:
        pins = store.pin_message(channel, body.model_dump(), _username(request))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"pins": pins, "pinnedMessageIds": [str(row.get("mid")) for row in pins if str(row.get("mid") or "").strip()]}


@router.delete("/{channel}/pins/{mid}")
async def remove_pin(channel: str, mid: str) -> dict:
    return {"pins": store.unpin_message(channel, mid)}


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
async def put_order(community_id: str, body: OrderBody) -> dict:
    rows = [item.model_dump() for item in body.order]
    return {"order": store.set_order(community_id, rows)}


@router.post("/order")
async def post_order(body: OrderBody) -> dict:
    """Kalıcı kanal/kategori sırası (community_id gövdede)."""
    community_id = str(body.community_id or "").strip()
    if not community_id:
        raise HTTPException(status_code=400, detail="community_id gerekli.")
    rows = [
        {"name": item.name, "category_id": item.category_id}
        for item in body.order
    ]
    return {"order": store.set_order(community_id, rows), "community_id": community_id}
