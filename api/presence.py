"""Çalışan varlığı, ekip kanalları ve toplantı odası durumu.

Bağlı kişiler süreç belleğindedir. Kanallar, mesajlar ve ortak ekran (YouTube)
durumu kalıcı depoya yazılır; `DATABASE_URL` doluysa Supabase'e.
Testler `reset_hub` ile sıfırlar ve `SCREEN_PATH` yolunu geçici dosyaya çevirir.
"""

from __future__ import annotations

import copy
import json
import secrets
import logging
import re
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from config import ROOT

SCREEN_PATH = ROOT / "data" / "ofis" / "ekran.json"
logger = logging.getLogger(__name__)
# Kalıcı yazmalar olay döngüsünü bekletmesin: tek iş parçacığı, sıra korunur.
_writer = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ofis-kayit")


def _run_safely(func, *args) -> None:
    try:
        func(*args)
    except Exception:
        logger.exception("Ofis kaydı yazılamadı")


def store_later(func, *args) -> None:
    try:
        _writer.submit(_run_safely, func, *args)
    except RuntimeError:
        _run_safely(func, *args)


def flush_writes() -> None:
    """Sıradaki bütün kalıcı yazmaların bitmesini bekler."""
    try:
        _writer.submit(lambda: None).result(timeout=30)
    except RuntimeError:
        pass

CHANNELS = ("genel", "projeler", "room")
STATUSES = ("online", "idle", "meeting", "busy", "invisible")
MEDIA_MODES = ("board", "youtube", "share", "web", "video", "embed", "webview")
MENTIONS = (
    ("@yönetici", "supervisor"),
    ("@yonetici", "supervisor"),
    ("@arge", "rnd"),
    ("@finans", "finance"),
    ("@pazar", "market"),
)
YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{6,16}$")
ROOM_X = (-11.0, 11.0)
ROOM_Z = (-9.0, 9.0)
SPAWN_POINTS = (
    (-4.4, 5.6),
    (-1.2, 5.8),
    (2.2, 5.5),
    (5.2, 6.2),
    (-8.4, 2.6),
    (-3.6, 3.2),
    (1.4, 3.4),
    (8.4, 2.2),
    (-8.2, -5.6),
    (-2.4, -6.2),
    (2.8, -5.8),
    (8.2, -5.2),
)
MAX_PEERS = 12
# İstemci her 3 sn'de bir "ping" gönderir. Bu kadar süre hiç mesaj gelmeyen bağlantı ölü sayılır
# (uygulama görev yöneticisinden kapatıldı, ağ koptu...). Arka plandaki sekmelerin zamanlayıcıları
# dakikada bire kadar seyrekleşebildiği için süre bunun üstünde tutulur.
STALE_AFTER = 90.0
MAX_MESSAGES = 100


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _fold(value: str) -> str:
    text = value.casefold().replace("ı", "i")
    return text.replace("i\u0307", "i")


SCENES = {"default", "main", "meeting", "purple", "game"}


def _scene(value: Any) -> str:
    """3D oda / roomId: bilinen sahneler; eski 'default' = 'main'."""
    text = str(value or "").strip()[:40]
    if text in {"default", "main", ""}:
        return "main"
    return text if text in SCENES else "main"


def _label(value: Any, limit: int) -> str:
    text = " ".join(str(value or "").split())
    text = "".join(char for char in text if char.isprintable())
    return text[:limit].strip()


MENTION_TOKEN = re.compile(r"@([A-Za-zÇĞİIÖŞÜçğıöşü0-9._-]{2,32})")
ROLE_MENTION_ALIASES = {
    "kurucu": "founder",
    "founder": "founder",
    "uye": "employee",
    "employee": "employee",
    "aiajanlari": "agents",
    "ajanlar": "agents",
    "agents": "agents",
}


def detect_user_mentions(text: str) -> dict[str, Any]:
    """Metindeki @kullaniciadi, @rol ve @everyone/@here bahsetmelerini ayıklar.

    AI ajan yönlendirmesi için kullanılan `mentions_in()`'den bağımsızdır;
    bildirim zorlaması (mention bypass) ve mesaj vurgusu için kullanılır.
    """
    from api.auth import list_directory

    tokens = [_fold(match.group(1)) for match in MENTION_TOKEN.finditer(text or "")]
    if not tokens:
        return {}
    usernames = {_fold(str(person.get("username") or "")) for person in list_directory()}
    users = sorted({token for token in tokens if token in usernames})
    roles = sorted({ROLE_MENTION_ALIASES[token] for token in tokens if token in ROLE_MENTION_ALIASES})
    everyone = "everyone" in tokens
    here = "here" in tokens
    if not users and not roles and not everyone and not here:
        return {}
    return {"users": users, "roles": roles, "everyone": everyone, "here": here}


def mentions_in(text: str) -> list[str]:
    folded = _fold(text)
    ranked: list[tuple[int, str]] = []
    for token, agent in MENTIONS:
        index = folded.find(_fold(token))
        if index >= 0:
            ranked.append((index, agent))
    ranked.sort()
    found: list[str] = []
    for _, agent in ranked:
        if agent not in found:
            found.append(agent)
    return found


def _blank_media() -> dict[str, Any]:
    return {"mode": "board", "youtubeId": "", "video_id": "", "playing": False, "timestamp": 0, "from": ""}


def _board_event() -> dict[str, Any]:
    event = _blank_media()
    event["type"] = "media"
    return event


def live_position(media: dict[str, Any], now: float | None = None) -> float:
    """Oynatılıyorsa son güncellemeden beri geçen süreyi ekler; durakta konumu sabit tutar."""
    current = time.time() if now is None else float(now)
    try:
        base = float(media.get("position_sec") or 0)
    except (TypeError, ValueError):
        base = 0.0
    try:
        updated = float(media.get("updated_at") or current)
    except (TypeError, ValueError):
        updated = current
    if media.get("is_playing"):
        return max(0.0, base + (current - updated))
    return max(0.0, base)


def playback_offset(started_at: float, now: float | None = None) -> int:
    """Yayının başlangıç anından bu yana geçen tam saniye."""
    try:
        started = float(started_at)
    except (TypeError, ValueError):
        return 0
    current = time.time() if now is None else float(now)
    return max(0, int(current - started))


def _seconds(value: Any) -> int:
    try:
        number = int(float(value))
    except (TypeError, ValueError):
        return 0
    return max(0, min(number, 86_400))


def _spawn_for(key: str, taken: set[tuple[float, float]]) -> tuple[float, float]:
    text = key or "peer"
    total = 0
    for char in text:
        total = (total * 33 + ord(char)) & 0xFFFFFFFF
    start = total % len(SPAWN_POINTS)
    for step in range(len(SPAWN_POINTS)):
        point = SPAWN_POINTS[(start + step) % len(SPAWN_POINTS)]
        if point not in taken:
            return point
    return SPAWN_POINTS[start]


def _clamp(value: Any, bounds: tuple[float, float], fallback: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    if number != number or number in (float("inf"), float("-inf")):
        return fallback
    return min(bounds[1], max(bounds[0], number))


DEFAULT_OFFICE = "bcd"
WELCOME_MESSAGES = 50
OFFICE_EVENTS = {"pose", "screen_media", "screen_sync", "media", "pc_game"}
PC_GAME_MAX = 16000  # bir oyun karesinin en büyük JSON boyutu (bayt)


def _community_key(channel: str) -> bool:
    return ":" in str(channel or "")



def _sdp_sends_video(data: object) -> bool:
    """Sinyaldeki SDP bir video akışı GÖNDERİYOR mu (kamera / ekran paylaşımı)? recvonly / inactive / port 0 sayılmaz."""
    sdp = data.get("sdp") if isinstance(data, dict) else None
    if isinstance(sdp, dict):
        sdp = sdp.get("sdp")
    if not isinstance(sdp, str) or "m=video" not in sdp:
        return False
    sends = False
    in_video = False
    disabled = False
    direction = "sendrecv"
    for line in sdp.splitlines():
        if line.startswith("m="):  # yeni medya bölümü: öncekini değerlendir
            if in_video and not disabled and direction in {"sendrecv", "sendonly"}:
                sends = True
            parts = line[2:].split()
            in_video = bool(parts) and parts[0] == "video"
            disabled = in_video and len(parts) > 1 and parts[1] == "0"
            direction = "sendrecv"
        elif in_video and line in {"a=sendrecv", "a=sendonly", "a=recvonly", "a=inactive"}:
            direction = line[2:]
    if in_video and not disabled and direction in {"sendrecv", "sendonly"}:
        sends = True
    return sends


class PresenceHub:
    def _viewer(self, peer_id: str) -> tuple[str, str]:
        """Yetki denetimi için kullanıcı adı ve rol. Kimlik doğrulaması kapalıysa yerel kurucu."""
        from api.auth import LOCAL_USERNAME
        from config import admin_credentials

        peer = self.peers.get(peer_id) or {}
        username = str(peer.get("user_id") or "")
        role = str(peer.get("role") or "")
        if not username and admin_credentials() is None:
            return LOCAL_USERNAME, "founder"
        return username, role

    def may_join_voice(self, peer_id: str, channel: str) -> bool:
        return self.voice_join_denied(peer_id, channel) is None

    def voice_count(self, channel: str) -> int:
        return sum(
            1
            for peer in self.peers.values()
            if peer.get("voice") and str(peer.get("voice_channel") or "room") == channel
        )

    def voice_join_denied(self, peer_id: str, channel: str) -> str | None:
        """Sesli odaya giriş engeli; None = izin var. Kilit / rol / limit sunucuda doğrulanır."""
        from tools.communities import (
            _overwrites_bypass, channel_kind, channel_row, explicit_perm, load, member_role, split_channel_key,
        )

        if channel.startswith("dm:"):
            from tools.social import are_friends

            users = channel[3:].split("|")
            me = str((self.peers.get(peer_id) or {}).get("user_id") or "").casefold()
            if len(users) != 2 or me not in users or not are_friends(users[0], users[1]):
                return "Bu sesli kanala katılamazsınız."
            return None
        if channel != "room" and channel_kind(channel) != "voice":
            return "Bu sesli kanala katılamazsınız."
        if _community_key(channel) and not self.may_use(peer_id, channel):
            return "Bu sesli kanala katılamazsınız."
        if channel != "room":
            from api.bot_system import lacks_permission
            from tools.communities import split_channel_key as _split

            if lacks_permission(self, peer_id, _split(channel)[0], "connect_voice"):
                return "Sesli kanallara katılma yetkiniz yok."
        if not _community_key(channel):
            from tools.communities import default_blocked

            viewer, viewer_role = self._viewer(peer_id)
            if default_blocked(viewer, viewer_role):
                return "Bu sesli kanala katılamazsınız."
        peer = self.peers.get(peer_id) or {}
        already = bool(peer.get("voice") and str(peer.get("voice_channel") or "room") == channel)
        if already:
            return None
        row = channel_row(channel)
        if row is None and channel != "room":
            return "Bu sesli kanala katılamazsınız."
        username, account_role = self._viewer(peer_id)
        community_id, _ = split_channel_key(channel)
        doc = load(community_id)
        member = member_role(doc, {"username": username, "role": account_role}) if doc else None
        is_owner = bool(member and member.get("id") == "owner") or account_role == "founder"
        can_manage = is_owner or bool(
            member and ("manage_channels" in (member.get("permissions") or []) or member.get("id") == "owner")
        )
        if row and (row.get("allowed_roles") or []):
            from tools.communities import _role_allowed

            if not member and not is_owner:
                return "Bu sesli odaya erişim yetkiniz yok."
            if member and not _role_allowed(row, member):
                return "Bu sesli odaya erişim yetkiniz yok."
        if row and row.get("is_temp_generator"):
            return "Bu kanal özel oda oluşturucudur; önce oda oluşturun."
        if row and row.get("is_locked") and not can_manage:
            return "Bu sesli oda şu an kilitli."
        viewer_account = {"username": username, "role": account_role}
        if row and not _overwrites_bypass(member, viewer_account) and explicit_perm(row, member, "view") is False:
            return "Bu sesli odaya erişim yetkiniz yok."
        limit = int((row or {}).get("max_users") or (row or {}).get("user_limit") or 0)
        if limit > 0 and self.voice_count(channel) >= limit and not can_manage:
            return f"Bu sesli oda dolu ({limit} kişi limiti)."
        return None

    def may_use(self, peer_id: str, channel: str) -> bool:
        from tools.communities import may_use_channel

        username, role = self._viewer(peer_id)
        if _community_key(channel):
            return bool(username) and may_use_channel(channel, username, role)
        if channel not in self.channels:
            return False
        # Ana sunucu: rol kısıtı varsa may_use_channel karar verir; boş liste = herkese açık.
        return may_use_channel(channel, username, role)

    def _channel_perm(self, peer_id: str, channel: str, perm: str, default: bool = True) -> bool:
        from tools.communities import actor_allows

        username, role = self._viewer(peer_id)
        return actor_allows(channel, username, role, perm, default=default)

    def visible_channels(self, username: str = "", role: str = "", peer_id: str = "") -> dict[str, list[dict[str, Any]]]:
        """Kişinin görebileceği kanallar: ana topluluk + üyesi olduğu toplulukların kanalları."""
        from tools.communities import default_blocked, may_use_channel

        if peer_id:
            username, role = self._viewer(peer_id)
        visible = {}
        for name, rows in self.channels.items():
            if (not _community_key(name) and not (username and default_blocked(username, role))) or (_community_key(name) and username and may_use_channel(name, username, role)):
                # İlk açılışta kanal başına son mesajlar; eskileri istenince (channel_page) gelir.
                from tools.communities import actor_allows

                page = list(rows[-WELCOME_MESSAGES:])
                if username and not actor_allows(name, username, role, "history", default=True):
                    page = []
                visible[name] = page
        return visible

    def __init__(self) -> None:
        self.peers: dict[str, dict[str, Any]] = {}
        self.sockets: dict[str, WebSocket] = {}
        self.conn_peer: dict[str, str] = {}
        self.peer_conns: dict[str, list[str]] = {}
        self.last_seen: dict[str, float] = {}
        self.user_peer: dict[str, str] = {}
        self.channels: dict[str, list[dict[str, Any]]] = {name: [] for name in CHANNELS}
        # Her topluluğun kendi 3D ofisi ve ofis ekranı vardır. `_office`, o an işlenen olayın ofisidir.
        self.screens: dict[str, dict[str, Any]] = {DEFAULT_OFFICE: _blank_media()}
        self._restored: set[str] = set()
        self._office = DEFAULT_OFFICE
        self._n = 0
        # Müzik Botu: sesli kanal anahtarı -> kuyruk ve çalma durumu (api/music_bot.py).
        self.music: dict[str, dict[str, Any]] = {}

    @contextmanager
    def _at(self, office: str):
        previous = self._office
        self._office = office or DEFAULT_OFFICE
        try:
            yield
        finally:
            self._office = previous

    def office_of(self, peer_id: str) -> str:
        return str((self.peers.get(peer_id) or {}).get("office") or DEFAULT_OFFICE)

    def in_office(self, office: str):
        return lambda peer_id: self.office_of(peer_id) == office

    @property
    def office_screen_state(self) -> dict[str, Any]:
        return self.media

    def load_persisted(self) -> None:
        from api.db import channel_state

        flush_writes()
        catalog, stored = channel_state()
        # Silinmiş kanallar geri gelmez: yalnız katalogdaki metin kanalları, sesli oda sohbeti ve topluluk kanalları.
        channels: dict[str, list[dict[str, Any]]] = {"room": []}
        for item in catalog:
            if item.get("kind") == "text" and item.get("name"):
                channels.setdefault(str(item["name"]), [])
        if not catalog:
            channels.update({name: [] for name in CHANNELS})
        for name, rows in stored.items():
            if name in channels or _community_key(name):
                channels[name] = list(rows[-MAX_MESSAGES:])
        self.channels = channels
        self.screens = {DEFAULT_OFFICE: _blank_media()}
        self._restored = set()
        self._restore_media(DEFAULT_OFFICE)

    def _screen_path(self, office: str):
        """Ofis ekranının kaydı. Topluluk lobisi: ekran.json; ses kanalı odası: ekran-<kanal>.json."""
        from tools.communities import DEFAULT_ID, ID_RE, split_channel_key
        from tools.workspace import scoped

        if ID_RE.fullmatch(office):
            return scoped(SCREEN_PATH, office)
        community_id, name = split_channel_key(office)
        safe = re.sub(r"[^a-z0-9-]", "-", name.lower())[:40] or "oda"
        return scoped(SCREEN_PATH.parent / f"ekran-{safe}.json", community_id if ID_RE.fullmatch(community_id) else DEFAULT_ID)

    def _restore_media(self, office: str) -> None:
        """Yeniden başlatmadan önce o ofiste oynayan YouTube yayınını geri yükler."""
        from tools.json_store import read_json

        self._restored.add(office)
        try:
            saved = read_json(self._screen_path(office))
        except Exception:
            return
        if isinstance(saved, dict) and saved.get("mode") == "youtube" and YOUTUBE_ID.fullmatch(str(saved.get("video_id") or "")):
            self.screens[office] = saved

    def _persist_media(self) -> None:
        from tools.json_store import save_json_safe

        store_later(save_json_safe, self._screen_path(self._office), copy.deepcopy(self.media))

    def ensure_text_channel(self, name: str) -> None:
        if name and name not in self.channels:
            self.channels[name] = []

    def catalog_view(self, peer_id: str = "", username: str = "", role: str = "") -> list[dict[str, str]]:
        # Ana topluluktan dışlanan (davet kodsuz kayıt) kullanıcıya ana topluluğun kanal listesi gönderilmez.
        if peer_id or username:
            from tools.communities import default_blocked

            if peer_id:
                username, role = self._viewer(peer_id)
            if default_blocked(username, role):
                return []
        try:
            from api.db import list_channels

            return list_channels()
        except Exception:
            return [
                {"name": "genel", "label": "genel", "kind": "text", "is_locked": False, "allowed_roles": [], "max_users": 0},
                {"name": "projeler", "label": "projeler", "kind": "text", "is_locked": False, "allowed_roles": [], "max_users": 0},
                {"name": "room", "label": "Genel", "kind": "voice", "is_locked": False, "allowed_roles": [], "max_users": 0},
            ]

    @property
    def media(self) -> dict[str, Any]:
        office = self._office
        if office not in self._restored:
            self.screens.setdefault(office, _blank_media())
            self._restore_media(office)
        return self.screens.setdefault(office, _blank_media())

    @media.setter
    def media(self, value: dict[str, Any]) -> None:
        self.screens[self._office] = value
        self._persist_media()

    def reset(self) -> None:
        self.peers.clear()
        self.sockets.clear()
        self.conn_peer.clear()
        self.peer_conns.clear()
        self.last_seen.clear()
        self.user_peer.clear()
        self.channels = {name: [] for name in CHANNELS}
        self._office = DEFAULT_OFFICE
        self.media = _blank_media()
        self.screens = {DEFAULT_OFFICE: self.screens[DEFAULT_OFFICE]}
        self._restored = {DEFAULT_OFFICE}
        self._n = 0
        for state in self.music.values():
            state["gen"] += 1
        self.music = {}
        try:
            self.load_persisted()
        except Exception:
            pass

    def peer_view(self, peer_id: str) -> dict[str, Any]:
        peer = self.peers[peer_id]
        return {
            "id": peer_id,
            "userId": peer.get("user_id") or "",
            "name": peer["name"],
            "title": peer["title"],
            "status": peer["status"],
            "x": peer["x"],
            "z": peer["z"],
            "yaw": peer["yaw"],
            "sitting": peer["sitting"],
            "lounge": bool(peer.get("lounge")) and bool(peer["sitting"]),
            "state": peer.get("state") or ("sit" if peer["sitting"] else "stand"),
            "speaking": peer["speaking"],
            "muted": bool(peer.get("muted")),
            "scene": _scene(peer.get("room_id") or peer.get("scene")),
            "deaf": bool(peer.get("deaf")),
            "voice": peer["voice"],
            "voiceChannel": str(peer.get("voice_channel") or "") if peer["voice"] else "",
            "camera": bool(peer.get("camera")) and peer["voice"],
            "serverMuted": bool(peer.get("server_muted")) and peer["voice"],
            "serverDeaf": bool(peer.get("server_deaf")) and peer["voice"],
            "role": str(peer.get("role") or ""),
            "office": str(peer.get("office") or DEFAULT_OFFICE),
            "roomId": _scene(peer.get("room_id") or peer.get("scene")),
            "avatar": str(peer.get("avatar") or ""),
            "style": dict(peer.get("style") or {}),
            "appearance": dict(peer.get("appearance") or {}),
            "activity": dict(peer["activity"]) if isinstance(peer.get("activity"), dict) else None,
        }

    def media_view(self, office: str | None = None) -> dict[str, Any]:
        if office is not None and office != self._office:
            with self._at(office):
                return self.media_view()
        view = dict(self.media)
        view["is_playing"] = bool(view.get("is_playing") if "is_playing" in view else view.get("playing"))
        view["isPlaying"] = view["is_playing"]
        if view.get("mode") == "youtube":
            live = live_position(self.media)
            view["type"] = "youtube"
            view["position_sec"] = live
            view["currentTime"] = live
            view["playing"] = view["is_playing"]
            if view["is_playing"] and self.media.get("started_at"):
                view["timestamp"] = playback_offset(float(self.media["started_at"]))
            else:
                view["timestamp"] = int(live)
        return view

    def snapshot(self, username: str = "", role: str = "") -> dict[str, Any]:
        return {
            "peers": [self.peer_view(peer_id) for peer_id in self.peers],
            "channels": self.visible_channels(username, role),
            "catalog": self.catalog_view(username=username, role=role),
            "media": self.media_view(),
        }

    def admit(self, payload: Any, user_id: str = "", user_key: str = "") -> tuple[str, str, bool]:
        """Dönüş: kişi kimliği, soket kimliği, yeni kişi mi.

        Aynı `user_key` ile gelen ek sekmeler yeni avatar açmaz.
        """
        if not isinstance(payload, dict) or payload.get("type") != "hello":
            return "", "", False
        name = _label(payload.get("name"), 48)
        if not name:
            return "", "", False
        title = _label(payload.get("title"), 40) or "Ekip"
        status = payload.get("status") if payload.get("status") in STATUSES else "online"
        self._n += 1
        conn_id = f"c{self._n}"
        if user_key and self.user_peer.get(user_key) in self.peers:
            peer_id = self.user_peer[user_key]
            if len(self.peer_conns.get(peer_id, [])) >= 8:
                return "", "", False
            peer = self.peers[peer_id]
            peer["name"] = name
            peer["title"] = title
            peer["status"] = status
            return peer_id, conn_id, False
        if len(self.peers) >= MAX_PEERS:
            return "", "", False
        peer_id = f"p{self._n}"
        taken = {(round(peer["x"], 2), round(peer["z"], 2)) for peer in self.peers.values()}
        spawn_x, spawn_z = _spawn_for(user_key or name, taken)
        self.peers[peer_id] = {
            "user_id": user_id,
            "user_key": user_key,
            "name": name,
            "title": title,
            "status": status,
            "x": spawn_x,
            "z": spawn_z,
            "yaw": 3.1416,
            "sitting": False,
            "speaking": False,
            "muted": False,
            "deaf": False,
            "voice": False,
            "activity": None,
            "room_id": "main",
            "scene": "main",
            "office": DEFAULT_OFFICE,
        }
        if user_key:
            self.user_peer[user_key] = peer_id
        return peer_id, conn_id, True

    def touch(self, conn_id: str) -> None:
        self.last_seen[conn_id] = time.monotonic()

    def stale_conns(self, now: float | None = None) -> list[str]:
        moment = time.monotonic() if now is None else now
        return [conn_id for conn_id in list(self.sockets) if moment - self.last_seen.get(conn_id, moment) > STALE_AFTER]

    async def sweep(self) -> None:
        """Ölü bağlantıları bırakır: kişi odadan / sesli kanaldan düşer, herkes 'peer-left' alır."""
        stale = self.stale_conns()
        if not stale:
            return
        sockets = [self.sockets.get(conn_id) for conn_id in stale]
        await self._drop(stale)
        for socket in sockets:
            if socket is None:
                continue
            try:
                await socket.close(code=1001)
            except Exception:
                continue

    def attach(self, conn_id: str, peer_id: str, websocket: WebSocket) -> None:
        self.touch(conn_id)
        self.sockets[conn_id] = websocket
        self.conn_peer[conn_id] = peer_id
        conns = self.peer_conns.setdefault(peer_id, [])
        if conn_id not in conns:
            conns.append(conn_id)

    def detach_conn(self, conn_id: str) -> tuple[str, bool, bool]:
        """Soketi bırakır. Son soket kopunca kişi de odadan çıkar."""
        peer_id = self.conn_peer.pop(conn_id, "")
        self.sockets.pop(conn_id, None)
        self.last_seen.pop(conn_id, None)
        if not peer_id or peer_id not in self.peers:
            return "", False, False
        conns = self.peer_conns.get(peer_id, [])
        if conn_id in conns:
            conns.remove(conn_id)
        if conns:
            return peer_id, False, False
        self.peer_conns.pop(peer_id, None)
        user_key = str(self.peers[peer_id].get("user_key") or "")
        if user_key and self.user_peer.get(user_key) == peer_id:
            self.user_peer.pop(user_key, None)
        office = self.office_of(peer_id)
        left_voice = ""
        with self._at(office):
            peer = self.peers.get(peer_id) or {}
            if peer.get("voice"):
                left_voice = str(peer.get("voice_channel") or "")
            owned_media = self.media.get("from") == peer_id
            self.peers.pop(peer_id, None)
            if owned_media:
                self.media = _blank_media()
        if left_voice:
            self._schedule_temp_cleanup(left_voice)
        # Yayını kapanan ofisin kimliği (boş dize: yayın sahibi değildi).
        return peer_id, True, office if owned_media else ""

    def welcome(self, peer_id: str) -> dict[str, Any]:
        from api.music_bot import snapshot

        screen = self.media_view(self.office_of(peer_id))
        return {
            "type": "welcome",
            "self": self.peer_view(peer_id),
            "peers": [self.peer_view(item) for item in self.peers if item != peer_id],
            "channels": self.visible_channels(peer_id=peer_id),
            "catalog": self.catalog_view(peer_id),
            "media": screen,
            "office_screen_state": screen,
            "music": snapshot(self, peer_id),
            "games": __import__("api.table_games", fromlist=["get_table_games"]).get_table_games().snapshot(),
        }

    def apply(self, peer_id: str, payload: Any) -> dict[str, Any] | None:
        if peer_id not in self.peers or not isinstance(payload, dict):
            return None
        office = self.office_of(peer_id)
        with self._at(office):
            outcome = self._apply(peer_id, payload)
        # Ofis içi olaylar (hareket, ekran) yalnız aynı ofistekilere gider.
        if outcome and outcome.get("type") in OFFICE_EVENTS and not outcome.get("_direct"):
            outcome["_office"] = office
        return outcome

    def may_enter_office(self, peer_id: str, target: str) -> bool:
        """3D oda anahtarı: topluluk lobisi (topluluk kimliği) ya da bir sesli kanal.
        Her sesli kanalın kendi odası vardır; yalnız o kanala girebilenler girer."""
        from tools.communities import ID_RE, is_member_username

        if ID_RE.fullmatch(target):
            if target == DEFAULT_OFFICE:
                return True
            username, role = self._viewer(peer_id)
            return bool(username) and is_member_username(target, username, role)
        return self.may_join_voice(peer_id, target)

    def enter_office(self, peer_id: str, community_id: str) -> dict[str, Any] | None:
        """Kişiyi bir 3D odaya taşır (topluluk lobisi ya da sesli kanal odası)."""
        target = str(community_id or DEFAULT_OFFICE)[:80]
        if not target:
            return None
        if not self.may_enter_office(peer_id, target):
            return {"type": "error", "detail": "Bu 3D odaya giremezsiniz.", "_direct": True}
        previous = self.office_of(peer_id)
        peer = self.peers[peer_id]
        peer["office"] = target
        if previous != target:
            peer["sitting"] = False
            peer["state"] = "stand"
            with self._at(previous):
                if self.media.get("from") == peer_id:
                    self.media = _blank_media()
        return {"type": "peer", "peer": self.peer_view(peer_id), "_screen": target}

    def _apply(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        kind = payload.get("type")
        if kind == "office":
            return self.enter_office(peer_id, str(payload.get("room") or payload.get("community") or ""))
        if kind == "pose":
            peer = self.peers[peer_id]
            peer["x"] = round(_clamp(payload.get("x"), ROOM_X, peer["x"]), 3)
            peer["z"] = round(_clamp(payload.get("z"), ROOM_Z, peer["z"]), 3)
            peer["yaw"] = round(_clamp(payload.get("yaw"), (-7, 7), peer["yaw"]), 3)
            state = payload.get("state")
            if state in {"walk", "sit", "stand"}:
                peer["state"] = state
                peer["sitting"] = state == "sit"
            else:
                peer["sitting"] = bool(payload.get("sitting"))
                peer["state"] = "sit" if peer["sitting"] else peer.get("state") or "stand"
            # Armut koltukta (elinde kontrolcüyle) oturuyorsa diğerleri de bunu görür.
            peer["lounge"] = bool(payload.get("lounge")) and bool(peer["sitting"])
            peer["speaking"] = bool(payload.get("speaking"))
            peer["muted"] = bool(payload.get("muted"))
            # 3D oda (roomId / scene): aynı ofiste farklı odadakiler birbirini görmez.
            raw_room = payload.get("roomId") or payload.get("room_id") or payload.get("scene")
            if raw_room is not None and str(raw_room).strip() != "":
                room = _scene(raw_room)
                peer["room_id"] = room
                peer["scene"] = room
            return {"type": "pose", **self._motion(peer_id)}
        if kind == "pc_game":
            # Oyun Odası bilgisayarında oynanan mini oyunun canlı karesi: yalnız aynı ofise gider,
            # sunucuda saklanmaz. view None ise masa bekleme ekranına döner.
            desk = payload.get("desk")
            view = payload.get("view")
            if not isinstance(desk, int) or not 0 <= desk < 16:
                return None
            if view is not None:
                if not isinstance(view, dict) or len(json.dumps(view, separators=(",", ":"))) > PC_GAME_MAX:
                    return None
            return {"type": "pc_game", "id": peer_id, "desk": desk, "scene": _scene(payload.get("scene")), "view": view}
        if kind == "voice":
            peer = self.peers[peer_id]
            wanted = bool(payload.get("voice"))
            previous = str(peer.get("voice_channel") or "") if peer.get("voice") else ""
            if wanted:
                channel = str(payload.get("channel") or "room")
                denied = self.voice_join_denied(peer_id, channel)
                if denied:
                    return {"type": "error", "detail": denied, "_direct": True}
                peer["voice_channel"] = channel
            else:
                peer["voice_channel"] = ""
            peer["voice"] = wanted
            peer["camera"] = wanted and bool(payload.get("camera")) and not self.share_denied(peer_id)
            for field in ("muted", "deaf", "speaking"):
                if field in payload:
                    peer[field] = bool(payload.get(field))
            if wanted and previous != str(peer.get("voice_channel") or ""):
                peer["server_muted"] = peer["server_deaf"] = False  # sunucu susturması kanal değişince sıfırlanır
            if peer.get("server_muted"):
                peer["muted"] = True
            if peer.get("server_deaf"):
                peer["deaf"] = peer["muted"] = True
            if not peer["voice"]:
                peer["speaking"] = False
                peer["server_muted"] = peer["server_deaf"] = False
            left = previous and (not wanted or previous != str(peer.get("voice_channel") or ""))
            if left:
                self._schedule_temp_cleanup(previous)
            return {"type": "peer", "peer": self.peer_view(peer_id)}
        if kind == "profile":
            name = _label(payload.get("name"), 48)
            if name:
                self.peers[peer_id]["name"] = name
            title = _label(payload.get("title"), 40)
            if title:
                self.peers[peer_id]["title"] = title
            if payload.get("status") in STATUSES:
                self.peers[peer_id]["status"] = payload["status"]
            if "avatar" in payload:
                from api.auth import clean_avatar

                self.peers[peer_id]["avatar"] = clean_avatar(payload.get("avatar"))
            if "style" in payload:
                from api.auth import clean_style

                self.peers[peer_id]["style"] = clean_style(payload.get("style"))
            return {"type": "peer", "peer": self.peer_view(peer_id)}
        if kind in {"activity_update", "activity"}:
            from tools.game_activity import clean_activity

            clear = bool(payload.get("clear")) or payload.get("activity") is None and "game_name" not in payload and "name" not in payload
            raw = payload.get("activity") if isinstance(payload.get("activity"), dict) else payload
            activity = None if clear else clean_activity(raw, clear=False)
            username = str(self.peers[peer_id].get("user_id") or "")
            if activity and username:
                try:
                    from api.connections import shows_activity

                    if not shows_activity(username):
                        activity = None
                except Exception:
                    pass
            self.peers[peer_id]["activity"] = activity
            return {"type": "peer", "peer": self.peer_view(peer_id)}
        if kind == "ping":
            # İstemci t zaman damgasını geri alır; RTT = now - t.
            return {
                "type": "screen_sync",
                "t": payload.get("t"),
                "office_screen_state": self.media_view(),
                "_direct": True,
            }
        if kind == "game":
            from api.table_games import get_table_games

            return get_table_games().handle(peer_id, self.peers.get(peer_id) or {}, payload)
        if kind == "screen_control":
            return self._screen_control(peer_id, payload)
        if kind == "chat":
            return self._chat(peer_id, payload)
        if kind == "delete_message":
            return self._delete_message(peer_id, payload)
        if kind == "edit_message":
            return self._edit_message(peer_id, payload)
        if kind == "react":
            return self._react(peer_id, payload)
        if kind == "typing":
            channel = str(payload.get("channel") or "")
            if not self.may_use(peer_id, channel):
                return None
            return {
                "type": "typing",
                "channel": channel,
                "id": peer_id,
                "name": self.peers[peer_id]["name"],
                "typing": bool(payload.get("typing")),
            }
        if payload.get("action") == "screen_media" or kind in {"media", "youtube", "media_sync", "screen_media", "media_update"}:
            return self._media(peer_id, payload)
        if kind == "signal":
            target = str(payload.get("to") or "")
            data = payload.get("data")
            if target not in self.peer_conns or target == peer_id or not self.peer_conns[target] or not isinstance(data, dict):
                return None
            # Ses / kamera / ekran paylaşımı bağlantısı yalnız aynı sesli kanaldaki iki kişi arasında kurulur:
            # sesli kanalda olmayan biri odanın yayınını ve sesini hiçbir şekilde alamaz.
            if not self.same_voice_room(peer_id, target):
                return None
            if _sdp_sends_video(data) and self.share_denied(peer_id):
                return {"type": "bot_notice", "text": "Bu sunucuda ekran paylaşımı ve kamera yetkiniz yok.", "ok": False, "_direct": True}
            return {"type": "signal", "to": target, "from": peer_id, "data": data}
        if kind == "voice_mod":
            return self._voice_mod(peer_id, payload)
        return None

    def _voice_community(self, peer_id: str) -> str:
        """Kişinin bulunduğu topluluk sesli kanalının topluluğu; DM / ofis odası için boş."""
        peer = self.peers.get(peer_id) or {}
        channel = str(peer.get("voice_channel") or "") if peer.get("voice") else ""
        if not channel or channel == "room" or channel.startswith("dm:"):
            return ""
        from tools.communities import split_channel_key

        return split_channel_key(channel)[0]

    def share_denied(self, peer_id: str) -> bool:
        """Rolünde 'ekran paylaşımı ve kamera' yetkisi yoksa True (yalnız topluluk sesli kanallarında)."""
        community = self._voice_community(peer_id)
        if not community:
            return False
        from tools.communities import lacks

        username, role = self._viewer(peer_id)
        return bool(username) and lacks(community, {"username": username, "role": role}, "share_screen")

    def _voice_mod(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        """Sesli kanal moderasyonu (moderate_voice): sustur / sağırlaştır / kanaldan at / taşı."""
        from tools.communities import load, member_role, split_channel_key

        def deny(text: str) -> dict[str, Any]:
            return {"type": "bot_notice", "text": text, "ok": False, "_direct": True}

        action = str(payload.get("action") or "")
        target = str(payload.get("target") or "")
        if action not in {"mute", "unmute", "deafen", "undeafen", "disconnect", "move"} or target == peer_id or target not in self.peers:
            return None
        community = self._voice_community(peer_id)
        if not community or not self.same_voice_room(peer_id, target):
            return deny("Önce aynı sesli kanalda olmalısınız.")
        doc = load(community)
        username, role = self._viewer(peer_id)
        victim_name, victim_role = self._viewer(target)
        actor = member_role(doc, {"username": username, "role": role}) if doc else None
        victim = member_role(doc, {"username": victim_name, "role": victim_role}) if doc else None
        if actor is None or "moderate_voice" not in (actor.get("permissions") or []) and actor.get("id") != "owner":
            return deny("Sesli kanal moderasyonu yetkiniz yok.")
        if victim is not None and (victim.get("id") == "owner" or int(victim.get("rank") or 0) >= int(actor.get("rank") or 0)):
            return deny("Kendi rolünüze eşit ya da üstündeki birine uygulayamazsınız.")
        peer = self.peers[target]
        previous = str(peer.get("voice_channel") or "")
        tell: dict[str, Any] | None = None
        if action in {"mute", "unmute"}:
            on = action == "mute"
            peer["server_muted"] = on
            if on:
                peer["muted"] = True
            tell = {"type": "voice_forced", "muted": on, "deaf": bool(peer.get("server_deaf"))}
        elif action in {"deafen", "undeafen"}:
            on = action == "deafen"
            peer["server_deaf"] = on
            if on:
                peer["deaf"] = peer["muted"] = True
            tell = {"type": "voice_forced", "muted": bool(peer.get("server_muted")) or on, "deaf": on}
        elif action == "disconnect":
            peer.update(voice=False, voice_channel="", camera=False, speaking=False, server_muted=False, server_deaf=False)
            tell = {"type": "voice_kicked", "reason": "Sesli kanaldan çıkarıldınız."}
        else:  # move
            dest = str(payload.get("channel") or "")
            if not dest or dest == previous or split_channel_key(dest)[0] != community:
                return deny("Geçersiz hedef kanal.")
            denied = self.voice_join_denied(target, dest)
            if denied:
                return deny(denied)
            peer["voice_channel"] = dest
            peer["server_muted"] = peer["server_deaf"] = False
            tell = {"type": "voice_moved", "channel": dest}
        if previous and (not peer.get("voice") or previous != str(peer.get("voice_channel") or "")):
            self._schedule_temp_cleanup(previous)
        return {"type": "peer", "peer": self.peer_view(target), "_tell": {"to": target, "event": tell}}

    def same_voice_room(self, one: str, two: str) -> bool:
        first, second = self.peers.get(one) or {}, self.peers.get(two) or {}
        if not first.get("voice") or not second.get("voice"):
            return False
        room = str(first.get("voice_channel") or "room")
        return bool(room) and room == str(second.get("voice_channel") or "room")

    def _motion(self, peer_id: str) -> dict[str, Any]:
        peer = self.peers[peer_id]
        return {
            "id": peer_id,
            "x": peer["x"],
            "z": peer["z"],
            "yaw": peer["yaw"],
            "sitting": peer["sitting"],
            "lounge": bool(peer.get("lounge")) and bool(peer["sitting"]),
            "state": peer.get("state") or ("sit" if peer["sitting"] else "stand"),
            "speaking": peer["speaking"],
            "muted": bool(peer.get("muted")),
            "scene": _scene(peer.get("room_id") or peer.get("scene")),
            "roomId": _scene(peer.get("room_id") or peer.get("scene")),
        }

    def _chat(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        channel = str(payload.get("channel") or "")
        if not self.may_use(peer_id, channel):
            return {"type": "error", "detail": "Bu kanala erişim yetkiniz yok.", "_direct": True}
        self.ensure_text_channel(channel)
        text = _label(payload.get("text"), 500)
        agent = bool(payload.get("agent"))
        if not agent and not self._channel_perm(peer_id, channel, "send"):
            from tools.bot_system import command_open_without_send
            from tools.communities import split_channel_key

            community_id, _ = split_channel_key(channel)
            # Mesaj kapalı: düz yazı düşer, bu kanalda açık botun komutu (/randevu) geçer.
            if payload.get("attachments") or not command_open_without_send(community_id, channel, text):
                err = {
                    "type": "error",
                    "detail": "Bu kanalda normal mesaj yok. Yalnız bot komutları kullanılabilir.",
                    "_direct": True,
                }
                nonce = str(payload.get("nonce") or "")[:32]
                if nonce:
                    err["nonce"] = nonce
                return err
        if not agent and payload.get("attachments") and not self._channel_perm(peer_id, channel, "attach"):
            return {"type": "error", "detail": "Bu kanalda dosya ekleme izniniz yok.", "_direct": True}
        if not agent and text and not self._channel_perm(peer_id, channel, "mention"):
            import re

            if re.search(r"@(everyone|here)\b", text, re.IGNORECASE):
                return {"type": "error", "detail": "Bu kanalda @everyone ve @here kullanamazsınız.", "_direct": True}
        attachments: list[dict[str, Any]] = []
        if not agent and payload.get("attachments"):
            from tools.attachments import resolve_for_message

            attachments = resolve_for_message(payload.get("attachments"), str(self.peers[peer_id].get("user_id") or ""))
        if not text and not attachments:
            return None
        item = {
            "channel": channel,
            "id": peer_id,
            "name": "Ajan" if agent else self.peers[peer_id]["name"],
            "text": text,
            "mentions": [] if agent else mentions_in(text),
            "user_mentions": {} if agent else detect_user_mentions(text),
            "agent": agent,
            "at": _now(),
            "mid": secrets.token_hex(8),
            "user": self._viewer(peer_id)[0],
        }
        if attachments:
            item["attachments"] = attachments
        if agent:
            item["name"] = _label(payload.get("name"), 48) or "Ajan"
        rows = self.channels[channel]
        reply_mid = str(payload.get("reply_to") or "")[:32]
        if reply_mid and not agent:
            # Yanıt: alıntı, kaynak mesaj silinse de okunabilsin diye kısa bir kopya olarak saklanır.
            source = next((row for row in rows if row.get("mid") == reply_mid), None)
            if source is not None:
                item["reply_to"] = {
                    "mid": reply_mid,
                    "name": str(source.get("name") or ""),
                    "user": str(source.get("user") or ""),
                    "text": str(source.get("text") or "")[:140] or ("📎 Ek" if source.get("attachments") else ""),
                }
        rows.append(item)
        del rows[:-MAX_MESSAGES]
        from api.db import save_message

        store_later(save_message, dict(item))
        event = {"type": "chat", **item}
        # İstemcinin iyimser (hemen gösterilen) mesajını gerçek kayıtla eşleştirmesi için.
        nonce = str(payload.get("nonce") or "")[:32]
        if nonce:
            event["nonce"] = nonce
        return event

    def channel_page(self, username: str, role: str, channel: str, before: str = "", limit: int = 50) -> list[dict[str, Any]] | None:
        """Bir kanalın mesajları (en yeniden geriye `limit` kadar); erişim yoksa None."""
        from tools.communities import may_use_channel

        if _community_key(channel):
            if not username or not may_use_channel(channel, username, role):
                return None
        elif channel not in self.channels or not may_use_channel(channel, username, role):
            return None
        from tools.communities import actor_allows

        if username and not actor_allows(channel, username, role, "history", default=True):
            return []
        rows = self.channels.get(channel) or []
        if before:
            index = next((position for position, row in enumerate(rows) if row.get("mid") == before), len(rows))
            rows = rows[:index]
        return list(rows[-max(1, min(limit, 100)):])

    def _delete_message(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        """Kişi kendi mesajını, "mesaj silme" yetkisi olan o topluluktaki herhangi bir mesajı silebilir."""
        from tools.communities import may_delete_message

        channel = str(payload.get("channel") or "")
        mid = str(payload.get("mid") or "")
        if not mid or not self.may_use(peer_id, channel):
            return None
        rows = self.channels.get(channel) or []
        item = next((row for row in rows if row.get("mid") == mid), None)
        if item is None:
            return None
        username, role = self._viewer(peer_id)
        own = bool(username) and str(item.get("user") or "").casefold() == username.casefold() and not item.get("agent")
        from tools.communities import channel_row, explicit_perm, load, member_role, split_channel_key

        account = {"username": username, "role": role}
        community_id, _ = split_channel_key(channel)
        doc = load(community_id)
        member = member_role(doc, account) if doc else None
        decision = explicit_perm(channel_row(channel), member, "manage_msg")
        if not own and (decision is False or (decision is not True and not may_delete_message(channel, username, role))):
            return {"type": "error", "detail": "Bu mesajı silme yetkiniz yok.", "_direct": True}
        rows.remove(item)
        if not own and username:
            from tools.communities import log_event

            author = str(item.get("user") or item.get("name") or "")
            log_event(community_id, "message_delete", "members", {"username": username, "name": str((self.peers.get(peer_id) or {}).get("name") or username)}, "@" + author,
                      f"{(self.peers.get(peer_id) or {}).get('name') or username}, @{author} kullanıcısının mesajını sildi (#{channel.split(':')[-1]})", {"kanal": channel})
        from api.db import delete_message

        store_later(delete_message, channel, mid)
        return {"type": "message_deleted", "channel": channel, "mid": mid}

    def _find_message(self, peer_id: str, payload: dict[str, Any]) -> tuple[str, dict[str, Any]] | None:
        channel = str(payload.get("channel") or "")
        mid = str(payload.get("mid") or "")
        if not mid or not self.may_use(peer_id, channel):
            return None
        item = next((row for row in self.channels.get(channel) or [] if row.get("mid") == mid), None)
        return (channel, item) if item is not None else None

    def _edit_message(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        """Yalnız kendi (insan) mesajını düzenleyebilirsin; "(düzenlendi)" etiketi edited_at ile gelir."""
        found = self._find_message(peer_id, payload)
        if found is None:
            return None
        channel, item = found
        username = self._viewer(peer_id)[0]
        if item.get("agent") or not username or str(item.get("user") or "").casefold() != username.casefold():
            return {"type": "error", "detail": "Yalnız kendi mesajını düzenleyebilirsin.", "_direct": True}
        text = _label(payload.get("text"), 500)
        if not text and not item.get("attachments"):
            return {"type": "error", "detail": "Mesaj boş olamaz.", "_direct": True}
        if text == item.get("text"):
            return None
        item["text"] = text
        item["mentions"] = mentions_in(text)
        item["user_mentions"] = detect_user_mentions(text)
        item["edited_at"] = _now()
        from api.db import update_message

        store_later(update_message, channel, item["mid"], {"text": text, "edited_at": item["edited_at"]})
        return {"type": "message_updated", "channel": channel, "mid": item["mid"], "text": text,
                "edited_at": item["edited_at"], "user_mentions": item["user_mentions"]}

    def _react(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        """Tepki aç/kapa: reactions = {emoji: [kişi anahtarları]}."""
        found = self._find_message(peer_id, payload)
        if found is None:
            return None
        channel, item = found
        emoji = " ".join(str(payload.get("emoji") or "").split())[:16]
        if not emoji or any(char.isalnum() for char in emoji):
            return None
        username = self._viewer(peer_id)[0]
        if not self._channel_perm(peer_id, channel, "react"):
            return {"type": "error", "detail": "Bu kanalda tepki ekleme izniniz yok.", "_direct": True}
        who = username or "~" + str(self.peers[peer_id].get("name") or peer_id)
        reactions = {key: list(value) for key, value in (item.get("reactions") or {}).items()}
        people = reactions.get(emoji, [])
        added = False
        if who in people:
            people.remove(who)
        else:
            if emoji not in reactions and len(reactions) >= 20:
                return None
            people.append(who)
            added = True
        if people:
            reactions[emoji] = people
        else:
            reactions.pop(emoji, None)
        item["reactions"] = reactions
        from api.db import update_message

        store_later(update_message, channel, item["mid"], {"reactions": reactions})
        if added and username:
            try:
                from tools.bot_system import installed_ids
                from tools.communities import apply_reaction_role, split_channel_key

                community_id, _ = split_channel_key(channel)
                if "bcd-role" in installed_ids(community_id):
                    apply_reaction_role(community_id, channel, item["mid"], emoji, username)
            except Exception:
                pass
        return {"type": "message_updated", "channel": channel, "mid": item["mid"], "reactions": reactions}

    def _media(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        kind = str(payload.get("type") or "")
        action = str(payload.get("action") or "")
        mode = payload.get("mode")
        video_id = str(payload.get("video_id") or payload.get("youtubeId") or "")
        if mode in {"web", "video", "embed", "webview"}:
            pass
        elif (
            kind in {"youtube", "screen_media", "media_update"}
            and mode not in {"board", "default", "share", "web", "video", "embed", "webview"}
            and payload.get("playing") is not False
            and video_id
        ):
            mode = "youtube"
        if kind == "media_sync" and payload.get("playing") is not False and video_id and mode not in {"web", "video", "embed", "webview"}:
            mode = "youtube"
        if action == "screen_media" and mode == "youtube":
            mode = "youtube"
        if mode == "default" or payload.get("playing") is False:
            self.media = _blank_media()
            if mode == "default":
                event = _board_event()
                event["action"] = "screen_media"
                event["mode"] = "default"
                return event
            return _board_event()
        if mode not in MEDIA_MODES:
            return None
        if mode == "youtube":
            youtube_id = video_id
            if not YOUTUBE_ID.fullmatch(youtube_id):
                return None
            stamp = _seconds(payload.get("timestamp"))
            url = _label(payload.get("url"), 240)
            if not url.startswith("https://"):
                url = "https://www.youtube.com/watch?v=" + youtube_id
            title = _label(payload.get("title"), 120) or "YouTube"
            started_at = time.time() - stamp
            host_id, host_name = self._host_identity(peer_id)
            self.media = {
                "type": "youtube",
                "mode": "youtube",
                "youtubeId": youtube_id,
                "video_id": youtube_id,
                "url": url,
                "title": title,
                "playing": True,
                "is_playing": True,
                "timestamp": stamp,
                "position_sec": float(stamp),
                "updated_at": time.time(),
                "started_at": started_at,
                "host_id": host_id,
                "host_name": host_name,
                "from": peer_id,
            }
            return {
                "type": "screen_media",
                "mode": "youtube",
                "video_id": youtube_id,
                "url": url,
                "youtubeId": youtube_id,
                "title": title,
                "playing": True,
                "is_playing": True,
                "timestamp": stamp,
                "position_sec": float(stamp),
                "updated_at": self.media["updated_at"],
                "started_at": started_at,
                "host_id": host_id,
                "host_name": host_name,
                "from": peer_id,
            }
        if mode in {"web", "video", "embed", "webview"}:
            url = _label(payload.get("url"), 500)
            if not url.startswith("https://"):
                return None
            title = _label(payload.get("title"), 120) or ("Video" if mode in {"video", "embed"} else "Web")
            host_id, host_name = self._host_identity(peer_id)
            self.media = {
                "type": mode,
                "mode": mode,
                "youtubeId": "",
                "video_id": "",
                "url": url,
                "title": title,
                "playing": True,
                "is_playing": True,
                "timestamp": 0,
                "position_sec": 0.0,
                "updated_at": time.time(),
                "started_at": time.time(),
                "host_id": host_id,
                "host_name": host_name,
                "from": peer_id,
            }
            return {
                "type": "screen_media",
                "action": "screen_media",
                "mode": mode,
                "url": url,
                "title": title,
                "playing": True,
                "is_playing": True,
                "timestamp": 0,
                "host_id": host_id,
                "host_name": host_name,
                "from": peer_id,
            }
        if mode == "share":
            self.media = {
                "mode": "share",
                "youtubeId": "",
                "video_id": "",
                "url": "",
                "title": "",
                "playing": True,
                "is_playing": True,
                "timestamp": 0,
                "from": peer_id,
            }
            return {
                "type": "screen_media",
                "action": "screen_media",
                "mode": "share",
                "playing": True,
                "is_playing": True,
                "from": peer_id,
            }
        self.media = _blank_media()
        return _board_event()

    def _host_identity(self, peer_id: str) -> tuple[str, str]:
        peer = self.peers.get(peer_id) or {}
        host_id = str(peer.get("user_id") or peer_id)
        return host_id, str(peer.get("name") or "")

    def _controls_screen(self, peer_id: str) -> bool:
        peer = self.peers.get(peer_id) or {}
        if str(peer.get("role") or "") in {"founder", "admin"}:
            return True
        host = str(self.media.get("host_id") or "")
        user_id = str(peer.get("user_id") or "")
        return bool(host) and (host == peer_id or (user_id and host == user_id))

    def _screen_control(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        if self.media.get("mode") != "youtube":
            return None
        if not self._controls_screen(peer_id):
            return None
        action = str(payload.get("action") or "")
        if action not in {"play", "pause", "seek"}:
            return None
        try:
            current = float(payload.get("current_time") if payload.get("current_time") is not None else 0)
        except (TypeError, ValueError):
            current = 0.0
        current = max(0.0, min(current, 86_400.0))
        now = time.time()
        self.media["position_sec"] = current
        self.media["updated_at"] = now
        self.media["timestamp"] = int(current)
        self.media["started_at"] = now - current
        if action == "pause":
            self.media["is_playing"] = False
            self.media["playing"] = False
        elif action == "play":
            self.media["is_playing"] = True
            self.media["playing"] = True
        self._persist_media()
        return {"type": "screen_sync", "action": action, "office_screen_state": self.media_view()}

    def publish_screen(self, payload: dict[str, Any], office: str = DEFAULT_OFFICE) -> dict[str, Any] | None:
        """HTTP yedeği: açık bir soket olmasa da o ofisin ekranını günceller."""
        if not isinstance(payload, dict):
            return None
        with self._at(office):
            return self._media("http", payload)

    async def send_to(self, peer_id: str, event: dict[str, Any]) -> None:
        conns = self.peer_conns.get(peer_id) or []
        if not conns:
            return
        conn_id = conns[0]
        socket = self.sockets.get(conn_id)
        if socket is None:
            return
        try:
            await socket.send_json(event)
        except Exception:
            await self._drop([conn_id])

    async def broadcast(self, event: dict[str, Any], skip: str = "", audience=None) -> None:
        failed: list[str] = []
        for conn_id, socket in list(self.sockets.items()):
            if skip and self.conn_peer.get(conn_id) == skip:
                continue
            if audience is not None and not audience(self.conn_peer.get(conn_id, "")):
                continue
            try:
                await socket.send_json(event)
            except Exception:
                failed.append(conn_id)
        if failed:
            await self._drop(failed)

    async def _drop(self, conn_ids: list[str]) -> None:
        """Gönderimi başarısız soketleri bırakır; son soketi kopan kişiyi herkese bildirir."""
        gone: list[tuple[str, bool]] = []
        for conn_id in conn_ids:
            peer_id, removed, owned_media = self.detach_conn(conn_id)
            if removed and peer_id:
                gone.append((peer_id, owned_media))
        for peer_id, owned_media in gone:
            await self.broadcast({"type": "peer-left", "id": peer_id})
            if owned_media:
                await self.broadcast(_board_event(), audience=self.in_office(owned_media))

    def user_statuses(self) -> dict[str, str]:
        """Hesap -> çevrimiçi durumu (online / idle / busy); görünmez kişi çevrimdışı görünür."""
        out: dict[str, str] = {}
        for peer in self.peers.values():
            user = str(peer.get("user_id") or "").casefold()
            if not user:
                continue
            status = str(peer.get("status") or "online")
            out[user] = "offline" if status == "invisible" else ("busy" if status == "meeting" else status)
        return out

    def online_usernames(self) -> set[str]:
        return {str(peer.get("user_id") or "").casefold() for peer in self.peers.values() if peer.get("user_id")}

    async def notify_users(self, usernames: list[str], event: dict[str, Any]) -> None:
        """Yalnız verilen hesapların açık sekmelerine gönderir (özel mesaj, arkadaşlık)."""
        wanted = {str(name or "").casefold() for name in usernames if name}
        await self.broadcast(
            event,
            audience=lambda peer_id: str((self.peers.get(peer_id) or {}).get("user_id") or "").casefold() in wanted,
        )

    async def fanout_game(self, table_id: str, kick: bool = True) -> None:
        """Okey 101: her oturan oyuncuya kendi görünümü (eli dahil), diğerlerine eli olmayan görünüm gider."""
        from api.table_driver import get_driver
        from api.table_games import get_table_games

        games = get_table_games()
        table = games.tables.get(table_id)
        if not table:
            return
        seated = {seat["id"] for seat in table["players"] if seat and not seat.get("bot")}
        for peer_id in seated:
            await self.send_to(peer_id, {"type": "game", "action": "state", "table_id": table_id, "state": games.public_state(table_id, peer_id)})
        public = {"type": "game", "action": "state", "table_id": table_id, "state": games.public_state(table_id, "")}
        await self.broadcast(public, audience=lambda peer_id: peer_id not in seated)
        if kick:
            get_driver().kick(self, table_id)

    async def broadcast_community(self, community_id: str) -> None:
        """İstemcilere topluluk listesini yenilemelerini söyler; veri içermez."""
        await self.broadcast({"type": "community", "id": community_id})

    async def drop_from_community(self, community_id: str, username: str) -> None:
        # Çıkarılan kişi o topluluğun ofisindeyse ana ofise döner.
        for peer_id, peer in list(self.peers.items()):
            room = self.office_of(peer_id)
            if str(peer.get("user_id") or "").casefold() == str(username).casefold() and (room == community_id or room.startswith(community_id + ":")):
                moved = self.enter_office(peer_id, DEFAULT_OFFICE)
                if moved:
                    moved.pop("_screen", None)
                    await self.broadcast(moved)
        await self.broadcast(
            {"type": "community", "id": community_id, "removed": True},
            audience=lambda peer_id: str((self.peers.get(peer_id) or {}).get("user_id") or "").casefold() == str(username).casefold(),
        )

    def _channel_audience(self, key: str):
        """Kanal olayını görebilecekler: ana topluluk kanalı herkese, topluluk kanalı üyelerine."""
        if not _community_key(key):
            return None
        from tools.communities import is_member_username, split_channel_key

        community_id, _ = split_channel_key(key)

        def allowed(peer_id: str) -> bool:
            username, role = self._viewer(peer_id)
            return bool(username) and is_member_username(community_id, username, role)

        return allowed

    def _schedule_temp_cleanup(self, channel: str) -> None:
        """Geçici oda boşaldığında arka planda silinir."""
        if not channel or self.voice_count(channel) > 0:
            return
        import asyncio

        async def _run() -> None:
            await asyncio.sleep(0.4)
            if self.voice_count(channel) > 0:
                return
            from tools.communities import delete_empty_temp_channel

            removed = delete_empty_temp_channel(channel)
            if removed:
                community_id = str(removed.get("key") or channel).split(":")[0] if ":" in channel else ""
                await self.channel_removed(removed, community_id or "bcd")
                if community_id and community_id.startswith("c-"):
                    await self.broadcast_community(community_id)

        try:
            loop = asyncio.get_running_loop()
            loop.create_task(_run())
        except RuntimeError:
            return

    def _channel_payload(self, row: dict[str, Any]) -> dict[str, Any]:
        from tools.communities import CHANNEL_PUBLIC_KEYS

        payload = {
            key: row.get(key)
            for key in CHANNEL_PUBLIC_KEYS
            if key in row or key in {"key", "name", "label", "kind"}
        }
        payload.setdefault("is_locked", False)
        payload.setdefault("is_private", bool(payload.get("is_locked")))
        payload.setdefault("allowed_roles", [])
        payload.setdefault("max_users", 0)
        payload.setdefault("user_limit", payload.get("max_users") or 0)
        payload.setdefault("bitrate", 64)
        payload.setdefault("is_stage", False)
        payload.setdefault("is_temp_generator", False)
        payload.setdefault("is_temporary", False)
        payload.setdefault("owner_id", "")
        payload.setdefault("chat_enabled", True)
        payload.setdefault("overrides", {})
        return payload

    async def channel_renamed(self, row: dict[str, Any]) -> None:
        event = {"type": "channel_renamed", "channel": self._channel_payload(row)}
        await self.broadcast(event, audience=self._channel_audience(str(row.get("key") or "")))

    async def channel_updated(self, row: dict[str, Any]) -> None:
        """Kilit / rol / limit değişince tüm bağlı istemcilere anında yayınlanır."""
        event = {"type": "channel_updated", "channel": self._channel_payload(row)}
        await self.broadcast(event, audience=self._channel_audience(str(row.get("key") or "")))

    async def channel_removed(self, row: dict[str, Any], lobby: str = DEFAULT_OFFICE) -> None:
        """Silinen kanalın geçmişini bırakır; sesli kanalsa içindekilerin bağlantısını kapatır,
        3D odasındakileri topluluk lobisine taşır ve herkesin menüsünü günceller."""
        key = str(row.get("key") or "")
        audience = self._channel_audience(key)
        self.channels.pop(key, None)
        moved: list[dict[str, Any]] = []
        for peer_id, peer in list(self.peers.items()):
            changed = False
            if peer.get("voice") and str(peer.get("voice_channel") or "") == key:
                peer.update(voice=False, voice_channel="", camera=False, speaking=False)
                changed = True
            if self.office_of(peer_id) == key:
                peer["office"] = lobby
                peer["sitting"] = False
                peer["state"] = "stand"
                changed = True
            if changed:
                moved.append({"type": "peer", "peer": self.peer_view(peer_id)})
        self.screens.pop(key, None)
        if key in self.music:
            from api.music_bot import broadcast_state, stop_channel

            stop_channel(self, key)
            await broadcast_state(self, key)
        await self.broadcast(
            {"type": "channel_removed", "channel": {name: row.get(name) for name in ("key", "name", "label", "kind")}},
            audience=audience,
        )
        for event in moved:
            await self.broadcast(event)

    def _peers_of(self, username: str) -> list[str]:
        """Bir hesabın odadaki kişileri. Giriş kapalıyken (yerel kurucu) hesapsız kişiler."""
        from api.auth import LOCAL_USERNAME

        wanted = str(username or "").casefold()
        local = wanted == LOCAL_USERNAME.casefold()
        return [peer_id for peer_id, peer in self.peers.items()
                if str(peer.get("user_id") or "").casefold() == wanted or (local and not peer.get("user_id"))]

    async def update_appearance(self, username: str, appearance: dict[str, Any]) -> None:
        """Oda Karakteri değişince 3D sahnedeki avatar herkes için anında güncellenir."""
        for peer_id in self._peers_of(username):
            self.peers[peer_id]["appearance"] = dict(appearance)
            await self.broadcast({"type": "peer", "peer": self.peer_view(peer_id)})

    async def announce_profile(self, username: str) -> None:
        """Süs, bağlantı, gizlilik veya profil stili değişti: istemciler o kişinin kart önbelleğini tazeler."""
        await self.broadcast({"type": "profile_update", "username": str(username or "")})

    async def rename_user(self, old: str, new: str) -> None:
        """Kullanıcı adı değişince açık oturum ve hafızadaki mesaj sahipliği yeni ada geçer."""
        was = str(old or "").casefold()
        for peer_id in self._peers_of(old):
            peer = self.peers[peer_id]
            peer["user_id"] = new
            if peer.get("user_key"):
                self.user_peer.pop(peer["user_key"], None)
                peer["user_key"] = new.casefold()
                self.user_peer[peer["user_key"]] = peer_id
            await self.broadcast({"type": "peer", "peer": self.peer_view(peer_id)})
        for rows in self.channels.values():
            for row in rows:
                if str(row.get("user") or "").casefold() == was:
                    row["user"] = new

    async def kick(self, username: str) -> None:
        """Hesabı kapanan kişinin açık sekmelerini odadan düşürür."""
        peer_id = self.user_peer.get(str(username or "").casefold(), "")
        if not peer_id:
            return
        sockets = [self.sockets.get(conn_id) for conn_id in list(self.peer_conns.get(peer_id, []))]
        removed = False
        owned_media = ""
        for conn_id in list(self.peer_conns.get(peer_id, [])):
            _, gone, media = self.detach_conn(conn_id)
            removed = removed or gone
            owned_media = owned_media or media
        if removed:
            await self.broadcast({"type": "peer-left", "id": peer_id})
            if owned_media:
                await self.broadcast(_board_event(), audience=self.in_office(owned_media))
        for socket in sockets:
            if socket is None:
                continue
            try:
                await socket.close(code=1008)
            except Exception:
                continue


_hub = PresenceHub()


def get_hub() -> PresenceHub:
    return _hub


def reset_hub() -> None:
    _hub.reset()


_sweeper: dict[str, Any] = {"task": None}


def _ensure_sweeper(hub: PresenceHub) -> None:
    """Ölü bağlantı temizleyicisini (bir kez) başlatır."""
    import asyncio

    task = _sweeper.get("task")
    if task is not None and not task.done():
        return

    async def loop() -> None:
        while True:
            await asyncio.sleep(15)
            try:
                await get_hub().sweep()
            except Exception:
                logging.getLogger(__name__).exception("Ölü bağlantı temizliği başarısız")
            try:
                from api.events_bot import tick

                await tick(get_hub())
            except Exception:
                logging.getLogger(__name__).exception("Etkinlik botu zamanlayıcısı başarısız")

    try:
        _sweeper["task"] = asyncio.get_running_loop().create_task(loop())
    except RuntimeError:
        _sweeper["task"] = None


async def serve_office(websocket: WebSocket) -> None:
    await websocket.accept()
    hub = get_hub()
    conn_id = ""
    try:
        from api.auth import identity_from_scope

        account = identity_from_scope(websocket.scope)
        user_id = str(account["username"]) if account else ""
        user_key = user_id.casefold() if user_id else ""
        peer_id, conn_id, created = hub.admit(await websocket.receive_json(), user_id, user_key)
        if not peer_id:
            await websocket.send_json({"type": "error", "detail": "Geçerli bir çalışan adı gerekli."})
            await websocket.close(code=1008)
            return
        hub.attach(conn_id, peer_id, websocket)
        _ensure_sweeper(hub)
        if account and peer_id in hub.peers:
            from api.auth import clean_style

            hub.peers[peer_id]["role"] = str(account.get("role") or "")
            hub.peers[peer_id]["avatar"] = str(account.get("avatar") or "")
            hub.peers[peer_id]["style"] = clean_style(account.get("style"))
        if peer_id in hub.peers:
            from api.account import appearance_of
            from api.auth import effective_account

            hub.peers[peer_id]["appearance"] = appearance_of(effective_account(websocket.scope))
        await websocket.send_json(hub.welcome(peer_id))
        if created:
            await hub.broadcast({"type": "peer", "peer": hub.peer_view(peer_id)}, skip=peer_id)
        while True:
            message = await websocket.receive_json()
            hub.touch(conn_id)
            if isinstance(message, dict) and message.get("type") == "music":
                # YouTube çözümlemesi saniyeler sürer; kişinin diğer olaylarını bekletmez.
                from api.music_bot import handle_command, spawn

                spawn(handle_command(hub, peer_id, message))
                continue
            if isinstance(message, dict) and message.get("type") == "bot_action":
                from api.bot_system import handle_bot_action, spawn as bot_spawn

                bot_spawn(handle_bot_action(hub, peer_id, message))
                continue
            if isinstance(message, dict) and message.get("type") == "chat" and not message.get("agent"):
                from api.bot_system import lacks_permission, maybe_private_command
                from tools.communities import split_channel_key

                target = str(message.get("channel") or "")
                if target and target != "room" and lacks_permission(hub, peer_id, split_channel_key(target)[0], "send_messages"):
                    await websocket.send_json({"type": "bot_notice", "text": "Bu sunucuda mesaj gönderme yetkiniz yok.", "ok": False})
                    continue
                if target and target != "room":
                    from tools.communities import timeout_left

                    me_name, _ = hub._viewer(peer_id)
                    left = timeout_left(split_channel_key(target)[0], me_name) if me_name else 0
                    if left > 0:
                        await websocket.send_json({"type": "bot_notice", "text": f"Susturuldunuz: {max(1, int(left // 60) + 1)} dk sonra yazabilirsiniz.", "ok": False})
                        continue
                    from tools import automod
                    from tools.communities import log_event

                    verdict = automod.check(split_channel_key(target)[0], me_name, hub._viewer(peer_id)[1], target, str(message.get("text") or ""), bool(message.get("attachments"))) if me_name else None
                    if verdict:
                        shown = hub.peers.get(peer_id, {}).get("name") or me_name
                        log_event(split_channel_key(target)[0], "automod_" + verdict["verdict"], "members", {"name": "AutoMod", "username": ""}, "@" + me_name,
                                  f"AutoMod, @{me_name} kullanıcısının mesajını {'sansürledi' if verdict['verdict'] == 'censor' else 'engelledi'} ({verdict['rule']})",
                                  {"kural": verdict["rule"], "kullanıcı": shown, "kanal": target})
                        if verdict["verdict"] == "censor":
                            message["text"] = verdict["text"]
                        else:
                            await websocket.send_json({"type": "bot_notice", "text": "AutoMod: " + verdict["reason"], "ok": False})
                            continue
                # /randevu gibi gizli bot komutları kanala yazılmaz; yanıt yalnız yazana gider.
                if await maybe_private_command(hub, peer_id, message):
                    continue
            outcome = hub.apply(peer_id, message)
            if not outcome:
                continue
            tell = outcome.pop("_tell", None)
            if tell:
                await hub.send_to(str(tell["to"]), tell["event"])
            fan = outcome.pop("_fanout", None)
            if fan:
                await hub.fanout_game(str(fan))
                continue
            if outcome.pop("_direct", False):
                await websocket.send_json(outcome)
                continue
            if outcome.get("type") == "signal":
                target = str(outcome.pop("to"))
                await hub.send_to(target, outcome)
                continue
            office = outcome.pop("_office", None)
            screen = outcome.pop("_screen", None)
            if office is not None:
                await hub.broadcast(outcome, audience=hub.in_office(office))
                continue
            if screen is not None:
                await hub.broadcast(outcome)
                await websocket.send_json({"type": "screen_sync", "office_screen_state": hub.media_view(screen)})
                continue
            # "yazıyor" sinyali yazan kişinin kendi sekmelerine geri gönderilmez.
            # Topluluk kanallarının mesajları yalnız o topluluğun üyelerine gider.
            channel = str(outcome.get("channel") or "") if outcome.get("type") in {"chat", "typing", "message_deleted", "message_updated"} else ""
            audience = (lambda target: hub.may_use(target, channel)) if _community_key(channel) else None
            await hub.broadcast(outcome, skip=peer_id if outcome.get("type") == "typing" else "", audience=audience)
            if outcome.get("type") == "chat" and not outcome.get("agent"):
                from api.bot_system import maybe_handle_chat, spawn as bot_spawn

                bot_spawn(maybe_handle_chat(hub, peer_id, outcome))
    except (WebSocketDisconnect, RuntimeError, TypeError, ValueError, json.JSONDecodeError):
        return
    finally:
        if conn_id:
            removed_id, gone, owned_media = hub.detach_conn(conn_id)
            if gone and removed_id:
                await hub.broadcast({"type": "peer-left", "id": removed_id})
                if owned_media:
                    # Ekran sıfırlama: ofis filtresi bazı senaryolarda (sesli kanal / lobi)
                    # alıcıyı kaçırabiliyor; herkese gönderilir.
                    await hub.broadcast(_board_event())
                from api.table_games import get_table_games

                for event in get_table_games().detach_peer(removed_id):
                    if not event:
                        continue
                    fan = event.pop("_fanout", None)
                    if fan:
                        await hub.fanout_game(str(fan))
                    else:
                        await hub.broadcast(event)