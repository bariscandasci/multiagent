"""Dinlenecek adresler.

Özel ağ kurulumunda genel arayüz ve 0.0.0.0 kabul edilmez. Bulut kurulumunda
(DEPLOY_MODE=cloud) platformun vekili konteynere 0.0.0.0:$PORT üzerinden gelir;
bu durumda giriş, oturum anahtarı ve veritabanı zorunludur (storage/bootstrap.py).
"""

from __future__ import annotations

import ipaddress

_ALLOWED = (
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("100.64.0.0/10"),
)


def listen_hosts(bind_ip: str | None) -> list[str]:
    """127.0.0.1 her zaman vardır. BIND_IP'deki (virgülle birden çok) özel adreslere de bağlanır."""
    hosts = ["127.0.0.1"]
    for item in (bind_ip or "").split(","):
        raw = item.strip() or "127.0.0.1"
        if raw.lower() == "localhost":
            raw = "127.0.0.1"
        try:
            address = ipaddress.ip_address(raw)
        except ValueError as exc:
            raise SystemExit(f"BIND_IP geçerli bir IPv4 adresi olmalı: {raw}") from exc
        if not isinstance(address, ipaddress.IPv4Address):
            raise SystemExit("BIND_IP IPv4 olmalı.")
        if address.is_unspecified or not _is_closed_network(address):
            raise SystemExit("BIND_IP yalnız loopback, özel ağ veya Tailscale adresi olabilir (0.0.0.0 kabul edilmez).")
        if str(address) not in hosts:
            hosts.append(str(address))
    return hosts


def _is_closed_network(address: ipaddress.IPv4Address) -> bool:
    return any(address in network for network in _ALLOWED)


def cloud_hosts() -> list[str]:
    return ["0.0.0.0"]
