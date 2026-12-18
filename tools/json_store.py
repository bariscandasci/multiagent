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
    import os

    from config import _load_env_once

    _load_env_once()
    return os.getenv("DATABASE_URL", "").strip()


def using_database() -> bool:
    return bool(database_url())


def json_lock(path: Path | str) -> threading.RLock:
    key = str(scoped(path).resolve())
    with _guard:
        lock = _locks.get(key)
        if lock is None:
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
