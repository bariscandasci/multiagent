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
from tools import bot_system as bots
from tools.communities import CommunityError, DEFAULT_ID, can, load, split_channel_key

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/bots", tags=["bot-sistemi"])

_tasks: set[asyncio.Task] = set()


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


class CustomBody(BaseModel):
    name: str = Field(min_length=2, max_length=32)
    description: str = Field(default="", max_length=400)
    avatar: str = Field(default="🤖", max_length=8)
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


@router.delete("/install/{community_id}/{bot_id}")
async def uninstall(community_id: str, bot_id: str, request: Request) -> dict:
    result = _call(bots.uninstall, effective_account(request.scope), community_id, bot_id)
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
    )


@router.get("/custom/mine")
def my_bots(request: Request) -> dict:
    return {"bots": _call(bots.my_custom_bots, effective_account(request.scope))}


@router.post("/custom/{bot_id}/publish")
def publish(bot_id: str, body: PublishBody, request: Request) -> dict:
    return _call(bots.publish_custom, effective_account(request.scope), bot_id, body.published)


@router.get("/{bot_id}")
def bot_detail(bot_id: str) -> dict:
    bot = bots.get_bot(bot_id)
    if not bot:
        raise HTTPException(status_code=404, detail="Bot bulunamadı.")
    safe = {k: v for k, v in bot.items() if k != "token"}
    return {"bot": safe}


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

    installed = bots.installed_ids(community_id)
    if not installed:
        return

    # Susturulmuş kullanıcı komut/mesaj gönderemez (zaten mesaj kaydedildi; uyarı gönder)
    if bots.is_muted(community_id, username) and "bcd-mod" in installed:
        await bot_say(
            hub, channel, "BCD Mod", "bcd-mod",
            f"🔇 {display} şu an susturulmuş; yeni mesajları sınırlı.",
            {"kind": "mod", "title": "Susturma aktif", "description": f"{display} metin kanalında susturulmuş."},
        )
        return

    # XP (seviye botu)
    if "bcd-level" in installed and text and not text.startswith(("/", "!")):
        bots.award_xp(community_id, username)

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
    if cmd == "sor" and "bcd-ai" in installed:
        reply = bots.ai_reply(arg, display)
        await bot_say(
            hub, channel, "BCD AI Asistan", "bcd-ai", reply,
            {"kind": "ai", "title": "🤖 BCD AI Asistan", "description": reply},
        )
        return
    if cmd in {"ticket", "kapat"} and "bcd-support" in installed:
        await _cmd_support(hub, channel, cmd, arg, display)
        return
    if cmd == "roller" and "bcd-role" in installed:
        await _cmd_roller(hub, channel, community_id, username, role, arg)
        return
    if cmd == "play" and "bcd-music" in installed:
        await bot_say(
            hub, channel, "BCD Müzik/Radyo", "bcd-music",
            "Müzik için sesli kanala katılıp `/play` yerine Müzik Botu panelini veya `!play` komutunu kullanın.",
            {"kind": "music", "title": "🎵 BCD Müzik/Radyo", "description": "Sesli kanaldayken müzik komutları aktif olur."},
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


async def _cmd_support(hub, channel, cmd, arg, display) -> None:
    if cmd == "ticket":
        subject = arg or "Genel destek"
        await bot_say(
            hub, channel, "BCD Destek", "bcd-support",
            f"🎫 Destek bileti açıldı: {subject}",
            {
                "kind": "ticket",
                "title": "🎫 Yeni ticket",
                "description": f"{display} bir destek talebi oluşturdu.\nKonu: {subject}",
                "fields": [{"name": "Durum", "value": "Açık"}, {"name": "Oluşturan", "value": display}],
            },
        )
    else:
        await bot_say(
            hub, channel, "BCD Destek", "bcd-support", "Ticket kapatıldı.",
            {"kind": "ticket", "title": "Ticket kapatıldı", "description": f"{display} destek talebini kapattı."},
        )


async def handle_bot_action(hub, peer_id: str, payload: dict[str, Any]) -> None:
    """Embed butonları (çekiliş katıl vb.)."""
    action = str(payload.get("action") or "")
    mid = str(payload.get("mid") or "")
    channel = str(payload.get("channel") or "")
    username, _ = hub._viewer(peer_id)
    if not username or not mid:
        return
    if action == "giveaway_join":
        ok, msg, count = bots.join_giveaway(mid, username)
        await hub.send_to(peer_id, {"type": "bot_notice", "text": msg, "ok": ok})
        if ok:
            # Katılımcı sayısını duyur (hafif)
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
