"""Topluluk (sunucu) API'si. Yetki denetimi tools/communities.py içindedir."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from api.auth import effective_account
from tools import communities as store

router = APIRouter(prefix="/api/communities", tags=["topluluklar"])


class CreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    icon: str = Field(default="", max_length=40)


class JoinBody(BaseModel):
    invite_code: str = Field(min_length=1, max_length=40)


class UpdateBody(BaseModel):
    name: str | None = Field(default=None, max_length=60)
    icon: str | None = Field(default=None, max_length=40)
    is_public: bool | None = None
    category: str | None = Field(default=None, max_length=40)
    description: str | None = Field(default=None, max_length=400)
    banner_url: str | None = Field(default=None, max_length=40)


class ChannelBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    kind: str = "text"
    category_id: str = Field(default="", max_length=24)
    max_users: int | None = Field(default=None, ge=0, le=99)
    user_limit: int | None = Field(default=None, ge=0, le=99)
    is_locked: bool | None = None
    is_private: bool | None = None
    allowed_roles: list[str] | None = None
    bitrate: int | None = None
    is_stage: bool | None = None
    is_temp_generator: bool | None = None
    chat_enabled: bool | None = None


class CategoryBody(BaseModel):
    name: str = Field(min_length=2, max_length=40)


class CategoryPatchBody(BaseModel):
    name: str | None = Field(default=None, max_length=40)
    collapsed: bool | None = None


class MySettingsBody(BaseModel):
    notify: str | None = Field(default=None, max_length=16)
    allow_dm: bool | None = None
    show_activity: bool | None = None


class BoostBody(BaseModel):
    amount: int = Field(default=1, ge=1, le=14)


class RoleBody(BaseModel):
    name: str = Field(min_length=1, max_length=24)
    color: str = Field(default="", max_length=7)
    color2: str = Field(default="", max_length=7)
    permissions: list[str] = Field(default_factory=list)
    rank: int | None = None


class MemberRoleBody(BaseModel):
    role: str = Field(min_length=1, max_length=20)


class AgentsBody(BaseModel):
    enabled: bool


class BotBody(BaseModel):
    name: str = Field(min_length=1, max_length=32)
    role: str = Field(default="", max_length=48)
    prompt: str = Field(default="", max_length=2000)


def _call(func, *args, **kwargs):
    try:
        return func(*args, **kwargs)
    except store.CommunityError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


async def _notify(community_id: str) -> None:
    from api.presence import get_hub

    await get_hub().broadcast_community(community_id)


@router.get("")
def list_communities(request: Request) -> dict:
    return {"communities": store.list_for(effective_account(request.scope))}


@router.post("")
def create_community(body: CreateBody, request: Request) -> dict:
    return _call(store.create, effective_account(request.scope), body.name, body.icon)


@router.post("/join")
async def join_community(body: JoinBody, request: Request) -> dict:
    account = effective_account(request.scope)
    joined = _call(store.join, account, body.invite_code)
    await _notify(joined["id"])
    try:
        from api.bot_system import maybe_welcome_member, spawn as bot_spawn
        from api.presence import get_hub

        display = str((account or {}).get("name") or (account or {}).get("username") or "Üye")
        bot_spawn(maybe_welcome_member(get_hub(), joined["id"], display))
    except Exception:
        pass
    return joined


@router.get("/discover")
def discover(request: Request) -> dict:
    from api.presence import get_hub

    return store.discover(effective_account(request.scope), get_hub().online_usernames())


@router.post("/{community_id}/join-public")
async def join_public(community_id: str, request: Request) -> dict:
    account = effective_account(request.scope)
    joined = _call(store.join_public, account, community_id)
    await _notify(joined["id"])
    try:
        from api.bot_system import maybe_welcome_member, spawn as bot_spawn
        from api.presence import get_hub

        display = str((account or {}).get("name") or (account or {}).get("username") or "Üye")
        bot_spawn(maybe_welcome_member(get_hub(), joined["id"], display))
    except Exception:
        pass
    return joined


@router.get("/{community_id}")
def read_community(community_id: str, request: Request) -> dict:
    return _call(store.detail, community_id, effective_account(request.scope))


@router.patch("/{community_id}")
async def update_community(community_id: str, body: UpdateBody, request: Request) -> dict:
    result = _call(
        store.update, effective_account(request.scope), community_id, body.name, body.icon,
        body.is_public, body.category, body.description, body.banner_url,
    )
    await _notify(community_id)
    return result


@router.post("/{community_id}/boost")
async def boost_community(community_id: str, body: BoostBody, request: Request) -> dict:
    account = effective_account(request.scope)
    result = _call(store.apply_boost, account, community_id, body.amount)
    await _notify(community_id)
    if result.get("leveled_up"):
        try:
            from api.bot_system import bot_say
            from api.presence import get_hub
            from tools.bot_system import first_text_channel

            hub = get_hub()
            channel = first_text_channel(community_id)
            level = int(result.get("boost_level") or 0)
            name = str(result.get("name") or "Topluluk")
            if channel and level:
                await bot_say(
                    hub,
                    channel,
                    "BCD Takviye",
                    "bcd-boost",
                    f"🎉 {name} Seviye {level}'e yükseldi! Takviyeler için teşekkürler.",
                    {
                        "kind": "boost",
                        "title": f"Seviye {level} açıldı",
                        "description": f"{result.get('boost_count', 0)} takviye ile yeni avantajlar aktif.",
                    },
                )
        except Exception:
            pass
    return result


class BoostWithdrawBody(BaseModel):
    amount: int | None = Field(default=None, ge=1, le=14)


class WalletClaimBody(BaseModel):
    kind: str = Field(default="slot", max_length=8)  # slot | plus
    amount: int = Field(default=1, ge=1, le=3)


class CustomInviteBody(BaseModel):
    code: str = Field(min_length=4, max_length=24)


@router.delete("/{community_id}/boost")
async def withdraw_boost(community_id: str, request: Request, body: BoostWithdrawBody | None = None) -> dict:
    result = _call(store.withdraw_boost, effective_account(request.scope), community_id, body.amount if body else None)
    await _notify(community_id)
    return result


@router.get("/boost/wallet")
def boost_wallet_state(request: Request) -> dict:
    from tools import boost_wallet

    account = effective_account(request.scope)
    if not account or not account.get("username"):
        raise HTTPException(status_code=401, detail="Giriş yapın.")
    return boost_wallet.get(account["username"])


@router.post("/boost/wallet")
def boost_wallet_claim(body: WalletClaimBody, request: Request) -> dict:
    """Takviye hakkı al ya da ComWit Plus'ı etkinleştir (ödeme altyapısı yok: şimdilik ücretsiz demo)."""
    from tools import boost_wallet

    account = effective_account(request.scope)
    if not account or not account.get("username"):
        raise HTTPException(status_code=401, detail="Giriş yapın.")
    try:
        if body.kind == "plus":
            return boost_wallet.activate_plus(account["username"])
        return boost_wallet.claim(account["username"], body.amount)
    except boost_wallet.WalletError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


@router.put("/{community_id}/invite")
async def custom_invite(community_id: str, body: CustomInviteBody, request: Request) -> dict:
    code = _call(store.set_custom_invite, effective_account(request.scope), community_id, body.code)
    await _notify(community_id)
    return {"invite_code": code}


@router.post("/{community_id}/invite")
def regenerate_invite(community_id: str, request: Request) -> dict:
    return {"invite_code": _call(store.regenerate_invite, effective_account(request.scope), community_id)}


@router.patch("/{community_id}/agents")
async def set_agents(community_id: str, body: AgentsBody, request: Request) -> dict:
    result = _call(store.set_agents, effective_account(request.scope), community_id, body.enabled)
    await _notify(community_id)
    return result


@router.post("/{community_id}/bots")
async def add_bot(community_id: str, body: BotBody, request: Request) -> dict:
    bot = _call(store.add_bot, effective_account(request.scope), community_id, body.name, body.role, body.prompt)
    await _notify(community_id)
    return bot


@router.delete("/{community_id}/bots/{bot_id}")
async def remove_bot(community_id: str, bot_id: str, request: Request) -> dict:
    _call(store.remove_bot, effective_account(request.scope), community_id, bot_id)
    await _notify(community_id)
    return {"ok": True}


@router.post("/{community_id}/channels")
async def add_channel(community_id: str, body: ChannelBody, request: Request) -> dict:
    limit = body.max_users if body.max_users is not None else body.user_limit
    row = _call(
        store.add_channel,
        effective_account(request.scope),
        community_id,
        body.name,
        body.kind,
        body.category_id or None,
        max_users=limit,
        is_locked=body.is_locked if body.is_locked is not None else body.is_private,
        allowed_roles=body.allowed_roles,
        bitrate=body.bitrate,
        is_stage=body.is_stage,
        is_temp_generator=body.is_temp_generator,
        chat_enabled=body.chat_enabled,
    )
    if row["kind"] == "text":
        from api.presence import get_hub

        get_hub().ensure_text_channel(row["key"])
    await _notify(community_id)
    return row


@router.post("/{community_id}/channels/{name}/spawn-temp")
async def spawn_temp(community_id: str, name: str, request: Request) -> dict:
    row = _call(store.spawn_temp_voice, effective_account(request.scope), community_id, name)
    from api.presence import get_hub

    await get_hub().broadcast(
        {"type": "channel", "channel": row},
        audience=get_hub()._channel_audience(str(row.get("key") or "")),
    )
    await _notify(community_id)
    return row


@router.post("/{community_id}/categories")
async def add_category(community_id: str, body: CategoryBody, request: Request) -> dict:
    row = _call(store.add_category, effective_account(request.scope), community_id, body.name)
    await _notify(community_id)
    return row


@router.patch("/{community_id}/categories/{category_id}")
async def patch_category(community_id: str, category_id: str, body: CategoryPatchBody, request: Request) -> dict:
    row = _call(
        store.patch_category,
        effective_account(request.scope),
        community_id,
        category_id,
        body.name,
        body.collapsed,
    )
    await _notify(community_id)
    return row


@router.delete("/{community_id}/categories/{category_id}")
async def delete_category(community_id: str, category_id: str, request: Request) -> dict:
    _call(store.remove_category, effective_account(request.scope), community_id, category_id)
    await _notify(community_id)
    return {"deleted": True}


@router.patch("/{community_id}/me/settings")
async def patch_my_settings(community_id: str, body: MySettingsBody, request: Request) -> dict:
    return _call(
        store.update_my_settings,
        effective_account(request.scope),
        community_id,
        body.notify,
        body.allow_dm,
        body.show_activity,
    )


@router.delete("/{community_id}/channels/{name}")
async def remove_channel(community_id: str, name: str, request: Request) -> dict:
    row = _call(store.remove_channel, effective_account(request.scope), community_id, name)
    from api.presence import get_hub

    await get_hub().channel_removed(row, community_id)
    await _notify(community_id)
    return {"deleted": True}


@router.post("/{community_id}/roles")
async def add_role(community_id: str, body: RoleBody, request: Request) -> dict:
    role = _call(store.add_role, effective_account(request.scope), community_id, body.name, body.color, body.permissions, body.rank, body.color2)
    await _notify(community_id)
    return role


@router.delete("/{community_id}/roles/{role_id}")
async def remove_role(community_id: str, role_id: str, request: Request) -> dict:
    _call(store.remove_role, effective_account(request.scope), community_id, role_id)
    await _notify(community_id)
    return {"deleted": True}


@router.patch("/{community_id}/members/{username}")
async def set_member_role(community_id: str, username: str, body: MemberRoleBody, request: Request) -> dict:
    result = _call(store.set_member_role, effective_account(request.scope), community_id, username, body.role)
    await _notify(community_id)
    return result


@router.delete("/{community_id}/members/me")
async def leave_community(community_id: str, request: Request) -> dict:
    _call(store.leave, effective_account(request.scope), community_id)
    await _notify(community_id)
    return {"left": True}


@router.delete("/{community_id}/members/{username}")
async def kick_member(community_id: str, username: str, request: Request) -> dict:
    _call(store.kick, effective_account(request.scope), community_id, username)
    from api.presence import get_hub

    await get_hub().drop_from_community(community_id, username)
    await _notify(community_id)
    return {"kicked": True}


class AutomodBody(BaseModel):
    profanity: dict | None = None
    spam: dict | None = None
    links: dict | None = None
    verification: str | None = Field(default=None, max_length=10)


@router.get("/{community_id}/audit")
def audit_log(community_id: str, request: Request, category: str = "", q: str = "", limit: int = 200) -> dict:
    return {"events": _call(store.audit_list, effective_account(request.scope), community_id, category, q, limit)}


@router.put("/{community_id}/automod")
async def set_automod(community_id: str, body: AutomodBody, request: Request) -> dict:
    patch = {key: value for key, value in body.model_dump().items() if value is not None}
    result = _call(store.set_automod, effective_account(request.scope), community_id, patch)
    await _notify(community_id)
    return result


class EventBody(BaseModel):
    name: str | None = Field(default=None, max_length=40)
    description: str | None = Field(default=None, max_length=200)
    announce_channel: str | None = Field(default=None, max_length=80)
    voice_channel: str | None = Field(default=None, max_length=80)
    main_cap: int | None = Field(default=None, ge=1, le=50)
    reserve_cap: int | None = Field(default=None, ge=0, le=50)
    mode: str | None = Field(default=None, max_length=8)
    announce_min: int | None = Field(default=None, ge=0, le=59)
    pull_min: int | None = Field(default=None, ge=0, le=59)
    date: str | None = Field(default=None, max_length=10)
    hour: int | None = Field(default=None, ge=0, le=23)
    enabled: bool | None = None


class EventsBotBody(BaseModel):
    active: bool


def _events_ctx(community_id: str, request: Request) -> dict:
    """Etkinlik işlemleri için hesap + manage_server denetimi (store fonksiyonları da denetler)."""
    return effective_account(request.scope)


@router.put("/{community_id}/events-bot")
async def events_bot_toggle(community_id: str, body: EventsBotBody, request: Request) -> dict:
    from tools import events_bot as eb

    result = _call(eb.set_bot, _events_ctx(community_id, request), community_id, body.active)
    await _notify(community_id)
    return result


@router.post("/{community_id}/events")
async def events_add(community_id: str, body: EventBody, request: Request) -> dict:
    from tools import events_bot as eb

    event = _call(eb.add_event, _events_ctx(community_id, request), community_id, body.model_dump())
    await _notify(community_id)
    return eb.event_view(event)


@router.patch("/{community_id}/events/{event_id}")
async def events_update(community_id: str, event_id: str, body: EventBody, request: Request) -> dict:
    from tools import events_bot as eb

    event = _call(eb.update_event, _events_ctx(community_id, request), community_id, event_id, body.model_dump(exclude_none=True))
    await _notify(community_id)
    return eb.event_view(event)


@router.delete("/{community_id}/events/{event_id}")
async def events_delete(community_id: str, event_id: str, request: Request) -> dict:
    from tools import events_bot as eb

    _call(eb.delete_event, _events_ctx(community_id, request), community_id, event_id)
    await _notify(community_id)
    return {"deleted": True}


async def _event_run(community_id: str, event_id: str, request: Request, action: str) -> dict:
    from api import events_bot as runtime
    from api.presence import get_hub
    from tools import events_bot as eb

    account = _events_ctx(community_id, request)
    doc, _ = _call(store._require, store.load(community_id), store._require_account(account), "manage_server")
    if not doc["events_bot"]["active"]:
        raise HTTPException(status_code=409, detail="Önce Etkinlik Botu'nu ekleyin.")
    if not any(e["id"] == event_id for e in doc["events"]):
        raise HTTPException(status_code=404, detail="Etkinlik bulunamadı.")
    hub = get_hub()
    result = await (runtime.announce(hub, community_id, event_id, by=account) if action == "announce" else runtime.pull(hub, community_id, event_id, by=account))
    await _notify(community_id)
    return {"ok": True, "result": result if action == "pull" else None}


@router.post("/{community_id}/events/{event_id}/announce")
async def events_announce(community_id: str, event_id: str, request: Request) -> dict:
    return await _event_run(community_id, event_id, request, "announce")


@router.post("/{community_id}/events/{event_id}/pull")
async def events_pull(community_id: str, event_id: str, request: Request) -> dict:
    return await _event_run(community_id, event_id, request, "pull")


class BanBody(BaseModel):
    reason: str = Field(default="", max_length=200)


class TimeoutBody(BaseModel):
    minutes: int = Field(ge=0, le=40320)  # 0 = susturmayı kaldır, en çok 28 gün


@router.post("/{community_id}/members/{username}/ban")
async def ban_member(community_id: str, username: str, body: BanBody, request: Request) -> dict:
    result = _call(store.ban, effective_account(request.scope), community_id, username, body.reason)
    from api.presence import get_hub

    await get_hub().drop_from_community(community_id, username)
    await _notify(community_id)
    return result


@router.delete("/{community_id}/bans/{username}")
async def unban_member(community_id: str, username: str, request: Request) -> dict:
    _call(store.unban, effective_account(request.scope), community_id, username)
    await _notify(community_id)
    return {"unbanned": True}


@router.post("/{community_id}/members/{username}/timeout")
async def timeout_member(community_id: str, username: str, body: TimeoutBody, request: Request) -> dict:
    result = _call(store.set_timeout, effective_account(request.scope), community_id, username, body.minutes * 60)
    await _notify(community_id)
    return result


class RoleUpdateBody(BaseModel):
    name: str | None = Field(default=None, max_length=24)
    color: str | None = Field(default=None, max_length=7)
    color2: str | None = Field(default=None, max_length=7)
    permissions: list[str] | None = None
    rank: int | None = None


@router.patch("/{community_id}/roles/{role_id}")
async def patch_role(community_id: str, role_id: str, body: RoleUpdateBody, request: Request) -> dict:
    role = _call(
        store.update_role,
        effective_account(request.scope),
        community_id,
        role_id,
        body.name,
        body.color,
        body.permissions,
        body.rank,
        body.color2,
    )
    await _notify(community_id)
    return role


@router.delete("/{community_id}")
async def delete_community(community_id: str, request: Request) -> dict:
    _call(store.delete_community, effective_account(request.scope), community_id)
    from api.presence import get_hub

    await get_hub().broadcast_community(community_id)
    return {"deleted": True}


@router.post("/{community_id}/clear-my-messages")
async def clear_my_messages(community_id: str, request: Request) -> dict:
    return _call(store.clear_my_messages, effective_account(request.scope), community_id)
