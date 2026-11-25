"""Çalışan varlığı, ekip kanalları ve toplantı odası durumu.

Durum süreç belleğindedir. Testler `reset_hub` ile sıfırlar; canlı deftere yazılmaz.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

CHANNELS = ("genel", "projeler", "room")
STATUSES = ("online", "meeting", "busy")
MEDIA_MODES = ("board", "youtube", "share")
MENTIONS = (
    ("@yönetici", "supervisor"),
    ("@yonetici", "supervisor"),
    ("@arge", "rnd"),
    ("@finans", "finance"),
    ("@pazar", "market"),
)
YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{6,16}$")
ROOM_X = (-5.55, 5.55)
ROOM_Z = (-4.35, 4.25)
MAX_PEERS = 12
MAX_MESSAGES = 80


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _fold(value: str) -> str:
    text = value.casefold().replace("ı", "i")
    return text.replace("i\u0307", "i")


def _label(value: Any, limit: int) -> str:
    text = " ".join(str(value or "").split())
    text = "".join(char for char in text if char.isprintable())
    return text[:limit].strip()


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


def _clamp(value: Any, bounds: tuple[float, float], fallback: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    if number != number or number in (float("inf"), float("-inf")):
        return fallback
    return min(bounds[1], max(bounds[0], number))


class PresenceHub:
    def __init__(self) -> None:
        self.peers: dict[str, dict[str, Any]] = {}
        self.sockets: dict[str, WebSocket] = {}
        self.channels: dict[str, list[dict[str, Any]]] = {name: [] for name in CHANNELS}
        self.media: dict[str, str] = {"mode": "board", "youtubeId": "", "from": ""}
        self._n = 0

    def reset(self) -> None:
        self.peers.clear()
        self.sockets.clear()
        for rows in self.channels.values():
            rows.clear()
        self.media = {"mode": "board", "youtubeId": "", "from": ""}
        self._n = 0

    def peer_view(self, peer_id: str) -> dict[str, Any]:
        peer = self.peers[peer_id]
        return {
            "id": peer_id,
            "name": peer["name"],
            "title": peer["title"],
            "status": peer["status"],
            "x": peer["x"],
            "z": peer["z"],
            "yaw": peer["yaw"],
            "sitting": peer["sitting"],
            "speaking": peer["speaking"],
            "voice": peer["voice"],
        }

    def snapshot(self) -> dict[str, Any]:
        return {
            "peers": [self.peer_view(peer_id) for peer_id in self.peers],
            "channels": {name: list(rows) for name, rows in self.channels.items()},
            "media": dict(self.media),
        }

    def admit(self, payload: Any) -> str:
        if not isinstance(payload, dict) or payload.get("type") != "hello":
            return ""
        if len(self.peers) >= MAX_PEERS:
            return ""
        name = _label(payload.get("name"), 48)
        if not name:
            return ""
        title = _label(payload.get("title"), 40) or "Ekip"
        status = payload.get("status") if payload.get("status") in STATUSES else "online"
        self._n += 1
        peer_id = f"p{self._n}"
        slot = (self._n - 1) % 4
        self.peers[peer_id] = {
            "name": name,
            "title": title,
            "status": status,
            "x": round(-1.4 + slot * 0.85, 3),
            "z": 3.15,
            "yaw": 3.1416,
            "sitting": False,
            "speaking": False,
            "voice": False,
        }
        return peer_id

    def attach(self, peer_id: str, websocket: WebSocket) -> None:
        self.sockets[peer_id] = websocket

    def detach(self, peer_id: str) -> bool:
        owned_media = self.media.get("from") == peer_id
        self.peers.pop(peer_id, None)
        self.sockets.pop(peer_id, None)
        if owned_media:
            self.media = {"mode": "board", "youtubeId": "", "from": ""}
        return owned_media

    def welcome(self, peer_id: str) -> dict[str, Any]:
        return {
            "type": "welcome",
            "self": self.peer_view(peer_id),
            "peers": [self.peer_view(item) for item in self.peers if item != peer_id],
            "channels": {name: list(rows) for name, rows in self.channels.items()},
            "media": dict(self.media),
        }

    def apply(self, peer_id: str, payload: Any) -> dict[str, Any] | None:
        if peer_id not in self.peers or not isinstance(payload, dict):
            return None
        kind = payload.get("type")
        if kind == "pose":
            peer = self.peers[peer_id]
            peer["x"] = round(_clamp(payload.get("x"), ROOM_X, peer["x"]), 3)
            peer["z"] = round(_clamp(payload.get("z"), ROOM_Z, peer["z"]), 3)
            peer["yaw"] = round(_clamp(payload.get("yaw"), (-7, 7), peer["yaw"]), 3)
            peer["sitting"] = bool(payload.get("sitting"))
            peer["speaking"] = bool(payload.get("speaking"))
            return {"type": "pose", **self._motion(peer_id)}
        if kind == "voice":
            self.peers[peer_id]["voice"] = bool(payload.get("voice"))
            if not payload.get("voice"):
                self.peers[peer_id]["speaking"] = False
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
            return {"type": "peer", "peer": self.peer_view(peer_id)}
        if kind == "chat":
            return self._chat(peer_id, payload)
        if kind == "media":
            return self._media(peer_id, payload)
        if kind == "signal":
            target = str(payload.get("to") or "")
            data = payload.get("data")
            if target not in self.sockets or target == peer_id or not isinstance(data, dict):
                return None
            return {"type": "signal", "to": target, "from": peer_id, "data": data}
        return None

    def _motion(self, peer_id: str) -> dict[str, Any]:
        peer = self.peers[peer_id]
        return {
            "id": peer_id,
            "x": peer["x"],
            "z": peer["z"],
            "yaw": peer["yaw"],
            "sitting": peer["sitting"],
            "speaking": peer["speaking"],
        }

    def _chat(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        channel = payload.get("channel")
        if channel not in self.channels:
            return None
        text = _label(payload.get("text"), 500)
        if not text:
            return None
        agent = bool(payload.get("agent"))
        item = {
            "channel": channel,
            "id": peer_id,
            "name": "Ajan" if agent else self.peers[peer_id]["name"],
            "text": text,
            "mentions": [] if agent else mentions_in(text),
            "agent": agent,
            "at": _now(),
        }
        if agent:
            item["name"] = _label(payload.get("name"), 48) or "Ajan"
        rows = self.channels[channel]
        rows.append(item)
        del rows[:-MAX_MESSAGES]
        return {"type": "chat", **item}

    def _media(self, peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        mode = payload.get("mode")
        if mode not in MEDIA_MODES:
            return None
        youtube_id = ""
        if mode == "youtube":
            youtube_id = str(payload.get("youtubeId") or "")
            if not YOUTUBE_ID.fullmatch(youtube_id):
                return None
        self.media = {"mode": mode, "youtubeId": youtube_id, "from": peer_id}
        return {"type": "media", "mode": mode, "youtubeId": youtube_id, "from": peer_id}

    async def send_to(self, peer_id: str, event: dict[str, Any]) -> None:
        socket = self.sockets.get(peer_id)
        if socket is None:
            return
        try:
            await socket.send_json(event)
        except Exception:
            self.detach(peer_id)

    async def broadcast(self, event: dict[str, Any], skip: str = "") -> None:
        for peer_id, socket in list(self.sockets.items()):
            if peer_id == skip:
                continue
            try:
                await socket.send_json(event)
            except Exception:
                self.detach(peer_id)


_hub = PresenceHub()


def get_hub() -> PresenceHub:
    return _hub


def reset_hub() -> None:
    _hub.reset()


async def serve_office(websocket: WebSocket) -> None:
    await websocket.accept()
    hub = get_hub()
    peer_id = ""
    try:
        peer_id = hub.admit(await websocket.receive_json())
        if not peer_id:
            await websocket.send_json({"type": "error", "detail": "Geçerli bir çalışan adı gerekli."})
            await websocket.close(code=1008)
            return
        hub.attach(peer_id, websocket)
        await websocket.send_json(hub.welcome(peer_id))
        await hub.broadcast({"type": "peer", "peer": hub.peer_view(peer_id)}, skip=peer_id)
        while True:
            outcome = hub.apply(peer_id, await websocket.receive_json())
            if not outcome:
                continue
            if outcome.get("type") == "signal":
                target = str(outcome.pop("to"))
                await hub.send_to(target, outcome)
                continue
            await hub.broadcast(outcome)
    except (WebSocketDisconnect, RuntimeError, TypeError, ValueError, json.JSONDecodeError):
        return
    finally:
        if peer_id and peer_id in hub.peers:
            owned_media = hub.detach(peer_id)
            await hub.broadcast({"type": "peer-left", "id": peer_id})
            if owned_media:
                await hub.broadcast({"type": "media", "mode": "board", "youtubeId": "", "from": ""})
