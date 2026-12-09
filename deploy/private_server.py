"""Uvicorn'u tek süreçte açar.

Özel ağ: loopback ve BIND_IP adres(ler)i. Bulut (DEPLOY_MODE=cloud ya da
Railway/Render/Fly ortamı): 0.0.0.0 ve platformun verdiği PORT.

Açılışta `.env`, veritabanı şeması ve ilk veri aktarımı otomatik hazırlanır
(bkz. `storage/bootstrap.py`). Bu makinede bulunmayan bir BIND_IP adresi
(ör. başka bilgisayarın Tailscale IP'si) sunucuyu düşürmez; uyarıyla atlanır.
"""

from __future__ import annotations

import errno
import os
import socket
from pathlib import Path

import uvicorn
from dotenv import load_dotenv

from config import cloud_mode
from deploy.bind import cloud_hosts, listen_hosts

PORT = 8000
ROOT = Path(__file__).resolve().parents[1]
# Windows (WSAE*) ve POSIX karşılıkları.
ADDR_IN_USE = {errno.EADDRINUSE, 10048}
ADDR_NOT_AVAILABLE = {errno.EADDRNOTAVAIL, 10049}


class PortInUse(OSError):
    pass


def _open_socket(host: str, port: int = PORT) -> socket.socket:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if os.name == "nt":
        # Windows'ta SO_REUSEADDR başka sürecin dinlediği porta da bağlanmaya izin verir.
        sock.setsockopt(socket.SOL_SOCKET, getattr(socket, "SO_EXCLUSIVEADDRUSE", socket.SO_REUSEADDR), 1)
    else:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind((host, port))
    except OSError as exc:
        sock.close()
        code = getattr(exc, "winerror", None) or exc.errno
        if code in ADDR_IN_USE:
            raise PortInUse(exc.errno, f"{host}:{port} kullanımda") from exc
        raise
    return sock


def open_sockets(hosts: list[str], port: int = PORT) -> list[socket.socket]:
    """Bağlanabildiği adresleri açar; bu makinede olmayan adresi uyarıyla atlar."""
    sockets: list[socket.socket] = []
    for host in hosts:
        try:
            sockets.append(_open_socket(host, port))
        except PortInUse as exc:
            for sock in sockets:
                sock.close()
            raise SystemExit(
                f"Port {port} zaten kullanımda ({host}). Sunucu başka bir pencerede açık olabilir; "
                f"onu kapatın veya PORT değişkeniyle başka port seçin. Windows: netstat -ano | findstr :{port}"
            ) from exc
        except OSError as exc:
            code = getattr(exc, "winerror", None) or exc.errno
            reason = "bu makinede böyle bir ağ adresi yok" if code in ADDR_NOT_AVAILABLE else str(exc)
            print(f"UYARI: {host}:{port} dinlenemedi ({reason}); bu adres atlanıyor.")
    if not sockets:
        raise SystemExit(f"Hiçbir adreste dinlenemedi ({', '.join(hosts)}). BIND_IP değerini kontrol edin.")
    return sockets


def _port() -> int:
    raw = os.environ.get("PORT", "").strip()
    if not raw:
        return PORT
    try:
        value = int(raw)
    except ValueError as exc:
        raise SystemExit("PORT bir sayı olmalı.") from exc
    if not 1 <= value <= 65535:
        raise SystemExit("PORT 1-65535 arasında olmalı.")
    return value


def main() -> None:
    load_dotenv(ROOT / ".env", override=False)
    from storage import bootstrap

    port = _port()
    if os.environ.get("UPSTREAM_ONLY", "").strip() == "1":
        # Rust ön sunucusunun arkasında: yalnız loopback (start.sh RUST_FRONT=1).
        hosts = ["127.0.0.1"]
    else:
        hosts = cloud_hosts() if cloud_mode() else listen_hosts(os.environ.get("BIND_IP", "127.0.0.1"))
    sockets = open_sockets(hosts, port)
    bootstrap.run()
    for sock in sockets:
        host = sock.getsockname()[0]
        print(f"Dinleniyor: http://{host}:{port}" + (" (bulut modu)" if host == "0.0.0.0" else ""))
    config = uvicorn.Config("api.app:app", host="127.0.0.1", port=port, workers=1, log_level="info")
    uvicorn.Server(config).run(sockets=sockets)


if __name__ == "__main__":
    main()
