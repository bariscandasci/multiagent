"""Yerel `data/` klasörünü PostgreSQL (Supabase) veritabanına aktarır.

Kullanım:
    python -m storage.migrate --schema           # yalnız tabloları kurar
    python -m storage.migrate --schema --import  # tabloları kurar ve data/ içeriğini aktarır

Tekrar çalıştırılabilir: her belge veritabanındaki karşılığının yerine yazılır.
Ofis mesajları yalnız `office_messages` boşken aktarılır. JSON dosyalarına dokunulmaz.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

from config import ROOT, get_settings
from storage import postgres

DATA = ROOT / "data"
SKIP_DIRS = {"oturumlar", "projeler"}


def _documents(data_dir: Path) -> list[Path]:
    found: list[Path] = []
    for path in sorted(data_dir.rglob("*.json")):
        if any(part.startswith(".") for part in path.relative_to(data_dir).parts):
            continue
        found.append(path)
    return found


def import_documents(url: str, data_dir: Path) -> dict[str, int]:
    counts: dict[str, int] = {}
    files = _documents(data_dir)
    # Projeler eski kayıttan yeniye yazılır; liste sırası dosya mtime sırasıyla aynı kalır.
    files.sort(key=lambda item: (item.parent.name == "projeler", item.stat().st_mtime if item.parent.name == "projeler" else 0))
    for path in files:
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            print(f"ATLANDI {path.relative_to(data_dir)}: {exc}", file=sys.stderr)
            counts["atlanan"] = counts.get("atlanan", 0) + 1
            continue
        postgres.save(url, path, payload)
        label = path.parent.name if path.parent.name in SKIP_DIRS else path.relative_to(data_dir).as_posix()
        counts[label] = counts.get(label, 0) + 1
    return counts


def import_office(url: str, sqlite_path: Path) -> dict[str, int]:
    if not sqlite_path.is_file():
        return {}
    from psycopg.types.json import Jsonb

    source = sqlite3.connect(sqlite_path)
    source.row_factory = sqlite3.Row
    try:
        tables = {row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        channels = source.execute("SELECT name, label, kind FROM channels").fetchall() if "channels" in tables else []
        messages = (
            source.execute("SELECT channel, author, name, text, mentions, agent, at FROM messages ORDER BY id").fetchall()
            if "messages" in tables
            else []
        )
    finally:
        source.close()
    copied = 0
    with postgres.get_pool(url).connection() as conn:
        with conn.transaction():
            for row in channels:
                conn.execute(
                    "INSERT INTO office_channels (name, label, kind) VALUES (%s, %s, %s) ON CONFLICT (name) DO NOTHING",
                    (row["name"], row["label"], row["kind"]),
                )
            empty = conn.execute("SELECT count(*) AS n FROM office_messages").fetchone()["n"] == 0
            if empty:
                for row in messages:
                    try:
                        mentions = json.loads(row["mentions"] or "[]")
                    except json.JSONDecodeError:
                        mentions = []
                    conn.execute(
                        "INSERT INTO office_messages (channel, author, name, text, mentions, agent, at) "
                        "VALUES (%s, %s, %s, %s, %s, %s, %s)",
                        (
                            row["channel"],
                            row["author"] or "",
                            row["name"] or "",
                            row["text"],
                            Jsonb(mentions if isinstance(mentions, list) else []),
                            bool(row["agent"]),
                            row["at"] or "",
                        ),
                    )
                    copied += 1
    return {"kanal": len(channels), "ofis mesajı": copied}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="data/ klasörünü PostgreSQL veritabanına aktarır.")
    parser.add_argument("--schema", action="store_true", help="storage/schema.sql dosyasını uygular")
    parser.add_argument("--import", dest="do_import", action="store_true", help="data/ içeriğini aktarır")
    parser.add_argument("--data-dir", default=str(DATA))
    args = parser.parse_args(argv)
    url = get_settings().database_url
    if not url:
        print("DATABASE_URL tanımlı değil. .env dosyasına Supabase bağlantı adresini yazın.", file=sys.stderr)
        return 2
    if not args.schema and not args.do_import:
        parser.error("--schema ve/veya --import seçin.")
    if args.schema:
        postgres.apply_schema(url)
        print("Şema uygulandı.")
    if args.do_import:
        data_dir = Path(args.data_dir)
        counts = import_documents(url, data_dir)
        counts.update(import_office(url, data_dir / "bcd_ofis.db"))
        for label, count in counts.items():
            print(f"{label}: {count}")
        print("Aktarım tamamlandı.")
    postgres.close_pool()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
