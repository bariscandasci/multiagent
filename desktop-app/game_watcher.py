"""Masaüstü oyun süreç izleyici (Electron dışı / Python arka plan yedeği).

Kullanım:
  python desktop-app/game_watcher.py --callback-url http://127.0.0.1:9/ignore
  # veya stdout'a JSON satırları yazar; Electron/WS köprüsü okuyabilir.

Ortam: BCD_GAME_CATALOG (isteğe bağlı JSON yolu)
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_CATALOG = ROOT / "game_catalog.json"


def load_games(path: Path, custom: list | None = None) -> dict[str, dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    mapping = {}
    for item in data.get("games") or []:
        if not isinstance(item, dict) or item.get("ignore") or not item.get("exe"):
            continue
        mapping[str(item["exe"]).casefold()] = item
    for item in custom or []:
        if isinstance(item, dict) and item.get("exe") and item.get("name"):
            mapping[str(item["exe"]).casefold()] = item
    return mapping


def list_processes() -> list[str]:
    # Ortak tarayıcı: tools.game_activity (Electron dışı / sunucu yedeği).
    try:
        from tools.game_activity import list_processes as _list

        return _list()
    except Exception:
        pass
    if sys.platform == "win32":
        try:
            out = subprocess.check_output(
                ["tasklist", "/FO", "CSV", "/NH"],
                text=True,
                encoding="utf-8",
                errors="ignore",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.CalledProcessError):
            return []
        names = []
        for line in out.splitlines():
            if line.startswith('"'):
                names.append(line.split('"', 2)[1])
        return names
    try:
        out = subprocess.check_output(["ps", "-A", "-o", "comm="], text=True, encoding="utf-8", errors="ignore")
        return [line.strip() for line in out.splitlines() if line.strip()]
    except (OSError, subprocess.CalledProcessError):
        return []


def match(names: list[str], catalog: dict[str, dict]) -> dict | None:
    for name in names:
        base = name.replace("\\", "/").rsplit("/", 1)[-1].casefold()
        if base in catalog:
            return catalog[base]
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description="BCD oyun süreç izleyici")
    parser.add_argument("--interval", type=float, default=4.0)
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG)
    parser.add_argument("--custom", type=Path, default=None, help="Özel oyun JSON listesi")
    args = parser.parse_args()
    custom = []
    if args.custom and args.custom.exists():
        custom = json.loads(args.custom.read_text(encoding="utf-8"))
    catalog = load_games(args.catalog, custom if isinstance(custom, list) else [])
    last = ""
    started = 0
    while True:
        hit = match(list_processes(), catalog)
        key = str(hit.get("exe") or "").casefold() if hit else ""
        if key != last:
            last = key
            if hit:
                started = int(time.time() * 1000)
                payload = {
                    "game_name": hit.get("name"),
                    "game_icon": hit.get("icon") or "🎮",
                    "started_at": started,
                    "exe": hit.get("exe"),
                }
            else:
                payload = {"clear": True}
            print(json.dumps(payload, ensure_ascii=False), flush=True)
        time.sleep(max(2.0, args.interval))


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(0)
