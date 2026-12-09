"""LLM_PROVIDER=ollama desteği ve isteğe bağlı eğitim verisi toplama."""

import json

import pytest

import config
from config import get_chat_model, get_settings, bind_agent_model


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch, tmp_path):
    for name in ("TRAINING_DATA", "TRAINING_DATA_FILE", "OLLAMA_BASE_URL", "OLLAMA_MODEL", "OLLAMA_TIMEOUT"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("TRAINING_DATA_DIR", str(tmp_path / "egitim"))
    config.reset_llm_runtime()


def test_default_provider_behaviour_is_unchanged(monkeypatch):
    # LLM_PROVIDER yoksa eski varsayılan (openai) korunur; gemini ayarları aynen çalışır.
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    assert get_settings().provider == "openai"
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "g-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-test")
    settings = get_settings()
    assert settings.provider == "gemini" and settings.configured
    assert settings.model == "gemini-test" and settings.api_key == "g-key"
    assert settings.base_url == config.GEMINI_DEFAULT_BASE_URL
    model = get_chat_model(settings)
    assert type(model).__name__ == "GeminiChatOpenAI"
    assert not model.callbacks  # toplama kapalıyken hiçbir şey takılmaz


def test_unknown_provider_still_falls_back_to_openai(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "bilinmeyen")
    assert get_settings().provider == "openai"


def test_ollama_provider_needs_no_key_and_uses_local_openai_endpoint(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    settings = get_settings()
    assert settings.provider == "ollama" and settings.configured
    assert settings.base_url == "http://localhost:11434/v1"
    assert settings.model == config.OLLAMA_DEFAULT_MODEL
    monkeypatch.setenv("OLLAMA_BASE_URL", "http://10.0.0.5:11434/")
    monkeypatch.setenv("OLLAMA_MODEL", "qwen2.5:7b")
    settings = get_settings()
    assert settings.base_url == "http://10.0.0.5:11434/v1" and settings.model == "qwen2.5:7b"
    model = get_chat_model(settings)
    assert model.model_name == "qwen2.5:7b"
    assert "10.0.0.5:11434/v1" in str(model.openai_api_base)
    assert model.rate_limiter is None  # yerel modelde dakikalık sınır yok
    chain = bind_agent_model(settings, 0.2)
    assert not hasattr(chain, "fallbacks") or not chain.fallbacks  # Gemini yedek modeli eklenmez


def test_gemini_fallback_chain_is_unchanged(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "g-key")
    chain = bind_agent_model(get_settings(), 0.0)
    assert chain.fallbacks  # ana + yedek model eskisi gibi


def test_training_collection_is_off_by_default(tmp_path):
    from langchain_core.language_models.fake_chat_models import FakeListChatModel
    from tools import training_data

    assert training_data.training_callbacks(provider="x", model="y") is None
    FakeListChatModel(responses=["merhaba"]).invoke("selam")
    training_data.flush()
    assert not (tmp_path / "egitim").exists()


def test_generations_are_recorded_scrubbed_and_exported(monkeypatch, tmp_path):
    from langchain_core.language_models.fake_chat_models import FakeListChatModel
    from langchain_core.messages import HumanMessage, SystemMessage
    from tools import training_data, training_export

    monkeypatch.setenv("TRAINING_DATA", "1")
    callbacks = training_data.training_callbacks(provider="ollama", model="test-model", temperature=0.1)
    model = FakeListChatModel(responses=["Net kâr 12.000 TL. Detay: ali@example.com"], callbacks=callbacks)
    with training_data.agent_scope("finance_agent"):
        model.invoke([SystemMessage(content="Sen finans ajanısın. api_key=sk-abcdefghijklmnopqrstuvwxyz"), HumanMessage(content="Net kâr?")])
    training_data.flush()
    files = list((tmp_path / "egitim").glob("uretimler-*.jsonl"))
    assert len(files) == 1
    rows = [json.loads(line) for line in files[0].read_text(encoding="utf-8").splitlines()]
    assert len(rows) == 1
    row = rows[0]
    assert row["agent"] == "finance_agent" and row["provider"] == "ollama" and row["model"] == "test-model"
    assert [m["role"] for m in row["messages"]] == ["system", "user", "assistant"]
    blob = json.dumps(row, ensure_ascii=False)
    assert "sk-abcdefghijklmnopqrstuvwxyz" not in blob and "ali@example.com" not in blob
    assert "[e-posta]" in row["messages"][-1]["content"]
    out = tmp_path / "out.jsonl"
    count = training_export.write_jsonl(training_export.export_generations(), out)
    assert count == 1 and json.loads(out.read_text(encoding="utf-8").splitlines()[0])["id"] == row["id"]


def test_tool_calls_are_kept_in_the_sample(monkeypatch, tmp_path):
    from langchain_core.messages import AIMessage, HumanMessage
    from tools import training_data

    sample = training_data.build_sample(
        [HumanMessage(content="Giderleri getir")],
        AIMessage(content="", tool_calls=[{"name": "get_monthly_expenses", "args": {}, "id": "c1"}]),
        provider="gemini",
        model="m",
        agent="finance_agent",
        temperature=0.0,
        tools=["get_monthly_expenses"],
    )
    call = sample["messages"][-1]["tool_calls"][0]
    assert call["function"]["name"] == "get_monthly_expenses" and sample["tools"] == ["get_monthly_expenses"]


def test_sessions_export_turns_assistant_replies_into_examples(tmp_path):
    from memory.conversations import append_message
    from tools import training_export

    append_message("egitim-1", "user", "Aylık giderleri çıkar, mail: a@b.co")
    append_message("egitim-1", "assistant", "Aylık sabit gider 0 TL.", department="finance")
    append_message("egitim-1", "assistant", "Başka bir şey?")  # kullanıcı bağlamı olmadan da önceki kullanıcı mesajı vardır
    items = list(training_export.export_sessions("bcd"))
    assert len(items) == 2
    first = items[0]
    assert first["agent"] == "finance" and first["messages"][0]["role"] == "user"
    assert "a@b.co" not in json.dumps(first, ensure_ascii=False)
    assert first["messages"][-1] == {"role": "assistant", "content": "Aylık sabit gider 0 TL."}


def test_recording_never_breaks_generation(monkeypatch, tmp_path):
    from langchain_core.language_models.fake_chat_models import FakeListChatModel
    from tools import training_data

    monkeypatch.setenv("TRAINING_DATA", "1")
    # Yazma hedefi yazılamaz bir yol: üretim yine de başarılı olur.
    blocked = tmp_path / "dosya"
    blocked.write_text("x")
    monkeypatch.setenv("TRAINING_DATA_DIR", str(blocked / "alt"))
    callbacks = training_data.training_callbacks(provider="ollama", model="m")
    reply = FakeListChatModel(responses=["tamam"], callbacks=callbacks).invoke("selam")
    training_data.flush()
    assert reply.content == "tamam"
