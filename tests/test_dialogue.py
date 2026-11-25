"""Konuşma, onay ve zincirleme departman aktarımı."""

from fastapi.testclient import TestClient

from agents.dialogue import CHAT_DIRECTIVE, CHAT_TEMPERATURE, SupervisorTurn
from api.app import create_app
from memory.conversations import load_session
from memory.session import Orchestrator

BANNED = ("Anladığım niyet", "Netleştirmem gereken noktalar", "İcra Planı")


def _client() -> TestClient:
    return TestClient(create_app(Orchestrator()))


def _scripted_chat(monkeypatch, decide):
    seen = {}

    class Model:
        def invoke(self, messages):
            seen["messages"] = messages
            reply, show = decide(messages[-1].content)
            return SupervisorTurn(reply=reply, show_plan_button=show)

    def bind(settings, temperature, schema=None):
        seen["temperature"] = temperature
        seen["schema"] = schema
        seen["configured"] = settings.configured
        return Model()

    monkeypatch.setattr("agents.dialogue.bind_agent_model", bind)
    monkeypatch.setattr("agents.dialogue.get_settings", lambda: type("Settings", (), {"configured": True})())
    return seen


def test_smalltalk_and_ideas_stay_buttonless(monkeypatch):
    def decide(text):
        folded = text.casefold()
        if "nasılsın" in folded:
            return "İyiyim Barış, sen nasılsın? Bugün masaya ne koyalım?", False
        return "Anlat bakayım, kim için ve hangi derdi çözüyor?", False

    seen = _scripted_chat(monkeypatch, decide)
    with _client() as client:
        hello = client.post("/api/chat", json={"message": "nasılsın", "session_id": "hal-1"})
        idea = client.post(
            "/api/chat",
            json={"message": "aklımda yeni bir proje fikri var", "session_id": "hal-1"},
        )
    assert hello.status_code == 200
    assert idea.status_code == 200
    assert hello.json()["plan"] is None
    assert idea.json()["plan"] is None
    assert hello.json()["mode"] == "llm"
    assert "İyiyim Barış" in hello.json()["answer"]
    assert "Anlat bakayım" in idea.json()["answer"]
    for body in (hello.json(), idea.json()):
        assert body["dialogue"] == "chat"
        assert body["tools_used"] == []
        for phrase in BANNED:
            assert phrase not in body["answer"]
    assert seen["temperature"] == CHAT_TEMPERATURE == 0.6
    assert seen["schema"] is SupervisorTurn
    assert "sağ kolu" in seen["messages"][0].content
    assert CHAT_DIRECTIVE.split(".")[0] in seen["messages"][0].content
    assert seen["messages"][1].content == "nasılsın"
    assert "aklımda yeni bir proje fikri var" == seen["messages"][-1].content


def test_chat_prompt_carries_saved_company_context(monkeypatch):
    import json

    from agents.context import MEMORY_PATH
    from tools.github_tools import PROJECTS_DIR
    import tools.knowledge as knowledge

    (PROJECTS_DIR / "bariscandasci__ankaras.json").write_text(
        json.dumps(
            {
                "owner": "bariscandasci",
                "repo": "ankaras",
                "description": "Ankara dolmuş hatları",
                "default_branch": "main",
                "languages": ["JavaScript", "Python"],
                "tree": ["Code.gs", "server.py", "dolmus_lines.json"],
                "readme": "",
                "aciklama": "Ankara dolmuş hatlarını canlı izler.",
                "is_ozeti": "Yolcu, hattın nereden geçtiğini haritada görür.",
                "hedef_kitle": "Toplu taşıma yolcusu",
                "temel_ozellikler": ["Canlı hat geometrisi"],
                "ticari_konumlandirma": "Haritalama paketi",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    MEMORY_PATH.write_text(
        json.dumps({"notes": [{"id": "mem-1", "text": "Müşteri adı uydurma.", "created_at": ""}]}, ensure_ascii=False),
        encoding="utf-8",
    )
    knowledge.INDEX_PATH.write_text(
        json.dumps(
            {
                "documents": [
                    {
                        "id": "kb-5",
                        "title": "BCD Hizmet ve Fiyatlandırma Kataloğu",
                        "department": "all",
                        "summary": "İK ve saha paketi 110.000 TL.",
                    }
                ]
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    seen = _scripted_chat(monkeypatch, lambda text: ("Kayıtlara bakıyorum.", False))
    with _client() as client:
        response = client.post(
            "/api/chat",
            json={"message": "proje hakkında ne biliyorsun", "session_id": "baglam-1"},
        )
    prompt = seen["messages"][0].content
    assert response.json()["dialogue"] == "chat"
    assert "Nasılsın" in prompt
    assert "bariscandasci/ankaras" in prompt
    assert "Yolcu, hattın nereden geçtiğini haritada görür." in prompt
    assert "Toplu taşıma yolcusu" in prompt
    assert "Canlı hat geometrisi" in prompt
    assert "Haritalama paketi" in prompt
    assert "dosya listesini sayma" in prompt
    assert "Code.gs" in prompt
    assert "server.py" in prompt
    assert "Müşteri adı uydurma." in prompt
    assert "BCD Hizmet ve Fiyatlandırma Kataloğu" in prompt
    assert "45.000 TL" in prompt


def test_clear_job_shows_the_plan_button(monkeypatch):
    _scripted_chat(
        monkeypatch,
        lambda text: ("Belediye talep masası için ekibi çalıştırabilirim.", True),
    )
    with _client() as client:
        response = client.post(
            "/api/chat",
            json={
                "message": "Ankara belediyesi için talep masasını netleştirdik, ekip başlayabilir.",
                "session_id": "net-1",
            },
        )
        stored = client.get("/api/sessions/net-1")
    body = response.json()
    assert body["dialogue"] == "chat"
    assert body["plan"]["steps"][0]["department"] == "rnd"
    assert body["answer"] == "Belediye talep masası için ekibi çalıştırabilirim."
    for phrase in BANNED:
        assert phrase not in body["answer"]
    assert stored.json()["pending_plan"]["title"] == "İcra Planı"
    assert load_session("net-1")["pending_plan"]["goal"].startswith("Ankara")


def test_direct_order_still_runs_finance_without_a_plan():
    with _client() as client:
        response = client.post(
            "/api/chat",
            json={"message": "Aylık sabit giderleri çıkar", "session_id": "emir-1"},
        )
    body = response.json()
    assert body["dialogue"] == "execute"
    assert body["department"] == "finance"
    assert body["plan"] is None
    assert "get_monthly_expenses" in body["tools_used"]


def test_approval_runs_the_chain_in_order_and_shares_numbers(monkeypatch):
    _scripted_chat(monkeypatch, lambda text: ("Belediye işi net, ekibi çıkarabilirim.", True))
    with _client() as client:
        client.post(
            "/api/chat",
            json={
                "message": "Belediye için yapay zeka otomasyonunu birlikte netleştirelim",
                "session_id": "zincir-1",
            },
        )
        response = client.post(
            "/api/chat",
            json={"message": "Onayla ve Departmanları Çalıştır", "session_id": "zincir-1"},
        )
    body = response.json()
    assert body["dialogue"] == "execute"
    assert body["reason"] == "approved"
    assert body["department"] == "brief"
    assert [step["id"] for step in body["trace"]] == ["supervisor", "rnd", "finance", "market"]
    assert "14 adam-gün" in body["sections"]["rnd"]
    assert "%35" in body["sections"]["finance"]
    assert "KDV (%20)" in body["sections"]["finance"]
    assert "Peşinat (%40" in body["sections"]["finance"]
    assert "45.000 TL" in body["sections"]["finance"]
    assert "3 hafta" in body["sections"]["market"]
    assert "KDV hariç net fiyat" in body["sections"]["market"]
    assert "Tutarlılık kontrolü" in body["sections"]["executive"]
    assert "14 adam-gün" in body["sections"]["executive"]
    assert load_session("zincir-1")["pending_plan"] is None


def test_sessions_stay_isolated_and_the_page_has_the_chat_controls():
    with _client() as client:
        client.post("/api/chat", json={"message": "Merhaba", "session_id": "oturum-a"})
        client.post(
            "/api/chat",
            json={"message": "Belediye için veri analizi fikrini konuşalım", "session_id": "oturum-b"},
        )
        listing = client.get("/api/sessions")
        page = client.get("/")
    ids = {row["id"] for row in listing.json()}
    assert {"oturum-a", "oturum-b"} <= ids
    assert load_session("oturum-a")["pending_plan"] is None
    assert load_session("oturum-b")["pending_plan"] is None
    assert "Anladığım niyet" not in load_session("oturum-b")["messages"][-1]["text"]
    assert 'id="chat-log"' in page.text
    assert 'id="new-session"' in page.text
    assert "Onayla ve Departmanları Çalıştır" in page.text
    assert "Yeni sohbet" in page.text


def test_short_address_lines_keep_the_preference(monkeypatch):
    def decide(text):
        if text == "bana Barış Bey de":
            return "Tamam, bundan sonra Barış Bey.", False
        if text == "ben senin patronunum":
            return "", False
        return "Buyur Barış Bey, bugün neye bakalım?", False

    seen = _scripted_chat(monkeypatch, decide)
    with _client() as client:
        named = client.post("/api/chat", json={"message": "bana Barış Bey de", "session_id": "hitap-1"})
        boss = client.post("/api/chat", json={"message": "ben senin patronunum", "session_id": "hitap-1"})
        later = client.post("/api/chat", json={"message": "nasılsın", "session_id": "hitap-1"})
    assert named.status_code == 200
    assert "Bir daha söyler misin?" not in named.json()["answer"]
    assert "Bir daha söyler misin?" not in boss.json()["answer"]
    assert "Barış Bey" in boss.json()["answer"]
    assert load_session("hitap-1")["address"] == "Barış Bey"
    assert "Barış Bey" in seen["messages"][0].content
    assert later.json()["dialogue"] == "chat"
    assert "Barış Bey" in later.json()["answer"]
