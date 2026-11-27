"""Açılış hazırlığı: ortam denetimi ve veritabanının kendiliğinden kurulması."""

import json

import pytest

from storage import bootstrap
from tests.conftest import TEST_DATABASE_URL


def test_half_filled_admin_credentials_stop_startup(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "")
    with pytest.raises(bootstrap.StartupError):
        bootstrap.check_environment()
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli")
    monkeypatch.setenv("DATABASE_URL", "mysql://x")
    with pytest.raises(bootstrap.StartupError, match="postgresql"):
        bootstrap.check_environment()


def test_file_mode_needs_no_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "")
    assert "DATABASE_URL boş" in bootstrap.prepare_database()


@pytest.mark.skipif(not TEST_DATABASE_URL, reason="TEST_DATABASE_URL yok")
def test_first_start_imports_once_and_never_overwrites(monkeypatch, tmp_path):
    from storage import postgres

    source = tmp_path / "kaynak"
    (source / "finans").mkdir(parents=True)
    ledger = {"company": "BCD TECHNOLOGIES", "currency": "TRY", "fixed_monthly": [{"id": "ofis", "name": "Ofis", "category": "sabit", "amount": 10}], "project_costs": []}
    (source / "finans" / "giderler.json").write_text(json.dumps(ledger), encoding="utf-8")
    postgres.truncate_all(TEST_DATABASE_URL)
    assert "1 kayıt aktarıldı" in bootstrap.prepare_database(source)
    from tools.finance_tools import LEDGER_PATH
    from tools.json_store import read_json, save_json_safe

    current = read_json(LEDGER_PATH)
    current["fixed_monthly"][0]["amount"] = 99
    save_json_safe(LEDGER_PATH, current)
    # İkinci açılış: aktarım tekrarlanmaz, veritabanındaki değer korunur.
    assert bootstrap.prepare_database(source) == "Veritabanı hazır."
    assert read_json(LEDGER_PATH)["fixed_monthly"][0]["amount"] == 99
    # İşaret yok ama veri var (elle aktarılmış eski kurulum): yine ezilmez.
    with postgres.get_pool(TEST_DATABASE_URL).connection() as conn:
        conn.execute("delete from app_settings where key = %s", (bootstrap.MARKER,))
    assert "mevcut veri korundu" in bootstrap.prepare_database(source)
    assert read_json(LEDGER_PATH)["fixed_monthly"][0]["amount"] == 99
