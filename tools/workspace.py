"""İsteğin hangi topluluğun çalışma alanında yürüdüğü.

BCD'nin verisi eskisi gibi `data/` altında kalır. Diğer toplulukların finansı, CRM'i,
ajan ayarları, hafızası, bilgi bankası, sohbet oturumları ve projeleri
`data/alanlar/<topluluk>/` altına (Postgres'te `documents` tablosuna
`ws/<topluluk>/...` anahtarıyla) yazılır. Eşleme depolama katmanında yapılır;
modüller kendi sabit yollarını kullanmaya devam eder.
"""

from __future__ import annotations

import contextvars
import re
from contextlib import contextmanager
from pathlib import Path

DEFAULT_ID = "bcd"
AREA_DIR = "alanlar"
ID_RE = re.compile(r"^(bcd|c-[a-f0-9]{10})$")
# Topluluğa ait tek belgeler ve topluluğa ait belge dizinleri.
SCOPED_FILES = {"crm.json", "ajan_ayarlari.json", "hafiza.json"}
SCOPED_DIRS = {"finans", "bilgi_bankasi", "oturumlar", "projeler", "ofis"}

_current: contextvars.ContextVar[str] = contextvars.ContextVar("bcd_workspace", default=DEFAULT_ID)


def current() -> str:
    return _current.get()


def clean(value: object) -> str:
    text = str(value or "").strip()
    return text if ID_RE.fullmatch(text) else DEFAULT_ID


def activate(community_id: str) -> contextvars.Token:
    return _current.set(clean(community_id))


def reset(token: contextvars.Token) -> None:
    _current.reset(token)


@contextmanager
def use(community_id: str):
    token = activate(community_id)
    try:
        yield
    finally:
        reset(token)


def _area(path: Path) -> bool:
    return AREA_DIR in path.parts


def scoped(path: Path | str, community_id: str | None = None) -> Path:
    """BCD dışındaki bir toplulukta, topluluğa ait yolu o topluluğun alanına taşır."""
    target = Path(path)
    workspace = clean(community_id if community_id is not None else current())
    if workspace == DEFAULT_ID or _area(target):
        return target
    if target.name in SCOPED_FILES:
        return target.parent / AREA_DIR / workspace / target.name
    if target.parent.name in SCOPED_DIRS:
        return target.parent.parent / AREA_DIR / workspace / target.parent.name / target.name
    return target


def scoped_dir(directory: Path | str, community_id: str | None = None) -> Path:
    folder = Path(directory)
    workspace = clean(community_id if community_id is not None else current())
    if workspace == DEFAULT_ID or _area(folder) or folder.name not in SCOPED_DIRS:
        return folder
    return folder.parent / AREA_DIR / workspace / folder.name


def area_key(path: Path) -> str | None:
    """`.../alanlar/<id>/<göreli yol>` → `ws/<id>/<göreli yol>` (Postgres belge anahtarı)."""
    parts = path.parts
    if AREA_DIR not in parts:
        return None
    index = len(parts) - 1 - parts[::-1].index(AREA_DIR)
    rest = parts[index + 1 :]
    if len(rest) < 2 or not ID_RE.fullmatch(rest[0]):
        return None
    return "ws/" + "/".join(rest)
