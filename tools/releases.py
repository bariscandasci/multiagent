"""Masaüstü kurulum ve güncelleme dosyalarının GitHub Releases'tan sunulması.

Bulut sunucusunda `static/downloads/` boştur (kurulum dosyaları git'e girmez).
Dosyalar `desktop-v*` etiketli bir GitHub Release'e yüklenir; sunucu
`/download/windows` ve `/updates/<dosya>` isteklerini o release'teki dosyanın
kısa ömürlü indirme adresine yönlendirir. Depo gizli olduğu için sunucuda
`GITHUB_TOKEN` (yalnız bu depoya "Contents: Read" izni yeter) gerekir.
"""

from __future__ import annotations

import os
import threading
import time

import httpx

API = "https://api.github.com"
DEFAULT_REPO = "bariscandasci/multiagent"
TAG_PREFIX = "desktop-v"
CACHE_SECONDS = 60

_lock = threading.Lock()
_cache: dict[str, object] = {"at": 0.0, "release": None}


def _settings() -> tuple[str, str] | None:
    token = os.getenv("GITHUB_TOKEN", "").strip()
    repo = os.getenv("DESKTOP_RELEASE_REPO", DEFAULT_REPO).strip()
    return (token, repo) if token and "/" in repo else None


def _headers(token: str, accept: str = "application/vnd.github+json") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}", "Accept": accept, "X-GitHub-Api-Version": "2022-11-28"}


def latest_release() -> dict | None:
    """En yeni yayımlanmış `desktop-v*` release'i (60 sn önbellekli)."""
    settings = _settings()
    if settings is None:
        return None
    with _lock:
        if time.time() - float(_cache["at"]) < CACHE_SECONDS:
            return _cache["release"]  # type: ignore[return-value]
    token, repo = settings
    found = None
    try:
        response = httpx.get(f"{API}/repos/{repo}/releases", params={"per_page": 30}, headers=_headers(token), timeout=10.0)
        if response.status_code == 200:
            for release in response.json():
                if not release.get("draft") and str(release.get("tag_name", "")).startswith(TAG_PREFIX):
                    found = release
                    break
    except (httpx.HTTPError, ValueError):
        found = None
    with _lock:
        _cache["at"] = time.time()
        _cache["release"] = found
    return found


def asset(name: str) -> dict | None:
    release = latest_release()
    for item in (release or {}).get("assets") or []:
        if item.get("name") == name:
            return item
    return None


def download_location(name: str) -> str | None:
    """Release dosyasının kısa ömürlü indirme adresi; yoksa None."""
    settings = _settings()
    item = asset(name)
    if settings is None or item is None:
        return None
    token, _ = settings
    try:
        response = httpx.get(
            str(item["url"]),
            headers=_headers(token, "application/octet-stream"),
            follow_redirects=False,
            timeout=10.0,
        )
    except httpx.HTTPError:
        return None
    location = response.headers.get("location")
    return location if response.status_code in (301, 302, 303, 307, 308) and location else None


def reset_cache() -> None:
    with _lock:
        _cache["at"] = 0.0
        _cache["release"] = None
