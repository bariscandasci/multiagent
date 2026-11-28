"""Müzik Botu: sesli kanal başına kuyruk, çalan şarkı, duraklatma, döngü ve ses düzeyi.

Sunucu tek doğruluk kaynağıdır. Şarkının "0. saniyesinin" sunucu saatindeki anı
(`started_at`, ms) yayınlanır; her istemci kendi saat farkını düzeltip aynı saniyeden
çalar. Şarkı bitişini de sunucu zamanlar; böylece kuyruk kimse sekmesini açık tutmasa
bile ilerler ve sonradan katılan kişi o anki saniyeden başlar.
"""

from __future__ import annotations

import asyncio
import logging
import secrets
import time
from typing import Any

from starlette.concurrency import run_in_threadpool

from tools.music import MusicError, resolve

logger = logging.getLogger(__name__)

BOT_ID = "music-bot"
BOT_NAME = "Müzik Botu"
MAX_QUEUE = 50
LOOP_MODES = ("off", "track", "queue")
LOOP_LABELS = {"off": "Kapalı", "track": "Tek şarkı", "queue": "Kuyruk"}
LOOP_ALIASES = {
    "off": "off", "kapali": "off", "kapalı": "off", "kapat": "off",
    "track": "track", "sarki": "track", "şarkı": "track", "tek": "track",
    "queue": "queue", "kuyruk": "queue", "hepsi": "queue",
}
COMMANDS = ("play", "skip", "pause", "resume", "stop", "queue", "volume", "loop")
# Dinleyicilerin tarayıcısındaki YouTube oynatıcısının bildirimleri (kullanıcı komutu değildir):
# "ended": şarkı bitti (süresi bilinmeyen şarkılarda kuyruğu ilerletir),
# "unplayable": video YouTube dışında oynatılamıyor; şarkı geçilir.
PLAYER_EVENTS = ("ended", "unplayable")
# Şarkı bittikten sonra istemcilerin son baytları çalabilmesi için küçük pay.
END_GRACE = 0.6

_tasks: set[asyncio.Task] = set()


def _now_ms() -> int:
    return int(time.time() * 1000)


def clock(seconds: float) -> str:
    total = max(0, int(seconds))
    hours, rest = divmod(total, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"


def _blank(channel: str) -> dict[str, Any]:
    return {
        "channel": channel, "queue": [], "current": None, "paused": False, "started_at": 0,
        "paused_at": 0.0, "loop": "off", "volume": 70, "text_channel": "", "gen": 0,
    }


def position(state: dict[str, Any], now_ms: int | None = None) -> float:
    if not state.get("current"):
        return 0.0
    if state["paused"]:
        return float(state["paused_at"])
    current = _now_ms() if now_ms is None else now_ms
    return max(0.0, (current - int(state["started_at"])) / 1000.0)


def public_state(channel: str, state: dict[str, Any] | None) -> dict[str, Any]:
    if not state or not state.get("current"):
        return {"type": "music_state", "channel": channel, "active": False, "server_now": _now_ms()}
    return {
        "type": "music_state",
        "channel": channel,
        "active": True,
        "current": state["current"],
        "queue": state["queue"],
        "paused": state["paused"],
        "started_at": state["started_at"],
        "position": position(state),
        "loop": state["loop"],
        "volume": state["volume"],
        "server_now": _now_ms(),
    }


def snapshot(hub, peer_id: str) -> list[dict[str, Any]]:
    """Karşılama mesajı: kişinin görebildiği kanallardaki çalan müzikler."""
    return [public_state(channel, state) for channel, state in hub.music.items() if state.get("current") and _visible(hub, peer_id, channel)]


def _visible(hub, peer_id: str, channel: str) -> bool:
    return channel == "room" or hub.may_join_voice(peer_id, channel)


def _audience(hub, channel: str):
    if ":" not in channel:
        return None
    return lambda target: hub.may_use(target, channel)


def _listeners(hub, channel: str) -> int:
    return sum(1 for peer in hub.peers.values() if peer.get("voice") and str(peer.get("voice_channel") or "") == channel)


async def broadcast_state(hub, channel: str) -> None:
    await hub.broadcast(public_state(channel, hub.music.get(channel)), audience=_audience(hub, channel))


def _track_fields(track: dict[str, Any], position_label: str) -> list[dict[str, str]]:
    return [
        {"name": "Süre", "value": clock(track["duration"]) if track["duration"] else "Bilinmiyor"},
        {"name": "İsteyen", "value": track.get("requested_by") or "—"},
        {"name": "Sıra", "value": position_label},
    ]


def _embed(kind: str, title: str, description: str = "", track: dict[str, Any] | None = None, fields=None) -> dict[str, Any]:
    embed: dict[str, Any] = {"kind": kind, "title": title, "description": description, "fields": list(fields or [])}
    if track:
        embed["thumbnail"] = track.get("thumbnail") or ""
        embed["url"] = track.get("url") or ""
    return embed


async def bot_say(hub, channel: str, text: str, embed: dict[str, Any]) -> None:
    """Müzik Botu'nun metin kanalına gönderdiği embed kartı (metin yedeği geçmişte kalır)."""
    if not channel:
        return
    from api.db import save_message
    from api.presence import _now, store_later

    hub.ensure_text_channel(channel)
    item = {
        "channel": channel, "id": BOT_ID, "name": BOT_NAME, "text": text[:500], "mentions": [], "user_mentions": {},
        "agent": True, "at": _now(), "mid": secrets.token_hex(8), "user": "", "embed": embed,
    }
    rows = hub.channels[channel]
    rows.append(item)
    from api.presence import MAX_MESSAGES

    del rows[:-MAX_MESSAGES]
    store_later(save_message, dict(item))
    await hub.broadcast({"type": "chat", **item}, audience=_audience(hub, channel))


async def _notice(hub, peer_id: str, text: str) -> None:
    await hub.send_to(peer_id, {"type": "music_notice", "text": text})


def _start(hub, channel: str, state: dict[str, Any], offset: float = 0.0) -> None:
    state["paused"] = False
    state["paused_at"] = 0.0
    state["started_at"] = _now_ms() - int(offset * 1000)
    _schedule(hub, channel, state)


def _schedule(hub, channel: str, state: dict[str, Any]) -> None:
    state["gen"] += 1
    track = state.get("current")
    if not track or state["paused"] or not track.get("duration"):
        return
    remaining = max(0.0, track["duration"] - position(state)) + END_GRACE
    task = asyncio.create_task(_finish_later(hub, channel, state["gen"], remaining))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def _finish_later(hub, channel: str, gen: int, delay: float) -> None:
    await asyncio.sleep(delay)
    state = hub.music.get(channel)
    if not state or state["gen"] != gen:
        return
    await advance(hub, channel, announce=True)


async def advance(hub, channel: str, announce: bool, skipped: bool = False, drop: bool = False) -> None:
    """Sıradaki şarkıya geçer; döngü moduna uyar. Kanalda kimse kalmadıysa bot ayrılır."""
    state = hub.music.get(channel)
    if not state:
        return
    if _listeners(hub, channel) == 0:
        await _leave(hub, channel, "Sesli kanalda kimse kalmadı; Müzik Botu ayrıldı.")
        return
    finished = state["current"]
    if state["loop"] == "track" and finished and not skipped:
        _start(hub, channel, state)
        await broadcast_state(hub, channel)
        return
    if state["loop"] == "queue" and finished and not drop:
        state["queue"].append(finished)
    state["current"] = state["queue"].pop(0) if state["queue"] else None
    if not state["current"]:
        await _leave(hub, channel, "Kuyruk bitti; Müzik Botu kanaldan ayrıldı.")
        return
    _start(hub, channel, state)
    await broadcast_state(hub, channel)
    if announce:
        track = state["current"]
        await bot_say(
            hub, state["text_channel"], f"Şimdi çalıyor: {track['title']}",
            _embed("now_playing", "Şimdi çalıyor", f"{track['title']} — {track['artist']}", track, _track_fields(track, "Şu an")),
        )


async def _leave(hub, channel: str, text: str) -> None:
    state = hub.music.pop(channel, None)
    if state is not None:
        state["gen"] += 1
    await broadcast_state(hub, channel)
    if state and state.get("text_channel"):
        await bot_say(hub, state["text_channel"], text, _embed("info", "Müzik durduruldu", text))


def stop_channel(hub, channel: str) -> None:
    """Kanal silindiğinde zamanlayıcıyı iptal eder (yayın çağıranın işi)."""
    state = hub.music.pop(channel, None)
    if state is not None:
        state["gen"] += 1


async def handle_command(hub, peer_id: str, payload: dict[str, Any]) -> None:
    try:
        await _handle(hub, peer_id, payload)
    except Exception:
        logger.exception("Müzik komutu işlenemedi")
        await _notice(hub, peer_id, "Müzik komutu işlenirken bir hata oluştu.")


async def _handle(hub, peer_id: str, payload: dict[str, Any]) -> None:
    peer = hub.peers.get(peer_id)
    if not peer:
        return
    command = str(payload.get("command") or "").lower()
    arg = str(payload.get("arg") or "").strip()[:300]
    text_channel = str(payload.get("channel") or "")
    if command in PLAYER_EVENTS:
        await _player_event(hub, peer, command, arg)
        return
    if command not in COMMANDS:
        await _notice(hub, peer_id, "Bilinmeyen müzik komutu.")
        return
    if not text_channel or not hub.may_use(peer_id, text_channel):
        text_channel = ""
    voice = str(peer.get("voice_channel") or "") if peer.get("voice") else ""
    if not voice:
        await _notice(hub, peer_id, "Müzik için önce bir sesli kanala katılın.")
        return
    requester = str(peer.get("name") or "Biri")
    try:
        if command == "play":
            await _play(hub, peer_id, voice, text_channel, arg, requester)
        else:
            await _control(hub, peer_id, voice, text_channel, command, arg, requester)
    except MusicError as exc:
        await _notice(hub, peer_id, str(exc))


async def _play(hub, peer_id: str, voice: str, text_channel: str, query: str, requester: str) -> None:
    if not query:
        raise MusicError("Şarkı adı veya YouTube bağlantısı yazın: /play <şarkı>")
    track = await run_in_threadpool(resolve, query)
    track["requested_by"] = requester
    # Çözümleme sırasında kişi kanaldan çıkmış olabilir.
    peer = hub.peers.get(peer_id) or {}
    if not peer.get("voice") or str(peer.get("voice_channel") or "") != voice:
        raise MusicError("Şarkı bulunurken sesli kanaldan ayrıldınız.")
    state = hub.music.setdefault(voice, _blank(voice))
    if text_channel:
        state["text_channel"] = text_channel
    if state["current"]:
        if len(state["queue"]) >= MAX_QUEUE:
            raise MusicError(f"Kuyruk dolu (en fazla {MAX_QUEUE} şarkı).")
        state["queue"].append(track)
        await broadcast_state(hub, voice)
        await bot_say(
            hub, state["text_channel"], f"Sıraya eklendi: {track['title']}",
            _embed("queued", "Sıraya eklendi", f"{track['title']} — {track['artist']}", track,
                   _track_fields(track, f"#{len(state['queue'])}")),
        )
        return
    state["current"] = track
    _start(hub, voice, state)
    await broadcast_state(hub, voice)
    await bot_say(
        hub, state["text_channel"], f"Şimdi çalıyor: {track['title']}",
        _embed("now_playing", "Şimdi çalıyor", f"{track['title']} — {track['artist']}", track, _track_fields(track, "Şu an")),
    )


async def _control(hub, peer_id: str, voice: str, text_channel: str, command: str, arg: str, requester: str) -> None:
    state = hub.music.get(voice)
    if not state or not state.get("current"):
        raise MusicError("Bu sesli kanalda şu an çalan bir şarkı yok. /play ile başlatın.")
    reply = text_channel or state["text_channel"]
    if command == "skip":
        skipped = state["current"]
        await bot_say(hub, reply, f"{requester} şarkıyı geçti: {skipped['title']}",
                      _embed("info", "Şarkı geçildi", f"{skipped['title']} — {requester} tarafından geçildi.", skipped))
        await advance(hub, voice, announce=True, skipped=True)
        return
    if command == "pause":
        if state["paused"]:
            raise MusicError("Müzik zaten duraklatılmış.")
        state["paused_at"] = position(state)
        state["paused"] = True
        state["gen"] += 1
        await broadcast_state(hub, voice)
        await bot_say(hub, reply, "Müzik duraklatıldı.", _embed("info", "Duraklatıldı", f"{requester} müziği duraklattı. /resume ile devam edin."))
        return
    if command == "resume":
        if not state["paused"]:
            raise MusicError("Müzik zaten çalıyor.")
        _start(hub, voice, state, offset=state["paused_at"])
        await broadcast_state(hub, voice)
        await bot_say(hub, reply, "Müzik devam ediyor.", _embed("info", "Devam ediyor", f"{requester} müziği devam ettirdi."))
        return
    if command == "stop":
        stop_channel(hub, voice)
        await broadcast_state(hub, voice)
        await bot_say(hub, reply, "Müzik durduruldu, kuyruk temizlendi.",
                      _embed("info", "Müzik durduruldu", f"{requester} müziği durdurdu; kuyruk temizlendi ve bot kanaldan ayrıldı."))
        return
    if command == "queue":
        current = state["current"]
        lines = [f"**Şu an:** {current['title']} — {current['artist']} ({clock(position(state))}/{clock(current['duration'])})"]
        lines += [f"{index}. {track['title']} — {track['artist']} · {track.get('requested_by') or '—'}"
                  for index, track in enumerate(state["queue"][:15], start=1)]
        if len(state["queue"]) > 15:
            lines.append(f"… ve {len(state['queue']) - 15} şarkı daha")
        if not state["queue"]:
            lines.append("Sırada başka şarkı yok.")
        await bot_say(hub, reply, "Kuyruk: " + current["title"],
                      _embed("queue", f"Kuyruk · {len(state['queue'])} şarkı", "\n".join(lines), current,
                             [{"name": "Döngü", "value": LOOP_LABELS[state["loop"]]}, {"name": "Ses", "value": f"%{state['volume']}"}]))
        return
    if command == "volume":
        try:
            level = int(arg)
        except ValueError as exc:
            raise MusicError("Ses düzeyi 0 ile 100 arasında bir sayı olmalı: /volume 60") from exc
        if not 0 <= level <= 100:
            raise MusicError("Ses düzeyi 0 ile 100 arasında olmalı.")
        state["volume"] = level
        await broadcast_state(hub, voice)
        await bot_say(hub, reply, f"Ses düzeyi %{level}.", _embed("info", f"Ses düzeyi %{level}", f"{requester} botun ses düzeyini değiştirdi."))
        return
    if command == "loop":
        wanted = LOOP_ALIASES.get(arg.lower()) if arg else LOOP_MODES[(LOOP_MODES.index(state["loop"]) + 1) % len(LOOP_MODES)]
        if not wanted:
            raise MusicError("Döngü modu: /loop kapalı | şarkı | kuyruk")
        state["loop"] = wanted
        await broadcast_state(hub, voice)
        await bot_say(hub, reply, f"Döngü: {LOOP_LABELS[wanted]}.", _embed("info", f"Döngü: {LOOP_LABELS[wanted]}", f"{requester} döngü modunu değiştirdi."))


async def _player_event(hub, peer: dict[str, Any], event: str, track_id: str) -> None:
    """Bir dinleyicinin oynatıcısı şarkının bittiğini / oynatılamadığını bildirdi.
    Aynı şarkı için ilk bildirim işlenir; diğerleri şarkı kimliği tutmadığı için yok sayılır."""
    voice = str(peer.get("voice_channel") or "") if peer.get("voice") else ""
    state = hub.music.get(voice) if voice else None
    if not state or not state.get("current") or state["current"]["id"] != track_id:
        return
    track = state["current"]
    if event == "ended":
        if state["paused"]:
            return
        # Süresi bilinen şarkıyı sunucu zaten zamanlar; erken "bitti" bildirimi (sarma, hata) yok sayılır.
        if track.get("duration") and position(state) < track["duration"] - 3:
            return
        await advance(hub, voice, announce=True)
        return
    text = f"{track['title']} YouTube dışında oynatılamıyor; sıradaki şarkıya geçildi."
    await bot_say(hub, state["text_channel"], text, _embed("info", "Şarkı oynatılamadı", text, track))
    await advance(hub, voice, announce=True, skipped=True, drop=True)


def spawn(coro) -> None:
    task = asyncio.create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
