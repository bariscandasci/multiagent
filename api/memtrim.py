"""Bellek iadesi: serbest kalan bellek glibc yığınında kalır ve RSS'i şişirir.

Yük sonrası `malloc_trim(0)` ölçümde RSS'i ~101 MB'den ~70 MB'ye indirdi (kaynak kod değişmeden). Arka planda
belirli aralıkla `gc.collect()` + `malloc_trim(0)` çalışır; glibc dışı sistemlerde (Windows/macOS/musl) hiçbir şey yapmaz.
"""

from __future__ import annotations

import ctypes
import gc
import logging
import os
import threading

DEFAULT_INTERVAL = 45.0
_state: dict[str, object] = {"thread": None}
_guard = threading.Lock()


def _libc_trim():
    try:
        return ctypes.CDLL("libc.so.6").malloc_trim
    except (OSError, AttributeError):
        return None


def trim_now() -> bool:
    """Çöp toplar ve boş yığını işletim sistemine iade eder. İade yapılabildiyse True."""
    gc.collect()
    trim = _libc_trim()
    if trim is None:
        return False
    try:
        return bool(trim(0))
    except Exception:  # noqa: BLE001 - bellek iadesi hiçbir zaman uygulamayı bozmamalı
        logging.getLogger(__name__).debug("malloc_trim başarısız", exc_info=True)
        return False


def interval() -> float:
    raw = os.getenv("MEMTRIM_INTERVAL", "").strip()
    if not raw:
        return DEFAULT_INTERVAL
    try:
        return max(0.0, float(raw))
    except ValueError:
        return DEFAULT_INTERVAL


def start() -> bool:
    """Arka plan iş parçacığını (bir kez) başlatır. MEMTRIM_INTERVAL=0 kapatır."""
    seconds = interval()
    if seconds <= 0 or _libc_trim() is None:
        return False
    with _guard:
        existing = _state["thread"]
        if isinstance(existing, threading.Thread) and existing.is_alive():
            return False
        stop = threading.Event()

        def loop() -> None:
            while not stop.wait(seconds):
                trim_now()

        thread = threading.Thread(target=loop, name="memtrim", daemon=True)
        thread.stop = stop  # type: ignore[attr-defined]
        _state["thread"] = thread
        thread.start()
        return True


def stop() -> None:
    with _guard:
        thread = _state["thread"]
        if isinstance(thread, threading.Thread):
            getattr(thread, "stop").set()
        _state["thread"] = None
