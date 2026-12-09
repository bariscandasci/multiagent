"""Eğitim verisini JSONL dosyasına dışa aktarır (sohbet biçimi, ince ayar için hazır).

Kaynaklar (hepsi yalnız OKUNUR; mevcut veriye hiçbir şey yazılmaz ya da silinmez):
- generations: ajan üretimleri (`TRAINING_DATA=1` ile toplanan `training_samples` tablosu ve/veya
  `data/egitim/uretimler-*.jsonl` dosyaları).
- sessions: kayıtlı konuşma oturumları (`data/oturumlar` ya da Postgres'teki aynı belgeler). Her ajan yanıtı,
  öncesindeki kullanıcı bağlamıyla bir örnek olur.

Kullanım:
    python -m tools.training_export --source all --out data/egitim/egitim.jsonl
    python -m tools.training_export --source sessions --workspace all --out sessions.jsonl
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from memory import conversations
from tools import workspace
from tools.json_store import database_url, list_json
from tools.training_data import data_dir, scrub

CONTEXT_MESSAGES = 6


def _generation_files() -> Iterator[dict[str, Any]]:
    folder = data_dir()
    if not folder.is_dir():
        return
    for path in sorted(folder.glob("uretimler-*.jsonl")):
        with path.open(encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                try:
                    item = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(item, dict) and item.get("messages"):
                    yield item


def _generation_rows() -> Iterator[dict[str, Any]]:
    url = database_url()
    if not url:
        return
    from storage import postgres

    try:
        with postgres.get_pool(url).connection() as conn:
            rows = conn.execute("select sample from training_samples order by created_at, id").fetchall()
    except Exception as exc:  # tablo henüz yoksa ya da veritabanına ulaşılamazsa dosya kaynağı yine çalışır
        print(f"Uyarı: training_samples okunamadı ({type(exc).__name__}).", file=sys.stderr)
        return
    for row in rows:
        sample = row.get("sample") if isinstance(row, dict) else None
        if isinstance(sample, dict) and sample.get("messages"):
            yield sample


def export_generations() -> Iterator[dict[str, Any]]:
    """Veritabanı + dosya örnekleri; aynı `id` iki kez yazılmaz."""
    seen: set[str] = set()
    for source in (_generation_rows(), _generation_files()):
        for sample in source:
            key = str(sample.get("id") or "")
            if key and key in seen:
                continue
            if key:
                seen.add(key)
            yield sample


def _session_examples(session: dict[str, Any], community: str) -> Iterator[dict[str, Any]]:
    messages = [item for item in session.get("messages") or [] if isinstance(item, dict)]
    for index, item in enumerate(messages):
        if item.get("role") != "assistant" or not str(item.get("text") or "").strip():
            continue
        context = [
            {"role": entry.get("role"), "content": scrub(entry.get("text"))}
            for entry in messages[max(0, index - CONTEXT_MESSAGES) : index]
            if entry.get("role") in {"user", "assistant"} and str(entry.get("text") or "").strip()
        ]
        if not any(entry["role"] == "user" for entry in context):
            continue
        yield {
            "id": f"session:{session.get('id')}:{index}",
            "ts": item.get("created_at") or "",
            "kind": "session_message",
            "agent": str(item.get("department") or item.get("dialogue") or "yonetici"),
            "workspace": community,
            "session_id": session.get("id"),
            "messages": [*context, {"role": "assistant", "content": scrub(item.get("text"))}],
        }


def export_sessions(community: str = "bcd") -> Iterator[dict[str, Any]]:
    """Seçilen topluluğun (ya da `all`) oturumlarını örneğe çevirir."""
    if community == "all":
        from tools import communities

        ids = [workspace.DEFAULT_ID] + [str(doc.get("id")) for doc in communities.all_communities() if doc.get("id")]
    else:
        ids = [workspace.clean(community)]
    for cid in dict.fromkeys(ids):
        with workspace.use(cid):
            for _, session in list_json(conversations.SESSIONS_DIR):
                if isinstance(session, dict):
                    yield from _session_examples(session, cid)


def write_jsonl(items: Iterator[dict[str, Any]], out: Path) -> int:
    out.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with out.open("w", encoding="utf-8", newline="\n") as handle:
        for item in items:
            handle.write(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n")
            count += 1
    return count


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Ajan eğitim verisini JSONL olarak dışa aktarır.")
    parser.add_argument("--source", choices=("generations", "sessions", "all"), default="all")
    parser.add_argument("--workspace", default="bcd", help="Oturumlar için topluluk kimliği ya da 'all'.")
    parser.add_argument("--out", default=str(data_dir() / "egitim.jsonl"))
    args = parser.parse_args(argv)

    def chained() -> Iterator[dict[str, Any]]:
        if args.source in {"generations", "all"}:
            yield from export_generations()
        if args.source in {"sessions", "all"}:
            yield from export_sessions(args.workspace)

    total = write_jsonl(chained(), Path(args.out))
    print(f"{total} örnek yazıldı: {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
