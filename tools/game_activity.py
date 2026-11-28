"""Oyun etkinliği: katalog, süreç eşlemesi, yerel tasklist tarama ve temiz activity nesnesi."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from tools.json_store import read_json

ROOT = Path(__file__).resolve().parents[1]
# data/*.json gitignore'lı; katalog desktop-app altında versiyonlanır.
CATALOG_PATH = ROOT / "desktop-app" / "game_catalog.json"
DESKTOP_CATALOG = CATALOG_PATH

_EXE = re.compile(r"^[A-Za-z0-9._\- ]{2,80}\.exe$", re.IGNORECASE)


def _now_ms() -> int:
    return int(time.time() * 1000)


def list_processes() -> list[str]:
    """Yerel Windows tasklist / Unix ps çıktısından süreç adları."""
    if sys.platform == "win32":
        try:
            out = subprocess.check_output(
                ["tasklist", "/FO", "CSV", "/NH"],
                text=True,
                encoding="utf-8",
                errors="ignore",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                timeout=5,
            )
        except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            return []
        names: list[str] = []
        for line in out.splitlines():
            line = line.strip()
            if line.startswith('"'):
                parts = line.split('"', 2)
                if len(parts) >= 2 and parts[1]:
                    names.append(parts[1])
        return names
    try:
        out = subprocess.check_output(
            ["ps", "-A", "-o", "comm="],
            text=True,
            encoding="utf-8",
            errors="ignore",
            timeout=5,
        )
        return [line.strip() for line in out.splitlines() if line.strip()]
    except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return []


def steam_image_url(appid: object, kind: str = "capsule") -> str:
    """Steam CDN kapak/capsule URL (API anahtarı gerekmez)."""
    try:
        aid = int(appid)
    except (TypeError, ValueError):
        return ""
    if aid <= 0:
        return ""
    asset = "header.jpg" if kind == "header" else "capsule_184x69.jpg"
    return f"https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/{aid}/{asset}"


def activity_from_hit(hit: dict[str, Any], started_at: int | None = None) -> dict[str, Any] | None:
    """Katalog eşleşmesinden temiz activity (Steam görseli dahil)."""
    if not hit:
        return None
    appid = hit.get("steam_appid")
    image = steam_image_url(appid, "capsule") if appid else str(hit.get("game_image") or "")
    return clean_activity(
        {
            "game_name": hit.get("name"),
            "game_image": image,
            "steam_appid": appid,
            "started_at": started_at if started_at is not None else _now_ms(),
            "exe": hit.get("exe") or "",
        }
    )


def detect_running_game(extra: list[dict] | None = None) -> dict[str, Any] | None:
    """Yerel süreç listesinde bilinen ilk oyunu activity nesnesi olarak döner."""
    return activity_from_hit(match_processes(list_processes(), extra) or {})


def detect_running_game_report(extra: list[dict] | None = None) -> dict[str, Any]:
    """Ayarlar teşhis kutusu için: activity + eşleşen exe + tarama özeti."""
    procs = list_processes()
    hit = match_processes(procs, extra)
    activity = activity_from_hit(hit) if hit else None
    sample = sorted({_proc_base(p) for p in procs if _proc_base(p).endswith(".exe")})[:40]
    return {
        "activity": activity,
        "matched_exe": (hit or {}).get("exe") if hit else None,
        "matched_via": (hit or {}).get("_via") if hit else None,
        "process_count": len(procs),
        "sample": sample,
    }


def load_catalog() -> dict[str, Any]:
    data = read_json(CATALOG_PATH)
    if not isinstance(data, dict) or not isinstance(data.get("games"), list):
        data = {"version": 1, "games": []}
    return data


def catalog_by_exe(extra: list[dict] | None = None) -> dict[str, dict[str, Any]]:
    """exe (casefold) → oyun kaydı. ignore=true olanlar eşleşmez."""
    mapping: dict[str, dict[str, Any]] = {}
    for item in load_catalog().get("games") or []:
        if not isinstance(item, dict) or item.get("ignore"):
            continue
        exe = str(item.get("exe") or "").strip()
        if not exe:
            continue
        entry: dict[str, Any] = {
            "exe": exe,
            "name": str(item.get("name") or exe),
        }
        try:
            appid = int(item.get("steam_appid") or 0)
        except (TypeError, ValueError):
            appid = 0
        if appid > 0:
            entry["steam_appid"] = appid
            entry["game_image"] = steam_image_url(appid, "capsule")
        mapping[exe.casefold()] = entry
    for item in extra or []:
        if not isinstance(item, dict):
            continue
        exe = str(item.get("exe") or "").strip()
        name = str(item.get("name") or "").strip()
        if not _EXE.fullmatch(exe) or len(name) < 2:
            continue
        entry = {"exe": exe, "name": name[:64]}
        try:
            appid = int(item.get("steam_appid") or 0)
        except (TypeError, ValueError):
            appid = 0
        if appid > 0:
            entry["steam_appid"] = appid
            entry["game_image"] = steam_image_url(appid, "capsule")
        mapping[exe.casefold()] = entry
    return mapping


def _proc_base(raw: str) -> str:
    name = str(raw or "").strip()
    return name.rsplit("\\", 1)[-1].rsplit("/", 1)[-1].casefold()


def _proc_stem(base: str) -> str:
    return base[:-4] if base.endswith(".exe") else base


# Katalog exe stem'leri için yaygın kısa adlar (kısmi eşleşme).
_ALIASES = {
    "cs2": "cs2.exe",
    "csgo": "csgo.exe",
    "valorant": "VALORANT-Win64-Shipping.exe",
    "league of legends": "League of Legends.exe",
    "league": "League of Legends.exe",
    "gta5": "GTA5.exe",
    "gtav": "GTA5.exe",
    "minecraft": "Minecraft.exe",
    "javaw": "javaw.exe",
    "rocketleague": "RocketLeague.exe",
    "eldenring": "eldenring.exe",
    "fc24": "fc24.exe",
    "fc25": "fc25.exe",
}


def match_processes(process_names: list[str], extra: list[dict] | None = None) -> dict[str, Any] | None:
    """Çalışan süreç adlarından ilk bilinen oyunu döner (tam / stem / alias / kısmi)."""
    known = catalog_by_exe(extra)
    if not known:
        return None
    by_stem: dict[str, dict[str, Any]] = {}
    for exe, item in known.items():
        by_stem[_proc_stem(exe)] = item

    bases = [_proc_base(raw) for raw in process_names if str(raw or "").strip()]
    stems = [_proc_stem(base) for base in bases]

    # 1) Tam exe (cs2.exe)
    for base in bases:
        hit = known.get(base)
        if hit:
            return {**hit, "_via": "exact:" + base}

    # 2) Stem (cs2 == cs2.exe)
    for stem in stems:
        hit = by_stem.get(stem)
        if hit:
            return {**hit, "_via": "stem:" + stem}

    # 3) Alias sözlüğü
    for stem in stems:
        alias_exe = _ALIASES.get(stem)
        if not alias_exe:
            continue
        hit = known.get(alias_exe.casefold())
        if hit:
            return {**hit, "_via": "alias:" + stem}

    # 4) Kısmi: katalog stem süreç adında / süreç stem katalogda (min 3 karakter)
    for stem in stems:
        if len(stem) < 3:
            continue
        for key, item in by_stem.items():
            if len(key) < 3:
                continue
            if stem == key or stem.startswith(key) or key.startswith(stem) or key in stem or stem in key:
                return {**item, "_via": "partial:" + stem + "~" + key}
    return None


_IMAGE_HTTP = re.compile(r"^https://[^\s]{8,400}$", re.IGNORECASE)
_IMAGE_DATA = re.compile(r"^data:image/(?:png|jpeg|jpg|webp|gif|x-icon|svg\+xml);base64,[A-Za-z0-9+/=]{32,200000}$")


def clean_activity(value: object, clear: bool = False) -> dict[str, Any] | None:
    """WS / API için sınırlı activity nesnesi. clear veya boş → None."""
    if clear or value is None or value is False:
        return None
    if not isinstance(value, dict):
        return None
    if value.get("clear"):
        return None
    name = str(value.get("game_name") or value.get("name") or "").strip()[:64]
    if not name:
        return None
    started = value.get("started_at")
    try:
        started_at = int(started) if started is not None else _now_ms()
    except (TypeError, ValueError):
        started_at = _now_ms()
    # saniye geldiyse ms'e çevir
    if started_at < 10_000_000_000:
        started_at *= 1000
    exe = str(value.get("exe") or "").strip()[:80]
    if exe and not _EXE.fullmatch(exe):
        exe = ""
    try:
        appid = int(value.get("steam_appid") or 0)
    except (TypeError, ValueError):
        appid = 0
    image = str(value.get("game_image") or value.get("image") or "").strip()
    if image and not (_IMAGE_HTTP.fullmatch(image) or _IMAGE_DATA.fullmatch(image)):
        image = ""
    if not image and appid > 0:
        image = steam_image_url(appid, "capsule")
    out: dict[str, Any] = {
        "game_name": name,
        "game_icon": "",
        "game_image": image,
        "started_at": started_at,
        "exe": exe,
    }
    if appid > 0:
        out["steam_appid"] = appid
    return out


def format_elapsed(started_at: int, now_ms: int | None = None) -> str:
    now = now_ms if now_ms is not None else _now_ms()
    seconds = max(0, int((now - int(started_at or now)) / 1000))
    hours, rem = divmod(seconds, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return f"{hours:02d}:{minutes:02d}:{secs:02d}"
    return f"{minutes:02d}:{secs:02d}"


def sync_desktop_catalog() -> None:
    """desktop-app kopyasını data kataloğuyla hizala (kurulum paketleri için)."""
    data = load_catalog()
    DESKTOP_CATALOG.parent.mkdir(parents=True, exist_ok=True)
    DESKTOP_CATALOG.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
