"""YouTube / YouTube Music şarkı çözümleyici (yt-dlp, yalnız arama).

Ses sunucuda indirilmez ve aktarılmaz: YouTube veri merkezi IP'lerinden gelen oynatıcı
isteklerini "bot değilim" doğrulamasına takar. Sunucu yalnız arama sonuçlarından şarkının
kimliğini, adını, sanatçısını ve süresini alır (`extract_flat`, oynatıcı isteği yok);
ses her dinleyicinin tarayıcısında YouTube oynatıcısıyla çalar (static/music.js).
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import parse_qs, urlparse

VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
ALLOWED_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"}
MAX_QUERY = 300
YDL_OPTIONS: dict[str, Any] = {
    "quiet": True,
    "no_warnings": True,
    "noplaylist": True,
    "skip_download": True,
    # Yalnız arama sayfası okunur; video oynatıcısı (bot doğrulamasının geldiği yer) çağrılmaz.
    "extract_flat": "in_playlist",
    "socket_timeout": 15,
}


class MusicError(RuntimeError):
    """Kullanıcıya gösterilebilir müzik hatası."""


def _extract_info(target: str) -> dict[str, Any]:
    """yt-dlp araması. Testler bu fonksiyonu sahte bir çözümleyiciyle değiştirir."""
    try:
        import yt_dlp
    except ImportError as exc:
        raise MusicError("Sunucuda yt-dlp kurulu değil (pip install yt-dlp).") from exc
    try:
        with yt_dlp.YoutubeDL(YDL_OPTIONS) as ydl:
            info = ydl.extract_info(target, download=False)
    except Exception as exc:
        raise MusicError("YouTube araması yapılamadı; birazdan tekrar deneyin.") from exc
    if not isinstance(info, dict):
        raise MusicError("Şarkı bulunamadı.")
    return info


def _is_url(text: str) -> bool:
    return bool(re.match(r"^https?://", text, flags=re.IGNORECASE))


def video_id_from_url(text: str) -> str:
    """youtube.com/watch?v=, youtu.be/<id>, /shorts/<id>, /embed/<id>, music.youtube.com bağlantıları."""
    parsed = urlparse(text)
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        raise MusicError("Yalnız YouTube ve YouTube Music bağlantıları desteklenir.")
    candidate = ""
    if host == "youtu.be":
        candidate = parsed.path.strip("/").split("/")[0]
    else:
        candidate = (parse_qs(parsed.query).get("v") or [""])[0]
        if not candidate:
            parts = [part for part in parsed.path.split("/") if part]
            if len(parts) >= 2 and parts[0] in {"shorts", "embed", "live", "v"}:
                candidate = parts[1]
    if not VIDEO_ID.fullmatch(candidate or ""):
        raise MusicError("Bağlantıda bir YouTube videosu bulunamadı (oynatma listeleri desteklenmez).")
    return candidate


def _artist(info: dict[str, Any]) -> str:
    raw = info.get("artist") or info.get("creator") or info.get("uploader") or info.get("channel") or ""
    text = str(raw).split(",")[0].strip()
    return re.sub(r"\s+-\s+Topic$", "", text)


def _entries(info: dict[str, Any]) -> list[dict[str, Any]]:
    if info.get("_type") == "playlist" or "entries" in info:
        return [item for item in (info.get("entries") or []) if isinstance(item, dict)]
    return [info]


def _track(info: dict[str, Any]) -> dict[str, Any]:
    video_id = str(info.get("id") or "")
    if not VIDEO_ID.fullmatch(video_id):
        raise MusicError("Şarkı bulunamadı.")
    if info.get("is_live") or info.get("live_status") == "is_live":
        raise MusicError("Canlı yayınlar çalınamaz.")
    return {
        "id": video_id,
        "title": str(info.get("track") or info.get("title") or "Bilinmeyen şarkı")[:160],
        "artist": _artist(info)[:120],
        "duration": int(info.get("duration") or 0),
        "thumbnail": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
        "url": f"https://www.youtube.com/watch?v={video_id}",
    }


def resolve(query: str) -> dict[str, Any]:
    """Metin ya da bağlantıdan tek şarkı: id, başlık, sanatçı, süre (sn), kapak, sayfa adresi."""
    text = " ".join(str(query or "").split())[:MAX_QUERY]
    if not text:
        raise MusicError("Şarkı adı veya YouTube bağlantısı yazın: /play <şarkı>")
    if _is_url(text):
        wanted = video_id_from_url(text)
        # Bağlantıdaki videonun adı ve süresi de aramadan okunur (oynatıcı isteği yapılmaz).
        found = next((item for item in _entries(_extract_info("ytsearch5:" + wanted)) if item.get("id") == wanted), None)
        if found is None:
            # Aramada çıkmayan video yine çalınır; süresi bilinmezse bitişini dinleyiciler bildirir.
            return {"id": wanted, "title": "YouTube videosu", "artist": "", "duration": 0,
                    "thumbnail": f"https://i.ytimg.com/vi/{wanted}/hqdefault.jpg", "url": f"https://www.youtube.com/watch?v={wanted}"}
        return _track(found)
    for item in _entries(_extract_info("ytsearch5:" + text)):
        if item.get("live_status") == "is_live" or item.get("is_live"):
            continue
        if VIDEO_ID.fullmatch(str(item.get("id") or "")):
            return _track(item)
    raise MusicError("Aramada sonuç bulunamadı.")
