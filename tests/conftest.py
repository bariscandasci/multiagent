import os

import pytest

# TEST_DATABASE_URL doluysa aynı testler PostgreSQL arka ucunda çalışır.
TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "").strip()


def pytest_configure(config):
    config.addinivalue_line("markers", "file_backend: JSON/SQLite dosyalarını doğrudan okur veya yazar")


def pytest_collection_modifyitems(config, items):
    if not TEST_DATABASE_URL:
        return
    skip = pytest.mark.skip(reason="dosya arka ucuna özgü test")
    for item in items:
        if "file_backend" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(autouse=True)
def offline_llm(monkeypatch, tmp_path):
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GEMINI_API_KEYS", "")
    monkeypatch.setenv("ADMIN_USERNAME", "")
    monkeypatch.setenv("ADMIN_PASSWORD", "")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")
    monkeypatch.setenv("ALLOW_PUBLIC_PROXY", "false")
    monkeypatch.setattr("api.auth.USERS_PATH", tmp_path / "kullanicilar.json")
    monkeypatch.setenv("OPENAI_MODEL", "gpt-4o-mini")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://api.openai.com/v1")
    monkeypatch.setenv("GITHUB_TOKEN", "")
    monkeypatch.setenv("DATABASE_URL", TEST_DATABASE_URL)
    if TEST_DATABASE_URL:
        from storage.postgres import truncate_all

        truncate_all(TEST_DATABASE_URL)
    projects = tmp_path / "projeler"
    projects.mkdir()
    ledger = tmp_path / "finans" / "giderler.json"
    ledger_seed = {
        "company": "BCD TECHNOLOGIES",
        "currency": "TRY",
        "fixed_monthly": [
            {"id": "ofis", "name": "Ofis ve altyapı", "category": "sabit", "amount": 45000}
        ],
        "project_costs": [],
    }
    monkeypatch.setattr("tools.github_tools.PROJECTS_DIR", projects)
    monkeypatch.setattr("tools.finance_tools.LEDGER_PATH", ledger)
    monkeypatch.setattr("tools.crm.CRM_PATH", tmp_path / "crm.json")
    monkeypatch.setattr("agents.context.CONFIG_PATH", tmp_path / "ajan_ayarlari.json")
    monkeypatch.setattr("agents.context.MEMORY_PATH", tmp_path / "hafiza.json")
    knowledge = tmp_path / "bilgi_bankasi"
    knowledge.mkdir()
    monkeypatch.setattr("tools.knowledge.INDEX_PATH", knowledge / "index.json")
    sessions = tmp_path / "oturumlar"
    sessions.mkdir()
    monkeypatch.setattr("memory.conversations.SESSIONS_DIR", sessions)
    monkeypatch.setattr("api.db.DB_PATH", tmp_path / "bcd_ofis.db")
    monkeypatch.setattr("api.presence.SCREEN_PATH", tmp_path / "ofis" / "ekran.json")
    monkeypatch.setattr("tools.attachments.META_DIR", tmp_path / "ekler")
    monkeypatch.setattr("tools.attachments.BLOB_DIR", tmp_path / "ekler" / "dosyalar")
    monkeypatch.setattr("tools.attachments._recent", {})
    monkeypatch.setattr("tools.communities.DIR", tmp_path / "topluluklar")
    from tools.communities import reset_cache

    reset_cache()
    from api.auth import reset_store_cache
    from api.db import reset_channel_cache

    reset_store_cache()
    reset_channel_cache()
    monkeypatch.setenv("SUPABASE_URL", "")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    from tools.json_store import save_json_safe

    save_json_safe(ledger, ledger_seed)
    from memory.session import reset_orchestrator
    from api.presence import reset_hub

    reset_hub()
    reset_orchestrator()
    yield
    reset_hub()
    reset_orchestrator()
