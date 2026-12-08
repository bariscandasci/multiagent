"""Uygulama belgelerinin depolama katmanı.

`DATABASE_URL` boşsa belgeler JSON dosyasıdır: kilit altında, geçici dosyadan
yeniden adlandırılarak yazılır. Doluysa aynı belgeler PostgreSQL (Supabase)
tablolarına yazılır; bkz. `storage/postgres.py`.
"""

from __future__ import annotations

import json
import os
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

from tools.workspace import scoped, scoped_dir

_guard = threading.Lock()
_locks: dict[str, threading.RLock] = {}


def database_url() -> str:
    """Boş dize dosya arka ucu demektir. `.env` config.get_settings ile yüklenir."""
    from config import get_settings

    return get_settings().database_url


def using_database() -> bool:
    return bool(database_url())


class _SharedFileLock:
    """Süreç içi RLock + süreçler arası `flock`. Kullanıcı kaydına Rust sunucusu da yazar;
    kilit alınırken kullanıcı önbelleği atılır, böylece okuma-değiştirme-yazma güncel veriyle yapılır."""

    def __init__(self, path: Path) -> None:
        self._rlock = threading.RLock()
        self._depth = 0
        self._fd = None
        self._lock_path = path.parent / f".{path.name}.lock"

    def __enter__(self):
        self._rlock.acquire()
        self._depth += 1
        if self._depth == 1:
            try:
                import fcntl

                self._lock_path.parent.mkdir(parents=True, exist_ok=True)
                self._fd = open(self._lock_path, "a+")
                fcntl.flock(self._fd, fcntl.LOCK_EX)
            except ImportError:  # Windows: yalnız süreç içi kilit
                self._fd = None
            if self._lock_path.name == ".kullanicilar.json.lock":
                try:
                    from api.auth import reset_store_cache

                    reset_store_cache()
                except ImportError:
                    pass
        return self

    def __exit__(self, *exc):
        self._depth -= 1
        if self._depth == 0 and self._fd is not None:
            self._fd.close()  # kapatmak flock'u bırakır
            self._fd = None
        self._rlock.release()
        return False

    def acquire(self, *args, **kwargs):
        self.__enter__()
        return True

    def release(self):
        self.__exit__()


def json_lock(path: Path | str):
    target = scoped(path)
    key = str(target.resolve())
    with _guard:
        lock = _locks.get(key)
        if lock is None:
            if (target.name == "kullanicilar.json" or target.parent.name == "topluluklar") and not database_url():
                lock = _SharedFileLock(target.resolve())
            else:
                lock = threading.RLock()
            _locks[key] = lock
        return lock


def read_json(path: Path | str) -> Any | None:
    """Belge yoksa None. Bozuk JSON dosyası json.JSONDecodeError fırlatır."""
    target = scoped(path)
    url = database_url()
    if url:
        from storage import postgres

        return postgres.load(url, target)
    if not target.is_file():
        return None
    return json.loads(target.read_text(encoding="utf-8"))


def list_json(directory: Path | str) -> list[tuple[str, Any]]:
    """Dizindeki belgeler (ad, içerik), eskiden yeniye. Okunamayan dosya atlanır."""
    folder = scoped_dir(directory)
    url = database_url()
    if url:
        from storage import postgres

        return postgres.list_dir(url, folder)
    if not folder.is_dir():
        return []
    found = []
    for path in sorted(folder.glob("*.json"), key=lambda item: item.stat().st_mtime):
        try:
            found.append((path.stem, json.loads(path.read_text(encoding="utf-8"))))
        except (OSError, json.JSONDecodeError):
            continue
    return found


def save_json_safe(path: Path | str, payload: object) -> None:
    """Aynı belgeye eşzamanlı yazmayı sıraya alır ve yarım kayıt bırakmaz."""
    target = scoped(path)
    lock = json_lock(target)
    url = database_url()
    if url:
        from storage import postgres

        with lock:
            postgres.save(url, target, payload)
        return
    blob = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    with lock:
        target.parent.mkdir(parents=True, exist_ok=True)
        descriptor, name = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=target.parent)
        temporary = Path(name)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(blob)
                handle.flush()
                os.fsync(handle.fileno())
            _replace(temporary, target)
        except Exception:
            temporary.unlink(missing_ok=True)
            raise


def _replace(source: Path, target: Path) -> None:
    """Windows, yeni kapanmış dosyada os.replace için kısa süre erişim reddi verebilir."""
    delay = 0.02
    for attempt in range(6):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == 5:
                raise
            time.sleep(delay)
            delay *= 2
