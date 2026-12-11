"""Etkinlik Botu: otomatik kadro (ana kadro / yedek), zamanlama ve sesli odaya çekme mantığı.

Veri topluluk belgesinde durur: `doc["events"]` (en çok 10 etkinlik) ve `doc["events_bot"]` (bot durumu).
Bu modül yalnız veri ve saf kurallardır; mesaj gönderme / sesli odaya taşıma `api/events_bot.py` içindedir.
"""

from __future__ import annotations

import re
import secrets
from datetime import datetime
from typing import Any

from tools import communities as cm
from tools.barber import _now
from tools.communities import CommunityError, _fold, _path, _save, json_lock, load

MAX_EVENTS = 10
BOT_ID = "bcd-events"
BOT_ROLE_ID = "r-eventbot"
BOT_ROLE_NAME = "Etkinlik Botu"


def _int(value: object, low: int, high: int, default: int) -> int:
    try:
        return max(low, min(high, int(value)))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


def clean_state(doc: dict) -> None:
    """Belge normalize edilirken çağrılır."""
    state = doc.get("events_bot") if isinstance(doc.get("events_bot"), dict) else {}
    doc["events_bot"] = {"active": bool(state.get("active"))}
    rows = [row for row in (doc.get("events") if isinstance(doc.get("events"), list) else []) if isinstance(row, dict) and row.get("id")]
    for row in rows:
        roster = row.get("roster") if isinstance(row.get("roster"), dict) else {}
        row["roster"] = {"main": [str(u) for u in roster.get("main", []) if u], "reserve": [str(u) for u in roster.get("reserve", []) if u]}
        row.setdefault("card", {})
        row.setdefault("marks", {})
    doc["events"] = rows[:MAX_EVENTS]


def _channel_keys(doc: dict) -> tuple[dict[str, str], dict[str, str]]:
    text, voice = {}, {}
    for row in cm._channels(doc):
        (voice if row.get("kind") == "voice" else text)[row["key"]] = str(row.get("label") or row["name"])
    return text, voice


def clean_event(doc: dict, raw: dict, base: dict | None = None) -> dict:
    """Biçim ve kanal doğrulaması; hata varsa CommunityError(422)."""
    src = {**(base or {}), **{k: v for k, v in (raw or {}).items() if v is not None}}
    name = " ".join(str(src.get("name") or "").split())[:40]
    if len(name) < 2:
        raise CommunityError(422, "Etkinlik adı en az 2 karakter olmalı.")
    text, voice = _channel_keys(doc)
    announce = str(src.get("announce_channel") or "")
    room = str(src.get("voice_channel") or "")
    if announce not in text:
        raise CommunityError(422, "Duyuru kanalı olarak bu topluluğun bir metin kanalını seçin.")
    if room not in voice:
        raise CommunityError(422, "Etkinlik odası olarak bu topluluğun bir sesli kanalını seçin.")
    mode = "once" if src.get("mode") == "once" else "hourly"
    event = {
        "id": str(src.get("id") or "ev-" + secrets.token_hex(4)),
        "name": name,
        "description": " ".join(str(src.get("description") or "").split())[:200],
        "announce_channel": announce,
        "voice_channel": room,
        "main_cap": _int(src.get("main_cap"), 1, 50, 5),
        "reserve_cap": _int(src.get("reserve_cap"), 0, 50, 5),
        "mode": mode,
        "announce_min": _int(src.get("announce_min"), 0, 59, 25),
        "pull_min": _int(src.get("pull_min"), 0, 59, 35),
        "date": "",
        "hour": _int(src.get("hour"), 0, 23, 20),
        "enabled": bool(src.get("enabled", True)),
        "roster": (base or {}).get("roster") or {"main": [], "reserve": []},
        "card": (base or {}).get("card") or {},
        "marks": (base or {}).get("marks") or {},
    }
    if mode == "once":
        date = str(src.get("date") or "")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            raise CommunityError(422, "Belirli zamanlı etkinlik için bir tarih seçin.")
        event["date"] = date
    if event["pull_min"] == event["announce_min"]:
        raise CommunityError(422, "Duyuru ve odaya çekme dakikası farklı olmalı.")
    return event


def _by(account: dict | None) -> str:
    return str((account or {}).get("name") or (account or {}).get("username") or "Biri")


def add_event(account: dict | None, community_id: str, raw: dict) -> dict:
    doc, _ = cm._require(load(community_id), cm._require_account(account), "manage_server")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        if len(doc["events"]) >= MAX_EVENTS:
            raise CommunityError(403, f"En fazla {MAX_EVENTS} etkinlik oluşturulabilir.")
        event = clean_event(doc, raw)
        doc["events"].append(event)
        _save(doc)
    cm.log_event(community_id, "event_create", "settings", account, event["name"], f"{_by(account)}, '{event['name']}' etkinliğini oluşturdu", {"zamanlama": schedule_text(event)})
    return event


def update_event(account: dict | None, community_id: str, event_id: str, raw: dict) -> dict:
    doc, _ = cm._require(load(community_id), cm._require_account(account), "manage_server")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        old = next((row for row in doc["events"] if row["id"] == event_id), None)
        if old is None:
            raise CommunityError(404, "Etkinlik bulunamadı.")
        event = clean_event(doc, raw, old)
        event["id"] = event_id
        # kapasite küçülürse fazla kişiler yedeğe / dışarıya iner
        main, reserve = event["roster"]["main"], event["roster"]["reserve"]
        if len(main) > event["main_cap"]:
            reserve = main[event["main_cap"]:] + reserve
            main = main[: event["main_cap"]]
        event["roster"] = {"main": main, "reserve": reserve[: event["reserve_cap"]]}
        doc["events"] = [event if row["id"] == event_id else row for row in doc["events"]]
        _save(doc)
    changed = {k: {"eski": old.get(k), "yeni": event.get(k)} for k in ("name", "announce_channel", "voice_channel", "main_cap", "reserve_cap", "mode", "announce_min", "pull_min", "date", "hour", "enabled") if old.get(k) != event.get(k)}
    cm.log_event(community_id, "event_update", "settings", account, event["name"], f"{_by(account)}, '{event['name']}' etkinliğini düzenledi", changed)
    return event


def delete_event(account: dict | None, community_id: str, event_id: str) -> None:
    doc, _ = cm._require(load(community_id), cm._require_account(account), "manage_server")
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        old = next((row for row in doc["events"] if row["id"] == event_id), None)
        if old is None:
            raise CommunityError(404, "Etkinlik bulunamadı.")
        doc["events"] = [row for row in doc["events"] if row["id"] != event_id]
        _save(doc)
    cm.log_event(community_id, "event_delete", "settings", account, old["name"], f"{_by(account)}, '{old['name']}' etkinliğini sildi")


def schedule_text(event: dict) -> str:
    if event["mode"] == "once":
        return f"{event['date']} {event['hour']:02d}:{event['announce_min']:02d} duyuru, :{event['pull_min']:02d} odaya çekme"
    return f"Her saat :{event['announce_min']:02d} duyuru, :{event['pull_min']:02d} odaya çekme"


# ---- Kadro (ana kadro / yedek) ----

def join(doc: dict, event: dict, username: str, kind: str) -> tuple[str, str]:
    """kind: main | reserve | leave. Döner (sonuç, mesaj); roster yerinde güncellenir (kaydetmek çağıranın işi)."""
    me = _fold(username)
    roster = event["roster"]
    main = [u for u in roster["main"] if _fold(u) != me]
    reserve = [u for u in roster["reserve"] if _fold(u) != me]
    if kind == "leave":
        result, message = "left", "Kadrodan ayrıldınız."
    elif kind == "main" and len(main) < event["main_cap"]:
        main.append(username)
        result, message = "main", "Ana kadroya katıldınız."
    elif len(reserve) < event["reserve_cap"]:
        reserve.append(username)
        result = "reserve"
        message = "Ana kadro dolu, yedek sıraya alındınız." if kind == "main" else "Yedeklere katıldınız."
    else:
        return "full", "Kadro ve yedek listesi dolu."
    while len(main) < event["main_cap"] and reserve:  # ana kadrodan biri çıkarsa ilk yedek yükselir
        main.append(reserve.pop(0))
    roster["main"], roster["reserve"] = main, reserve
    if result == "reserve" and any(_fold(u) == me for u in main):
        result, message = "main", "Ana kadroya alındınız."
    return result, message


def plan_pull(event: dict, in_voice: set[str]) -> dict[str, Any]:
    """Odaya çekme planı. in_voice: sunucuda seste olan kullanıcı adları (küçük harf). Saf fonksiyon."""
    main = list(event["roster"]["main"])
    reserve = list(event["roster"]["reserve"])
    keep = [u for u in main if _fold(u) in in_voice]
    dropped = [u for u in main if _fold(u) not in in_voice]
    promoted: list[str] = []
    for user in reserve:
        if len(keep) + len(promoted) >= event["main_cap"]:
            break
        if _fold(user) in in_voice:
            promoted.append(user)
    new_main = keep + promoted
    new_reserve = [u for u in reserve if u not in promoted]
    return {"main": new_main, "reserve": new_reserve, "dropped": dropped, "promoted": promoted, "to_move": new_main}


def save_roster(community_id: str, event_id: str, **changes: Any) -> dict | None:
    """roster / card / marks gibi alanları kalıcı yazar; güncel etkinliği döndürür."""
    doc = load(community_id)
    if doc is None:
        return None
    with json_lock(_path(doc["id"])):
        doc = load(doc["id"]) or doc
        event = next((row for row in doc["events"] if row["id"] == event_id), None)
        if event is None:
            return None
        for key, value in changes.items():
            if key == "marks":
                event["marks"] = {**event.get("marks", {}), **value}
            else:
                event[key] = value
        _save(doc)
        return dict(event)


def due(doc: dict, now: datetime | None = None) -> list[tuple[dict, str]]:
    """Şu an tetiklenmesi gereken (etkinlik, 'announce'|'pull') çiftleri; aynı saat içinde tekrar etmez."""
    now = now or _now()
    stamp = now.strftime("%Y-%m-%d %H")
    out = []
    for event in doc.get("events", []):
        if not event.get("enabled"):
            continue
        if event["mode"] == "once" and (event["date"] != now.strftime("%Y-%m-%d") or int(event["hour"]) != now.hour):
            continue
        for action, minute in (("announce", event["announce_min"]), ("pull", event["pull_min"])):
            if now.minute == int(minute) and event.get("marks", {}).get(action) != stamp:
                out.append((event, action))
    return out


# ---- Bot ekleme / kaldırma ve durum ----

def _bot_rank(doc: dict) -> int:
    role = next((r for r in doc["roles"] if r["id"] == BOT_ROLE_ID), None)
    return int(role["rank"]) if role else 0


def bot_status(doc: dict) -> dict:
    """Botun rolü ile taşıyacağı üyelerin rolleri: bot rolü üyelerden yukarıda olmalı."""
    bot_rank = _bot_rank(doc)
    top = 0
    for row in cm._people(doc):
        if row.get("role") not in ("owner", BOT_ROLE_ID):
            top = max(top, int(row.get("rank") or 0))
    installed = any(str(item.get("id")) == BOT_ID for item in doc.get("installed_bots", []))
    return {"active": bool(doc["events_bot"]["active"]), "installed": installed, "bot_rank": bot_rank, "top_member_rank": top,
            "rank_ok": bool(bot_rank) and bot_rank > top, "role_id": BOT_ROLE_ID}


def event_view(event: dict) -> dict:
    row = {k: v for k, v in event.items() if k not in ("marks",)}
    row["schedule"] = schedule_text(event)
    return row


def set_bot(account: dict | None, community_id: str, active: bool) -> dict:
    from tools import bot_system as bots

    doc, actor = cm._require(load(community_id), cm._require_account(account), "manage_server")
    if active:
        try:
            bots.install(account, community_id, BOT_ID)
        except bots.BotSystemError as exc:
            if exc.status != 409:  # zaten kurulu olması sorun değil
                raise CommunityError(exc.status, exc.detail) from exc
        with json_lock(_path(doc["id"])):
            doc = load(doc["id"]) or doc
            if not any(r["id"] == BOT_ROLE_ID for r in doc["roles"]):
                rank = max(11, min(int(actor["rank"]) - 1, 90))
                doc["roles"].append({"id": BOT_ROLE_ID, "name": BOT_ROLE_NAME, "color": "#5865f2", "rank": rank, "permissions": ["moderate_voice"], "builtin": False, "basic_v": 1})
            doc["events_bot"]["active"] = True
            _save(doc)
        cm.log_event(community_id, "events_bot_add", "settings", account, BOT_ROLE_NAME, f"{_by(account)}, Etkinlik Botu'nu sunucuya ekledi")
    else:
        try:
            bots.uninstall(account, community_id, BOT_ID)
        except bots.BotSystemError as exc:
            if exc.status != 404:
                raise CommunityError(exc.status, exc.detail) from exc
        with json_lock(_path(doc["id"])):
            doc = load(doc["id"]) or doc
            doc["roles"] = [r for r in doc["roles"] if r["id"] != BOT_ROLE_ID]
            doc["events_bot"]["active"] = False
            _save(doc)
        cm.log_event(community_id, "events_bot_remove", "settings", account, BOT_ROLE_NAME, f"{_by(account)}, Etkinlik Botu'nu kaldırdı")
    return bot_status(load(community_id))
