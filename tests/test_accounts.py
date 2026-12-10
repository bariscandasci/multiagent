import json

from fastapi.testclient import TestClient

import api.auth as auth
from api.app import create_app
from memory.session import Orchestrator
from tools.json_store import read_json


def _client():
    return TestClient(create_app(Orchestrator()))


def _lock(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")


def test_login_page_and_install_files_stay_public(monkeypatch, tmp_path):
    _lock(monkeypatch)
    monkeypatch.setattr("api.app.installer_file", lambda: tmp_path / "missing.exe")
    with _client() as client:
        page = client.get("/giris")
        manifest = client.get("/manifest.json")
        worker = client.get("/sw.js")
        icon = client.get("/icon-192.png")
        logo = client.get("/static/bcd-logo.jpeg")
        logo_png = client.get("/static/bcd-logo.png")
        comwit = client.get("/static/comwit-logo.png")
        browser = client.get("/", headers={"accept": "text/html"})
        app_page = client.get("/app", headers={"accept": "text/html"})
        missing = client.get("/download/windows")
        info = client.get("/api/download/info")
    assert page.status_code == 200
    # Yeni logo girişsiz de gelir (giriş ekranında kullanılır) ve köşeleri şeffaf PNG'dir.
    assert logo_png.status_code == 200 and logo_png.content[:8] == b"\x89PNG\r\n\x1a\n"
    # ComWit logosu girişsiz de gelir (giriş ekranında kullanılır); giriş sayfası ürün adını gösterir.
    assert comwit.status_code == 200 and comwit.content[:8] == b"\x89PNG\r\n\x1a\n"
    assert 'src="/static/comwit-logo.png"' in page.text and "ComWit" in page.text and "ComWit" in page.text
    assert "Hesap oluştur" in page.text
    assert "Tekrar hoş geldiniz" in page.text
    assert "E-posta ile giriş yap" in page.text
    assert "auth-card" in page.text
    assert manifest.status_code == 200
    body = manifest.json()
    assert body["name"] == "ComWit"
    assert body["short_name"] == "ComWit"
    assert body["display"] == "standalone"
    assert body["orientation"] == "portrait-primary"
    assert "standalone" in body["display_override"]
    assert body["start_url"] == "/app"
    assert body["scope"] == "/"
    assert body["theme_color"] == "#1e1f22"
    assert worker.status_code == 200
    assert "fetch" in worker.text
    assert icon.status_code == 200
    assert icon.headers["content-type"].startswith("image/png")
    assert logo.status_code == 200
    assert logo.headers["content-type"].startswith("image/jpeg")
    assert browser.status_code == 200
    assert "Herkes aynı odada." in browser.text
    assert 'href="/download/windows"' in browser.text
    assert app_page.status_code == 401
    assert "www-authenticate" not in app_page.headers
    assert "Hesap oluştur" in app_page.text or "Tekrar hoş geldiniz" in app_page.text
    assert "login-panel" in page.text
    assert "join-panel" in page.text
    assert missing.status_code == 404
    assert "henüz derlenmedi" in missing.json()["detail"]
    assert info.status_code == 200
    assert info.json()["available"] is False
    assert info.json()["filename"] == "BCD-Ofis-Setup.exe"


def test_windows_installer_downloads_when_it_exists(monkeypatch, tmp_path):
    payload = b"MZ-bcd-ofis"
    installer = tmp_path / "BCD-Ofis-Setup.exe"
    installer.write_bytes(payload)
    monkeypatch.setattr("api.app.installer_file", lambda: installer)
    with _client() as client:
        info = client.get("/api/download/info")
        download = client.get("/download/windows")
    assert info.status_code == 200
    assert info.json()["available"] is True
    assert info.json()["bytes"] == len(payload)
    assert download.status_code == 200
    assert download.content == payload
    assert "BCD-Ofis-Setup.exe" in download.headers["content-disposition"]


def test_wrong_invite_is_rejected_and_password_is_hashed(monkeypatch):
    _lock(monkeypatch)
    with _client() as client:
        rejected = client.post(
            "/api/auth/register",
            json={
                "invite_code": "yanlis",
                "name": "Deniz Yılmaz",
                "title": "Tasarım",
                "username": "deniz",
                "password": "calisan-sifre",
            },
        )
        created = client.post(
            "/api/auth/register",
            json={
                "invite_code": "BCD-2026",
                "name": "Deniz Yılmaz",
                "title": "Tasarım",
                "username": "deniz",
                "password": "calisan-sifre",
            },
        )
    assert rejected.status_code == 403
    assert created.status_code == 200
    assert "httponly" in created.headers["set-cookie"].lower()
    stored = read_json(auth.USERS_PATH)
    assert stored["users"][0]["username"] == "deniz"
    assert stored["users"][0]["password_hash"].startswith("pbkdf2_sha256$")
    assert "calisan-sifre" not in json.dumps(stored, ensure_ascii=False)


def test_session_cookie_opens_the_page_and_the_office_socket(monkeypatch):
    _lock(monkeypatch)
    with _client() as client:
        created = client.post(
            "/api/auth/register",
            json={
                "invite_code": "BCD-2026",
                "name": "Deniz Yılmaz",
                "title": "Tasarım",
                "username": "deniz",
                "password": "calisan-sifre",
            },
        )
        token = created.cookies.get("bcd_session")
        landing = client.get("/")
        page = client.get("/app")
        me = client.get("/api/auth/me")
        directory = client.get("/api/auth/directory")
        with client.websocket_connect("/ws/office", headers={"cookie": f"bcd_session={token}"}) as socket:
            socket.send_json({"type": "hello", "name": "Deniz Yılmaz", "title": "Tasarım"})
            welcome = socket.receive_json()
    assert token
    assert landing.status_code == 200
    assert "Herkes aynı odada." in landing.text
    assert "Tarayıcıda Aç" not in landing.text
    assert page.status_code == 200
    assert page.headers.get("location") is None
    assert "AI Command Center" in page.text or "ComWit" in page.text
    assert 'src="/static/bcd-logo.png"' in page.text
    assert "border-radius: 12px" in page.text
    assert "object-fit: cover" in page.text
    assert me.json()["role"] == "employee"
    assert me.json()["name"] == "Deniz Yılmaz"
    names = [person["name"] for person in directory.json()["people"]]
    assert "Deniz Yılmaz" in names
    assert welcome["type"] == "welcome"


def test_disabled_employee_is_rejected(monkeypatch):
    _lock(monkeypatch)
    with _client() as client:
        client.post(
            "/api/auth/register",
            json={
                "invite_code": "BCD-2026",
                "name": "Deniz Yılmaz",
                "title": "Tasarım",
                "username": "deniz",
                "password": "calisan-sifre",
            },
        )
        founder = client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"})
        blocked = client.post("/api/auth/users/deniz/disable")
        client.post("/api/auth/logout")
        again = client.post("/api/auth/login", json={"username": "deniz", "password": "calisan-sifre"})
    assert founder.status_code == 200
    assert founder.json()["role"] == "founder"
    assert blocked.status_code == 200
    assert blocked.json()["disabled"] is True
    assert again.status_code == 403


def test_founder_can_change_the_invite_and_an_employee_cannot(monkeypatch):
    _lock(monkeypatch)
    with _client() as client:
        employee = client.post(
            "/api/auth/register",
            json={
                "invite_code": "BCD-2026",
                "name": "Deniz Yılmaz",
                "title": "Tasarım",
                "username": "deniz",
                "password": "calisan-sifre",
            },
        )
        forbidden = client.post("/api/auth/invite", json={"code": "YENI-KOD"})
        client.cookies.clear()
        founder = client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"})
        updated = client.post("/api/auth/invite", json={"code": "YENI-KOD"})
        client.cookies.clear()
        stale = client.post(
            "/api/auth/register",
            json={
                "invite_code": "BCD-2026",
                "name": "Ece Demir",
                "title": "Satış",
                "username": "ece",
                "password": "calisan-sifre",
            },
        )
        fresh = client.post(
            "/api/auth/register",
            json={
                "invite_code": "YENI-KOD",
                "name": "Ece Demir",
                "title": "Satış",
                "username": "ece",
                "password": "calisan-sifre",
            },
        )
    assert employee.status_code == 200
    assert forbidden.status_code == 403
    assert founder.json()["title"] == "Kurucu (Admin)"
    assert updated.status_code == 200
    assert updated.json()["invite_code"] == "YENI-KOD"
    assert stale.status_code == 403
    assert fresh.status_code == 200


def test_founder_can_reopen_or_delete_a_registered_member(monkeypatch):
    _lock(monkeypatch)
    with _client() as client:
        client.post(
            "/api/auth/register",
            json={
                "invite_code": "BCD-2026",
                "name": "Deniz Yılmaz",
                "title": "Tasarım",
                "username": "deniz",
                "password": "calisan-sifre",
            },
        )
        client.cookies.clear()
        founder = client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"})
        blocked = client.post("/api/auth/users/deniz/disable")
        opened = client.post("/api/auth/users/deniz/enable")
        team = client.get("/api/auth/team").json()
        deniz = next(user for user in team["users"] if user["username"] == "deniz")
        removed = client.delete("/api/auth/users/deniz")
        after = client.get("/api/auth/team").json()
        founder_row = next(user for user in after["users"] if user["role"] == "founder")
        kept = client.delete("/api/auth/users/kurucu")
    assert founder.status_code == 200
    assert blocked.json()["disabled"] is True
    assert opened.json()["disabled"] is False
    assert deniz["role"] == "employee"
    assert deniz["title"] == "Tasarım"
    assert deniz["created_at"]
    assert deniz["online"] is False
    assert removed.status_code == 200
    assert removed.json()["deleted"] is True
    assert [user["username"] for user in after["users"]] == [founder_row["username"]]
    assert kept.status_code == 403


def test_forwarded_https_marks_the_cookie_secure_only_when_enabled(monkeypatch):
    _lock(monkeypatch)
    monkeypatch.setenv("ALLOW_PUBLIC_PROXY", "false")
    with _client() as client:
        hidden = client.post(
            "/api/auth/login",
            headers={"x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.8"},
            json={"username": "kurucu", "password": "gizli-sifre"},
        )
    monkeypatch.setenv("ALLOW_PUBLIC_PROXY", "true")
    with _client() as client:
        trusted = client.post(
            "/api/auth/login",
            headers={"x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.8"},
            json={"username": "kurucu", "password": "gizli-sifre"},
        )
    assert "secure" not in hidden.headers["set-cookie"].lower()
    assert "secure" in trusted.headers["set-cookie"].lower()
    assert trusted.json()["role"] == "founder"


def test_profile_photo_is_saved_validated_and_shared(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")
    with TestClient(create_app(Orchestrator())) as client:
        client.post("/api/auth/register", json={"invite_code": "BCD-2026", "name": "Ada", "title": "Ekip", "username": "ada", "password": "uzun-sifre-1"})
        png = b"\x89PNG\r\n\x1a\n" + b"0" * 64
        upload = client.post("/api/attachments", files={"file": ("ben.png", png, "image/png")}).json()
        saved = client.patch("/api/auth/me", json={"name": "Ada", "title": "Ekip", "avatar": upload["url"]}).json()
        assert saved["avatar"] == upload["url"]
        assert client.get("/api/auth/me").json()["avatar"] == upload["url"]
        people = client.get("/api/auth/directory").json()["people"]
        assert next(row for row in people if row["username"] == "ada")["avatar"] == upload["url"]
        # Yalnız uygulamaya yüklenmiş görsel adresi kabul edilir
        bad = client.patch("/api/auth/me", json={"name": "Ada", "title": "Ekip", "avatar": "javascript:alert(1)"}).json()
        assert bad["avatar"] == ""
        with client.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            assert ws.receive_json()["self"]["avatar"] == ""
            ws.send_json({"type": "profile", "status": "invisible", "avatar": upload["url"]})
            peer = ws.receive_json()["peer"]
            assert peer["status"] == "invisible" and peer["avatar"] == upload["url"]


def _signup(client, username, code):
    return client.post(
        "/api/auth/register",
        json={"invite_code": code, "name": username.title(), "title": "Üye", "username": username, "password": "calisan-sifre"},
    )


def test_signup_without_invite_joins_no_community_and_code_picks_the_matching_one(monkeypatch):
    _lock(monkeypatch)
    with _client() as client:
        # Kodsuz kayıt serbest; hiçbir topluluğa (ana topluluk dahil) girmez.
        plain = _signup(client, "kodsuz", "")
        assert plain.status_code == 200
        assert client.get("/api/communities").json()["communities"] == []
        assert client.get("/api/communities/bcd").status_code == 403
        # Ana topluluğun kanal kataloğu ve kanalları da dışlanan kullanıcıya gitmez.
        view = client.get("/api/channels").json()
        assert view["catalog"] == [] and view["channels"] == {}
        # Ekip kodu ile sonradan ana topluluğa girilebilir.
        joined = client.post("/api/communities/join", json={"invite_code": "BCD-2026"})
        assert joined.status_code == 200 and joined.json()["id"] == "bcd"
        assert [c["id"] for c in client.get("/api/communities").json()["communities"]] == ["bcd"]
        # Ekip koduyla kayıt: ana topluluk (eski davranış).
        client.cookies.clear()
        assert _signup(client, "ekipli", "BCD-2026").status_code == 200
        assert [c["id"] for c in client.get("/api/communities").json()["communities"]] == ["bcd"]
        assert client.get("/api/channels").json()["catalog"]  # ekip kodlu kullanıcı ana kanalları görür
        # Topluluk koduyla kayıt: yalnız o topluluk.
        client.cookies.clear()
        client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"})
        made = client.post("/api/communities", json={"name": "Okey Kulübü"})
        assert made.status_code == 200
        cid = made.json()["id"]
        code = client.get(f"/api/communities/{cid}").json()["invite_code"]
        client.cookies.clear()
        assert _signup(client, "klupcu", code).status_code == 200
        ids = [c["id"] for c in client.get("/api/communities").json()["communities"]]
        assert ids == [cid]
        assert client.get("/api/communities/bcd").status_code == 403
        # Yanlış kod hâlâ reddedilir ve hesap açılmaz.
        client.cookies.clear()
        assert _signup(client, "yanlis", "BOYLE-YOK").status_code == 403
        assert client.post("/api/auth/login", json={"username": "yanlis", "password": "calisan-sifre"}).status_code == 401


def test_private_sections_only_for_founder_and_granted_members(monkeypatch):
    _lock(monkeypatch)
    private = ["/api/expenses", "/api/projects", "/api/agents", "/api/sessions", "/api/crm", "/api/knowledge", "/api/memory", "/api/agents/config"]
    with _client() as client:
        assert _signup(client, "deniz", "BCD-2026").status_code == 200
        me = client.get("/api/auth/me").json()
        assert me["private_access"] is False
        for path in private:
            assert client.get(path).status_code == 403, path
        assert client.post("/api/chat", json={"message": "merhaba", "session_id": "s1"}).status_code == 403
        assert client.post("/api/auth/users/deniz/private-access", json={"allowed": True}).status_code == 403  # kendine veremez
        client.cookies.clear()
        founder = client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"})
        assert founder.json()["private_access"] is True
        team = {u["username"]: u for u in client.get("/api/auth/team").json()["users"]}
        assert team["deniz"]["private_access"] is False and team["kurucu"]["private_access"] is True
        for path in private:
            assert client.get(path).status_code == 200, path
        granted = client.post("/api/auth/users/deniz/private-access", json={"allowed": True})
        assert granted.status_code == 200 and granted.json()["private_access"] is True
        assert client.post("/api/auth/users/kurucu/private-access", json={"allowed": False}).status_code == 403
        client.cookies.clear()
        client.post("/api/auth/login", json={"username": "deniz", "password": "calisan-sifre"})
        assert client.get("/api/auth/me").json()["private_access"] is True
        for path in private:
            assert client.get(path).status_code == 200, path
        client.cookies.clear()
        client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"})
        client.post("/api/auth/users/deniz/private-access", json={"allowed": False})
        client.cookies.clear()
        client.post("/api/auth/login", json={"username": "deniz", "password": "calisan-sifre"})
        assert client.get("/api/expenses").status_code == 403


def test_new_wall_logo_and_library_assets_are_served(monkeypatch):
    _lock(monkeypatch)
    with _client() as client:
        _signup(client, "okur", "BCD-2026")
        logo = client.get("/images/bcd-logo-hex.jpg")
        cut = client.get("/images/bcd-logo-cut.png")
        data = client.get("/static/modules/books_data.js")
        reader = client.get("/static/modules/library.js")
    assert logo.status_code == 200 and logo.headers["content-type"] == "image/jpeg" and logo.content[:2] == b"\xff\xd8"
    assert cut.status_code == 200 and cut.headers["content-type"] == "image/png" and cut.content[:4] == b"\x89PNG"
    assert data.status_code == 200 and "Alice's Adventures in Wonderland" in data.text and "Moby" in data.text
    assert reader.status_code == 200 and "openLibrary" in reader.text


def test_universities_are_hidden_behind_private_access_until_opened(monkeypatch):
    _lock(monkeypatch)
    paths = ["/api/universities", "/api/universities/karabuk-universitesi"]
    with _client() as client:
        assert _signup(client, "ogrenci", "BCD-2026").status_code == 200
        for path in paths:
            denied = client.get(path)
            assert denied.status_code == 403, path
            assert "yakında" in denied.json()["detail"].lower()
        client.cookies.clear()
        client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"})
        assert client.get("/api/universities").status_code == 200
        client.post("/api/auth/users/ogrenci/private-access", json={"allowed": True})
        client.cookies.clear()
        client.post("/api/auth/login", json={"username": "ogrenci", "password": "calisan-sifre"})
        assert client.get("/api/universities").status_code == 200


def test_archive_materials_are_attached_to_the_right_professors_once(monkeypatch):
    from tools import universities as store

    store._PG_CACHE = None
    store.ensure_kbu_catalog()
    names = store.professor_name_map()
    orak = names["i̇lhami muharrem orak"]
    karaoglan = names["kürşat mustafa karaoğlan"]
    store.apply_materials_seed()  # arka plan tohumlaması önce çalışmış olabilir; ikisi de aynı sonucu verir
    again = store.apply_materials_seed()
    assert again["ok"] and again["added"] == 0 and again["matched"] == 114
    orak_pack = store.list_materials(orak)
    kk_mats = store.list_materials(karaoglan)["materials"]
    orak_mats = orak_pack["materials"]
    assert len(orak_mats) == 2 + 71 and len(kk_mats) == 3
    orak_mats = [m for m in orak_mats if m["course_name"] == "DATABASE MANAGEMENT"]
    assert len(orak_mats) == 2
    assert {m["exam_term"] for m in orak_mats} == {"Final"} and {m["exam_term"] for m in kk_mats} == {"Vize"}
    assert all(m["material_type"] == "cikmis" and m["file_url"].startswith("https://drive.google.com/file/d/") for m in orak_mats + kk_mats)
    courses = {c["course_name"]: c["counts"]["cikmis"] for c in orak_pack["courses"]}
    assert courses.get("DATABASE MANAGEMENT") == 2

    # Oğuzhan Menemencioğlu'nun CPE323 sayfasındaki slayt ve lab dosyaları (katalogdaki yazım: MEMEMENCİOĞLU).
    mem = store.list_materials(names["oğuzhan mememenci̇oğlu"])
    kinds = {c["course_name"]: c["counts"] for c in mem["courses"]}
    cpe = kinds["CPE323 MICROPROCESSORS"]
    assert cpe["slayt"] == 30 and cpe["not"] == 8 and cpe["total"] == 38
    assert all(m["file_url"].startswith("https://oguzhan.menemencioglu.info/sites/default/files/") for m in mem["materials"])

    # İlhami Orak'ın Dropbox klasörü (Data Communication): 20 çıkmış, 10 örnek/not, 41 slayt.
    dc = {c["course_name"]: c["counts"] for c in orak_pack["courses"]}["DATA COMMUNİCATİONS"]
    assert dc["cikmis"] == 20 and dc["not"] == 10 and dc["slayt"] == 41
    dropbox = [m for m in orak_pack["materials"] if "dropbox.com" in m["file_url"]]
    assert len(dropbox) == 71 and all(len(m["file_url"]) <= 400 for m in dropbox)
    terms = {m["exam_term"] for m in dropbox if m["material_type"] == "cikmis"}
    assert terms == {"Vize", "Final", "Büt"}


def test_default_community_legacy_name_is_renamed_to_the_product_name():
    from tools import communities

    legacy = communities._normalize({"id": "bcd", "name": "BCD TECHNOLOGIES"})
    other = communities._normalize({"id": "c-0123456789", "name": "BCD TECHNOLOGIES"})
    assert legacy["name"] == communities.DEFAULT_NAME == "ComWit"
    assert other["name"] == "BCD TECHNOLOGIES"  # başka topluluğun adına dokunulmaz
