"""Rust ön sunucusu ile hub arasındaki çoğullanmış bağlantı hattı.

Rust istemci WebSocket'lerini sonlandırır; hub (bellekte, Python) tek bir iç WebSocket
(`/internal/hub/link`) üzerinden tüm bağlantıların karelerini alıp gönderir. Hub bir olayı
birden çok bağlantıya yollarken olayı tek kez serileştirir, dağıtımı Rust yapar.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

logger = logging.getLogger(__name__)


def _dump(data: Any) -> str:
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False)


class HubLink:
    def __init__(self, websocket: WebSocket) -> None:
        self.websocket = websocket
        self._lock = asyncio.Lock()
        self.sockets: dict[str, "LinkSocket"] = {}

    async def send_op(self, op: dict[str, Any]) -> None:
        async with self._lock:
            await self.websocket.send_text(_dump(op))

    async def send_many(self, gids: list[str], event: Any) -> None:
        if gids:
            await self.send_op({"op": "send", "gids": gids, "frame": _dump(event)})


class LinkSocket:
    """`fastapi.WebSocket` yerine geçen sanal soket: hub ve `serve_office` aynen kullanır."""

    is_link = True

    def __init__(self, link: HubLink, gid: str, scope: dict[str, Any]) -> None:
        self.link = link
        self.gid = gid
        self.scope = scope
        self.queue: asyncio.Queue[str | None] = asyncio.Queue()
        self.closed = False
        self.voice_tag: tuple[str, str] | None = None
        self.conn_id = ""

    def publish_voice(self, conn_id: str, peer_id: str, room: str) -> None:
        """Rust'un `signal` karelerini hubsız iletebilmesi için (peer, sesli oda) etiketi."""
        self.conn_id = conn_id
        tag = (peer_id, room)
        if tag == self.voice_tag or self.closed:
            return
        self.voice_tag = tag
        asyncio.get_running_loop().create_task(
            self.link.send_op({"op": "voice", "gid": self.gid, "peer": peer_id, "room": room})
        )

    async def accept(self) -> None:
        await self.link.send_op({"op": "accept", "gid": self.gid})

    async def receive_json(self) -> Any:
        item = await self.queue.get()
        if item is None:
            raise WebSocketDisconnect()
        return json.loads(item)

    async def send_json(self, data: Any) -> None:
        if self.closed:
            raise RuntimeError("Bağlantı kapalı.")
        await self.link.send_many([self.gid], data)

    async def close(self, code: int = 1000) -> None:
        if self.closed:
            return
        self.closed = True
        self.queue.put_nowait(None)
        try:
            await self.link.send_op({"op": "close", "gid": self.gid, "code": int(code)})
        except Exception:
            pass


def _scope_from(headers: dict[str, str]) -> dict[str, Any]:
    return {
        "type": "websocket",
        "path": "/ws/office",
        "query_string": b"",
        "headers": [(key.lower().encode("latin-1"), str(value).encode("latin-1", "replace")) for key, value in headers.items()],
        "client": (headers.get("x-forwarded-for", "").split(",")[0].strip() or "127.0.0.1", 0),
    }


async def serve_link(websocket: WebSocket) -> None:
    from api.app import _request_authorized
    from api.presence import serve_office

    await websocket.accept()
    link = HubLink(websocket)
    tasks: set[asyncio.Task] = set()

    async def run(sock: LinkSocket) -> None:
        try:
            await serve_office(sock)
        except Exception:
            logger.exception("Hub bağlantısı hatayla bitti")
        finally:
            link.sockets.pop(sock.gid, None)
            await sock.close(1000)

    try:
        while True:
            message = json.loads(await websocket.receive_text())
            op, gid = message.get("op"), str(message.get("gid") or "")
            if op == "open":
                scope = _scope_from(message.get("headers") or {})
                if not _request_authorized(scope):
                    await link.send_op({"op": "reject", "gid": gid})
                    continue
                sock = LinkSocket(link, gid, scope)
                link.sockets[gid] = sock
                task = asyncio.create_task(run(sock))
                tasks.add(task)
                task.add_done_callback(tasks.discard)
            elif op == "msg":
                sock = link.sockets.get(gid)
                if sock is not None:
                    sock.queue.put_nowait(str(message.get("data") or ""))
            elif op == "touch":
                sock = link.sockets.get(gid)
                conn_id = getattr(sock, "conn_id", "")
                if conn_id:
                    from api.presence import get_hub

                    get_hub().touch(conn_id)
            elif op == "close":
                sock = link.sockets.get(gid)
                if sock is not None:
                    sock.closed = True
                    sock.queue.put_nowait(None)
    except (WebSocketDisconnect, RuntimeError, json.JSONDecodeError):
        pass
    finally:
        for sock in list(link.sockets.values()):
            sock.closed = True
            sock.queue.put_nowait(None)
