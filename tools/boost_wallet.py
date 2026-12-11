"""Kullanıcı takviye cüzdanı: harcanmamış takviye hakları ve ComWit Plus durumu.

Ödeme altyapısı yoktur: haklar ve Plus şimdilik uygulama içinde ücretsiz tanımlanır (demo). Cüzdan kullanıcıya özeldir ve
sunucuda saklanır; bir takviye bir topluluğa basılınca hak harcanır, geri çekilince iade edilir.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from config import ROOT
from tools.json_store import json_lock, read_json, save_json_safe

PATH = ROOT / "data" / "boost_wallet.json"
PLUS_SLOTS = 2        # ComWit Plus aktifleşince verilen takviye hakkı
CLAIM_MAX = 3         # tek seferde alınabilecek hak
WALLET_MAX = 14       # cüzdanda aynı anda bekleyebilecek en çok hak


class WalletError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _key(username: str) -> str:
    return str(username or "").casefold()


def _load() -> dict[str, Any]:
    data = read_json(Path(PATH))
    return data if isinstance(data, dict) else {}


def get(username: str) -> dict[str, Any]:
    row = _load().get(_key(username)) or {}
    return {"slots": max(0, int(row.get("slots") or 0)), "plus": bool(row.get("plus"))}


def _mutate(username: str, change) -> dict[str, Any]:
    with json_lock(Path(PATH)):
        data = _load()
        row = data.get(_key(username)) or {}
        row = {"slots": max(0, int(row.get("slots") or 0)), "plus": bool(row.get("plus"))}
        change(row)
        data[_key(username)] = row
        Path(PATH).parent.mkdir(parents=True, exist_ok=True)
        save_json_safe(Path(PATH), data)
        return dict(row)


def claim(username: str, amount: int = 1) -> dict[str, Any]:
    """Takviye hakkı tanımlar (demo: ücretsiz)."""
    amount = max(1, min(CLAIM_MAX, int(amount or 1)))
    if get(username)["slots"] + amount > WALLET_MAX:
        raise WalletError(409, f"Cüzdanda en fazla {WALLET_MAX} takviye hakkı bekleyebilir.")
    return _mutate(username, lambda row: row.update(slots=row["slots"] + amount))


def activate_plus(username: str) -> dict[str, Any]:
    if get(username)["plus"]:
        raise WalletError(409, "ComWit Plus zaten etkin.")
    return _mutate(username, lambda row: row.update(plus=True, slots=min(WALLET_MAX, row["slots"] + PLUS_SLOTS)))


def take(username: str, amount: int) -> dict[str, Any]:
    if get(username)["slots"] < amount:
        raise WalletError(402, "Yeterli takviye hakkınız yok. Hak alın ya da ComWit Plus'ı etkinleştirin.")
    return _mutate(username, lambda row: row.update(slots=row["slots"] - amount))


def give_back(username: str, amount: int) -> dict[str, Any]:
    return _mutate(username, lambda row: row.update(slots=min(WALLET_MAX, row["slots"] + max(0, amount))))
