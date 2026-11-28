"""Canlı yayın, atomik yazma, yedek hız sınırı ve yönetici kimliği."""

import threading

import pytest

from langchain_core.messages import AIMessage, HumanMessage

from agents.brief import brief_node
from agents.handoff import compact_handoff
from agents.runtime import prune_messages
from api.app import create_app
from config import get_fallback_rate_limiter, get_rate_limiter, reset_llm_runtime
from fastapi.testclient import TestClient
from memory.session import Orchestrator
from tools.json_store import json_lock, read_json, save_json_safe


def test_compact_handoff_keeps_numbers_and_caps_words():
    prose = " ".join(f"kelime{index}" for index in range(240))
    text = prose + "\nAylık sabit gider toplamı: 45.000 TL"
    summary = compact_handoff(text)
    body = summary.split("Sayısal veriler:")[0]
    assert len(body.split()) <= 203
    assert "45.000 TL" in summary
    assert "kelime239" not in summary

    pruned = prune_messages(
        [
            HumanMessage(content="Aylık sabit giderleri çıkar"),
            AIMessage(content=text, name="finance_agent"),
        ]
    )
    assert pruned[0].content == "Aylık sabit giderleri çıkar"
    assert "kelime239" not in pruned[1].content
    assert "45.000 TL" in pruned[1].content


def test_brief_forwards_a_summary_and_keeps_the_full_report(monkeypatch):
    seen: list[str] = []

    def fake(prompt, tools, messages, plan_calls, temperature):
        del tools, messages, plan_calls, temperature
        seen.append(prompt)
        return (("kelime " * 240) + "TAM RAPOR\nToplam: 45.000 TL", ["read_project"], "llm")

    monkeypatch.setattr("agents.brief._llm_section", fake)
    result = brief_node({"messages": [HumanMessage(content="incele")], "project_slug": "ornek", "trace": []})
    answer = result["messages"][0].content
    assert answer.count("TAM RAPOR") == 3
    assert seen[1].count("kelime") <= 200
    assert "45.000 TL" in seen[1]
    assert "Yönetici Özeti" in seen[1]
    assert "TAM RAPOR" not in seen[1]


def test_parallel_json_updates_stay_intact(tmp_path):
    path = tmp_path / "giderler.json"
    save_json_safe(path, {"n": 0})
    errors: list[BaseException] = []

    def bump() -> None:
        try:
            with json_lock(path):
                current = read_json(path)
                current["n"] += 1
                save_json_safe(path, current)
        except BaseException as exc:
            errors.append(exc)

    workers = [threading.Thread(target=bump) for _ in range(12)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    assert errors == []
    assert read_json(path)["n"] == 12
    assert list(tmp_path.glob("*.tmp")) == []


def test_fallback_limiter_is_separate_from_the_primary():
    reset_llm_runtime()
    primary = get_rate_limiter(4)
    fallback = get_fallback_rate_limiter(15)
    assert primary is not fallback
    assert primary.requests_per_second == 4 / 60
    assert fallback.requests_per_second == 15 / 60
    assert fallback.max_bucket_size == 1
    assert get_fallback_rate_limiter(15) is fallback


def test_admin_auth_is_off_until_both_secrets_exist(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "")
    monkeypatch.setenv("ADMIN_PASSWORD", "")
    with TestClient(create_app(Orchestrator())) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/").status_code == 200


def test_health_is_public_while_admin_auth_is_on(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "yonetici")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    with TestClient(create_app(Orchestrator())) as client:
        open_probe = client.get("/api/health")
        wrong = client.get("/api/health", auth=("yonetici", "yanlis"))
        landing = client.get("/")
        protected = client.get("/app")
    assert open_probe.status_code == 200
    assert open_probe.json()["status"] == "ok"
    assert open_probe.json()["version"] == "1.0.0"
    assert wrong.status_code == 200
    assert wrong.json()["status"] == "ok"
    assert wrong.json()["version"] == "1.0.0"
    assert landing.status_code == 200
    assert "Herkes aynı odada." in landing.text
    assert protected.status_code == 401


def test_robots_txt_and_header_stay_present_when_admin_auth_is_on(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "yonetici")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    with TestClient(create_app(Orchestrator())) as client:
        robots = client.get("/robots.txt")
        health = client.get("/api/health")
        blocked = client.get("/app")
    assert robots.status_code == 200
    assert robots.text == "User-agent: *\nDisallow: /\n"
    assert robots.headers["x-robots-tag"] == "noindex, nofollow"
    assert health.headers["x-robots-tag"] == "noindex, nofollow"
    assert blocked.status_code == 401
    assert blocked.headers["x-robots-tag"] == "noindex, nofollow"


def test_listen_hosts_stay_on_loopback_unless_bind_ip_is_private():
    from deploy.bind import listen_hosts

    assert listen_hosts(None) == ["127.0.0.1"]
    assert listen_hosts("127.0.0.1") == ["127.0.0.1"]
    assert listen_hosts("100.64.0.8") == ["127.0.0.1", "100.64.0.8"]
    with pytest.raises(SystemExit):
        listen_hosts("0.0.0.0")
    with pytest.raises(SystemExit):
        listen_hosts("203.0.113.10")


def test_admin_auth_protects_the_ui_and_the_sync_chat(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "yonetici")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    with TestClient(create_app(Orchestrator())) as client:
        blocked = client.get("/app")
        wrong = client.get("/api/agents", auth=("yonetici", "yanlis"))
        page = client.get("/app", auth=("yonetici", "gizli-sifre"))
        chat = client.post(
            "/api/chat",
            auth=("yonetici", "gizli-sifre"),
            json={"message": "Aylık sabit giderleri çıkar", "session_id": "auth-1"},
        )
    assert blocked.status_code == 401
    assert "Basic" in blocked.headers["www-authenticate"]
    assert wrong.status_code == 401
    assert page.status_code == 200
    assert "BCD Ofis" in page.text or "AI Command Center" in page.text
    assert chat.status_code == 200
    assert chat.json()["department"] == "finance"


def test_stream_publishes_the_running_agent_and_its_section():
    with TestClient(create_app(Orchestrator())) as client:
        response = client.post(
            "/api/chat/stream",
            json={"message": "Aylık sabit giderleri çıkar", "session_id": "stream-live"},
        )
    assert response.status_code == 200
    assert '"status": "running"' in response.text
    assert '"phase": "section"' in response.text
    assert '"phase": "done"' in response.text
    assert "45.000 TL" in response.text


def test_listen_hosts_accept_a_comma_separated_list():
    from deploy.bind import listen_hosts

    assert listen_hosts("100.64.0.8, 192.168.1.5,127.0.0.1") == ["127.0.0.1", "100.64.0.8", "192.168.1.5"]


def test_private_server_skips_missing_address_and_reports_busy_port():
    import socket as sockets

    from deploy.private_server import open_sockets

    # 100.64.0.8 bu makinede yok: atlanır, loopback açılır.
    opened = open_sockets(["127.0.0.1", "100.64.0.8"], 0)
    try:
        assert [sock.getsockname()[0] for sock in opened] == ["127.0.0.1"]
    finally:
        for sock in opened:
            sock.close()
    busy = sockets.socket(sockets.AF_INET, sockets.SOCK_STREAM)
    busy.bind(("127.0.0.1", 0))
    busy.listen(1)
    try:
        with pytest.raises(SystemExit, match="zaten kullanımda"):
            open_sockets(["127.0.0.1"], busy.getsockname()[1])
    finally:
        busy.close()
    with pytest.raises(SystemExit, match="Hiçbir adreste"):
        open_sockets(["100.64.0.8"], 0)


def test_client_config_exposes_public_server_url(monkeypatch):
    monkeypatch.setenv("NEXT_PUBLIC_SERVER_URL", "https://bcd-ofis.example.app/")
    with TestClient(create_app(Orchestrator())) as client:
        body = client.get("/config.js").text
    assert body.strip() == 'window.BCD_SERVER_URL = "https://bcd-ofis.example.app";'
    monkeypatch.setenv("NEXT_PUBLIC_SERVER_URL", "javascript:alert(1)")
    with TestClient(create_app(Orchestrator())) as client:
        assert client.get("/config.js").text.strip() == 'window.BCD_SERVER_URL = "";'


def test_cloud_mode_listens_on_all_interfaces(monkeypatch):
    import deploy.private_server as server

    seen = {}
    monkeypatch.setenv("DEPLOY_MODE", "cloud")
    monkeypatch.setenv("PORT", "0")
    monkeypatch.setattr(server, "open_sockets", lambda hosts, port: seen.update(hosts=hosts, port=port) or [])
    monkeypatch.setattr("storage.bootstrap.run", lambda: None)
    monkeypatch.setattr(server.uvicorn.Server, "run", lambda self, sockets=None: None)
    with pytest.raises(SystemExit):
        server._port()  # PORT=0 aralık dışı
    monkeypatch.setenv("PORT", "8123")
    server.main()
    assert seen == {"hosts": ["0.0.0.0"], "port": 8123}


def test_installer_falls_back_to_the_github_release(monkeypatch, tmp_path):
    import api.app as app_module
    from tools import releases

    monkeypatch.setattr(app_module, "INSTALLER", tmp_path / "downloads" / app_module.INSTALLER_NAME)
    monkeypatch.setenv("GITHUB_TOKEN", "test-token")
    releases.reset_cache()
    calls = []

    class Reply:
        def __init__(self, status, payload=None, headers=None):
            self.status_code, self._payload, self.headers = status, payload, headers or {}

        def json(self):
            return self._payload

    def fake_get(url, params=None, headers=None, timeout=None, follow_redirects=True):
        calls.append((url, headers.get("Accept")))
        if url.endswith("/releases"):
            return Reply(200, [
                {"tag_name": "v-baska", "draft": False, "assets": []},
                {"tag_name": "desktop-v1.2.0", "draft": False, "assets": [
                    {"name": "latest.yml", "size": 300, "url": "https://api.github.com/assets/1"},
                    {"name": "BCD-Ofis-Setup.exe", "size": 90_000_000, "url": "https://api.github.com/assets/2"},
                ]},
            ])
        return Reply(302, headers={"location": "https://objects.githubusercontent.com/signed/" + url[-1]})

    monkeypatch.setattr(releases.httpx, "get", fake_get)
    try:
        with TestClient(create_app(Orchestrator())) as client:
            info = client.get("/api/download/info").json()
            assert info["available"] is True and info["bytes"] == 90_000_000
            update = client.get("/updates/latest.yml", follow_redirects=False)
            assert update.status_code == 302 and update.headers["location"].endswith("/signed/1")
            download = client.get("/download/windows", follow_redirects=False)
            assert download.headers["location"].endswith("/signed/2")
            assert client.get("/updates/BCD-Ofis-Setup.exe.blockmap", follow_redirects=False).status_code == 404
        assert ("https://api.github.com/assets/2", "application/octet-stream") in calls
    finally:
        releases.reset_cache()
