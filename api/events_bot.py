"""Etkinlik Botu çalışma zamanı: duyuru kartı, katılım düğmeleri, sesli odaya çekme ve zamanlayıcı."""

from __future__ import annotations

import logging
from typing import Any

from tools import communities as cm
from tools import events_bot as eb
from tools.barber import _now
from tools.communities import DEFAULT_ID, load, split_channel_key

logger = logging.getLogger(__name__)
NAME = "Etkinlik Botu"


def _person(username: str) -> dict[str, str]:
    try:
        from api.auth import find_user

        record = find_user(username) or {}
    except Exception:  # noqa: BLE001
        record = {}
    return {"username": username, "name": str(record.get("name") or username), "avatar": str(record.get("avatar") or "")}


def card_embed(event: dict) -> dict[str, Any]:
    main, reserve = event["roster"]["main"], event["roster"]["reserve"]
    people = lambda rows: [_person(u) for u in rows]  # noqa: E731
    names = lambda rows: ", ".join(p["name"] for p in people(rows)) or "—"  # noqa: E731
    return {
        "kind": "event_roster",
        "title": f"🎮 {event['name']}",
        "description": event["description"] or "Katılmak için aşağıdaki düğmeleri kullanın.",
        "fields": [
            {"name": f"Ana Kadro ({len(main)}/{event['main_cap']})", "value": names(main)},
            {"name": f"Yedekler ({len(reserve)}/{event['reserve_cap']})", "value": names(reserve)},
        ],
        "roster": {"main": people(main), "reserve": people(reserve), "main_cap": event["main_cap"], "reserve_cap": event["reserve_cap"]},
        "actions": [
            {"id": "event_main:" + event["id"], "label": "Ana Kadroya Katıl"},
            {"id": "event_reserve:" + event["id"], "label": "Yedeklere Katıl"},
            {"id": "event_leave:" + event["id"], "label": "Ayrıl"},
        ],
    }


def _in_community(channel: str, community_id: str) -> bool:
    if not channel or channel.startswith("dm:"):
        return False
    return (channel == "room" or ":" not in channel) if community_id == DEFAULT_ID else channel.startswith(community_id + ":")


async def _say(hub, channel: str, text: str, embed: dict | None = None) -> dict[str, Any]:
    from api.bot_system import bot_say

    return await bot_say(hub, channel, NAME, eb.BOT_ID, text, embed)


async def refresh_card(hub, community_id: str, event: dict) -> None:
    """Kartı yerinde günceller: bellekteki mesaj + canlı yayın."""
    card = event.get("card") or {}
    channel, mid = str(card.get("channel") or ""), str(card.get("mid") or "")
    if not channel or not mid:
        return
    embed = card_embed(event)
    for row in hub.channels.get(channel, []):
        if row.get("mid") == mid:
            row["embed"] = embed
    await hub.broadcast({"type": "message_updated", "channel": channel, "mid": mid, "embed": embed}, audience=hub._channel_audience(channel))


async def announce(hub, community_id: str, event_id: str, stamp: str = "", by: dict | None = None) -> dict | None:
    """Yeni tur: kadro sıfırlanır, duyuru kartı kanala gönderilir."""
    doc = load(community_id)
    event = next((e for e in (doc or {}).get("events", []) if e["id"] == event_id), None)
    if event is None:
        return None
    event = {**event, "roster": {"main": [], "reserve": []}}
    item = await _say(hub, event["announce_channel"], f"🎮 {event['name']} için kadro açıldı.", card_embed(event))
    marks = {"announce": stamp} if stamp else {}
    saved = eb.save_roster(community_id, event_id, roster=event["roster"], card={"channel": event["announce_channel"], "mid": item["mid"]}, marks=marks)
    if by:
        cm.log_event(community_id, "event_announce", "settings", by, event["name"], f"{eb._by(by)}, '{event['name']}' duyurusunu gönderdi")
    return saved


async def pull(hub, community_id: str, event_id: str, stamp: str = "", by: dict | None = None) -> dict[str, Any] | None:
    """Seste olan ana kadroyu etkinlik odasına çeker; seste olmayanları kadrodan çıkarır, yedekleri yükseltir."""
    doc = load(community_id)
    event = next((e for e in (doc or {}).get("events", []) if e["id"] == event_id), None)
    if doc is None or event is None:
        return None
    voice: dict[str, list[str]] = {}
    for peer_id, peer in hub.peers.items():
        if peer.get("voice") and _in_community(str(peer.get("voice_channel") or ""), community_id) and peer.get("user_id"):
            voice.setdefault(str(peer["user_id"]).casefold(), []).append(peer_id)
    plan = eb.plan_pull(event, set(voice))
    bot_rank = eb._bot_rank(doc)
    dest = event["voice_channel"]
    moved, blocked = [], []
    for user in plan["to_move"]:
        account = {"username": user, "role": str(hub.peers[voice[user.casefold()][0]].get("role") or "")}
        member = cm.member_role(doc, account)
        if bot_rank and member and member.get("id") != "owner" and int(member.get("rank") or 0) >= bot_rank:
            blocked.append(user)  # bot rolü bu üyenin rolünün üstünde değil
            continue
        for peer_id in voice[user.casefold()]:
            peer = hub.peers[peer_id]
            previous = str(peer.get("voice_channel") or "")
            if previous == dest:
                continue
            peer["voice_channel"] = dest
            peer["server_muted"] = peer["server_deaf"] = False
            await hub.send_to(peer_id, {"type": "voice_moved", "channel": dest})
            await hub.broadcast({"type": "peer", "peer": hub.peer_view(peer_id)})
            hub._schedule_temp_cleanup(previous)
        moved.append(user)
    marks = {"pull": stamp} if stamp else {}
    saved = eb.save_roster(community_id, event_id, roster={"main": plan["main"], "reserve": plan["reserve"]}, marks=marks)
    if saved:
        await refresh_card(hub, community_id, saved)
    name = lambda users: ", ".join(_person(u)["name"] for u in users) or "—"  # noqa: E731
    lines = [f"🎮 {event['name']}: {len(moved)} kişi etkinlik odasına çekildi."]
    if plan["dropped"]:
        lines.append(f"Seste olmadığı için kadrodan çıkanlar: {name(plan['dropped'])}.")
    if plan["promoted"]:
        lines.append(f"Yedekten ana kadroya alınanlar: {name(plan['promoted'])}.")
    if blocked:
        lines.append(f"Rol sırası yüzünden taşınamayanlar: {name(blocked)} (bot rolünü üstlerine taşıyın).")
    await _say(hub, event["announce_channel"], "\n".join(lines), {"kind": "event_summary", "title": f"Kadro çekildi · {event['name']}", "description": "\n".join(lines)})
    if by:
        cm.log_event(community_id, "event_pull", "settings", by, event["name"], f"{eb._by(by)}, '{event['name']}' kadrosunu odaya çekti", {"taşınan": len(moved), "çıkan": len(plan["dropped"]), "yükselen": len(plan["promoted"])})
    return {"moved": moved, "dropped": plan["dropped"], "promoted": plan["promoted"], "blocked": blocked}


async def handle_action(hub, peer_id: str, payload: dict[str, Any]) -> bool:
    """Karttaki düğmeler: event_main:<id> / event_reserve:<id> / event_leave:<id>. İşlendiyse True."""
    action = str(payload.get("action") or "")
    kind, _, event_id = action.partition(":")
    if kind not in {"event_main", "event_reserve", "event_leave"} or not event_id:
        return False
    username, role = hub._viewer(peer_id)
    channel = str(payload.get("channel") or "")
    community_id, _ = split_channel_key(channel)

    async def notice(text: str, ok: bool = True) -> None:
        await hub.send_to(peer_id, {"type": "bot_notice", "text": text, "ok": ok})

    doc = load(community_id)
    event = next((e for e in (doc or {}).get("events", []) if e["id"] == event_id), None)
    if not username or doc is None or event is None or not cm.is_member_username(community_id, username, role):
        await notice("Bu etkinliğe katılamazsınız.", False)
        return True
    if str((event.get("card") or {}).get("mid") or "") != str(payload.get("mid") or ""):
        await notice("Bu duyuru turu sona erdi; güncel karta katılın.", False)
        return True
    with cm.json_lock(cm._path(doc["id"])):
        fresh = load(doc["id"]) or doc
        current = next(e for e in fresh["events"] if e["id"] == event_id)
        result, message = eb.join(fresh, current, username, kind.split("_")[1])
        cm._save(fresh)
        event = current
    await notice(message, result != "full")
    await refresh_card(hub, community_id, event)
    return True


async def tick(hub) -> None:
    """Zamanlayıcı (15 sn'de bir): zamanı gelen duyuru ve çekme işlemlerini yapar."""
    now = _now()
    stamp = now.strftime("%Y-%m-%d %H")
    for doc in cm.all_communities():
        try:
            if not doc.get("events_bot", {}).get("active") or not doc.get("events"):
                continue
            for event, action in eb.due(doc, now):
                eb.save_roster(doc["id"], event["id"], marks={action: stamp})  # önce işaretle: tekrar etmesin
                if action == "announce":
                    await announce(hub, doc["id"], event["id"], stamp)
                else:
                    await pull(hub, doc["id"], event["id"], stamp)
        except Exception:  # noqa: BLE001
            logger.exception("Etkinlik botu zamanlayıcı hatası")
