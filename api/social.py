"""Arkadaşlık ve özel mesaj API'si. Kurallar tools/social.py içindedir."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from api.auth import LOCAL_USERNAME, effective_account
from tools import social

router = APIRouter(prefix="/api/social", tags=["arkadaslar"])


class RequestBody(BaseModel):
    username: str = Field(min_length=1, max_length=64)


class MessageBody(BaseModel):
    text: str = Field(min_length=1, max_length=social.MAX_TEXT)
    nonce: str = Field(default="", max_length=32)
    reply_to: str = Field(default="", max_length=32)


def _user(request: Request) -> str:
    account = effective_account(request.scope)
    username = str((account or {}).get("username") or "")
    if not username or username == LOCAL_USERNAME:
        raise HTTPException(status_code=401, detail="Arkadaşlar ve özel mesajlar için giriş yapın.")
    return username


async def _call(func, *args):
    try:
        return await run_in_threadpool(func, *args)
    except social.SocialError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


def _hub():
    from api.presence import get_hub

    return get_hub()


@router.get("")
async def overview(request: Request) -> dict:
    hub = _hub()
    return await _call(social.overview, _user(request), hub.online_usernames(), hub.user_statuses())


@router.post("/requests")
async def send_request(body: RequestBody, request: Request) -> dict:
    me = _user(request)
    status = await _call(social.request, me, body.username)
    await _hub().notify_users([body.username, me], {"type": "social", "event": "request"})
    return {"status": status}


@router.post("/requests/{username}/accept")
async def accept(username: str, request: Request) -> dict:
    me = _user(request)
    await _call(social.accept, me, username)
    await _hub().notify_users([username, me], {"type": "social", "event": "accepted"})
    return {"status": "accepted"}


@router.delete("/requests/{username}")
async def decline(username: str, request: Request) -> dict:
    me = _user(request)
    await _call(social.remove, me, username)
    await _hub().notify_users([username, me], {"type": "social", "event": "removed"})
    return {"ok": True}


@router.delete("/friends/{username}")
async def unfriend(username: str, request: Request) -> dict:
    return await decline(username, request)


@router.get("/dm/{username}")
async def history(username: str, request: Request, before: int = 0) -> dict:
    return {"messages": await _call(social.messages, _user(request), username, max(0, before))}


@router.post("/dm/{username}")
async def send(username: str, body: MessageBody, request: Request) -> dict:
    me = _user(request)
    item = await _call(social.send, me, username, body.text, body.nonce, body.reply_to)
    # Gerçek zamanlı: yalnız iki tarafın açık sekmelerine gider.
    await _hub().notify_users([username, me], {"type": "dm", "message": item})
    return item


@router.post("/blocks")
async def block(body: RequestBody, request: Request) -> dict:
    me = _user(request)
    await _call(social.block, me, body.username)
    await _hub().notify_users([body.username, me], {"type": "social", "event": "removed"})
    return {"status": "blocked"}


@router.delete("/blocks/{username}")
async def unblock(username: str, request: Request) -> dict:
    await _call(social.unblock, _user(request), username)
    return {"status": "none"}


class EditBody(BaseModel):
    text: str = Field(min_length=1, max_length=social.MAX_TEXT)


class ReactBody(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


@router.patch("/dm/{username}/{mid}")
async def edit_dm(username: str, mid: str, body: EditBody, request: Request) -> dict:
    me = _user(request)
    item = await _call(social.edit, me, username, mid, body.text)
    await _hub().notify_users([username, me], {"type": "dm_update", "message": item})
    return item


@router.post("/dm/{username}/{mid}/reactions")
async def react_dm(username: str, mid: str, body: ReactBody, request: Request) -> dict:
    me = _user(request)
    item = await _call(social.react, me, username, mid, body.emoji)
    await _hub().notify_users([username, me], {"type": "dm_update", "message": item})
    return item


@router.delete("/dm/{username}/{mid}")
async def delete_dm(username: str, mid: str, request: Request) -> dict:
    me = _user(request)
    item = await _call(social.delete, me, username, mid)
    await _hub().notify_users([username, me], {"type": "dm_delete", "message": item})
    return {"ok": True}


@router.post("/dm/{username}/typing")
async def typing(username: str, request: Request) -> dict:
    """"Yazıyor..." göstergesi: yalnız karşı tarafa gider, kayıt tutulmaz."""
    me = _user(request)
    if await run_in_threadpool(social.are_friends, me, username):
        await _hub().notify_users([username], {"type": "dm_typing", "from": me.casefold()})
    return {"ok": True}


class CallBody(BaseModel):
    video: bool = False


@router.post("/dm/{username}/call")
async def call(username: str, body: CallBody, request: Request) -> dict:
    """Arama daveti: karşı tarafa bildirim gider; görüşme "dm:<a>|<b>" sesli kanalında olur."""
    me = _user(request)
    if not await run_in_threadpool(social.are_friends, me, username):
        raise HTTPException(status_code=403, detail="Yalnız arkadaşlarınızı arayabilirsiniz.")
    await _hub().notify_users([username], {"type": "dm_call", "from": me.casefold(), "video": body.video})
    return {"channel": "dm:" + "|".join(sorted((me.casefold(), username.casefold())))}


class CallEndBody(BaseModel):
    reason: str = "cancelled"  # cancelled (arayan vazgeçti) | declined (aranan reddetti) | timeout


@router.post("/dm/{username}/call/end")
async def call_end(username: str, body: CallEndBody, request: Request) -> dict:
    """Arama bitti / reddedildi: karşı tarafın zil sesi ve arama ekranı kapanır."""
    me = _user(request)
    if not await run_in_threadpool(social.are_friends, me, username):
        raise HTTPException(status_code=403, detail="Yalnız arkadaşlarınız için geçerli.")
    reason = body.reason if body.reason in ("cancelled", "declined", "timeout") else "cancelled"
    await _hub().notify_users([username], {"type": "dm_call_end", "from": me.casefold(), "reason": reason})
    return {"ok": True}
