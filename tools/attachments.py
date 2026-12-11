"""Sohbet ekleri: görsel ve dosya yükleme, saklama ve okuma.

Dosyanın kendisi:
- `SUPABASE_URL` ve `SUPABASE_SERVICE_ROLE_KEY` doluysa Supabase Storage'daki gizli
  `chat-attachments` bucket'ına yazılır. Anahtar yalnız sunucudadır, tarayıcıya gitmez.
- Değilse `data/ekler/dosyalar/` altına yazılır.
Dosya bilgisi (ad, boyut, tür, yükleyen) depolama katmanına (`data/ekler/<id>.json`,
`DATABASE_URL` doluysa Postgres) yazılır. Dosyalar yalnız giriş yapmış kişiye,
uygulamanın kendi `/api/attachments/<id>` adresinden verilir.
"""

from __future__ import annotations

import base64
import os
import re
import secrets
from datetime import datetime, timezone
from pathlib import Path

import httpx

from config import ROOT
from tools.json_store import read_json, save_json_safe

META_DIR = ROOT / "data" / "ekler"
BLOB_DIR = META_DIR / "dosyalar"
BUCKET = "chat-attachments"
MAX_BYTES = 10 * 1024 * 1024
# Küçük görseller (profil fotoğrafı) meta belgesine gömülür; Railway diski silinse bile
# DATABASE_URL / Supabase documents satırından geri okunur.
INLINE_MAX_BYTES = 200 * 1024
MAX_PER_MESSAGE = 4
ID_RE = re.compile(r"^att-[a-f0-9]{24}$")
_recent: dict[str, dict] = {}

IMAGE_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}
VIDEO_TYPES = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".ogv": "video/ogg",
}
# Bilinen belge türleri: tarayıcıya doğru MIME verilir ve içerik imzası kontrol edilir.
# Listede olmayan HER uzantı da kabul edilir (zip, rar, 7z, exe, glb, py, ts, json, mp3 ...): genel ikili dosya olarak
# saklanır ve her zaman "indir" olarak sunulur (satır içi açılmaz), bu yüzden betik / sayfa olarak çalışmaz.
FILE_TYPES = {
    ".pdf": "application/pdf",
    ".zip": "application/zip",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".md": "text/markdown",
}
# Uzantının söylediği türle dosyanın ilk baytları uyuşmalı.
SIGNATURES = {
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/gif": (b"GIF87a", b"GIF89a"),
    "application/pdf": (b"%PDF-",),
    "application/zip": (b"PK\x03\x04", b"PK\x05\x06"),
}
OFFICE_ZIP = {".docx", ".xlsx", ".pptx"}


class AttachmentError(ValueError):
    """Kullanıcıya gösterilebilir yükleme hatası."""


def _supabase() -> tuple[str, str] | None:
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    return (url, key) if url and key else None


def storage_backend() -> str:
    return "supabase" if _supabase() else "local"


def _clean_name(filename: str) -> str:
    name = Path(str(filename or "dosya")).name
    name = re.sub(r"[\x00-\x1f<>:\"/\\|?*]+", "_", name).strip(" .") or "dosya"
    return name[:120]


def _check_signature(mime: str, ext: str, payload: bytes) -> None:
    if mime == "image/webp":
        if not (payload[:4] == b"RIFF" and payload[8:12] == b"WEBP"):
            raise AttachmentError("Dosya içeriği uzantısıyla uyuşmuyor.")
        return
    expected = SIGNATURES.get("application/zip" if ext in OFFICE_ZIP else mime)
    if expected and not any(payload.startswith(sig) for sig in expected):
        raise AttachmentError("Dosya içeriği uzantısıyla uyuşmuyor.")
    if mime.startswith("text/") and b"\x00" in payload[:4096]:
        raise AttachmentError("Metin dosyası okunamadı.")


def _meta_path(attachment_id: str) -> Path:
    return META_DIR / f"{attachment_id}.json"


def _put_blob(key: str, payload: bytes, mime: str) -> None:
    remote = _supabase()
    if remote:
        url, token = remote
        response = httpx.post(
            f"{url}/storage/v1/object/{BUCKET}/{key}",
            content=payload,
            headers={"Authorization": f"Bearer {token}", "apikey": token, "Content-Type": mime, "x-upsert": "false"},
            timeout=30.0,
        )
        if response.status_code >= 300:
            raise AttachmentError("Dosya depoya yüklenemedi.")
        return
    BLOB_DIR.mkdir(parents=True, exist_ok=True)
    (BLOB_DIR / key).write_bytes(payload)


def read_blob(record: dict) -> bytes | None:
    key = str(record.get("key") or "")
    if not ID_RE.fullmatch(key.split(".", 1)[0]):
        return None
    if record.get("backend") == "supabase":
        remote = _supabase()
        if remote:
            url, token = remote
            response = httpx.get(
                f"{url}/storage/v1/object/{BUCKET}/{key}",
                headers={"Authorization": f"Bearer {token}", "apikey": token},
                timeout=30.0,
            )
            if response.status_code == 200:
                return response.content
    path = BLOB_DIR / key
    if path.is_file():
        return path.read_bytes()
    # Yerel disk / Storage boşalsa bile Postgres meta belgesindeki gömülü kopya kalır.
    inline = str(record.get("inline") or "").strip()
    if inline:
        try:
            return base64.b64decode(inline, validate=True)
        except (ValueError, TypeError):
            return None
    return None


def save_attachment(filename: str, payload: bytes, uploader: str = "", max_bytes: int = 0) -> dict:
    if not payload:
        raise AttachmentError("Dosya boş.")
    limit = max_bytes or MAX_BYTES
    if len(payload) > limit:
        raise AttachmentError(f"Dosya {limit // (1024 * 1024)} MB sınırını aşıyor.")
    name = _clean_name(filename)
    ext = Path(name).suffix.lower()
    if ext in IMAGE_TYPES:
        mime, kind = IMAGE_TYPES[ext], "image"
    elif ext in VIDEO_TYPES:
        mime, kind = VIDEO_TYPES[ext], "video"
    elif ext in FILE_TYPES:
        mime, kind = FILE_TYPES[ext], "file"
    else:
        mime, kind = "application/octet-stream", "file"
    _check_signature(mime, ext, payload)
    attachment_id = "att-" + secrets.token_hex(12)
    # Depo anahtarındaki uzantı yalnız güvenli karakterlerden oluşur (olağandışı uzantılar anahtara girmez).
    key = attachment_id + (ext if re.fullmatch(r"\.[a-z0-9]{1,10}", ext) else "")
    backend = storage_backend()
    _put_blob(key, payload, mime)
    record = {
        "id": attachment_id,
        "key": key,
        "name": name,
        "size": len(payload),
        "mime": mime,
        "kind": kind,
        "backend": backend,
        "uploader": str(uploader or ""),
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    if kind == "image" and len(payload) <= INLINE_MAX_BYTES:
        record["inline"] = base64.b64encode(payload).decode("ascii")
    save_json_safe(_meta_path(attachment_id), record)
    _recent[attachment_id] = record
    if len(_recent) > 500:
        _recent.pop(next(iter(_recent)))
    return record


def load_attachment(attachment_id: str) -> dict | None:
    if not ID_RE.fullmatch(str(attachment_id or "")):
        return None
    if attachment_id in _recent:
        return _recent[attachment_id]
    record = read_json(_meta_path(attachment_id))
    return record if isinstance(record, dict) else None


def public_view(record: dict) -> dict:
    """Mesajın içine konan, istemciye giden kısım. Depo anahtarı dışarı çıkmaz."""
    return {
        "id": record["id"],
        "name": record.get("name") or "dosya",
        "size": int(record.get("size") or 0),
        "mime": record.get("mime") or "application/octet-stream",
        "kind": record.get("kind") or "file",
        "url": f"/api/attachments/{record['id']}",
    }


def resolve_for_message(ids: object, uploader: str = "") -> list[dict]:
    """Mesajdaki ek kimliklerini doğrular. Başkasının yüklediği ek mesaja iliştirilemez."""
    if not isinstance(ids, list):
        return []
    found: list[dict] = []
    for raw in ids[:MAX_PER_MESSAGE]:
        record = load_attachment(str(raw))
        if not record:
            continue
        owner = str(record.get("uploader") or "")
        if owner and owner.casefold() != str(uploader or "").casefold():
            continue
        found.append(public_view(record))
    return found
