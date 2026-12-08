"""Resmi ve öne çıkan bot kataloğunu Rust sunucusu için JSON'a döker (tools/bot_system.py kaynak).

Kullanım: python scripts/gen_bot_catalog.py  ->  rust/src/bots_catalog.json
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools import bot_system as b  # noqa: E402

out = {
    "official": b.OFFICIAL_BOTS,
    "featured": b.FEATURED_COMMUNITY_BOTS,
    "standard_perms": b.STANDARD_PERMS,
    "data_access": b.DATA_ACCESS,
}
(ROOT / "rust/src/bots_catalog.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(len(b.OFFICIAL_BOTS), "resmi,", len(b.FEATURED_COMMUNITY_BOTS), "öne çıkan")
