"""YouTube / YouTube Music arama ve ses akışı çözümleyici (yt-dlp).

`resolve()` metin araması ("ytsearch1:...") ya da doğrudan YouTube / YouTube Music
bağlantısından şarkı bilgisini çıkarır. Doğrudan ses URL'leri birkaç saat sonra geçersiz
olur ve CORS'a takılır; bu yüzden istemciye verilmez, `/api/music/stream/<id>` vekili
`stream_source()` ile taze URL'yi alıp baytları aktarır.
"""

from __future__ import annotations

import re
import threading
import time
from typing import Any
from urllib.parse import urlparse

VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
ALLOWED_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"}
MAX_QUERY = 300
# Ses URL'si ~6 saatte düşer; erken yenilemek proxy'nin yarıda kesilmesini önler.
STREAM_TTL = 30 * 60
YDL_OPTIONS: dict[str, Any] = {
    "quiet": True,
    "no_warnings": True,
    "noplaylist": True,
    "skip_download": True,
    "format": "bestaudio[ext=m4a]/bestaudio/best",
    "socket_timeout": 15,
}

_streams: dict[str, tuple[str, dict[str, str], float]] = {}
_lock = threading.Lock()


class MusicError(RuntimeError):
    """Kullanıcıya gösterilebilir müzik hatası."""


def _extract_info(target: str) -> dict[str, Any]:
    """yt-dlp çağrısı. Testler bu fonksiyonu sahte bir çözümleyiciyle değiştirir."""
    try:
        import yt_dlp
    except ImportError as exc:
        raise MusicError("Sunucuda yt-dlp kurulu değil (pip install yt-dlp).") from exc
    try:
        with yt_dlp.YoutubeDL(YDL_OPTIONS) as ydl:
            info = ydl.extract_info(target, download=False)
    except Exception as exc:
        raise MusicError("Şarkı YouTube'dan alınamadı.") from exc
    if not isinstance(info, dict):
        raise MusicError("Şarkı bulunamadı.")
    return info


def _is_url(text: str) -> bool:
    return bool(re.match(r"^https?://", text, flags=re.IGNORECASE))


def _check_url(text: str) -> None:
    host = (urlparse(text).hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        raise MusicError("Yalnız YouTube ve YouTube Music bağlantıları desteklenir.")


def _artist(info: dict[str, Any]) -> str:
    raw = info.get("artist") or info.get("creator") or info.get("uploader") or info.get("channel") or ""
    text = str(raw).split(",")[0].strip()
    return re.sub(r"\s+-\s+Topic$", "", text)


def _remember_stream(info: dict[str, Any]) -> None:
    video_id = str(info.get("id") or "")
    url = str(info.get("url") or "")
    if not VIDEO_ID.fullmatch(video_id) or not url.startswith("http"):
        return
    headers = {key: str(value) for key, value in (info.get("http_headers") or {}).items() if isinstance(value, str)}
    with _lock:
        _streams[video_id] = (url, headers, time.time() + STREAM_TTL)


def resolve(query: str) -> dict[str, Any]:
    """Metin ya da bağlantıdan tek şarkı: id, başlık, sanatçı, süre (sn), kapak, sayfa adresi."""
    text = " ".join(str(query or "").split())[:MAX_QUERY]
    if not text:
        raise MusicError("Şarkı adı veya YouTube bağlantısı yazın: /play <şarkı>")
    if _is_url(text):
        _check_url(text)
        target = text
    else:
        target = "ytsearch1:" + text
    info = _extract_info(target)
    if info.get("_type") == "playlist" or "entries" in info:
        entries = [item for item in (info.get("entries") or []) if isinstance(item, dict)]
        if not entries:
            raise MusicError("Aramada sonuç bulunamadı.")
        info = entries[0]
    video_id = str(info.get("id") or "")
    if not VIDEO_ID.fullmatch(video_id):
        raise MusicError("Şarkı bulunamadı.")
    if info.get("is_live"):
        raise MusicError("Canlı yayınlar çalınamaz.")
    _remember_stream(info)
    return {
        "id": video_id,
        "title": str(info.get("track") or info.get("title") or "Bilinmeyen şarkı")[:160],
        "artist": _artist(info)[:120],
        "duration": int(info.get("duration") or 0),
        "thumbnail": str(info.get("thumbnail") or f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"),
        "url": str(info.get("webpage_url") or f"https://www.youtube.com/watch?v={video_id}"),
    }


def stream_source(video_id: str, fresh: bool = False) -> tuple[str, dict[str, str]]:
    """Proxy için doğrudan ses URL'si ve YouTube'un beklediği istek başlıkları."""
    if not VIDEO_ID.fullmatch(video_id or ""):
        raise MusicError("Geçersiz şarkı kimliği.")
    with _lock:
        cached = _streams.get(video_id)
    if cached and not fresh and cached[2] > time.time():
        return cached[0], dict(cached[1])
    info = _extract_info(f"https://www.youtube.com/watch?v={video_id}")
    _remember_stream(info)
    with _lock:
        cached = _streams.get(video_id)
    if not cached:
        raise MusicError("Ses akışı bulunamadı.")
    return cached[0], dict(cached[1])


def forget_stream(video_id: str) -> None:
    with _lock:
        _streams.pop(video_id, None)
