"""Güvenilir HTTPS vekilinin ilettiği şema ve istemci adresini okur.

`ALLOW_PUBLIC_PROXY` kapalıyken başlıklar yok sayılır. Süreç yine yalnızca
yerel veya özel adrese bağlanır; bu katman 0.0.0.0 açmaz.
"""

from __future__ import annotations

from config import get_settings


class ForwardedProxyMiddleware:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] in {"http", "websocket"} and get_settings().allow_public_proxy:
            _apply_forwarded(scope)
        await self.app(scope, receive, send)


def _apply_forwarded(scope) -> None:
    headers = {key.lower(): value for key, value in scope.get("headers") or []}
    proto = headers.get(b"x-forwarded-proto", b"").decode("latin-1").split(",")[0].strip().lower()
    if proto in {"https", "wss"}:
        scope["scheme"] = "https"
    elif proto in {"http", "ws"}:
        scope["scheme"] = "http"
    forwarded = headers.get(b"x-forwarded-for", b"").decode("latin-1").split(",")[0].strip()
    if forwarded:
        scope["client"] = (forwarded, 0)
