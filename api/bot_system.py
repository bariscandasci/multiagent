"""Bot Sistemi REST API ve sohbet komut motoru."""

from __future__ import annotations

import asyncio
import logging
import re
import secrets
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from api.auth import effective_account
from tools import barber
from tools import bot_system as bots
from tools.communities import CommunityError, DEFAULT_ID, can, load, split_channel_key

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/bots", tags=["bot-sistemi"])

_tasks: set[asyncio.Task] = set()


def _audit_bot(community_id: str, request: Request, action: str, bot_id: str, verb: str) -> None:
    from tools.communities import log_event

    account = effective_account(request.scope) or {}
    bot = bots.get_bot(bot_id) or {}
    name = str(bot.get("name") or bot_id)
    who = str(account.get("name") or account.get("username") or "Biri")
    log_event(community_id, action, "settings", account, name, f"{who}, '{name}' botunu {verb}")


def lacks_permission(hub, peer_id: str, community_id: str, permission: str) -> bool:
    """Üyenin rolünde yetki yoksa True (üye olmayanlar başka kontrollerle elenir)."""
    from tools.communities import lacks

    username, role = hub._viewer(peer_id)
    return bool(username) and lacks(community_id, {"username": username, "role": role}, permission)


def _timed_out(hub, peer_id: str, community_id: str) -> bool:
    from tools.communities import timeout_left

    username, _ = hub._viewer(peer_id)
    return bool(username) and timeout_left(community_id, username) > 0


def spawn(coro) -> None:
    task = asyncio.create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def _call(func, *args, **kwargs):
    try:
        return func(*args, **kwargs)
    except bots.BotSystemError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
    except CommunityError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


class InstallBody(BaseModel):
    community_id: str = Field(min_length=2, max_length=40)
    bot_id: str = Field(min_length=2, max_length=40)


class BotAccessBody(BaseModel):
    enabled: bool | None = None
    channels: list[str] | None = None


class CustomBody(BaseModel):
    name: str = Field(min_length=2, max_length=32)
    description: str = Field(default="", max_length=400)
    avatar: str = Field(default="🤖", max_length=8)
    banner: str = Field(default="", max_length=120)
    system_prompt: str = Field(default="", max_length=800)
    permissions: list[str] = Field(default_factory=list)
    commands: list[dict] = Field(default_factory=list)
    auto_replies: list[dict] = Field(default_factory=list)
    publish: bool = False


class PublishBody(BaseModel):
    published: bool = True


@router.get("/catalog")
def catalog(q: str = "", category: str = "") -> dict:
    return bots.catalog(q, category)


@router.get("/manageable")
def manageable(request: Request) -> dict:
    return {"communities": bots.manageable_communities(effective_account(request.scope))}


@router.get("/installed/{community_id}")
def installed(community_id: str, request: Request) -> dict:
    account = effective_account(request.scope)
    doc = load(community_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Topluluk bulunamadı.")
    from tools.communities import member_role

    if community_id != DEFAULT_ID and member_role(doc, account) is None:
        raise HTTPException(status_code=403, detail="Bu topluluğun üyesi değilsiniz.")
    return {"bots": bots.installed_view(community_id)}


@router.post("/install")
async def install(body: InstallBody, request: Request) -> dict:
    result = _call(bots.install, effective_account(request.scope), body.community_id, body.bot_id)
    _audit_bot(body.community_id, request, "bot_install", body.bot_id, "kurdu")
    from api.presence import get_hub

    hub = get_hub()
    channel = bots.first_text_channel(body.community_id)
    bot = bots.get_bot(body.bot_id) or result.get("bot") or {}
    if channel and bot:
        await bot_say(
            hub,
            channel,
            str(bot.get("name") or "Bot"),
            str(bot.get("id") or body.bot_id),
            f"👋 {bot.get('name') or 'Bot'} sunucuya katıldı! Komutlar için /yardım yazın.",
            {
                "kind": "bot_join",
                "title": f"{bot.get('icon') or '🤖'} {bot.get('name') or 'Bot'} eklendi",
                "description": bot.get("short") or bot.get("description") or "Sunucuya başarıyla kuruldu.",
                "fields": [{"name": "Komutlar", "value": "/yardım"}],
            },
        )
    await hub.broadcast_community(body.community_id)
    return result


@router.patch("/install/{community_id}/{bot_id}")
async def configure_install(community_id: str, bot_id: str, body: BotAccessBody, request: Request) -> dict:
    result = _call(
        bots.configure_bot,
        effective_account(request.scope),
        community_id,
        bot_id,
        enabled=body.enabled,
        channels=body.channels,
    )
    from api.presence import get_hub

    await get_hub().broadcast_community(community_id)
    return result


@router.delete("/install/{community_id}/{bot_id}")
async def uninstall(community_id: str, bot_id: str, request: Request) -> dict:
    result = _call(bots.uninstall, effective_account(request.scope), community_id, bot_id)
    _audit_bot(community_id, request, "bot_uninstall", bot_id, "kaldırdı")
    from api.presence import get_hub

    await get_hub().broadcast_community(community_id)
    return result


@router.get("/commands")
def commands(channel: str = "", community_id: str = "") -> dict:
    if community_id:
        cid = community_id
    elif channel:
        cid, _ = split_channel_key(channel)
    else:
        cid = DEFAULT_ID
    return {"commands": bots.commands_for_community(cid)}


@router.post("/custom")
def create_custom(body: CustomBody, request: Request) -> dict:
    return _call(
        bots.create_custom,
        effective_account(request.scope),
        body.name,
        body.description,
        body.avatar,
        body.commands,
        body.auto_replies,
        body.publish,
        body.banner,
        body.system_prompt,
        body.permissions,
    )


@router.get("/custom/mine")
def my_bots(request: Request) -> dict:
    return {"bots": _call(bots.my_custom_bots, effective_account(request.scope))}


@router.post("/custom/{bot_id}/publish")
def publish(bot_id: str, body: PublishBody, request: Request) -> dict:
    return _call(bots.publish_custom, effective_account(request.scope), bot_id, body.published)


# ---- Berber Randevu ----

BARBER_ID = "bcd-barber"


class BarberRequestBody(BaseModel):
    date: str = Field(min_length=10, max_length=10)
    time: str = Field(min_length=5, max_length=5)
    service: str = Field(min_length=2, max_length=24)
    note: str = Field(default="", max_length=200)
    channel: str = Field(default="", max_length=120)
    phone: str = Field(min_length=1, max_length=24)
    room: str = Field(min_length=1, max_length=16)


class BarberDecideBody(BaseModel):
    decision: str = Field(min_length=6, max_length=8)  # approve|reject|complete|cancel|withdraw


def _barber_ctx(community_id: str, request: Request) -> tuple[dict, str, bool]:
    """(hesap, kullanıcı adı, berber mi). Bot kurulu ve topluluğun üyesi olmak gerekir."""
    account = effective_account(request.scope)
    username = str((account or {}).get("username") or "")
    if not username:
        raise HTTPException(status_code=401, detail="Randevu için giriş yapın.")
    doc = load(community_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Topluluk bulunamadı.")
    from tools.communities import member_role

    if community_id != DEFAULT_ID and member_role(doc, account) is None:
        raise HTTPException(status_code=403, detail="Bu topluluğun üyesi değilsiniz.")
    if BARBER_ID not in bots.installed_ids(community_id):
        raise HTTPException(status_code=404, detail="Berber Randevu botu bu sunucuda kurulu değil.")
    return account or {}, username, bool(can(doc, account, "manage_bots"))


def _barber_call(func, *args, **kwargs):
    try:
        return func(*args, **kwargs)
    except barber.BarberError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


def _barber_managers_online(hub, community_id: str) -> set[str]:
    """Çevrimiçi berber / sunucu yetkilileri (manage_server)."""
    doc = load(community_id)
    names: set[str] = set()
    if doc is None:
        return names
    for peer_id in list(hub.peers):
        username, role = hub._viewer(peer_id)
        if username and can(doc, {"username": username, "role": role}, "manage_bots"):
            names.add(username)
    return names


async def bot_whisper(
    hub, channel: str, usernames, name: str, bot_id: str, text: str,
    embed: dict[str, Any] | None = None, nonce: str = "",
) -> None:
    """Kanala yazılmaz, kaydedilmez: yalnız verilen hesapların açık sekmelerine gider (ephemeral)."""
    from api.presence import _now

    item = {
        "channel": channel, "id": f"bot:{bot_id}", "name": name[:48], "text": (text or "")[:500],
        "mentions": [], "user_mentions": {}, "agent": True, "bot": True, "bot_id": bot_id,
        "at": _now(), "mid": secrets.token_hex(8), "user": "", "ephemeral": True,
    }
    if embed:
        item["embed"] = embed
    if nonce:
        item["nonce"] = nonce  # yazanın bekleyen satırı yerine geçer
    await hub.notify_users(list(usernames), {"type": "chat", **item})


async def _barber_broadcast(hub, community_id: str, row: dict[str, Any]) -> None:
    """Müşteri + berber tam kaydı alır; kanaldaki diğerleri yalnız kimliksiz 'saat dolu / boş' bilgisini."""
    private = {str(row.get("customer") or "")} | _barber_managers_online(hub, community_id)
    await hub.notify_users(list(private), {"type": "barber_update", "community": community_id, "appointment": barber.public(row, full=True)})
    channel = str(row.get("channel") or "")
    if channel:  # bekleyen talep de saati tutar: kanaldaki diğer müşterilerin takvimi canlı kilitlenir (kimliksiz)
        folded = {name.casefold() for name in private if name}

        def others(peer_id: str) -> bool:
            username, _ = hub._viewer(peer_id)
            if not username or username.casefold() in folded:
                return False
            check = hub._channel_audience(channel)
            return True if check is None else check(peer_id)

        await hub.broadcast({"type": "barber_slot", "community": community_id, "appointment": barber.slot_view(row)}, audience=others)


def _barber_embed(row: dict[str, Any]) -> dict[str, Any]:
    status = {"pending": "⏳ Beklemede", "approved": "✅ Onaylandı", "rejected": "❌ Reddedildi", "completed": "☑️ Tamamlandı", "cancelled": "🚫 İptal edildi"}.get(str(row.get("status")), "⏳ Beklemede")
    return {
        "kind": "barber_request",
        "title": "💈 Randevu Talebi",
        "description": f"{row.get('display')} randevu talep etti.",
        "fields": [
            {"name": "Müşteri", "value": str(row.get("display") or "")},
            {"name": "Tarih / Saat", "value": barber.format_when(str(row.get("date")), str(row.get("time")))},
            {"name": "Telefon", "value": str(row.get("phone") or "")},
            {"name": "Oda No", "value": str(row.get("room") or "")},
            {"name": "Hizmet", "value": str(row.get("service") or "")},
            {"name": "Durum", "value": status},
        ],
        "appt": {"id": row.get("id"), "status": row.get("status")},
    }


@router.get("/barber/{community_id}/state")
def barber_state(community_id: str, request: Request) -> dict:
    _, username, manager = _barber_ctx(community_id, request)
    return {"config": barber.config(), "manager": manager, "me": username, "appointments": barber.list_for(community_id, username, manager)}


@router.post("/barber/{community_id}/request")
async def barber_request(community_id: str, body: BarberRequestBody, request: Request) -> dict:
    from api.presence import get_hub

    account, username, _ = _barber_ctx(community_id, request)
    display = str(account.get("name") or username)
    channel = body.channel or bots.first_text_channel(community_id)
    if channel and not bots.bot_runs_in(community_id, BARBER_ID, channel):
        raise HTTPException(status_code=403, detail="Berber Randevu bu metin kanalında kapalı.")
    row = _barber_call(barber.create, community_id, username, display, body.date, body.time, body.service, body.note, channel, body.phone, body.room)
    hub = get_hub()
    if channel:
        # Talep kartı yalnız müşteriye ve çevrimiçi berbere gider; kanalın akışına yazılmaz.
        audience = {username} | _barber_managers_online(hub, community_id)
        await bot_whisper(
            hub, channel, audience, "Berber Randevu", BARBER_ID,
            f"💈 {display} randevu talep etti: {barber.format_when(row['date'], row['time'])} · {row['service']} (Beklemede)",
            _barber_embed(row),
        )
    await _barber_broadcast(hub, community_id, row)
    return {"appointment": barber.public(row, full=True)}


@router.post("/barber/{community_id}/appointments/{appt_id}/decide")
async def barber_decide(community_id: str, appt_id: str, body: BarberDecideBody, request: Request) -> dict:
    from api.presence import get_hub

    _, username, manager = _barber_ctx(community_id, request)
    hub = get_hub()
    auto_rejected: list[dict[str, Any]] = []
    if body.decision == "withdraw":  # müşteri kendi randevusunu iptal eder (yönetici de kendi adına)
        row = _barber_call(barber.withdraw, community_id, appt_id, username)
    else:
        if not manager:
            raise HTTPException(status_code=403, detail="Yalnız berber / sunucu yetkilisi onaylayabilir.")
        row, auto_rejected = _barber_call(barber.decide, community_id, appt_id, body.decision, username)
    when = barber.format_when(row["date"], row["time"])
    channel = str(row.get("channel") or "")
    status = row["status"]
    if channel and status in ("approved", "rejected", "cancelled"):
        by_customer = body.decision == "withdraw"
        titles = {"approved": "✅ Randevu onaylandı", "rejected": "❌ Randevu reddedildi", "cancelled": "🚫 Randevu iptal edildi"}
        text = {
            "approved": f"✅ {row['display']} randevusu onaylandı: {when} · {row['service']}",
            "rejected": f"❌ {row['display']} randevu talebi reddedildi: {when}",
            "cancelled": f"🚫 {row['display']} randevusu {'müşteri tarafından ' if by_customer else ''}iptal edildi: {when}",
        }[status]
        audience = {str(row["customer"])} | _barber_managers_online(hub, community_id)
        await bot_whisper(
            hub, channel, audience, "Berber Randevu", BARBER_ID, text,
            {"kind": "barber_status", "title": titles[status], "description": f"{row['display']} · {when} · {row['service']}"},
        )
    await _barber_broadcast(hub, community_id, row)
    for other in auto_rejected:
        await _barber_broadcast(hub, community_id, other)
    return {"appointment": barber.public(row, full=True)}


async def maybe_private_command(hub, peer_id: str, message: dict[str, Any]) -> bool:
    """/randevu ve /randevularim kanala yazılmaz; yanıt yalnız yazan kişiye gider. True: mesaj tüketildi."""
    text = str(message.get("text") or "")
    if not text.startswith(("/", "!")):
        return False
    parsed = bots.parse_command(text)
    if not parsed or parsed[0] not in {"randevu", "randevularim", "onaylirandevular"}:
        return False
    channel = str(message.get("channel") or "")
    username, _ = hub._viewer(peer_id)
    if not channel or not username or channel == "room" or not hub.may_use(peer_id, channel):
        return False
    community_id, _ = split_channel_key(channel)
    if BARBER_ID not in bots.installed_ids(community_id):
        return False
    nonce = str(message.get("nonce") or "")[:40]
    if not bots.bot_runs_in(community_id, BARBER_ID, channel):
        await bot_whisper(
            hub, channel, {username}, "Berber Randevu", BARBER_ID,
            "Bu kanalda Berber Randevu kapalı.",
            {"kind": "barber_status", "title": "Bot bu kanalda kapalı",
             "description": "Yönetici bu botu yalnız seçtiği metin kanallarında açmış."},
            nonce,
        )
        return True
    if lacks_permission(hub, peer_id, community_id, "use_bot_commands") or _timed_out(hub, peer_id, community_id):
        await bot_whisper(hub, channel, {username}, "Berber Randevu", BARBER_ID, "Bot komutlarını kullanma yetkiniz yok.",
                          {"kind": "barber_status", "title": "🔒 Yetkisiz", "description": "Rolünüzde bot komutlarını kullanma yetkisi yok."}, nonce)
        return True
    if parsed[0] == "onaylirandevular":
        # Berber komutu: onaylanan randevular yalnız yazan berbere / yöneticiye açılır.
        doc = load(community_id)
        _, role = hub._viewer(peer_id)
        if doc is None or not can(doc, {"username": username, "role": role}, "manage_bots"):
            await bot_whisper(hub, channel, {username}, "Berber Randevu", BARBER_ID, "Bu komut yalnız berber / sunucu yetkilisi içindir.",
                              {"kind": "barber_status", "title": "🔒 Yetkisiz", "description": "Onaylanan randevuları yalnız berber / sunucu yetkilisi görebilir."}, nonce)
            return True
        approved = [r for r in barber.list_for(community_id, username, True) if r.get("status") == "approved"]
        await bot_whisper(
            hub, channel, {username}, "Berber Randevu", BARBER_ID,
            f"📅 Onaylanan randevular: {len(approved)}",
            {"kind": "barber", "title": f"📅 Onaylanan Randevular ({len(approved)})", "auto_open": True, "start_tab": "approved",
             "description": "Tarih ve saate göre sıralı. Bu liste yalnız sana görünür."},
            nonce,
        )
        return True
    if parsed[0] == "randevularim":
        names = {"pending": "Beklemede", "approved": "Onaylandı", "rejected": "Reddedildi", "completed": "Tamamlandı", "cancelled": "İptal edildi"}
        mine = [r for r in barber.list_for(community_id, username, False) if str(r.get("customer") or "").casefold() == username.casefold()]
        lines = [f"• {barber.format_when(str(r['date']), str(r['time']))} · {r['service']} — {names.get(str(r['status']), '')}" for r in mine] or ["Henüz randevu talebiniz yok."]
        await bot_whisper(hub, channel, {username}, "Berber Randevu", BARBER_ID, "\n".join(lines),
                          {"kind": "barber_status", "title": "📅 Randevularım", "description": "\n".join(lines)}, nonce)
        return True
    await bot_whisper(
        hub, channel, {username}, "Berber Randevu", BARBER_ID,
        "💈 Randevu paneli yalnız sana görünür.",
        {"kind": "barber", "title": "💈 Berber Randevu", "auto_open": True,
         "description": "Tarih, saat ve hizmeti seçin; talebiniz berbere iletilir. Bu panel yalnız sana görünür."},
        nonce,
    )
    return True


@router.get("/{bot_id}")
def bot_detail(bot_id: str) -> dict:
    bot = bots.get_bot(bot_id)
    if not bot:
        raise HTTPException(status_code=404, detail="Bot bulunamadı.")
    safe = {k: v for k, v in bot.items() if k != "token"}
    safe.setdefault("permissions", list(bots.STANDARD_PERMS))
    safe.setdefault("data_access", list(bots.DATA_ACCESS))
    return {"bot": safe, "similar": bots.similar_bots(bot_id, 3)}


async def bot_say(
    hub,
    channel: str,
    name: str,
    bot_id: str,
    text: str,
    embed: dict[str, Any] | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    from api.db import save_message
    from api.presence import MAX_MESSAGES, _now, store_later

    hub.ensure_text_channel(channel)
    item = {
        "channel": channel,
        "id": f"bot:{bot_id}",
        "name": name[:48],
        "text": (text or "")[:500],
        "mentions": [],
        "user_mentions": {},
        "agent": True,
        "bot": True,
        "bot_id": bot_id,
        "at": _now(),
        "mid": secrets.token_hex(8),
        "user": "",
    }
    if embed:
        item["embed"] = embed
    if extra:
        item.update(extra)
    rows = hub.channels[channel]
    rows.append(item)
    del rows[:-MAX_MESSAGES]
    store_later(save_message, dict(item))
    event = {"type": "chat", **item}
    audience = hub._channel_audience(channel)
    await hub.broadcast(event, audience=audience)
    return item


async def maybe_handle_chat(hub, peer_id: str, chat: dict[str, Any]) -> None:
    """Kullanıcı mesajından sonra XP / komut / AI / özel yanıt işler."""
    try:
        await _handle_chat(hub, peer_id, chat)
    except Exception:
        logger.exception("Bot komut motoru hatası")


async def _handle_chat(hub, peer_id: str, chat: dict[str, Any]) -> None:
    if chat.get("agent") or chat.get("bot"):
        return
    channel = str(chat.get("channel") or "")
    text = str(chat.get("text") or "")
    if not channel:
        return
    community_id, _ = split_channel_key(channel)
    username, role = hub._viewer(peer_id)
    display = str(chat.get("name") or username or "Üye")

    installed = bots.active_ids(community_id, channel)
    if not installed:
        return
    if text.startswith(("/", "!")) and (lacks_permission(hub, peer_id, community_id, "use_bot_commands") or _timed_out(hub, peer_id, community_id)):
        return  # rolünde bot komutu yetkisi yok ya da susturulmuş: komut işlenmez

    # Susturulmuş kullanıcı komut/mesaj gönderemez (zaten mesaj kaydedildi; uyarı gönder)
    if bots.is_muted(community_id, username) and "bcd-mod" in installed:
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod",
            f"🔇 {display} şu an susturulmuş; yeni mesajları sınırlı.",
            {"kind": "mod", "title": "Susturma aktif", "description": f"{display} metin kanalında susturulmuş."},
        )
        return

    # XP (seviye botu) — mesaj + sesli odadaysa ek XP
    if "bcd-level" in installed and text and not text.startswith(("/", "!")):
        bots.award_xp(community_id, username)
        peer = hub.peers.get(peer_id) or {}
        if peer.get("voice"):
            bots.award_voice_xp(community_id, username)

    # Özel bot otomatik yanıtları
    for bot_id in installed:
        bot = bots.get_bot(bot_id)
        if not bot or bot.get("kind") != "community":
            continue
        low = text.casefold()
        for rule in bot.get("auto_replies") or []:
            trigger = str(rule.get("trigger") or "").casefold()
            if trigger and trigger in low:
                await bot_say(
                    hub, channel, str(bot.get("name") or "Bot"), bot_id,
                    str(rule.get("response") or ""),
                    {"kind": "custom", "title": bot.get("name") or "Bot", "description": str(rule.get("response") or "")},
                )
                return

    # AI mention
    if "bcd-ai" in installed:
        mentioned = bots.mention_ai(text)
        if mentioned is not None:
            reply = bots.ai_reply(mentioned, display)
            await bot_say(
                hub, channel, "BCD AI Asistan", "bcd-ai", reply,
                {"kind": "ai", "title": "🤖 BCD AI Asistan", "description": reply},
            )
            return

    parsed = bots.parse_command(text)
    if not parsed:
        # Özel komutlar (/foo) — önekli
        if text.startswith(("/", "!")):
            await _try_custom_commands(hub, channel, installed, text)
        return

    cmd, arg = parsed
    if "bcd-level" in installed and not text.startswith(("/", "!")):
        pass
    # Komut mesajlarında da XP ver (soğuma ile)
    if "bcd-level" in installed:
        bots.award_xp(community_id, username)

    if cmd in {"yardım", "help"}:
        await _cmd_help(hub, channel, installed)
        return
    if cmd == "temizle" and "bcd-mod" in installed:
        await _cmd_clear(hub, peer_id, channel, community_id, username, role, arg)
        return
    if cmd == "uyar" and "bcd-mod" in installed:
        await _cmd_warn(hub, channel, community_id, username, role, display, arg)
        return
    if cmd == "sustur" and "bcd-mod" in installed:
        await _cmd_mute(hub, channel, community_id, username, role, arg)
        return
    if cmd == "seviye" and "bcd-level" in installed:
        await _cmd_rank(hub, channel, community_id, username, display)
        return
    if cmd == "sıralama" and "bcd-level" in installed:
        await _cmd_leaderboard(hub, channel, community_id)
        return
    if cmd == "çekiliş" and "bcd-giveaway" in installed:
        await _cmd_giveaway(hub, peer_id, channel, username, display, arg)
        return
    if cmd in {"sor", "ozet"} and "bcd-ai" in installed:
        prompt = arg if cmd == "sor" else (arg or "Son sohbeti kısaca özetle")
        reply = bots.ai_reply(prompt, display)
        await bot_say(
            hub, channel, "BCD AI Asistan", "bcd-ai", reply,
            {"kind": "ai", "title": "🤖 BCD AI Asistan", "description": reply},
        )
        return
    if cmd in {"ticket", "ticket-kur", "kapat"} and "bcd-support" in installed:
        await _cmd_support(hub, channel, community_id, username, role, cmd, arg, display)
        return
    if cmd in {"roller", "rol-paneli"} and ("bcd-role" in installed or "bcd-bot" in installed):
        roller_arg = arg if cmd == "roller" else ("tepki " + arg).strip()
        await _cmd_roller(hub, channel, community_id, username, role, roller_arg)
        return
    if cmd == "hosgeldin" and ("bcd-bot" in installed or "bcd-mod" in installed):
        await _cmd_welcome(hub, channel, display)
        return
    if cmd in {"kadro", "yoklama"} and "bcd-roster" in installed:
        await _cmd_roster(hub, channel, community_id, cmd)
        return
    if cmd in {"gunluk", "bakiye"} and "bcd-economy" in installed:
        await _cmd_economy(hub, channel, community_id, username, display, cmd)
        return
    if cmd == "guard" and "bcd-guard" in installed:
        await bot_say(
            hub, channel, "Daria Guard", "bcd-guard",
            "Koruma aktif: davet spam ve şüpheli link süzgeci açık.",
            {"kind": "guard", "title": "🔒 Daria Guard", "description": "Anti-raid ve link filtresi çalışıyor. Yeni üye patlamasında otomatik yavaş mod önerilir."},
        )
        return
    if cmd == "istatistik" and "bcd-statup" in installed:
        await _cmd_stats(hub, channel, community_id)
        return
    if cmd in {"yayin-ekle", "yayinlar"} and "bcd-stream" in installed:
        await bot_say(
            hub, channel, "StreamNotify", "bcd-stream",
            "Yayın takibi kaydedildi." if cmd == "yayin-ekle" else "Takip listesi boş — /yayin-ekle twitch kanaladiniz",
            {"kind": "stream", "title": "📡 StreamNotify", "description": arg or "Henüz bağlı yayıncı yok."},
        )
        return
    if cmd == "play" and "bcd-music" in installed:
        await bot_say(
            hub, channel, "BCD Music", "bcd-music",
            "Müzik için sesli kanala katılıp Müzik Botu panelini veya `!play` komutunu kullanın.",
            {"kind": "music", "title": "🎵 MUSICUP", "description": "Sesli kanaldayken müzik komutları aktif olur."},
        )
        return

    await _try_custom_commands(hub, channel, installed, text)


async def _try_custom_commands(hub, channel: str, installed: set[str], text: str) -> None:
    low = text.strip().casefold()
    for bot_id in installed:
        bot = bots.get_bot(bot_id)
        if not bot:
            continue
        for cmd in bot.get("custom_commands") or []:
            name = str(cmd.get("name") or "").casefold()
            if not name:
                continue
            if low == name or low.startswith(name + " "):
                await bot_say(
                    hub, channel, str(bot.get("name") or "Bot"), bot_id,
                    str(cmd.get("response") or ""),
                    {"kind": "custom", "title": bot.get("name") or "Bot", "description": str(cmd.get("response") or "")},
                )
                return


def _role_by_name(doc: dict, token: str) -> dict | None:
    wanted = str(token or "").strip().casefold()
    if not wanted:
        return None
    for role in doc.get("roles") or []:
        if str(role.get("id") or "").casefold() == wanted or str(role.get("name") or "").casefold() == wanted:
            return role
    return None


async def _cmd_roller(hub, channel: str, community_id: str, username: str, role: str, arg: str) -> None:
    from tools.communities import set_role_rules

    doc = load(community_id)
    if not doc:
        return
    account = {"username": username, "role": role}
    rules = dict(doc.get("role_rules") or {"join_role": "", "reactions": []})
    roles_by_id = {str(item.get("id")): item for item in doc.get("roles") or []}
    parts = str(arg or "").split()
    action = (parts[0].casefold() if parts else "")

    def _list_text() -> str:
        join_id = rules.get("join_role") or ""
        join_name = (roles_by_id.get(join_id) or {}).get("name") if join_id else "— (varsayılan Üye)"
        lines = [f"Katılım rolü: {join_name}"]
        reacts = rules.get("reactions") or []
        if not reacts:
            lines.append("Tepki kuralları: yok")
        else:
            lines.append("Tepki kuralları:")
            for row in reacts:
                rname = (roles_by_id.get(row.get("role_id")) or {}).get("name") or row.get("role_id")
                mid = row.get("mid") or "her mesaj"
                lines.append(f"· {row.get('emoji')} → {rname} ({mid})")
        lines.append("Komutlar: /roller katilim <rol> · /roller tepki <emoji> <rol> · /roller sil katilim|tepki <emoji>")
        return "\n".join(lines)

    if not action:
        await bot_say(
            hub, channel, "BCD Rol", "bcd-role", _list_text(),
            {"kind": "role", "title": "🎭 Otomatik Roller", "description": _list_text()},
        )
        return

    if not can(doc, account, "manage_roles"):
        await bot_say(
            hub, channel, "BCD Rol", "bcd-role", "Rol kuralları için manage_roles yetkisi gerekli.",
            {"kind": "role", "title": "Yetki yok", "description": "manage_roles izni gerekli."},
        )
        return

    if action in {"katilim", "katılım", "join"}:
        token = " ".join(parts[1:]).strip()
        if not token or token in {"sil", "kaldır", "kaldir", "-"}:
            rules = set_role_rules(account, community_id, join_role="")
            text = "Katılım rolü kaldırıldı; yeni üyeler Üye olarak kalır."
        else:
            found = _role_by_name(doc, token)
            if not found:
                await bot_say(
                    hub, channel, "BCD Rol", "bcd-role", f"Rol bulunamadı: {token}",
                    {"kind": "role", "title": "Rol yok", "description": token},
                )
                return
            rules = set_role_rules(account, community_id, join_role=found["id"])
            text = f"Yeni üyeler otomatik olarak **{found['name']}** rolünü alacak."
        await bot_say(
            hub, channel, "BCD Rol", "bcd-role", text,
            {"kind": "role", "title": "Katılım rolü", "description": text.replace("**", "")},
        )
        return

    if action in {"tepki", "react", "reaction"}:
        if len(parts) < 3:
            await bot_say(
                hub, channel, "BCD Rol", "bcd-role", "Kullanım: /roller tepki <emoji> <rol>",
                {"kind": "role", "title": "Kullanım", "description": "/roller tepki ✅ Moderatör"},
            )
            return
        emoji = parts[1]
        found = _role_by_name(doc, " ".join(parts[2:]))
        if not found:
            await bot_say(
                hub, channel, "BCD Rol", "bcd-role", "Rol bulunamadı.",
                {"kind": "role", "title": "Rol yok", "description": " ".join(parts[2:])},
            )
            return
        # Panel mesajı oluştur; tepki kuralı bu mid'e bağlanır.
        panel = await bot_say(
            hub, channel, "BCD Rol", "bcd-role",
            f"{emoji} tepkisine basarak **{found['name']}** rolünü alabilirsiniz.",
            {
                "kind": "role",
                "title": "🎭 Tepki rolü",
                "description": f"{emoji} → {found['name']}",
                "fields": [{"name": "Emoji", "value": emoji}, {"name": "Rol", "value": found["name"]}],
            },
        )
        mid = str((panel or {}).get("mid") or "")
        reacts = [row for row in (rules.get("reactions") or []) if not (row.get("emoji") == emoji and row.get("mid") == mid)]
        reacts.append({"mid": mid, "emoji": emoji, "role_id": found["id"], "channel": channel})
        set_role_rules(account, community_id, reactions=reacts)
        return

    if action in {"sil", "kaldır", "kaldir", "remove"}:
        target = (parts[1].casefold() if len(parts) > 1 else "")
        if target in {"katilim", "katılım", "join"}:
            set_role_rules(account, community_id, join_role="")
            text = "Katılım rolü silindi."
        elif target in {"tepki", "react"} and len(parts) > 2:
            emoji = parts[2]
            reacts = [row for row in (rules.get("reactions") or []) if row.get("emoji") != emoji]
            set_role_rules(account, community_id, reactions=reacts)
            text = f"{emoji} tepki kuralı silindi."
        else:
            text = "Kullanım: /roller sil katilim | /roller sil tepki <emoji>"
        await bot_say(
            hub, channel, "BCD Rol", "bcd-role", text,
            {"kind": "role", "title": "Kural güncellendi", "description": text},
        )
        return

    await bot_say(
        hub, channel, "BCD Rol", "bcd-role", _list_text(),
        {"kind": "role", "title": "🎭 Otomatik Roller", "description": _list_text()},
    )


async def _cmd_help(hub, channel: str, installed: set[str]) -> None:
    lines = []
    for bot_id in sorted(installed):
        bot = bots.get_bot(bot_id)
        if not bot:
            continue
        cmds = ", ".join(c.get("name") or "" for c in (bot.get("commands") or [])[:6])
        lines.append(f"{bot.get('icon') or '🤖'} **{bot.get('name')}**: {cmds}")
    desc = "\n".join(lines) if lines else "Bu sunucuda kurulu bot yok."
    await bot_say(
        hub, channel, "Bot Sistemi", "bot-system",
        "Kurulu bot komutları",
        {"kind": "help", "title": "📚 Bot Yardım", "description": desc.replace("**", "")},
    )


async def _cmd_clear(hub, peer_id, channel, community_id, username, role, arg) -> None:
    doc = load(community_id)
    account = {"username": username, "role": role}
    if not doc or not can(doc, account, "delete_messages"):
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod", "Bu komut için mesaj silme yetkisi gerekli.",
            {"kind": "mod", "title": "Yetki yok", "description": "delete_messages izni gerekli."},
        )
        return
    try:
        count = int(str(arg).split()[0]) if str(arg).strip() else 0
    except (TypeError, ValueError):
        count = 0
    if count < 1 or count > 100:
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod", "Kullanım: /temizle <1-100>",
            {"kind": "mod", "title": "Geçersiz sayı", "description": "1 ile 100 arasında bir sayı girin."},
        )
        return
    rows = hub.channels.get(channel) or []
    # Son kullanıcı mesajı (komutun kendisi) dahil son N mesajı sil
    targets = list(rows[-count:])
    from api.db import delete_message
    from api.presence import store_later

    deleted = 0
    for item in targets:
        mid = str(item.get("mid") or "")
        if not mid:
            continue
        if item in rows:
            rows.remove(item)
        store_later(delete_message, channel, mid)
        audience = hub._channel_audience(channel)
        await hub.broadcast({"type": "message_deleted", "channel": channel, "mid": mid}, audience=audience)
        deleted += 1
    await bot_say(
        hub, channel, "BCD Mod", "bcd-mod", f"🧹 {deleted} mesaj silindi.",
        {"kind": "mod", "title": "Kanal temizlendi", "description": f"Son {deleted} mesaj kaldırıldı.", "fields": [{"name": "Yetkili", "value": username or "—"}]},
    )


async def _cmd_warn(hub, channel, community_id, username, role, display, arg) -> None:
    doc = load(community_id)
    if not doc or not can(doc, {"username": username, "role": role}, "manage_roles"):
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod", "Uyarı için yönetici yetkisi gerekli.",
            {"kind": "mod", "title": "Yetki yok", "description": "manage_roles izni gerekli."},
        )
        return
    target, _, reason = str(arg).partition(" ")
    target = target.lstrip("@").strip()
    reason = reason.strip() or "Sebep belirtilmedi"
    if not target:
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod", "Kullanım: /uyar @kullanıcı <sebep>",
            {"kind": "mod", "title": "Eksik argüman", "description": "Bir kullanıcı adı gerekli."},
        )
        return
    total = bots.warn_user(community_id, target, username, reason)
    await bot_say(
        hub, channel, "BCD Mod", "bcd-mod", f"⚠️ {target} uyarıldı.",
        {
            "kind": "mod",
            "title": "Üye uyarıldı",
            "description": reason,
            "fields": [
                {"name": "Üye", "value": target},
                {"name": "Toplam uyarı", "value": str(total)},
                {"name": "Yetkili", "value": display},
            ],
        },
    )


async def _cmd_mute(hub, channel, community_id, username, role, arg) -> None:
    doc = load(community_id)
    if not doc or not can(doc, {"username": username, "role": role}, "manage_roles"):
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod", "Susturma için yönetici yetkisi gerekli.",
            {"kind": "mod", "title": "Yetki yok", "description": "manage_roles izni gerekli."},
        )
        return
    target = str(arg).split()[0].lstrip("@").strip() if arg else ""
    if not target:
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod", "Kullanım: /sustur @kullanıcı",
            {"kind": "mod", "title": "Eksik argüman", "description": "Bir kullanıcı adı gerekli."},
        )
        return
    until = bots.mute_user(community_id, target, 600)
    mins = int((until - bots._now()) / 60)
    await bot_say(
        hub, channel, "BCD Mod", "bcd-mod", f"🔇 {target} {mins} dk susturuldu.",
        {
            "kind": "mod",
            "title": "Üye susturuldu",
            "description": f"{target} metin kanallarında geçici olarak susturuldu.",
            "fields": [{"name": "Süre", "value": f"{mins} dakika"}, {"name": "Yetkili", "value": username or "—"}],
        },
    )


async def _cmd_rank(hub, channel, community_id, username, display) -> None:
    progress = bots.get_xp(community_id, username)
    bar = bots.progress_bar(progress["pct"])
    await bot_say(
        hub, channel, "BCD Seviye", "bcd-level",
        f"Seviye {progress['level']} — {progress['xp']} XP",
        {
            "kind": "rank",
            "title": f"📈 {display} · Seviye {progress['level']}",
            "description": f"{bar} {progress['into']}/{progress['need']} XP\nToplam: {progress['xp']} XP",
            "fields": [
                {"name": "Seviye", "value": str(progress["level"])},
                {"name": "İlerleme", "value": f"%{progress['pct']}"},
            ],
        },
    )


async def _cmd_leaderboard(hub, channel, community_id) -> None:
    rows = bots.leaderboard(community_id, 10)
    if not rows:
        desc = "Henüz XP kaydı yok. Mesaj yazarak XP kazanın!"
    else:
        desc = "\n".join(f"#{r['rank']} {r['username']} — Sv.{r['level']} · {r['xp']} XP" for r in rows)
    await bot_say(
        hub, channel, "BCD Seviye", "bcd-level", "Sunucu sıralaması",
        {"kind": "leaderboard", "title": "🏆 XP Sıralaması", "description": desc},
    )


async def _cmd_giveaway(hub, peer_id, channel, username, display, arg) -> None:
    parts = str(arg or "").split(None, 1)
    if len(parts) < 2:
        await bot_say(
            hub, channel, "BCD Çekiliş", "bcd-giveaway",
            "Kullanım: /çekiliş <süre> <ödül>  (örn. /çekiliş 1m Discord Nitro)",
            {"kind": "giveaway", "title": "Eksik argüman", "description": "Süre ve ödül gerekli. Örnek: 30s, 5m, 1h"},
        )
        return
    seconds = bots.parse_duration(parts[0])
    prize = parts[1].strip()
    if not seconds:
        await bot_say(
            hub, channel, "BCD Çekiliş", "bcd-giveaway", "Geçersiz süre.",
            {"kind": "giveaway", "title": "Geçersiz süre", "description": "Örnek: 30s, 5m, 1h (5 sn – 7 gün)."},
        )
        return
    # Önce mesajı oluştur, mid ile çekiliş kaydet
    item = await bot_say(
        hub, channel, "BCD Çekiliş", "bcd-giveaway",
        f"🎉 Çekiliş: {prize}",
        {
            "kind": "giveaway",
            "title": f"🎉 {prize}",
            "description": f"{display} bir çekiliş başlattı!\nSüre: {parts[0]}\nKatılmak için 🎉 butonuna tıklayın.",
            "fields": [{"name": "Katılımcı", "value": "0"}, {"name": "Ödül", "value": prize}],
            "actions": [{"id": "giveaway_join", "label": "🎉 Katıl"}],
        },
    )
    mid = item["mid"]
    bots.start_giveaway(mid, channel, prize, seconds, username)
    spawn(_end_giveaway_later(hub, mid, seconds))


async def _end_giveaway_later(hub, mid: str, delay: float) -> None:
    await asyncio.sleep(delay)
    result = bots.finish_giveaway(mid)
    if not result:
        return
    channel = result["channel"]
    if result["winner"]:
        text = f"🎊 Tebrikler {result['winner']}! Ödül: {result['prize']}"
        desc = f"Kazanan: **{result['winner']}**\nÖdül: {result['prize']}\nKatılımcı: {result['count']}"
    else:
        text = "Çekiliş bitti; kimse katılmadı."
        desc = f"Ödül: {result['prize']}\nKatılımcı olmadığı için kazanan seçilmedi."
    await bot_say(
        hub, channel, "BCD Çekiliş", "bcd-giveaway", text.replace("**", ""),
        {"kind": "giveaway_end", "title": "🎊 Çekiliş sonuçlandı", "description": desc.replace("**", "")},
    )


async def _cmd_support(hub, channel, community_id, username, role, cmd, arg, display) -> None:
    if cmd == "ticket-kur":
        await bot_say(
            hub, channel, "BCD Destek", "bcd-support",
            "Destek paneli hazır. Aşağıdaki butona basarak talep açın.",
            {
                "kind": "ticket_panel",
                "title": "🎫 Destek Talebi",
                "description": "Bir sorunuz veya şikayetiniz mi var? Butona basarak yalnızca sizin ve yetkililerin görebileceği bir destek kanalı açılır.",
                "actions": [{"id": "ticket_open", "label": "Destek Talebi Aç"}],
            },
        )
        return
    if cmd == "ticket":
        await _open_ticket_channel(hub, channel, community_id, username, display, arg or "Genel destek")
        return
    await bot_say(
        hub, channel, "BCD Destek", "bcd-support", "Ticket kapatıldı.",
        {"kind": "ticket", "title": "Ticket kapatıldı", "description": f"{display} destek talebini kapattı. Transcript alındı (özet kanal geçmişinde)."},
    )


async def _open_ticket_channel(hub, source_channel, community_id, username, display, subject) -> None:
    from tools.communities import add_channel, load as load_community

    doc = load_community(community_id)
    ticket_name = "destek-" + re.sub(r"[^a-z0-9]+", "-", (username or "uye").casefold())[:18].strip("-") or "destek"
    channel_key = source_channel
    try:
        if doc and doc.get("owner"):
            row = add_channel({"username": doc["owner"], "role": "founder"}, community_id, ticket_name, "text")
            channel_key = row.get("key") or channel_key
            hub.ensure_text_channel(channel_key)
    except Exception:
        channel_key = source_channel
    await bot_say(
        hub, channel_key, "BCD Destek", "bcd-support",
        f"🎫 Destek bileti: {subject}",
        {
            "kind": "ticket",
            "title": "🎫 Yeni ticket",
            "description": f"{display} bir destek talebi oluşturdu.\nKonu: {subject}\nKanal: #{ticket_name}",
            "fields": [
                {"name": "Durum", "value": "Açık"},
                {"name": "Oluşturan", "value": display},
            ],
            "actions": [{"id": "ticket_close", "label": "Kapat"}],
        },
    )
    if channel_key != source_channel:
        await bot_say(
            hub, source_channel, "BCD Destek", "bcd-support",
            f"{display} için #{ticket_name} açıldı.",
            {"kind": "ticket", "title": "Ticket açıldı", "description": f"Konu: {subject}"},
        )


async def _cmd_welcome(hub, channel, display) -> None:
    await bot_say(
        hub, channel, "BCD Bot", "bcd-bot",
        f"Hoş geldin {display}! Kuralları oku, rollerini seç ve sohbete katıl.",
        {
            "kind": "welcome",
            "title": f"👋 Hoş geldin, {display}!",
            "description": "Topluluğumuza katıldığın için teşekkürler. Kanalları keşfet, sesli odalara uğra ve bot komutları için `/yardım` yaz.",
        },
    )


async def _cmd_roster(hub, channel, community_id, cmd) -> None:
    online = list(hub.online_usernames()) if hasattr(hub, "online_usernames") else []
    if cmd == "yoklama":
        voice = []
        for peer in getattr(hub, "peers", {}).values():
            if peer.get("voice") and peer.get("name"):
                voice.append(str(peer.get("name")))
        desc = "\n".join(f"• {name}" for name in voice[:20]) if voice else "Sesli odada kimse yok."
        title = "🔊 Ses odası yoklaması"
    else:
        desc = "\n".join(f"• {name}" for name in online[:20]) if online else "Çevrimiçi üye görünmüyor."
        title = "📋 Saatlik kadro"
    await bot_say(
        hub, channel, "BCD Roster", "bcd-roster", title,
        {"kind": "roster", "title": title, "description": desc},
    )


async def _cmd_economy(hub, channel, community_id, username, display, cmd) -> None:
    bal = bots.economy_balance(community_id, username)
    if cmd == "gunluk":
        ok, bal, gained = bots.economy_daily(community_id, username)
        if not ok:
            await bot_say(
                hub, channel, "Marklet Economy", "bcd-economy",
                "Günlük ödülü zaten aldınız. Yarın tekrar deneyin.",
                {"kind": "economy", "title": "🪙 Günlük ödül", "description": f"Bakiye: {bal} 💰"},
            )
            return
        await bot_say(
            hub, channel, "Marklet Economy", "bcd-economy",
            f"+{gained} 💰 kazandınız!",
            {"kind": "economy", "title": "🪙 Günlük ödül", "description": f"{display} +{gained} aldı.\nBakiye: {bal} 💰"},
        )
        return
    await bot_say(
        hub, channel, "Marklet Economy", "bcd-economy",
        f"Bakiye: {bal} 💰",
        {"kind": "economy", "title": "🪙 Bakiye", "description": f"{display}: {bal} 💰"},
    )


async def _cmd_stats(hub, channel, community_id) -> None:
    rows = bots.leaderboard(community_id, 5)
    top = "\n".join(f"#{r['rank']} {r['username']} · {r['xp']} XP" for r in rows) if rows else "Henüz veri yok."
    online = len(hub.online_usernames()) if hasattr(hub, "online_usernames") else 0
    await bot_say(
        hub, channel, "StatUp Analytics", "bcd-statup", "Haftalık özet",
        {
            "kind": "stats",
            "title": "📊 StatUp Analytics",
            "description": f"Çevrimiçi: {online}\n\nXP liderleri:\n{top}",
        },
    )


async def maybe_welcome_member(hub, community_id: str, display: str) -> None:
    """Yeni üye katılınca BCD Bot / Mod kuruluysa hoş geldin kartı."""
    installed = bots.installed_ids(community_id)
    if "bcd-bot" not in installed and "bcd-mod" not in installed:
        return
    channel = bots.first_text_channel(community_id)
    if not channel:
        return
    await _cmd_welcome(hub, channel, display)


async def handle_bot_action(hub, peer_id: str, payload: dict[str, Any]) -> None:
    """Embed butonları (çekiliş katıl, ticket aç/kapat)."""
    action = str(payload.get("action") or "")
    if action.startswith("event_"):
        from api.events_bot import handle_action

        if await handle_action(hub, peer_id, payload):
            return
    mid = str(payload.get("mid") or "")
    channel = str(payload.get("channel") or "")
    username, role = hub._viewer(peer_id)
    display = str((hub.peers.get(peer_id) or {}).get("name") or username or "Üye")
    if not username:
        return
    if action == "giveaway_join":
        if not mid:
            return
        ok, msg, count = bots.join_giveaway(mid, username)
        await hub.send_to(peer_id, {"type": "bot_notice", "text": msg, "ok": ok})
        if ok:
            await bot_say(
                hub, channel or (bots.giveaway_of(mid) or {}).get("channel") or "",
                "BCD Çekiliş", "bcd-giveaway",
                f"🎉 {username} çekilişe katıldı! ({count} kişi)",
                {
                    "kind": "giveaway",
                    "title": "Yeni katılımcı",
                    "description": f"{username} katıldı. Toplam: {count}",
                },
            )
        return
    if action == "ticket_open":
        community_id, _ = split_channel_key(channel)
        await _open_ticket_channel(hub, channel, community_id, username, display, "Panel talebi")
        await hub.send_to(peer_id, {"type": "bot_notice", "text": "Destek talebiniz açıldı.", "ok": True})
        return
    if action == "ticket_close":
        await bot_say(
            hub, channel, "BCD Destek", "bcd-support", "Ticket kapatıldı.",
            {"kind": "ticket", "title": "Ticket kapatıldı", "description": f"{display} talebi kapattı."},
        )
