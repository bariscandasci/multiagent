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


def test_cloud_mode_refuses_to_start_unprotected(monkeypatch):
    from config import cloud_mode

    monkeypatch.setenv("DEPLOY_MODE", "cloud")
    assert cloud_mode()
    monkeypatch.setenv("ADMIN_USERNAME", "")
    monkeypatch.setenv("ADMIN_PASSWORD", "")
    monkeypatch.setenv("SESSION_SECRET", "")
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("TEAM_INVITE_CODE", "")
    with pytest.raises(bootstrap.StartupError) as caught:
        bootstrap.check_environment()
    for name in ("ADMIN_USERNAME", "SESSION_SECRET", "DATABASE_URL", "TEAM_INVITE_CODE"):
        assert name in str(caught.value)
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("SESSION_SECRET", "x" * 64)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@db.example:5432/postgres")
    monkeypatch.setenv("TEAM_INVITE_CODE", "KULUP-9431")
    bootstrap.check_environment()
    # Platform ortamı da bulut sayılır; DEPLOY_MODE=private bunu geçersiz kılar.
    monkeypatch.delenv("DEPLOY_MODE")
    monkeypatch.setenv("RAILWAY_ENVIRONMENT", "production")
    assert cloud_mode()
    monkeypatch.setenv("DEPLOY_MODE", "private")
    assert not cloud_mode()
