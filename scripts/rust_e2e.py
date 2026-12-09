"""Rust (ön) + Python (arka) birlikte: ortak kullanıcı kaydı üzerinde uçtan uca sınama.

Kullanım: cargo build (rust/) sonra `python scripts/rust_e2e.py`.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
tmp = Path(tempfile.mkdtemp())
(tmp / "data").mkdir()
env = {**os.environ, "ADMIN_USERNAME": "boss", "ADMIN_PASSWORD": "founder-pass-1", "SESSION_SECRET": "e2e",
       "TEAM_INVITE_CODE": "INV-1", "DATABASE_URL": os.environ.get("E2E_DATABASE_URL", ""), "APP_ROOT": str(tmp), "PYTHON_UPSTREAM": "http://127.0.0.1:18000",
       "RUST_BIND": "127.0.0.1:18080", "INTERNAL_TOKEN": "e2e-internal", "HUB_LINK": os.environ.get("E2E_HUB_LINK", ""), "HUB_MAX_FRAME": "65536"}
(tmp / "desktop-app").mkdir()
(tmp / "desktop-app" / "game_catalog.json").write_bytes((ROOT / "desktop-app" / "game_catalog.json").read_bytes())
launcher = tmp / "py_server.py"
launcher.write_text(f"""
import sys; sys.path.insert(0, {str(ROOT)!r})
from pathlib import Path
import api.auth as auth
import api.db as _db
import tools.communities as _comm
import tools.channel_meta as _cm
import tools.bot_system as _bs
_bs.CUSTOM_DIR = Path({str(tmp / 'data' / 'custom_bots')!r})
_cm.STORE = Path({str(tmp / 'data' / 'kanal_meta.json')!r})
_comm.DIR = Path({str(tmp / 'data' / 'topluluklar')!r})
_db.DB_PATH = Path({str(tmp / 'data' / 'bcd_ofis.db')!r})
auth.USERS_PATH = Path({str(tmp / 'data' / 'kullanicilar.json')!r})
import tools.universities as _u
def _usqlite():
    import sqlite3
    c = sqlite3.connect(Path({str(tmp / 'data' / 'bcd_ofis.db')!r}), timeout=5)
    c.row_factory = sqlite3.Row
    c.executescript(_u._SQLITE_SCHEMA)
    return c
_u._sqlite = _usqlite
import tools.attachments as _att
_att.META_DIR = Path({str(tmp / 'data' / 'ekler')!r})
_att.BLOB_DIR = _att.META_DIR / "dosyalar"
import uvicorn
from api.app import app
uvicorn.run(app, host="127.0.0.1", port=18000, log_level="warning")
""")
procs = [subprocess.Popen([sys.executable, str(launcher)], env=env, cwd=ROOT),
         subprocess.Popen([str(ROOT / "rust/target/debug/bcd-server")], env=env, cwd=ROOT / "rust")]


def _j(raw):
    try:
        return json.loads(raw or b"null")
    except ValueError:
        return raw.decode(errors="replace")


def call(method, path, body=None, cookie=None, port=18080, basic=None):
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Content-Type": "application/json"})
    if cookie:
        req.add_header("Cookie", cookie)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, _j(r.read()), r.headers
    except urllib.error.HTTPError as e:
        return e.code, _j(e.read()), e.headers


def ck(headers):
    return headers["Set-Cookie"].split(";")[0]


ok = True


def check(name, cond, extra=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + name, "" if cond else extra)


try:
    for _ in range(60):
        try:
            urllib.request.urlopen("http://127.0.0.1:18080/rust/health", timeout=1)
            urllib.request.urlopen("http://127.0.0.1:18000/api/health", timeout=1)
            break
        except Exception:
            time.sleep(0.5)
    reg = {"invite_code": "INV-1", "name": "Ali Veli", "title": "Dev", "username": "ali", "password": "pw-12345678"}
    st, b, _ = call("POST", "/api/auth/register", {**reg, "invite_code": "yanlis"})
    check("register wrong invite -> 403", st == 403 and b["detail"] == "Davet kodu hatalı.", (st, b))
    st, b, _ = call("POST", "/api/auth/register", {**reg, "password": "x"})
    check("register short password -> 422", st == 422, (st, b))
    st, b, h = call("POST", "/api/auth/register", {**reg, "ref": "boss"})
    check("register ok", st == 200 and b["username"] == "ali" and "HttpOnly" in h["Set-Cookie"], (st, b))
    cookie = ck(h)
    st, b, _ = call("POST", "/api/auth/register", reg)
    check("register duplicate -> 409", st == 409, (st, b))
    # Python, Rust'ın yazdığı oturumu hemen tanımalı (önbellek geçersizlenir).
    st, b, _ = call("GET", "/api/auth/me", cookie=cookie, port=18000)
    check("python accepts rust session", st == 200 and b.get("username") == "ali", (st, b))
    st, b2, _ = call("GET", "/api/auth/me", cookie=cookie)
    check("rust /api/auth/me == python /api/auth/me", b2 == b, (b2, b))
    # Python yazar (süs), Rust'ın oturumunu ve kaydını bozmamalı.
    st, b, _ = call("PATCH", "/api/account/cosmetics", {"frame": "none"}, cookie=cookie, port=18000)
    check("python write ok", st == 200, (st, b))
    st, b, h2 = call("POST", "/api/auth/login", {"username": "ALI", "password": "pw-12345678"})
    check("rust login (case-insens.)", st == 200 and b["username"] == "ali", (st, b))
    cookie2 = ck(h2)
    st, b, _ = call("GET", "/api/account", cookie=cookie)
    sessions = b["security"]["sessions"]
    check("two sessions kept, first still valid", st == 200 and len(sessions) == 2, (st, sessions))
    st, b, _ = call("POST", "/api/auth/login", {"username": "ali", "password": "bad"})
    check("login bad password -> 401", st == 401 and b["detail"] == "Kullanıcı adı veya şifre hatalı.", (st, b))
    st, b, _ = call("POST", "/api/auth/login", {"username": "ali"})
    check("login missing field -> 422", st == 422 and b["detail"][0]["loc"] == ["body", "password"], (st, b))
    st, b, hf = call("POST", "/api/auth/login", {"username": "boss", "password": "founder-pass-1"})
    check("founder login", st == 200 and b["role"] == "founder", (st, b))
    st, b, _ = call("GET", "/api/account", cookie=ck(hf), port=18000)
    check("founder session works in python", st == 200 and len(b["security"]["sessions"]) == 1, (st, b))
    st, b, h3 = call("POST", "/api/auth/logout", cookie=cookie)
    check("logout", st == 200 and b == {"authenticated": False} and "Max-Age=0" in h3["Set-Cookie"], (st, b))
    st, _, _ = call("GET", "/api/account", cookie=cookie, port=18000)
    check("python rejects logged-out session", st == 401, st)
    st, _, _ = call("GET", "/api/account", cookie=cookie2)
    check("other session survives", st == 200, st)
    # ---- account yazma uçları (Rust) ----
    sys.path.insert(0, str(ROOT))
    from api.account import totp_now
    st, b, _ = call("PUT", "/api/account/email", {"email": "gecersiz"}, cookie=cookie2)
    check("email invalid -> 422", st == 422 and b["detail"] == "Geçerli bir e-posta adresi yazın.", (st, b))
    st, b, _ = call("PUT", "/api/account/email", {"email": "ali@example.com"}, cookie=cookie2)
    check("email set", st == 200 and b == {"masked": "a••@e••••••.com", "set": True, "verified": False}, (st, b))
    st, b, _ = call("PUT", "/api/account/email", {"email": "yeni@example.com", "password": "bad"}, cookie=cookie2)
    check("email change needs password -> 403", st == 403 and b["detail"] == "Parola hatalı.", (st, b))
    st, b, _ = call("PUT", "/api/account/email", {"email": "yeni@example.com", "password": "pw-12345678"}, cookie=cookie2)
    check("email change with password", st == 200, (st, b))
    st, b, _ = call("GET", "/api/account/email", cookie=cookie2, port=18000)
    check("python reads rust-written email", b == {"email": "yeni@example.com"}, (st, b))
    st, b, _ = call("PUT", "/api/account/prefs", {"theme": "acik", "app": {"zoom": 999, "spoilers": "always"}}, cookie=cookie2)
    check("prefs put", st == 200 and b["theme"] == "acik" and b["app"] == {"zoom": 200, "spoilers": "always"}, (st, b))
    st, b2, _ = call("GET", "/api/account/prefs", cookie=cookie2, port=18000)
    check("python reads rust prefs", b2 == b, (b2, b))
    st, b, _ = call("PUT", "/api/account/prefs", {"theme": "yok"}, cookie=cookie2)
    check("prefs bad theme -> 422", st == 422 and b["detail"] == "Geçersiz tema.", (st, b))
    st, b, _ = call("POST", "/api/account/2fa/setup", cookie=cookie2)
    secret = b["secret"]
    check("2fa setup", st == 200 and b["otpauth"].startswith("otpauth://totp/BCD%20Technologies:ali?secret="), (st, b))
    st, b, _ = call("POST", "/api/account/2fa/enable", {"code": "000000"}, cookie=cookie2)
    check("2fa enable wrong code -> 422", st == 422, (st, b))
    st, b, _ = call("POST", "/api/account/2fa/enable", {"code": totp_now(secret)}, cookie=cookie2)
    check("2fa enable", st == 200 and b == {"totp_enabled": True}, (st, b))
    st, b, _ = call("POST", "/api/auth/login", {"username": "ali", "password": "pw-12345678"})
    check("login needs otp -> 428", st == 428, (st, b))
    st, b, h4 = call("POST", "/api/auth/login", {"username": "ali", "password": "pw-12345678", "otp": totp_now(secret)})
    check("login with otp", st == 200, (st, b))
    cookie3 = ck(h4)
    st, b, _ = call("POST", "/api/account/2fa/disable", {"code": totp_now(secret)}, cookie=cookie3, port=18000)
    check("python disables rust-enabled 2fa", st == 200 and b == {"totp_enabled": False}, (st, b))
    st, b, _ = call("POST", "/api/account/password", {"current": "bad", "new": "newpass-1234"}, cookie=cookie3)
    check("password wrong current -> 403", st == 403, (st, b))
    st, b, _ = call("POST", "/api/account/password", {"current": "pw-12345678", "new": "short"}, cookie=cookie3)
    check("password too short -> 422", st == 422, (st, b))
    st, b, _ = call("POST", "/api/account/password", {"current": "pw-12345678", "new": "newpass-1234"}, cookie=cookie3)
    check("password change", st == 200 and b == {"changed": True}, (st, b))
    st, _, _ = call("GET", "/api/account", cookie=cookie2)
    check("password change closes other sessions", st == 401, st)
    st, b, _ = call("GET", "/api/account", cookie=cookie3)
    check("current session survives", st == 200 and len(b["security"]["sessions"]) == 1, (st, b))
    st, b, _ = call("POST", "/api/auth/login", {"username": "ali", "password": "newpass-1234"})
    check("login with new password (python-verifiable hash)", st == 200, (st, b))
    st, b, _ = call("POST", "/api/auth/login", {"username": "ali", "password": "newpass-1234"}, port=18000)
    check("python login with rust-hashed password", st == 200, (st, b))
    st, b, _ = call("POST", "/api/account/sessions/revoke-others", cookie=cookie3)
    check("revoke others", st == 200 and b == {"revoked": True}, (st, b))
    st, b, _ = call("GET", "/api/account", cookie=cookie3)
    sid = b["security"]["sessions"][0]["id"]
    check("only current session left", len(b["security"]["sessions"]) == 1, b["security"])
    st, b, _ = call("DELETE", f"/api/account/sessions/{sid}", cookie=cookie3)
    st, _, _ = call("GET", "/api/account", cookie=cookie3)
    check("revoke own session -> 401", st == 401, st)
    st, b, _ = call("POST", "/api/account/password", {"current": "x", "new": "y" * 9}, cookie=ck(hf))
    check("founder password managed by env -> 403", st == 403, (st, b))
    # Python'da kalan yazma ucu Rust'ın yazdığı kayıtla çalışır.
    st, b, h5 = call("POST", "/api/auth/login", {"username": "ali", "password": "newpass-1234"})
    st, b, _ = call("PATCH", "/api/account/privacy", {"visibility": "friends"}, cookie=ck(h5), port=18000)
    check("python privacy write after rust writes", st == 200 and b["privacy"]["visibility"] == "friends", (st, b))
    # ---- hesap: bağlantılar, davet bağlantısı, devre dışı / silme ----
    c5 = ck(h5)
    for nm, m, path, bd in (("conn put unknown", "PUT", "/api/account/connections/yok", {"handle": "abc"}), ("conn put steam", "PUT", "/api/account/connections/steam", {"handle": "abc"}),
                            ("conn put no handle", "PUT", "/api/account/connections/steam", {}), ("conn put long", "PUT", "/api/account/connections/steam", {"handle": "x" * 61}),
                            ("conn show missing", "PATCH", "/api/account/connections", {}), ("conn show null", "PATCH", "/api/account/connections", {"show": None}),
                            ("conn show bad", "PATCH", "/api/account/connections", {"show": "evet-belki"}),
                            ("disable no body", "POST", "/api/account/disable", {}), ("disable bad pw", "POST", "/api/account/disable", {"password": "yanlis"}),
                            ("delete bad confirm", "POST", "/api/account/delete", {"password": "newpass-1234", "confirm": "baskasi"}),
                            ("delete bad pw", "POST", "/api/account/delete", {"password": "yanlis", "confirm": "ali"})):
        st, b, _ = call(m, path, bd, cookie=c5)
        st2, b2, _ = call(m, path, bd, cookie=c5, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    for nm, m, path, bd in (("founder disable", "POST", "/api/account/disable", {"password": "founder-pass-1"}), ("founder delete", "POST", "/api/account/delete", {"password": "founder-pass-1", "confirm": "boss"})):
        st, b, _ = call(m, path, bd, cookie=ck(hf))
        st2, b2, _ = call(m, path, bd, cookie=ck(hf), port=18000)
        check(f"parity {nm}", st == st2 == 403 and b == b2, (st, b, st2, b2))
    st, b, _ = call("PATCH", "/api/account/connections", {"show": False}, cookie=c5)
    st2, b2, _ = call("PATCH", "/api/account/connections", {"show": False}, cookie=c5, port=18000)
    check("connections show parity", st == st2 == 200 and b == b2 == {"show_connections": False}, (b, b2))
    st, b, _ = call("PATCH", "/api/account/connections", {"show": "true"}, cookie=c5)
    check("connections show lax bool", st == 200 and b == {"show_connections": True}, (st, b))
    st, b, _ = call("DELETE", "/api/account/connections/github", cookie=c5)
    st2, b2, _ = call("DELETE", "/api/account/connections/github", cookie=c5, port=18000)
    check("connections delete parity", st == st2 == 200 and b == b2 == {"connections": []}, (b, b2))
    st, b, _ = call("GET", "/api/account/referral-link", cookie=c5)
    st2, b2, _ = call("GET", "/api/account/referral-link", cookie=c5, port=18000)
    check("referral link parity", st == st2 == 200 and b["link"] == b2["link"].replace(":18000", ":18080") and b["link"].endswith("/giris?ref=ali&davet=INV-1"), (b, b2))
    # devre dışı bırakma: oturum kapanır, giriş reddedilir
    st, b, hd = call("POST", "/api/auth/register", {**reg, "username": "gecici", "name": "Gecici K", "password": "pw-gecici-1234"})
    cd = ck(hd)
    st, b, h_ = call("POST", "/api/account/disable", {"password": "pw-gecici-1234"}, cookie=cd)
    check("rust disable own account", st == 200 and b == {"ok": True} and "Max-Age=0" in h_["Set-Cookie"], (st, b, h_.get("Set-Cookie")))
    st, b, _ = call("POST", "/api/auth/login", {"username": "gecici", "password": "pw-gecici-1234"})
    check("disabled account cannot log in", st == 403 and b["detail"] == "Hesap devre dışı.", (st, b))
    st, b, _ = call("GET", "/api/account", cookie=cd)
    check("disabled account session dead", st == 401, (st, b))
    # silme
    st, b, hs = call("POST", "/api/auth/register", {**reg, "username": "silinecek", "name": "Silinecek K", "password": "pw-silinecek-1"})
    cs = ck(hs)
    st, b, _ = call("POST", "/api/account/delete", {"password": "pw-silinecek-1", "confirm": "SILINECEK"}, cookie=cs)
    check("rust delete own account (confirm case-insensitive)", st == 200 and b == {"ok": True}, (st, b))
    st, b, _ = call("POST", "/api/auth/login", {"username": "silinecek", "password": "pw-silinecek-1"})
    check("deleted account cannot log in", st == 401, (st, b))
    st, b, _ = call("POST", "/api/auth/register", {**reg, "username": "silinecek", "name": "Silinecek K", "password": "pw-silinecek-1"})
    check("deleted username is free again", st == 200, (st, b))
    # ---- social (Rust veri katmanı + Python hub köprüsü) ----
    st, b, _ = call("GET", "/rust/health")
    pg = bool(env["DATABASE_URL"])
    # Postgres'te kullanıcı kaydına yalnız Python yazar; social her iki arka uçta Rust'ta.
    check("rust serves social (+ account writes on file backend), not proxied", b.get("social") is True and b.get("account_write") is (not pg), b)
    st, b, hl = call("POST", "/api/auth/login", {"username": "ali", "password": "newpass-1234"})
    ca = ck(hl)
    st, b, hv = call("POST", "/api/auth/register", {**reg, "username": "veli", "name": "Veli Can", "password": "pw-veli-1234"})
    cv = ck(hv)
    st, b, _ = call("GET", "/api/internal/x", port=18080)
    st, b, _ = call("GET", "/internal/hub/presence", port=18080)
    check("internal bridge not exposed through rust", st == 404, (st, b))
    st, b, _ = call("GET", "/api/social", cookie=ca)
    st2, b2, _ = call("GET", "/api/social", cookie=ca, port=18000)
    check("overview parity (empty)", st == 200 and b == b2, (b, b2))
    st, b, _ = call("POST", "/api/social/requests", {"username": "nobody"}, cookie=ca)
    check("request unknown user -> 404", st == 404 and b["detail"] == "Bu kullanıcı adıyla bir hesap yok.", (st, b))
    st, b, _ = call("POST", "/api/social/requests", {"username": "ali"}, cookie=ca)
    check("request self -> 422", st == 422, (st, b))
    st, b, _ = call("POST", "/api/social/requests", {"username": "veli"}, cookie=ca)
    check("friend request", st == 200 and b == {"status": "pending"}, (st, b))
    st, b, _ = call("POST", "/api/social/requests", {"username": "veli"}, cookie=ca)
    check("duplicate request -> 409", st == 409, (st, b))
    st, b, _ = call("GET", "/api/social", cookie=cv)
    st2, b2, _ = call("GET", "/api/social", cookie=cv, port=18000)
    check("incoming parity", st == 200 and b == b2 and [p["username"] for p in b["incoming"]] == ["ali"], (b, b2))
    st, b, _ = call("POST", "/api/social/dm/ali", {"text": "merhaba"}, cookie=cv)
    check("dm before friendship -> 403", st == 403, (st, b))
    st, b, _ = call("POST", "/api/social/requests/ali/accept", cookie=cv, port=18000)
    check("python accepts rust request", st == 200 and b == {"status": "accepted"}, (st, b))
    st, m1, _ = call("POST", "/api/social/dm/veli", {"text": "  selam   veli ", "nonce": "n1", "reply_to": ""}, cookie=ca)
    check("rust dm send", st == 200 and m1["text"] == "selam veli" and m1["nonce"] == "n1" and m1["sender"] == "ali", (st, m1))
    st, m2, _ = call("POST", "/api/social/dm/ali", {"text": "alo\nali", "reply_to": m1["mid"]}, cookie=cv, port=18000)
    check("python dm send", st == 200 and m2["reply_to"] == m1["mid"], (st, m2))
    for who, ck_, other in (("ali", ca, "veli"), ("veli", cv, "ali")):
        st, b, _ = call("GET", f"/api/social/dm/{other}", cookie=ck_)
        st2, b2, _ = call("GET", f"/api/social/dm/{other}", cookie=ck_, port=18000)
        check(f"history parity ({who})", st == 200 and b == b2 and len(b["messages"]) == 2, (b, b2))
    st, b, _ = call("GET", "/api/social/dm/veli?before=" + str(m2["id"]), cookie=ca)
    check("history before= pages", st == 200 and [m["mid"] for m in b["messages"]] == [m1["mid"]], (st, b))
    st, b, _ = call("PATCH", f"/api/social/dm/ali/{m1['mid']}", {"text": "x"}, cookie=cv)
    check("edit other's message -> 403", st == 403 and b["detail"] == "Yalnız kendi mesajını düzenleyebilirsin.", (st, b))
    st, b, _ = call("PATCH", f"/api/social/dm/veli/{m1['mid']}", {"text": "düzenlendi"}, cookie=ca)
    check("edit own", st == 200 and b["text"] == "düzenlendi" and b["edited_at"], (st, b))
    st, b, _ = call("POST", f"/api/social/dm/ali/{m1['mid']}/reactions", {"emoji": "👍"}, cookie=cv, port=18000)
    check("python reaction on rust message", st == 200 and b["reactions"] == {"👍": ["veli"]}, (st, b))
    st, b, _ = call("POST", f"/api/social/dm/veli/{m1['mid']}/reactions", {"emoji": "👍"}, cookie=ca)
    st, b, _ = call("POST", f"/api/social/dm/veli/{m1['mid']}/reactions", {"emoji": "abc"}, cookie=ca)
    check("bad reaction -> 422", st == 422, (st, b))
    st, b, _ = call("GET", "/api/social/dm/veli", cookie=ca)
    st2, b2, _ = call("GET", "/api/social/dm/veli", cookie=ca, port=18000)
    check("history parity after edit/react", b == b2 and b["messages"][0]["reactions"] == {"👍": ["veli", "ali"]}, (b, b2))
    st, b, _ = call("GET", "/api/social", cookie=ca)
    st2, b2, _ = call("GET", "/api/social", cookie=ca, port=18000)
    check("overview parity with last message", b == b2 and b["friends"][0]["last"]["id"] == m2["id"], (b, b2))
    st, b, _ = call("POST", "/api/social/dm/veli/typing", cookie=ca)
    check("typing", st == 200 and b == {"ok": True}, (st, b))
    st, b, _ = call("POST", "/api/social/dm/veli/call", {"video": True}, cookie=ca)
    st2, b2, _ = call("POST", "/api/social/dm/veli/call", {"video": True}, cookie=ca, port=18000)
    check("call parity", st == 200 and b == b2 == {"channel": "dm:ali|veli"}, (b, b2))
    st, b, _ = call("DELETE", f"/api/social/dm/veli/{m2['mid']}", cookie=ca)
    check("delete other's -> 403", st == 403 and b["detail"] == "Yalnız kendi mesajını silebilirsin.", (st, b))
    st, b, _ = call("DELETE", f"/api/social/dm/ali/{m2['mid']}", cookie=cv)
    check("delete own", st == 200 and b == {"ok": True}, (st, b))
    st, b, _ = call("POST", "/api/social/blocks", {"username": "veli"}, cookie=ca)
    check("block", st == 200 and b == {"status": "blocked"}, (st, b))
    st, b, _ = call("GET", "/api/social", cookie=ca)
    st2, b2, _ = call("GET", "/api/social", cookie=ca, port=18000)
    check("blocked overview parity", b == b2 and [p["username"] for p in b["blocked"]] == ["veli"] and b["friends"] == [], (b, b2))
    st, b, _ = call("POST", "/api/social/requests", {"username": "ali"}, cookie=cv)
    check("request to blocker -> 403", st == 403 and b["detail"] == "Bu kişiyle aranızda engelleme var.", (st, b))
    st, b, _ = call("DELETE", "/api/social/blocks/veli", cookie=ca)
    check("unblock", st == 200 and b == {"status": "none"}, (st, b))
    st, b, _ = call("DELETE", "/api/social/blocks/veli", cookie=ca)
    check("unblock again -> 404", st == 404, (st, b))
    st, b, _ = call("POST", "/api/social/dm/veli", {"text": ""}, cookie=ca)
    check("empty text -> 422", st == 422 and b["detail"][0]["loc"] == ["body", "text"], (st, b))
    # ---- communities (liste + keşfet: Rust; yazma/detay: Python) ----
    st, b, _ = call("POST", "/api/communities", {"name": "Test Topluluğu"}, cookie=ca, port=18000)
    cid, invite = b["id"], b.get("invite_code", "")
    st, b, _ = call("GET", f"/api/communities/{cid}", cookie=ca, port=18000)
    invite = b.get("invite_code") or invite
    st, b, _ = call("POST", "/api/communities/join", {"invite_code": invite}, cookie=cv, port=18000)
    check("python join", st == 200, (st, b))
    st, b, _ = call("PATCH", f"/api/communities/{cid}", {"is_public": True, "category": "Gaming", "description": "Herkese açık deneme topluluğu açıklaması"}, cookie=ca, port=18000)
    check("python community patch", st == 200 and b.get("is_public") is True, (st, str(b)[:200]))
    st, b, _ = call("POST", f"/api/communities/{cid}/boost", {"amount": 3}, cookie=cv, port=18000)
    st, b, _ = call("POST", f"/api/communities/{cid}/roles", {"name": "Özel", "color": "#112233", "permissions": ["kick_members"], "rank": 30}, cookie=ca, port=18000)
    st, b, _ = call("PATCH", f"/api/communities/{cid}/members/veli", {"role": "moderator"}, cookie=ca, port=18000)
    st, b, _ = call("POST", "/api/communities", {"name": "Gizli Topluluk"}, cookie=cv, port=18000)
    for who, c_ in (("ali", ca), ("veli", cv), ("founder", ck(hf))):
        st, b, _ = call("GET", "/api/communities", cookie=c_)
        st2, b2, _ = call("GET", "/api/communities", cookie=c_, port=18000)
        check(f"communities list parity ({who})", st == 200 and b == b2 and len(b["communities"]) >= (1 if who == "founder" else 2), (str(b)[:150], str(b2)[:150]))
        st, b, _ = call("GET", "/api/communities/discover", cookie=c_)
        st2, b2, _ = call("GET", "/api/communities/discover", cookie=c_, port=18000)
        check(f"discover parity ({who})", st == 200 and b == b2 and any(c["id"] == cid for c in b["communities"]), (st, [c["id"] for c in b.get("communities", [])], [c["id"] for c in b2.get("communities", [])]))
    st, b, _ = call("GET", "/api/communities")
    check("communities list without session -> 401", st == 401, (st, b))
    st, b, _ = call("POST", "/api/communities", {"name": "Y"}, cookie=ca)
    check("communities POST still proxied to python", st in (200, 422), (st, b))
    # ---- channel-meta (Rust; yayın köprüsü Python hub'ına) ----
    M = "/api/channel-meta"
    st, b, _ = call("GET", f"{M}/genel/pins")
    check("channel-meta no session -> 401", st == 401, (st, b))
    st, b, _ = call("POST", f"{M}/genel/pins", {"mid": "m1", "text": "ilk", "name": "ali", "at": "t1"}, cookie=ca)
    check("pin add", st == 200 and b["pinnedMessageIds"] == ["m1"] and b["type"] == "message_pins", (st, b))
    st, b, _ = call("POST", f"{M}/genel/pins", {"mid": "m2", "text": "ikinci"}, cookie=cv, port=18000)
    check("pin add via python", st == 200, (st, b))
    st, b, _ = call("POST", f"{M}/genel/pins", {"mid": "m1", "text": "yeniden"}, cookie=ca)
    st2, b2, _ = call("GET", f"{M}/genel/pins", cookie=ca, port=18000)
    st3, b3, _ = call("GET", f"{M}/genel/pins", cookie=ca)
    check("pins parity + dedupe", b2 == b3 and sorted(b3["pinnedMessageIds"]) == ["m1", "m2"] and len(b3["pins"]) == 2, (b2, b3))
    for bad in ({"mid": "null"}, {"mid": ""}, {"mid": "x" * 65}, {"mid": "a", "text": "x" * 501}, {}):
        st, b, _ = call("POST", f"{M}/genel/pins", bad, cookie=ca)
        st2, b2, _ = call("POST", f"{M}/genel/pins", bad, cookie=ca, port=18000)
        check(f"pin validation parity {str(bad)[:20]}", st == st2 and b == b2 and st in (400, 422), (st, b, st2, b2))
    st, b, _ = call("DELETE", f"{M}/genel/pins/m1", cookie=ca)
    st2, b2, _ = call("GET", f"{M}/genel/pins", cookie=cv, port=18000)
    check("pin remove", st == 200 and b["pinnedMessageIds"] == ["m2"] and b2["pinnedMessageIds"] == ["m2"], (b, b2))
    for mode in ("mentions", "mute_1h", "mute", "nothing", "bogus", "all"):
        st, b, _ = call("PUT", f"{M}/genel/notify", {"mode": mode}, cookie=ca)
        st2, b2, _ = call("GET", f"{M}/genel/notify", cookie=ca, port=18000)
        st3, b3, _ = call("GET", f"{M}/genel/notify", cookie=ca)
        exp = "all" if mode == "bogus" else ("mute" if mode.startswith("mute") else mode)
        check(f"notify {mode}", st == 200 and b["mode"] == exp and b["muted"] == (exp == "mute") and b2 == b3, (b, b2, b3))
    st, b, _ = call("PUT", f"{M}/genel/notify", {"mode": "mute_1h"}, cookie=ca)
    st2, b2, _ = call("PUT", f"{M}/genel/notify", {"mode": "mute_1h"}, cookie=ca, port=18000)
    check("mute_1h until shape parity", len(b["mute_until"]) == len(b2["mute_until"]) == 25 and b["mute_until"][19:] == "+00:00", (b, b2))
    st, b, _ = call("PUT", f"{M}/genel/notify", {"mode": "x" * 25}, cookie=ca)
    check("notify mode too long -> 422", st == 422, (st, b))
    st, b, _ = call("GET", f"{M}/order/{cid}", cookie=ca)
    check("order empty", st == 200 and b == {"order": []}, (st, b))
    st, b, _ = call("PUT", f"{M}/order/{cid}", {"order": [{"name": "a"}]}, cookie=ca)
    st2, b2, _ = call("PUT", f"{M}/order/{cid}", {"order": [{"name": "a"}]}, cookie=ca, port=18000)
    check("order put ignored parity", st == st2 == 200 and b == b2 == {"order": []}, (b, b2))
    st, b, _ = call("POST", f"{M}/order", {"order": []}, cookie=ca)
    st2, b2, _ = call("POST", f"{M}/order", {"order": []}, cookie=ca, port=18000)
    check("order post w/o community -> 400", st == st2 == 400 and b == b2, (st, b, st2, b2))
    st, b, _ = call("POST", f"{M}/order", {"order": [], "community_id": cid}, cookie=ca)
    st2, b2, _ = call("POST", f"{M}/order", {"order": [], "community_id": cid}, cookie=ca, port=18000)
    check("order post ignored parity", st == st2 == 200 and b == b2 and b["ignored"] is True, (b, b2))
    st, b, _ = call("PUT", f"{M}/layout/{cid}", {"order": [{"name": 5}]}, cookie=ca)
    st2, b2, _ = call("PUT", f"{M}/layout/{cid}", {"order": [{"name": 5}]}, cookie=ca, port=18000)
    check("layout item validation parity", st == st2 == 422 and b == b2, (st, b, st2, b2))
    rows = {"order": [{"name": "genel", "category_id": "c1"}, {"name": "x:duyuru"}, {"name": "__cat__:z"}, {"name": "genel"}]}
    st, b, _ = call("PUT", f"{M}/layout/{cid}", rows, cookie=cv)
    st2, b2, _ = call("PUT", f"{M}/layout/{cid}", rows, cookie=cv, port=18000)
    check("layout moderator parity", st == st2 and b == b2, (st, b, st2, b2))
    st, b, _ = call("PUT", f"{M}/layout/{cid}", rows, cookie=ck(hf))
    st2, b2, _ = call("PUT", f"{M}/layout/{cid}", rows, cookie=ck(hf), port=18000)
    check("layout non-member -> 403 parity", st == st2 == 403 and b == b2, (st, b, st2, b2))
    st, b, _ = call("PUT", f"{M}/layout/yok-boyle", rows, cookie=ca)
    st2, b2, _ = call("PUT", f"{M}/layout/yok-boyle", rows, cookie=ca, port=18000)
    check("layout unknown community -> 404 parity", st == st2 == 404 and b == b2, (st, b, st2, b2))
    st, b, _ = call("PUT", f"{M}/layout/{cid}", rows, cookie=ca)
    check("layout owner write", st == 200 and b["pinned"] == [{"name": "genel", "category_id": "c1"}, {"name": "duyuru", "category_id": ""}], (st, b))
    st, b, _ = call("POST", f"{M}/layout", {**rows, "community_id": cid}, cookie=ca)
    check("layout post", st == 200 and b["community_id"] == cid and len(b["pinned"]) == 2, (st, b))
    st, b, _ = call("GET", f"{M}/layout/{cid}", cookie=ca)
    st2, b2, _ = call("GET", f"{M}/layout/{cid}", cookie=ca, port=18000)
    check("layout get parity", st == 200 and b == b2 and len(b["pinned"]) == 2, (b, b2))
    # ---- bot sistemi okuma uçları (Rust; yazma Python) ----
    B = "/api/bots"
    st, b, _ = call("GET", f"{B}/catalog")
    check("bots no session -> 401", st == 401, (st, b))
    for qs in ("", "?q=mod", "?category=Moderasyon", "?category=M%C3%BCzik", "?q=xyz-yok", "?category=Seviye%20%26%20Ekonomi", "?category=oyun&q=a"):
        st, b, _ = call("GET", f"{B}/catalog{qs}", cookie=ca)
        st2, b2, _ = call("GET", f"{B}/catalog{qs}", cookie=ca, port=18000)
        check(f"bots catalog parity {qs}", st == 200 and b == b2 and len(b["official"]) + len(b["community"]) >= (0 if "yok" in qs else 1), (st, st2, str(b)[:120]))
    st, b, _ = call("POST", f"{B}/custom", {"name": "Deneme Botu", "description": "Merhaba bot", "commands": [{"name": "selam", "response": "Selam!"}], "publish": True}, cookie=ca, port=18000)
    check("python create custom bot", st == 200 and b["id"].startswith("c-"), (st, b))
    cbot = b["id"]
    st, b, _ = call("POST", f"{B}/custom", {"name": "Gizli Bot", "description": "yayınlanmamış"}, cookie=cv, port=18000)
    for qs in ("", "?q=deneme"):
        st, b, _ = call("GET", f"{B}/catalog{qs}", cookie=ca)
        st2, b2, _ = call("GET", f"{B}/catalog{qs}", cookie=ca, port=18000)
        check(f"bots catalog w/ custom parity {qs}", b == b2 and any(x["id"] == cbot for x in b["community"]) and all(x["name"] != "Gizli Bot" for x in b["community"]), (str(b)[:100], str(b2)[:100]))
    for who, c_ in (("ali", ca), ("veli", cv)):
        st, b, _ = call("GET", f"{B}/custom/mine", cookie=c_)
        st2, b2, _ = call("GET", f"{B}/custom/mine", cookie=c_, port=18000)
        check(f"custom/mine parity ({who})", st == 200 and b == b2 and len(b["bots"]) == 1 and b["bots"][0]["token"].startswith("bcd_"), (b, b2))
    for bid in (cbot, "mod-bot", "yok-bot", "x"):
        st, b, _ = call("GET", f"{B}/{bid}", cookie=ca)
        st2, b2, _ = call("GET", f"{B}/{bid}", cookie=ca, port=18000)
        check(f"bot detail parity {bid}", st == st2 and b == b2 and st in (200, 404), (st, st2, str(b)[:100], str(b2)[:100]))
    first = (call("GET", f"{B}/catalog", cookie=ca)[1]["official"] or [{"id": ""}])[0]["id"]
    st, b, _ = call("GET", f"{B}/{first}", cookie=ca)
    st2, b2, _ = call("GET", f"{B}/{first}", cookie=ca, port=18000)
    check("official bot detail parity", st == 200 and b == b2 and len(b["similar"]) == 3 and "token" not in b["bot"], (st, str(b)[:100]))
    st, b, _ = call("GET", f"{B}/installed/{cid}", cookie=ca)
    check("installed empty", st == 200 and b == {"bots": []}, (st, b))
    st, b, _ = call("POST", f"{B}/install", {"community_id": cid, "bot_id": first}, cookie=ca, port=18000)
    check("python install", st == 200, (st, b))
    for who, c_ in (("ali", ca), ("veli", cv)):
        st, b, _ = call("GET", f"{B}/installed/{cid}", cookie=c_)
        st2, b2, _ = call("GET", f"{B}/installed/{cid}", cookie=c_, port=18000)
        check(f"installed parity ({who})", st == 200 and b == b2 and [x["id"] for x in b["bots"]] == [first], (b, b2))
    for who, c_, code in (("founder", ck(hf), 403),):
        st, b, _ = call("GET", f"{B}/installed/{cid}", cookie=c_)
        st2, b2, _ = call("GET", f"{B}/installed/{cid}", cookie=c_, port=18000)
        check(f"installed non-member -> {code} ({who})", st == st2 == code and b == b2, (st, b, st2, b2))
    st, b, _ = call("GET", f"{B}/installed/c-000000000000", cookie=ca)
    st2, b2, _ = call("GET", f"{B}/installed/c-000000000000", cookie=ca, port=18000)
    check("installed unknown -> 404 parity", st == st2 == 404 and b == b2, (st, b, st2, b2))
    for qs in (f"?community_id={cid}", f"?channel={cid}:genel", "", "?channel=genel", "?community_id=c-000000000000"):
        st, b, _ = call("GET", f"{B}/commands{qs}", cookie=ca)
        st2, b2, _ = call("GET", f"{B}/commands{qs}", cookie=ca, port=18000)
        check(f"bot commands parity {qs}", st == 200 and b == b2 and (qs != f"?community_id={cid}" or len(b["commands"]) >= 1), (st, b, b2))
    for who, c_ in (("ali", ca), ("veli", cv), ("founder", ck(hf))):
        st, b, _ = call("GET", f"{B}/manageable", cookie=c_)
        st2, b2, _ = call("GET", f"{B}/manageable", cookie=c_, port=18000)
        check(f"manageable parity ({who})", st == 200 and b == b2, (b, b2))
    # ---- topluluk yazmaları: roller ve üyeler (Rust yazar, Python önbelleği damgayla yenilenir) ----
    C = f"/api/communities/{cid}"
    def pyget(c_):
        time.sleep(0.6)  # Postgres'te Python damga denetimi en çok 0,5 sn gecikir (yazmalar hep tazedir)
        return call("GET", C, cookie=c_, port=18000)
    def pyroles():
        return {r["id"]: r for r in pyget(ca)[1].get("roles", [])}
    st, b, _ = call("GET", C, cookie=ca, port=18000)
    check("python detail shape", st == 200 and "roles" in b and "members" in b, (st, str(b)[:150]))
    st, b, _ = call("POST", f"{C}/roles", {"name": "Rust Rol", "color": "#123456", "permissions": ["kick_members", "bogus"], "rank": 30}, cookie=ca)
    check("rust add role", st == 200 and b["permissions"] == ["kick_members"] and b["id"].startswith("r-") and b["color"] == "#123456" and b["builtin"] is False, (st, b))
    rid = b["id"]
    check("python sees rust-written role", pyroles().get(rid, {}).get("name") == "Rust Rol", pyroles().keys())
    st, b, _ = call("POST", f"{C}/roles", {"name": "Py Rol", "permissions": ["view_members"], "rank": 40}, cookie=ca, port=18000)
    pid = b["id"]
    st, b, _ = call("PATCH", f"{C}/roles/{rid}", {"name": "Yeni Ad", "color": "zzz", "permissions": ["view_members", "pin_channels"], "rank": 35}, cookie=ca)
    check("rust patch role (after python write)", st == 200 and b["name"] == "Yeni Ad" and b["color"] == "#123456" and b["rank"] == 35 and b["permissions"] == ["view_members", "pin_channels"], (st, b))
    roles = pyroles()
    check("both roles present in python after interleaved writes", roles[rid]["name"] == "Yeni Ad" and pid in roles, list(roles))
    cases = [
        ("add: short name", "POST", f"{C}/roles", {"name": "a"}, ca),
        ("add: rank too high", "POST", f"{C}/roles", {"name": "Yuksek", "rank": 100}, ca),
        ("add: rank too low", "POST", f"{C}/roles", {"name": "Dusuk", "rank": 5}, ca),
        ("add: bad rank type", "POST", f"{C}/roles", {"name": "Tip", "rank": "x"}, ca),
        ("add: name too long", "POST", f"{C}/roles", {"name": "x" * 25}, ca),
        ("add: missing name", "POST", f"{C}/roles", {}, ca),
        ("add: moderator no perm", "POST", f"{C}/roles", {"name": "Mod Rol"}, cv),
        ("add: non-member", "POST", f"{C}/roles", {"name": "Dis Rol"}, ck(hf)),
        ("add: unknown community", "POST", "/api/communities/c-000000000000/roles", {"name": "Hayalet"}, ca),
        ("patch: missing role", "PATCH", f"{C}/roles/r-yok", {"name": "Yok"}, ca),
        ("patch: owner role", "PATCH", f"{C}/roles/owner", {"name": "Kurucu2"}, ca),
        ("patch: bad rank", "PATCH", f"{C}/roles/{rid}", {"rank": 200}, ca),
        ("patch: bad name", "PATCH", f"{C}/roles/{rid}", {"name": "a"}, ca),
        ("patch: bad perms type", "PATCH", f"{C}/roles/{rid}", {"permissions": "x"}, ca),
        ("patch: non-member", "PATCH", f"{C}/roles/{rid}", {"name": "Xyz"}, ck(hf)),
        ("delete: builtin", "DELETE", f"{C}/roles/admin", None, ca),
        ("delete: missing", "DELETE", f"{C}/roles/r-yok", None, ca),
        ("member: self role", "PATCH", f"{C}/members/ali", {"role": "admin"}, ca),
        ("member: owner role", "PATCH", f"{C}/members/veli", {"role": "owner"}, ca),
        ("member: unknown role", "PATCH", f"{C}/members/veli", {"role": "r-yok"}, ca),
        ("member: unknown user", "PATCH", f"{C}/members/hayalet", {"role": "admin"}, ca),
        ("member: empty role", "PATCH", f"{C}/members/veli", {"role": ""}, ca),
        ("member: veli no perm", "PATCH", f"{C}/members/ali", {"role": "member"}, cv),
        ("kick: veli no perm on owner", "DELETE", f"{C}/members/ali", None, cv),
        ("kick: unknown", "DELETE", f"{C}/members/hayalet", None, ca),
        ("leave: owner", "DELETE", f"{C}/members/me", None, ca),
        ("leave: non-member", "DELETE", f"{C}/members/me", None, ck(hf)),
    ]
    for name, m, path, body, c_ in cases:
        st, b, _ = call(m, path, body, cookie=c_)
        st2, b2, _ = call(m, path, body, cookie=c_, port=18000)
        check(f"parity {name}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("PATCH", f"{C}/members/veli", {"role": rid}, cookie=ca)
    check("rust set member role", st == 200 and b == {"username": "veli", "role": rid}, (st, b))
    mem = {m["username"]: m for m in pyget(ca)[1].get("members", [])}
    check("python sees member role", mem.get("veli", {}).get("role") == rid, mem.get("veli"))
    st, b, _ = call("DELETE", f"{C}/roles/{rid}", cookie=ca)
    check("rust delete role", st == 200 and b == {"deleted": True}, (st, b))
    mem = {m["username"]: m for m in pyget(ca)[1].get("members", [])}
    check("member demoted to member after role delete", rid not in pyroles() and mem["veli"]["role"] == "member", mem.get("veli"))
    st, b, _ = call("DELETE", f"{C}/members/veli", cookie=ca)
    check("rust kick", st == 200 and b == {"kicked": True}, (st, b))
    st, b, _ = pyget(cv)
    check("kicked user loses access in python", st == 403, (st, b))
    st, b, _ = call("POST", "/api/communities/join", {"invite_code": invite}, cookie=cv, port=18000)
    check("rejoin via python", st == 200, (st, b))
    st, b, _ = call("DELETE", f"{C}/members/me", cookie=cv)
    check("rust leave", st == 200 and b == {"left": True}, (st, b))
    st, b, _ = pyget(cv)
    check("left user loses access in python", st == 403, (st, b))
    st, b, _ = call("POST", "/api/communities/join", {"invite_code": invite}, cookie=cv, port=18000)
    st, b, _ = call("PATCH", f"{C}/members/veli", {"role": "moderator"}, cookie=ca, port=18000)
    check("restore veli moderator via python", st == 200, (st, b))
    # ---- topluluk yazmaları: oluştur / ayarlar / davet / kategori / kişisel ayar ----
    st, b, _ = call("POST", "/api/communities", {"name": "Rust Topluluk"}, cookie=ca)
    st2, b2, _ = call("POST", "/api/communities", {"name": "Rust Topluluk"}, cookie=ca, port=18000)
    strip = lambda d: {k: v for k, v in d.items() if k != "id"}
    check("rust create == python create (summary)", st == st2 == 200 and strip(b) == strip(b2) and b["id"].startswith("c-") and b["role"]["id"] == "owner", (st, b, st2, b2))
    rc = b["id"]
    time.sleep(0.6)
    st, b, _ = call("GET", f"/api/communities/{rc}", cookie=ca, port=18000)
    check("python reads rust-created community", st == 200 and [c["name"] for c in b["channels"]][:1] == ["genel"] and b["invite_code"].startswith("BCD-"), (st, str(b)[:200]))
    old_invite = b["invite_code"]
    for bad in ({}, {"name": ""}, {"name": "x"}, {"name": "x" * 61}, {"name": "ok isim", "icon": "x" * 41}, {"name": 5}):
        st, b, _ = call("POST", "/api/communities", bad, cookie=ca)
        st2, b2, _ = call("POST", "/api/communities", bad, cookie=ca, port=18000)
        check(f"create validation parity {str(bad)[:25]}", st == st2 and b == b2 and st in (403, 422), (st, b, st2, b2))
    def upload(name, data, cookie):
        bd = "----e2eb"
        body = (f"--{bd}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n").encode() + data + f"\r\n--{bd}--\r\n".encode()
        rq = urllib.request.Request("http://127.0.0.1:18000/api/attachments", data=body, method="POST", headers={"Content-Type": f"multipart/form-data; boundary={bd}", "Cookie": cookie})
        with urllib.request.urlopen(rq, timeout=20) as r:
            return json.loads(r.read())
    png = upload("i.png", b"\x89PNG\r\n\x1a\n" + b"0" * 64, ca)
    pdf = upload("d.pdf", b"%PDF-1.4 test", ca)
    img_id, pdf_id = png["id"], pdf["id"]
    for nm, bad in (("fake id", "att-000000000000000000000000"), ("pdf (not image)", pdf_id), ("garbage", "xyz"), ("padded fake", "  att-000000000000000000000000 ")):
        st, b, _ = call("POST", "/api/communities", {"name": "Ikonlu", "icon": bad}, cookie=ca)
        st2, b2, _ = call("POST", "/api/communities", {"name": "Ikonlu", "icon": bad}, cookie=ca, port=18000)
        check(f"create bad icon parity ({nm})", st == st2 == 422 and b == b2 and b["detail"] == "İkon bir görsel olmalı.", (st, b, st2, b2))
    st, b, _ = call("POST", "/api/communities", {"name": "Ikonlu", "icon": f" {img_id} "}, cookie=ca)
    check("rust create with image icon", st == 200 and b["icon"] == img_id, (st, b))
    icid = b["id"]
    st2, b2, _ = call("GET", f"/api/communities/{icid}", cookie=ca, port=18000)
    check("python sees icon", st2 == 200 and b2["icon"] == img_id, (st2, str(b2)[:200]))
    for nm, bd in (("icon fake", {"icon": "att-000000000000000000000000"}), ("icon pdf", {"icon": pdf_id}), ("banner fake", {"banner_url": "att-111111111111111111111111"}), ("banner pdf", {"banner_url": pdf_id}),
                   ("icon ok banner bad", {"icon": img_id, "banner_url": pdf_id}), ("name+bad icon", {"name": "Baska Ad", "icon": pdf_id})):
        st, b, _ = call("PATCH", f"/api/communities/{icid}", bd, cookie=ca)
        st2, b2, _ = call("PATCH", f"/api/communities/{icid}", bd, cookie=ca, port=18000)
        check(f"patch parity {nm}", st == st2 == 422 and b == b2, (st, b, st2, b2))
    # Python hata öncesi bellekteki belgeyi değiştirir (kaydetmez); kalıcı veriyi Rust'tan oku.
    st2, b2, _ = call("GET", f"/api/communities/{icid}", cookie=ca)
    check("failed patches change nothing", b2["name"] == "Ikonlu" and b2["icon"] == img_id, (b2["name"], b2["icon"]))
    st, b, _ = call("PATCH", f"/api/communities/{icid}", {"icon": img_id, "banner_url": img_id}, cookie=ca)
    check("rust patch icon+banner", st == 200 and b["icon"] == img_id and b["banner_url"] == img_id, (st, b))
    st2, b2, _ = call("GET", f"/api/communities/{icid}", cookie=ca, port=18000)
    check("python sees banner", st2 == 200 and b2["banner_url"] == img_id, (st2, str(b2)[:200]))
    st, b, _ = call("PATCH", f"/api/communities/{icid}", {"icon": "", "banner_url": ""}, cookie=ca)
    check("rust clears icon+banner", st == 200 and b["icon"] == "" and b["banner_url"] == "", (st, b))
    call("DELETE", f"/api/communities/{icid}", cookie=ca)
    R = f"/api/communities/{rc}"
    st, b, _ = call("PATCH", R, {"name": "Yeni Isim", "description": "  Yeterince   uzun bir açıklama  ", "category": "Gaming", "is_public": True}, cookie=ca)
    check("rust patch community", st == 200 and b["name"] == "Yeni Isim" and b["is_public"] is True and b["description"] == "Yeterince uzun bir açıklama" and b["category"] == "Gaming", (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", R, cookie=ca, port=18000)
    check("python sees patch", st2 == 200 and b2["name"] == "Yeni Isim", (st2, str(b2)[:150]))
    for name, bd, c_ in (("short desc public", {"description": "kisa", "is_public": True}, ca), ("bad category", {"category": "Yok"}, ca),
                         ("bad name", {"name": "a"}, ca), ("bad bool", {"is_public": "maybe"}, ca), ("too long desc", {"description": "x" * 401}, ca),
                         ("moderator", {"name": "Moderator"}, cv), ("non-member", {"name": "Dis Kisi"}, ck(hf)), ("banner too long", {"banner_url": "x" * 41}, ca)):
        st, b, _ = call("PATCH", R, bd, cookie=c_)
        st2, b2, _ = call("PATCH", R, bd, cookie=c_, port=18000)
        check(f"patch parity {name}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("PATCH", f"/api/communities/bcd", {"name": "Baska"}, cookie=ck(hf))
    st2, b2, _ = call("PATCH", f"/api/communities/bcd", {"name": "Baska"}, cookie=ck(hf), port=18000)
    check("patch default name parity", st == st2 == 403 and b == b2, (st, b, st2, b2))
    st, b, _ = call("POST", f"{R}/invite", cookie=ca)
    check("rust regenerate invite", st == 200 and b["invite_code"].startswith("BCD-") and b["invite_code"] != old_invite, (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", R, cookie=ca, port=18000)
    check("python sees new invite", b2["invite_code"] == b["invite_code"], (b, str(b2)[:100]))
    for nm, path, c_ in (("invite default", "/api/communities/bcd/invite", ck(hf)), ("invite non-member", f"{R}/invite", ck(hf)), ("invite unknown", "/api/communities/c-000000000000/invite", ca)):
        st, b, _ = call("POST", path, cookie=c_)
        st2, b2, _ = call("POST", path, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("PATCH", f"{R}/agents", {"enabled": True}, cookie=ck(hf))
    st2, b2, _ = call("PATCH", f"{R}/agents", {"enabled": True}, cookie=ck(hf), port=18000)
    check("agents founder parity", st == st2 == 200 and b == b2 and b["agents_enabled"] is True, (st, b, st2, b2))
    for nm, bd, c_ in (("agents non-founder", {"enabled": True}, ca), ("agents missing", {}, ck(hf)), ("agents bad", {"enabled": "x"}, ck(hf))):
        st, b, _ = call("PATCH", f"{R}/agents", bd, cookie=c_)
        st2, b2, _ = call("PATCH", f"{R}/agents", bd, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("POST", f"{R}/categories", {"name": "Genel Kat"}, cookie=ca)
    check("rust add category", st == 200 and b["id"].startswith("cat-") and b["collapsed"] is False, (st, b))
    kid = b["id"]
    st, b, _ = call("PATCH", f"{R}/categories/{kid}", {"name": "Yeni Kat", "collapsed": True}, cookie=ca)
    check("rust patch category", st == 200 and b == {"id": kid, "name": "Yeni Kat", "collapsed": True}, (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", R, cookie=ca, port=18000)
    check("python sees category", any(c["id"] == kid and c["name"] == "Yeni Kat" for c in b2.get("categories", [])), str(b2)[:200])
    for nm, m, path, bd, c_ in (("cat short", "POST", f"{R}/categories", {"name": "a"}, ca), ("cat no perm", "POST", f"{R}/categories", {"name": "Moderator Kat"}, cv),
                                ("cat default", "POST", "/api/communities/bcd/categories", {"name": "Varsayilan"}, ck(hf)),
                                ("cat patch missing", "PATCH", f"{R}/categories/cat-yok", {"name": "xx"}, ca), ("cat patch bad name", "PATCH", f"{R}/categories/{kid}", {"name": "a"}, ca),
                                ("cat patch bad bool", "PATCH", f"{R}/categories/{kid}", {"collapsed": "x"}, ca), ("cat delete missing", "DELETE", f"{R}/categories/cat-yok", None, ca)):
        st, b, _ = call(m, path, bd, cookie=c_)
        st2, b2, _ = call(m, path, bd, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("DELETE", f"{R}/categories/{kid}", cookie=ca)
    check("rust delete category", st == 200 and b == {"deleted": True}, (st, b))
    # ---- profil kartı (GET /api/account/card/{kullanıcı}) ----
    orig_vis = call("GET", "/api/account", cookie=cv)[1]["privacy"]["visibility"]
    def card_parity(nm, who, path_user):
        st, b, _ = call("GET", f"/api/account/card/{path_user}", cookie=who)
        st2, b2, _ = call("GET", f"/api/account/card/{path_user}", cookie=who, port=18000)
        check(f"card parity {nm}", st == st2 and b == b2, (st, b, st2, b2))
        return st, b
    for nm, who, u in (("ali->veli", ca, "veli"), ("veli->ali", cv, "ali"), ("self", ca, "ali"), ("ali->founder", ca, "boss"), ("founder->ali", ck(hf), "ALI"),
                       ("unknown", ca, "yok-kimse"), ("disabled", ca, "gecici"), ("blank", ca, "%20")):
        card_parity(nm, who, u)
    for vis in ("private", "friends", "communities", "public"):
        call("PATCH", "/api/account/privacy", {"visibility": vis}, cookie=cv)
        for nm, who in (("ali", ca), ("founder", ck(hf))):
            st, b = card_parity(f"visibility {vis} viewer {nm}", who, "veli")
            check(f"card limited flag ({vis}, {nm})", st == 200 and (b["limited"] is (vis in ("private", "friends")) or vis in ("communities", "public")), b)
    call("PATCH", "/api/account/privacy", {"show_activity": False}, cookie=cv)
    st, b = card_parity("show_activity off", ca, "veli")
    check("card activity hidden", b.get("activity") is None and "title" in b, b)
    call("PATCH", "/api/account/privacy", {"show_activity": True, "visibility": orig_vis}, cookie=cv)
    # ---- hesap dışa aktarma + kullanıcı adı değiştirme ----
    def export_of(who, port):
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/account/export", headers={"Cookie": who})
        with urllib.request.urlopen(req, timeout=20) as r:
            body = json.loads(r.read())
            return r.status, body, r.headers.get("Content-Disposition"), r.headers.get("Content-Type")
    for nm, who in (("ali", ca), ("veli", cv), ("founder", ck(hf))):
        st, b, cd, ct = export_of(who, 18080)
        st2, b2, cd2, ct2 = export_of(who, 18000)
        b.pop("exported_at"); b2.pop("exported_at")
        check(f"export parity {nm}", st == st2 == 200 and b == b2 and cd == cd2 and ct == ct2 and "password_hash" not in b["account"] and "sessions" not in b["account"], (cd, cd2, str(b)[:200], str(b2)[:200]))
    for nm, bd, who in (("un founder", {"username": "yenibos", "password": "founder-pass-1"}, ck(hf)), ("un short", {"username": "ab", "password": "pw-veli-1234"}, cv),
                        ("un bad chars", {"username": "a b!c", "password": "pw-veli-1234"}, cv), ("un same", {"username": "veli", "password": "pw-veli-1234"}, cv),
                        ("un taken", {"username": "ALI", "password": "pw-veli-1234"}, cv), ("un reserved yerel", {"username": "Yerel", "password": "pw-veli-1234"}, cv),
                        ("un admin name", {"username": "BOSS", "password": "pw-veli-1234"}, cv), ("un wrong password", {"username": "veli-yeni", "password": "yanlis"}, cv),
                        ("un missing", {}, cv), ("un too long", {"username": "x" * 33, "password": "pw-veli-1234"}, cv)):
        st, b, _ = call("POST", "/api/account/username", bd, cookie=who)
        st2, b2, _ = call("POST", "/api/account/username", bd, cookie=who, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    # tam akış: arkadaşlık + DM + topluluk üyeliği olan geçici hesap yeniden adlandırılır
    st, b, hr = call("POST", "/api/auth/register", {**reg, "username": "eskiad", "name": "Eski Ad", "password": "pw-eskiad-123"})
    cr = ck(hr)
    call("POST", "/api/social/requests", {"username": "veli"}, cookie=cr)
    call("POST", "/api/social/requests/eskiad/accept", cookie=cv)
    st, b, _ = call("POST", "/api/social/dm/veli", {"text": "adim degisecek"}, cookie=cr)
    inv = call("GET", R, cookie=ca)[1]["invite_code"]
    call("POST", "/api/communities/join", {"invite_code": inv}, cookie=cr)
    time.sleep(0.6)
    st, b, hn = call("POST", "/api/account/username", {"username": "YeniAd", "password": "pw-eskiad-123"}, cookie=cr)
    check("rust change username", st == 200 and b == {"username": "YeniAd"} and "HttpOnly" in hn["Set-Cookie"], (st, b))
    cn = ck(hn)
    st, b, _ = call("GET", "/api/account", cookie=cn)
    check("new cookie works", st == 200 and b["username"] == "YeniAd" and len(b["security"]["sessions"]) == 1, (st, str(b)[:200]))
    check("old cookie dead", call("GET", "/api/account", cookie=cr)[0] == 401, "")
    check("old name cannot log in", call("POST", "/api/auth/login", {"username": "eskiad", "password": "pw-eskiad-123"})[0] == 401, "")
    check("new name logs in", call("POST", "/api/auth/login", {"username": "YENIAD", "password": "pw-eskiad-123"})[0] == 200, "")
    time.sleep(0.6)
    st, b, _ = call("GET", "/api/social", cookie=cv)
    st2, b2, _ = call("GET", "/api/social", cookie=cv, port=18000)
    check("friends moved to new name (rust == python)", st == st2 == 200 and b == b2 and any(f["username"] == "YeniAd" for f in b["friends"]), str(b)[:300])
    st, b, _ = call("GET", "/api/social/dm/YeniAd", cookie=cv)
    check("dm thread moved", st == 200 and [m["sender"] for m in b["messages"]] == ["yeniad"], (st, str(b)[:300]))
    st, b, _ = call("GET", R, cookie=ca)
    check("community membership renamed", any(m["username"] == "YeniAd" for m in b.get("members", [])) and not any(m["username"] == "eskiad" for m in b.get("members", [])), str(b.get("members"))[:300])
    st, b, _ = call("POST", "/api/account/username", {"username": "YeniAd2", "password": "pw-eskiad-123"}, cookie=cn)
    st2, b2, _ = call("POST", "/api/account/username", {"username": "YeniAd2", "password": "pw-eskiad-123"}, cookie=cn, port=18000)
    check("30-day cooldown parity", st == st2 == 429 and b == b2, (st, b, st2, b2))
    # kimlik kapısı: oturumsuz istek Python ara katmanıyla aynı yanıtı alır
    for m, path in (("GET", "/api/social"), ("GET", "/api/communities"), ("POST", f"{R}/categories"), ("PATCH", "/api/account/appearance"), ("GET", "/api/account/cosmetics")):
        st, b, h1 = call(m, path, {} if m != "GET" else None)
        st2, b2, h2 = call(m, path, {} if m != "GET" else None, port=18000)
        check(f"gate parity {m} {path}", st == st2 == 401 and b == b2 and h1.get("www-authenticate") == h2.get("www-authenticate"), (st, b, st2, b2))
    st, b, _ = call("GET", "/api/auth/me")
    check("auth/me stays public", st == 200, (st, b))
    # ---- topluluk kanalları (ekle / düzenle / geçici oda / sil) ----
    from websockets.sync.client import connect as ws_connect
    def _drain(w, want, n=8, t=1.5):
        out = []
        try:
            for _ in range(n):
                m = json.loads(w.recv(timeout=t)); out.append(m)
                if want(m): break
        except Exception:
            pass
        return out
    rid = R.rsplit("/", 1)[1]
    st, b, _ = call("POST", f"{R}/channels", {"name": "Genel Sohbet", "kind": "text"}, cookie=ca)
    check("rust add channel", st == 200 and b["key"] == f"{rid}:genel-sohbet" and b["label"] == "Genel Sohbet" and b["kind"] == "text" and b["max_users"] == 0 and b["bitrate"] == 64 and b["chat_enabled"] is True, (st, b))
    st, b, _ = call("POST", f"{R}/channels", {"name": "Toplanti", "kind": "voice", "max_users": 5, "bitrate": 128, "is_locked": True, "allowed_roles": ["admin"]}, cookie=ca)
    check("rust add voice channel", st == 200 and b["kind"] == "voice" and b["is_locked"] and b["max_users"] == 5 and b["bitrate"] == 128 and b["allowed_roles"] == ["admin"], (st, b))
    st, b, _ = call("POST", f"{R}/channels", {"name": "Oda Olusturucu", "kind": "generator", "max_users": 3}, cookie=ca)
    check("rust add generator", st == 200 and b["is_temp_generator"] is True and b["kind"] == "voice", (st, b))
    gen = b["name"]
    inv = call("GET", R, cookie=ca)[1]["invite_code"]
    st, b, _ = call("POST", "/api/communities/join", {"invite_code": inv}, cookie=cv)
    check("veli joins as plain member", st == 200, (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", R, cookie=ca, port=18000)
    names = {c["name"]: c for c in b2.get("channels", [])}
    check("python sees rust channels", {"genel-sohbet", "toplanti", gen} <= set(names) and (pg or names["toplanti"]["max_users"] == 5), list(names))
    for nm, m, path, bd, c_ in (("ch dup", "POST", f"{R}/channels", {"name": "Genel Sohbet"}, ca), ("ch bad kind", "POST", f"{R}/channels", {"name": "abcd", "kind": "robot"}, ca),
                                ("ch short", "POST", f"{R}/channels", {"name": "a"}, ca), ("ch symbols", "POST", f"{R}/channels", {"name": "!!!"}, ca),
                                ("ch no perm", "POST", f"{R}/channels", {"name": "yetkisiz"}, cv), ("ch bad category", "POST", f"{R}/channels", {"name": "kategorili", "category_id": "cat-yok"}, ca),
                                ("ch limit range", "POST", f"{R}/channels", {"name": "limitli", "max_users": 100}, ca), ("ch bad bool", "POST", f"{R}/channels", {"name": "boolx", "is_locked": "x"}, ca),
                                ("ch missing name", "POST", f"{R}/channels", {}, ca), ("ch no session", "POST", f"{R}/channels", {"name": "oturumsuz"}, None),
                                ("ch patch empty", "PATCH", f"/api/channels/{rid}:genel-sohbet", {}, ca), ("ch patch bad rate", "PATCH", f"/api/channels/{rid}:toplanti", {"bitrate": 5}, ca),
                                ("ch patch bad role", "PATCH", f"/api/channels/{rid}:toplanti", {"allowed_roles": ["yok-rol"]}, ca), ("ch patch no perm", "PATCH", f"/api/channels/{rid}:toplanti", {"label": "Hack"}, cv),
                                ("ch patch missing", "PATCH", f"/api/channels/{rid}:yok-kanal", {"label": "Yeni"}, ca), ("ch patch short label", "PATCH", f"/api/channels/{rid}:toplanti", {"label": "a"}, ca),
                                ("ch patch range", "PATCH", f"/api/channels/{rid}:toplanti", {"user_limit": -1}, ca), ("ch patch bad cat", "PATCH", f"/api/channels/{rid}:toplanti", {"category_id": "cat-yok"}, ca),
                                ("ch spawn plain", "POST", f"/api/channels/{rid}:genel-sohbet/spawn-temp", None, cv), ("ch spawn missing", "POST", f"{R}/channels/yok-kanal/spawn-temp", None, cv),
                                ("ch spawn outsider", "POST", f"{R}/channels/{gen}/spawn-temp", None, None), ("ch delete missing", "DELETE", f"{R}/channels/yok-kanal", None, ca),
                                ("ch delete no perm", "DELETE", f"{R}/channels/toplanti", None, cv)):
        st, b, _ = call(m, path, bd, cookie=c_)
        st2, b2, _ = call(m, path, bd, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    # düzenleme + hub olayı (kanal yeniden adlandırma istemciye yayınlanır)
    with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": cv}, open_timeout=5) as wv:
        wv.send(json.dumps({"type": "hello", "name": "Veli B"})); wv.recv(timeout=5)
        st, b, _ = call("PATCH", f"/api/channels/{rid}:genel-sohbet", {"label": "# Yeni Ad", "max_users": 9, "category_id": ""}, cookie=ca)
        check("rust patch channel", st == 200 and b["label"] == "Yeni Ad" and b["max_users"] == 9 and b["key"] == f"{rid}:genel-sohbet", (st, b))
        evs = _drain(wv, lambda m: m.get("type") == "channel_updated", 8)
        kinds = [m.get("type") for m in evs]
        check("hub broadcast channel_renamed + channel_updated", "channel_renamed" in kinds and "channel_updated" in kinds, kinds)
    st, b, _ = call("PATCH", f"/api/channels/{rid}:toplanti", {"is_locked": False, "allowed_roles": [], "bitrate": 256}, cookie=ca)
    check("rust patch access", st == 200 and b["is_locked"] is False and b["allowed_roles"] == [] and b["bitrate"] == 256, (st, b))
    if not pg:  # Postgres'te Python kanal erişim alanlarını (oluşturucu bayrağı) kalıcı tutmaz
        # geçici oda: oluşturucudan, üye (veli) için
        st, b, _ = call("POST", f"{R}/channels/{gen}/spawn-temp", None, cookie=cv)
        check("rust spawn temp", st == 200 and b["is_temporary"] is True and b["owner_id"] == "veli" and b["max_users"] == 3 and b["kind"] == "voice", (st, b))
        tkey = b["key"]
        st, b, _ = call("POST", f"/api/channels/{rid}:{gen}/spawn-temp", None, cookie=cv)
        check("spawn temp is idempotent", st == 200 and b["key"] == tkey, (st, b))
        st, b, _ = call("PATCH", f"/api/channels/{tkey}", {"label": "Veli Odasi"}, cookie=cv)
        check("temp owner may patch own room", st == 200 and b["label"] == "Veli Odasi", (st, b))
        st, b, _ = call("DELETE", f"/api/channels/{tkey}", cookie=cv)
        check("temp owner may delete own room", st == 200 and b == {"deleted": True, "key": tkey}, (st, b))
    st, b, _ = call("DELETE", f"{R}/channels/toplanti", cookie=ca)
    check("rust delete channel", st == 200 and b == {"deleted": True}, (st, b))
    st, b, _ = call("DELETE", f"/api/channels/{rid}:{gen}", cookie=ca)
    check("rust delete channel via key", st == 200 and b == {"deleted": True, "key": f"{rid}:{gen}"}, (st, b))
    st, b, _ = call("DELETE", f"{R}/channels/genel-sohbet", cookie=ca)
    st2, b2, _ = call("GET", R, cookie=ca, port=18000)
    call("DELETE", f"{R}/members/me", cookie=cv)
    check("python sees removals", st == 200 and "toplanti" not in [c["name"] for c in b2["channels"]], [c["name"] for c in b2["channels"]])
    st, b, _ = call("POST", f"/api/channels/bcd:x/spawn-temp", None, cookie=ca)
    st2, b2, _ = call("POST", f"/api/channels/bcd:x/spawn-temp", None, cookie=ca, port=18000)
    check("default-community channel ops still python", st == st2 and b == b2, (st, b, st2, b2))
    # ---- ana topluluk (bcd) kanal yazmaları: ofis veritabanı ----
    cf = ck(hf)
    def dch(port=18000):
        return {c["name"]: c for c in call("GET", "/api/communities/bcd", cookie=cf, port=port)[1]["channels"]}
    base_names = set(dch())
    check("bcd has default channels", "room" in base_names and any(c["kind"] == "text" for c in dch().values()), base_names)
    for nm, m, path, bd, c_ in (("o dup", "POST", "/api/channels", {"name": "room", "kind": "voice"}, cf), ("o bad kind", "POST", "/api/channels", {"name": "abcd", "kind": "robot"}, cf),
                                ("o short", "POST", "/api/channels", {"name": "a"}, cf), ("o symbols", "POST", "/api/channels", {"name": "!!!"}, cf),
                                ("o missing name", "POST", "/api/channels", {}, cf), ("o bad bool", "POST", "/api/channels", {"name": "boolx", "is_locked": "x"}, cf),
                                ("o limit range", "POST", "/api/channels", {"name": "limitli", "max_users": 100}, cf), ("o no session", "POST", "/api/channels", {"name": "oturumsuz"}, None),
                                ("o community dup", "POST", "/api/communities/bcd/channels", {"name": "room", "kind": "voice"}, cf), ("o community bad kind", "POST", "/api/communities/bcd/channels", {"name": "abcd", "kind": "robot"}, cf),
                                ("o patch missing", "PATCH", "/api/channels/yok-kanal", {"label": "Yeni"}, cf), ("o patch empty", "PATCH", "/api/channels/room", {}, cf),
                                ("o patch bad rate", "PATCH", "/api/channels/room", {"bitrate": 5}, cf), ("o patch bad role", "PATCH", "/api/channels/room", {"allowed_roles": ["yok-rol"]}, cf),
                                ("o patch short label", "PATCH", "/api/channels/room", {"label": "a"}, cf), ("o patch range", "PATCH", "/api/channels/room", {"user_limit": -1}, cf),
                                ("o patch bad cat", "PATCH", "/api/channels/room", {"category_id": "cat-yok"}, cf),
                                ("o delete missing", "DELETE", "/api/channels/yok-kanal", None, cf), ("o delete room", "DELETE", "/api/channels/room", None, cf),
                                ("o community delete room", "DELETE", "/api/communities/bcd/channels/room", None, cf), ("o community delete missing", "DELETE", "/api/communities/bcd/channels/yok", None, cf),
                                ("o spawn plain", "POST", "/api/channels/room/spawn-temp", None, cv), ("o spawn missing", "POST", "/api/channels/yok-kanal/spawn-temp", None, cv)):
        st, b, _ = call(m, path, bd, cookie=c_)
        st2, b2, _ = call(m, path, bd, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    def norm(v, a, b_):
        return json.loads(json.dumps(v, ensure_ascii=False).replace(a, b_))
    with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": cv}, open_timeout=5) as wv:
        wv.send(json.dumps({"type": "hello", "name": "Veli B"})); wv.recv(timeout=5)
        st, b, _ = call("POST", "/api/channels", {"name": "Ofis Rust", "kind": "text"}, cookie=cf)
        st2, b2, _ = call("POST", "/api/channels", {"name": "Ofis Py", "kind": "text"}, cookie=cf, port=18000)
        check("rust create office channel", st == 200 and b["key"] == "ofis-rust" and b["kind"] == "text" and b["category_id"] == "", (st, b))
        check("create office parity", st == st2 == 200 and norm(b, "ofis-rust", "ofis-py") == norm(b2, "Ofis Rust", "Ofis Py") or norm(norm(b, "ofis-rust", "X"), "Ofis Rust", "Y") == norm(norm(b2, "ofis-py", "X"), "Ofis Py", "Y"), (b, b2))
        evs = _drain(wv, lambda m: m.get("type") == "channel" and m["channel"].get("name") == "ofis-rust", 8)
        check("hub broadcasts office channel create", any(m.get("type") == "channel" for m in evs), [m.get("type") for m in evs])
    names = dch()
    check("python sees rust office channel at once", "ofis-rust" in names and "ofis-py" in names, list(names))
    names_r = dch(18080)
    check("rust detail sees office channels", "ofis-rust" in names_r, list(names_r))
    st, b, _ = call("POST", "/api/communities/bcd/channels", {"name": "Ofis Dört", "kind": "locked-voice", "max_users": 4, "bitrate": 128}, cookie=cf)
    check("rust create via community route", st == 200 and b["kind"] == "voice" and b["is_locked"] is True and b["max_users"] == 4 and b["bitrate"] == 128 and b["key"] == "ofis-dort", (st, b))
    st2, b2, _ = call("POST", "/api/communities/bcd/channels", {"name": "Ofis Bes", "kind": "locked-voice", "max_users": 4, "bitrate": 128}, cookie=cf, port=18000)
    check("community-route create parity", st2 == 200 and norm(norm(b, "ofis-dort", "X"), "Ofis Dört", "Y") == norm(norm(b2, "ofis-bes", "X"), "Ofis Bes", "Y"), (b, b2))
    pb = {"label": "# Yeni Ofis", "is_locked": False, "allowed_roles": [], "max_users": 7, "bitrate": 256, "chat_enabled": False}
    with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": cv}, open_timeout=5) as wv:
        wv.send(json.dumps({"type": "hello", "name": "Veli B"})); wv.recv(timeout=5)
        st, b, _ = call("PATCH", "/api/channels/ofis-dort", pb, cookie=cf)
        evs = _drain(wv, lambda m: m.get("type") == "channel_updated", 8)
        check("hub broadcast office channel_renamed + updated", {"channel_renamed", "channel_updated"} <= {m.get("type") for m in evs}, [m.get("type") for m in evs])
    st2, b2, _ = call("PATCH", "/api/channels/ofis-bes", pb, cookie=cf, port=18000)
    check("rust patch office channel", st == 200 and b["label"] == "Yeni Ofis" and b["max_users"] == 7 and b["bitrate"] == 256 and b["chat_enabled"] is False and b["is_locked"] is False and b["category_id"] == "", (st, b))
    check("office patch parity", st2 == 200 and norm(b, "ofis-dort", "X") == norm(b2, "ofis-bes", "X"), (b, b2))
    check("python sees office patch", dch()["ofis-dort"]["label"] == "Yeni Ofis" and dch()["ofis-dort"]["bitrate"] == 256 and dch()["ofis-dort"]["chat_enabled"] is False, dch()["ofis-dort"])
    # geçici oda: oluşturucu + üye (veli)
    st, b, _ = call("POST", "/api/channels", {"name": "Oda Aç", "kind": "generator", "max_users": 3, "bitrate": 128}, cookie=cf)
    check("create generator", st == 200 and b["is_temp_generator"] is True, (st, b))
    st, b, _ = call("POST", "/api/channels/oda-ac/spawn-temp", None, cookie=cv)
    check("rust spawn office temp", st == 200 and b["is_temporary"] is True and b["owner_id"] == "veli" and b["max_users"] == 3 and b["bitrate"] == 128 and b["kind"] == "voice", (st, b))
    tkey = b["key"]
    st2, b2, _ = call("POST", "/api/channels/oda-ac/spawn-temp", None, cookie=cv, port=18000)
    check("spawn office temp idempotent + parity", st2 == 200 and b == b2, (b, b2))
    st, b, _ = call("PATCH", f"/api/channels/{tkey}", {"label": "Veli Odasi"}, cookie=cv)
    check("temp owner patches own office room", st == 200 and b["label"] == "Veli Odasi", (st, b))
    st, b, _ = call("DELETE", f"/api/channels/{tkey}", cookie=cv)
    check("temp owner deletes own office room", st == 200 and b == {"deleted": True, "key": tkey}, (st, b))
    # silme: mesaj geçmişi de gider; Rust ve Python aynı yanıt
    st, b, _ = call("DELETE", "/api/channels/ofis-rust", cookie=cf)
    st2, b2, _ = call("DELETE", "/api/channels/ofis-py", cookie=cf, port=18000)
    check("rust delete office channel + parity", st == st2 == 200 and b == b2 == {"deleted": True, "key": "ofis-rust"} or (st == st2 == 200 and b == {"deleted": True, "key": "ofis-rust"} and b2 == {"deleted": True, "key": "ofis-py"}), (b, b2))
    st, b, _ = call("DELETE", "/api/communities/bcd/channels/ofis-dort", cookie=cf)
    check("rust delete via community route", st == 200 and b == {"deleted": True}, (st, b))
    st, b, _ = call("DELETE", "/api/channels/ofis-bes", cookie=cf)
    call("DELETE", "/api/channels/oda-ac", cookie=cf)
    check("cleanup office channels", dch() .keys() == base_names and dch(18080).keys() == base_names, (list(dch()), list(dch(18080))))
    for bd in ({"notify": "mentions", "allow_dm": False}, {"show_activity": False}, {"notify": "bogus"}, {"notify": "x" * 17}, {}):
        st, b, _ = call("PATCH", f"{R}/me/settings", bd, cookie=ca)
        st2, b2, _ = call("PATCH", f"{R}/me/settings", bd, cookie=ca, port=18000)
        check(f"my settings parity {str(bd)[:30]}", st == st2 and b == b2, (st, b, st2, b2))
    st, b, _ = call("PATCH", f"{R}/me/settings", {"notify": "mute"}, cookie=ck(hf))
    st2, b2, _ = call("PATCH", f"{R}/me/settings", {"notify": "mute"}, cookie=ck(hf), port=18000)
    check("my settings non-member parity", st == st2 == 403 and b == b2, (st, b, st2, b2))
    # ---- topluluk yazmaları: katılım, takviye, botlar ----
    st, b, _ = call("GET", R, cookie=ca, port=18000)
    inv = b["invite_code"]
    st, b, _ = call("POST", "/api/communities/join", {"invite_code": inv.lower()}, cookie=cv)
    check("rust join by invite", st == 200 and b["id"] == rc and b["role"]["id"] == "member", (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", R, cookie=cv, port=18000)
    check("python sees rust join", st2 == 200 and any(m["username"] == "veli" for m in b2["members"]), (st2, str(b2)[:150]))
    st, b, _ = call("POST", "/api/communities/join", {"invite_code": inv}, cookie=cv)
    st2, b2, _ = call("POST", "/api/communities/join", {"invite_code": inv}, cookie=cv, port=18000)
    check("rejoin idempotent parity", st == st2 == 200 and b == b2, (b, b2))
    for nm, bd, c_ in (("join bad code", {"invite_code": "BCD-YOKYOK00"}, cv), ("join short code", {"invite_code": "ab"}, cv), ("join missing", {}, cv), ("join long", {"invite_code": "x" * 41}, cv)):
        st, b, _ = call("POST", "/api/communities/join", bd, cookie=c_)
        st2, b2, _ = call("POST", "/api/communities/join", bd, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("POST", f"{R}/join-public", cookie=ck(hf))
    st2, b2, _ = call("POST", f"{R}/join-public", cookie=ck(hf), port=18000)
    check("rust join-public == python (idempotent)", st == st2 == 200 and b == b2 and b["id"] == rc, (st, b, st2, b2))
    import hashlib
    fid = "c-" + hashlib.sha1(b"featured:yazilim-ai").hexdigest()[:10]
    st, b, _ = call("POST", f"/api/communities/{fid}/join-public", cookie=cv)
    check("rust join-public seeds featured community", st == 200 and b["id"] == fid and b["is_public"] is True and b["role"]["id"] == "member", (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", f"/api/communities/{fid}", cookie=cv, port=18000)
    check("python reads seeded featured", st2 == 200 and b2["name"] == "Yazılım & AI Geliştiricileri", (st2, str(b2)[:150]))
    st, b, _ = call("POST", "/api/communities", {"name": "Ozel Alan"}, cookie=ca)
    priv = b["id"]
    for nm, path, c_ in (("public private", f"/api/communities/{priv}/join-public", cv), ("public unknown", "/api/communities/c-000000000000/join-public", cv)):
        st, b, _ = call("POST", path, cookie=c_)
        st2, b2, _ = call("POST", path, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("POST", f"{R}/boost", {"amount": 2}, cookie=cv)
    check("rust boost levels up", st == 200 and b["boost_count"] == 2 and b["boost_level"] == 1 and b["leveled_up"] is True and b["previous_level"] == 0, (st, b))
    st, b, _ = call("POST", f"{R}/boost", {"amount": 1}, cookie=ca, port=18000)
    check("python boost sees rust boost", st == 200 and b["boost_count"] == 3 and b["leveled_up"] is False, (st, b))
    st, b, _ = call("POST", f"{R}/boost", {"amount": 1}, cookie=ca)
    check("rust boost sees python boost", st == 200 and b["boost_count"] == 4 and len(b["boosters"]) == 3, (st, str(b)[:200]))
    for nm, bd, c_ in (("boost zero", {"amount": 0}, ca), ("boost big", {"amount": 15}, ca), ("boost str", {"amount": "x"}, ca), ("boost non-member", {}, ck(hf))):
        bp = f"/api/communities/{priv}/boost" if "non-member" in nm else f"{R}/boost"
        st, b, _ = call("POST", bp, bd, cookie=c_)
        st2, b2, _ = call("POST", bp, bd, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("POST", f"{R}/bots", {"name": "Asistan", "role": "Destek", "prompt": "Yardim et"}, cookie=ca)
    check("rust add bot", st == 200 and b["id"].startswith("bot-") and b["name"] == "Asistan" and b["prompt"] == "Yardim et" and b["color"] == "#7dd3fc", (st, b))
    bid = b["id"]
    st, b, _ = call("POST", f"{R}/bots", {"name": "Ikinci"}, cookie=ca, port=18000)
    check("python add bot after rust", st == 200 and b["color"] == "#c4b5fd", (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", R, cookie=ca, port=18000)
    check("python sees both bots", [x["name"] for x in b2["bots"]] == ["Asistan", "Ikinci"], str(b2.get("bots")))
    for nm, m, path, bd, c_ in (("bot short", "POST", f"{R}/bots", {"name": "a"}, ca), ("bot dup", "POST", f"{R}/bots", {"name": "asistan"}, ca),
                                ("bot no perm", "POST", f"{R}/bots", {"name": "Yetkisiz"}, cv), ("bot long role", "POST", f"{R}/bots", {"name": "Uzun", "role": "x" * 49}, ca),
                                ("bot remove missing", "DELETE", f"{R}/bots/bot-yok", None, ca), ("bot remove no perm", "DELETE", f"{R}/bots/{bid}", None, cv)):
        st, b, _ = call(m, path, bd, cookie=c_)
        st2, b2, _ = call(m, path, bd, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("DELETE", f"{R}/bots/{bid}", cookie=ca)
    check("rust remove bot", st == 200 and b == {"ok": True}, (st, b))
    # ---- topluluk ayrıntısı (GET /{id}) ----
    st, b, _ = call("POST", "/api/communities", {"name": "Gizli Detay"}, cookie=ca)
    priv_keep = b["id"]
    time.sleep(0.6)
    # kategori + kanal erişimi + rol kuralı içeren zengin bir topluluk
    st, b, _ = call("POST", f"{R}/categories", {"name": "Kat Bir"}, cookie=ca)
    st, b, _ = call("POST", f"{R}/channels", {"name": "duyurular", "kind": "text", "category_id": b["id"], "is_locked": True, "allowed_roles": ["admin"]}, cookie=ca, port=18000)
    check("python add channel (rich detail)", st == 200, (st, b))
    st, b, _ = call("PATCH", f"{R}/me/settings", {"notify": "mentions"}, cookie=cv)
    time.sleep(0.6)
    for who, c_ in (("ali", ca), ("veli", cv), ("founder", ck(hf))):
        for nm, path in (("rust-created", R), ("default", "/api/communities/bcd"), ("featured", f"/api/communities/{fid}")):
            st, b, _ = call("GET", path, cookie=c_)
            st2, b2, _ = call("GET", path, cookie=c_, port=18000)
            check(f"detail parity {nm} ({who})", st == st2 and b == b2 and st in (200, 403), (st, st2, str(b)[:300], str(b2)[:300]))
    check("detail has channels with access fields", pg or any(c["name"] == "duyurular" and c["is_locked"] and c["allowed_roles"] == ["admin"] for c in call("GET", R, cookie=ca)[1]["channels"]), "")
    for nm, path, c_ in (("detail unknown", "/api/communities/c-000000000000", ca), ("detail non-member", R, None)):
        if c_ is None:
            st, b, _ = call("GET", f"/api/communities/{priv_keep}", cookie=cv); st2, b2, _ = call("GET", f"/api/communities/{priv_keep}", cookie=cv, port=18000)
        else:
            st, b, _ = call("GET", path, cookie=c_); st2, b2, _ = call("GET", path, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    # ---- sosyal akış (/api/feed) ----
    def feed_parity(nm, method, path, body=None, who=None, expect=None):
        st, b, _ = call(method, path, body, cookie=who)
        st2, b2, _ = call(method, path, body, cookie=who, port=18000)
        check(f"feed parity {nm}", st == st2 and b == b2 and (expect is None or st == expect), (st, str(b)[:300], st2, str(b2)[:300]))
        return st, b
    st, b = feed_parity("list", "GET", "/api/feed", who=ca, expect=200)
    check("feed seeded", len(b["posts"]) >= 12 or b["has_more"], len(b["posts"]))
    for q in ("tab=mine", "tab=following", "tab=discover", "tab=bogus", "sort=popular", "topic=Futbol", "topic=yok", "tab=mine&sort=popular&topic=Mizah"):
        feed_parity(f"list {q}", "GET", f"/api/feed?{q}", who=ca, expect=200)
    st, b, _ = call("POST", "/api/feed", {"text": "  merhaba   dunya  ", "topic": "Teknoloji", "link_url": "https://example.com"}, cookie=ca)
    check("rust create post", st == 200 and b["text"] == "merhaba dunya" and b["topic"] == "Teknoloji" and b["author"]["username"] == "ali" and b["liked"] is False and b["id"].startswith("p-"), (st, b))
    pid = b["id"]
    st, b, _ = call("POST", "/api/feed", {"media_url": "att-abc", "text": ""}, cookie=cv)
    check("create with attachment id", st == 200 and b["media_url"] == "/api/attachments/att-abc" and b["media_kind"] == "image", (st, b))
    pid2 = b["id"]
    for nm, bd in (("empty", {}), ("only spaces", {"text": "   "}), ("bad topic", {"text": "x", "topic": "Yok"}), ("text too long", {"text": "x" * 4001}), ("topic too long", {"text": "x", "topic": "y" * 41}),
                   ("bad type", {"text": 5}), ("long url", {"text": "x", "media_url": "u" * 201})):
        feed_parity(f"create {nm}", "POST", "/api/feed", bd, ca, 422)
    for q in ("", "?tab=mine", "?sort=popular", "?tab=discover&topic=Teknoloji"):
        feed_parity(f"list after create {q}", "GET", f"/api/feed{q}", who=ca, expect=200)
    st, b, _ = call("POST", f"/api/feed/{pid}/like", cookie=cv)
    check("rust like", st == 200 and b == {"liked": True, "likes": 1}, (st, b))
    feed_parity("list shows like (veli)", "GET", "/api/feed", who=cv, expect=200)
    st, b, _ = call("POST", f"/api/feed/{pid}/like", cookie=cv)
    check("rust unlike", st == 200 and b == {"liked": False, "likes": 0}, (st, b))
    feed_parity("like missing", "POST", "/api/feed/p-yok/like", {}, cv, 404)
    st, b, _ = call("POST", f"/api/feed/{pid}/comments", {"text": "  ilk   yorum "}, cookie=cv)
    check("rust comment", st == 200 and b["text"] == "ilk yorum" and b["author"]["username"] == "veli" and b["id"].startswith("c-"), (st, b))
    feed_parity("comments list", "GET", f"/api/feed/{pid}/comments", who=ca, expect=200)
    feed_parity("comments of missing post", "GET", "/api/feed/p-yok/comments", who=ca, expect=200)
    for nm, bd in (("blank", {"text": "   "}), ("missing", {}), ("too long", {"text": "y" * 1001})):
        feed_parity(f"comment {nm}", "POST", f"/api/feed/{pid}/comments", bd, cv, 422)
    feed_parity("comment on missing post", "POST", "/api/feed/p-yok/comments", {"text": "x"}, cv, 404)
    feed_parity("list shows comment count", "GET", "/api/feed?tab=mine", who=ca, expect=200)
    st, b, _ = call("POST", f"/api/feed/{pid}/view", cookie=cv)
    check("rust view bump", st == 200 and b == {"views": 1}, (st, b))
    check("view unknown post", call("POST", "/api/feed/p-yok/view", cookie=cv)[1] == {"views": 0}, "")
    # takip
    st, b, _ = call("POST", "/api/feed/follow/veli", cookie=ca)
    check("rust follow", st == 200 and b == {"following": True, "username": "veli"}, (st, b))
    feed_parity("follow unknown", "POST", "/api/feed/follow/hayalet", {}, ca, 404)
    feed_parity("follow self", "POST", "/api/feed/follow/ali", {}, ca, 422)
    feed_parity("following tab", "GET", "/api/feed?tab=following", who=ca, expect=200)
    feed_parity("suggestions", "GET", "/api/feed/meta/suggestions", who=ca, expect=200)
    feed_parity("suggestions (veli)", "GET", "/api/feed/meta/suggestions", who=cv, expect=200)
    feed_parity("suggestions (founder)", "GET", "/api/feed/meta/suggestions", who=ck(hf), expect=200)
    st, b, _ = call("DELETE", "/api/feed/follow/veli", cookie=ca)
    check("rust unfollow", st == 200 and b == {"following": False}, (st, b))
    feed_parity("following tab empty", "GET", "/api/feed?tab=following", who=ca, expect=200)
    # notlar
    st, b, _ = call("PUT", "/api/feed/meta/notes", {"text": "not  1\nsatır"}, cookie=ca)
    check("rust save notes", st == 200 and b["text"] == "not  1\nsatır" and b["updated_at"], (st, b))
    feed_parity("notes read", "GET", "/api/feed/meta/notes", who=ca, expect=200)
    feed_parity("notes empty user", "GET", "/api/feed/meta/notes", who=cv, expect=200)
    feed_parity("notes too long", "PUT", "/api/feed/meta/notes", {"text": "z" * 8001}, ca, 422)
    # ---- topluluk silme ----
    for nm, path, c_ in (("delete default", "/api/communities/bcd", ck(hf)), ("delete non-member", f"/api/communities/{priv}", cv),
                         ("delete non-owner member", f"/api/communities/{rc}", cv), ("delete unknown", "/api/communities/c-000000000000", ca)):
        st, b, _ = call("DELETE", path, cookie=c_)
        st2, b2, _ = call("DELETE", path, cookie=c_, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("DELETE", f"/api/communities/{priv}", cookie=ca)
    check("rust delete community", st == 200 and b == {"deleted": True}, (st, b))
    time.sleep(0.6)
    st2, b2, _ = call("GET", f"/api/communities/{priv}", cookie=ca, port=18000)
    check("python sees deletion", st2 == 404, (st2, b2))
    st3, b3, _ = call("GET", "/api/communities", cookie=ca)
    check("deleted community gone from rust list", all(c["id"] != priv for c in b3["communities"]), [c["id"] for c in b3["communities"]])
    # ---- hesap: süsler, oda karakteri, gizlilik (Rust yazar, hub bildirimi köprüden) ----
    A = "/api/account"
    st, b, _ = call("PATCH", f"{A}/privacy", {"visibility": "friends", "calls": "nobody", "friend_requests": False}, cookie=ca)
    check("rust privacy patch", st == 200 and b["privacy"]["visibility"] == "friends" and b["privacy"]["calls"] == "nobody" and b["privacy"]["friend_requests"] is False, (st, b))
    st2, b2, _ = call("GET", A, cookie=ca, port=18000)
    check("python sees rust privacy", b2["privacy"] == b["privacy"], (b2.get("privacy"), b))
    st, b, _ = call("PATCH", f"{A}/privacy", {"show_activity": False}, cookie=ca, port=18000)
    st2, b2, _ = call("GET", A, cookie=ca)
    check("rust sees python privacy (merge kept)", b2["privacy"] == b["privacy"] and b2["privacy"]["calls"] == "nobody" and b2["privacy"]["show_activity"] is False, (b2.get("privacy"), b))
    for nm, bd in (("privacy bad visibility", {"visibility": "x"}), ("privacy bad calls", {"calls": "x"}), ("privacy bad bool", {"direct_messages": "maybe"}), ("privacy bad type", {"visibility": 5})):
        st, b, _ = call("PATCH", f"{A}/privacy", bd, cookie=ca)
        st2, b2, _ = call("PATCH", f"{A}/privacy", bd, cookie=ca, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st == 422, (st, b, st2, b2))
    st, b, _ = call("PATCH", f"{A}/cosmetics", {"frame": "aurora", "effect": "none"}, cookie=ca)
    check("rust equip cosmetics", st == 200 and b == {"equipped": {"frame": "aurora", "plate": "none", "effect": "none"}}, (st, b))
    st2, b2, _ = call("GET", A, cookie=ca, port=18000)
    check("python sees equipped", b2["cosmetics"]["equipped"] == b["equipped"], b2["cosmetics"]["equipped"])
    for nm, bd in (("cosmetics locked", {"plate": "elci"}), ("cosmetics invalid", {"frame": "yok"}), ("cosmetics long", {"frame": "x" * 33}), ("cosmetics invalid wins before locked", {"frame": "yok", "plate": "elci"})):
        st, b, _ = call("PATCH", f"{A}/cosmetics", bd, cookie=ca)
        st2, b2, _ = call("PATCH", f"{A}/cosmetics", bd, cookie=ca, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st >= 400, (st, b, st2, b2))
    st, b, _ = call("PATCH", f"{A}/appearance", {"face": "#AABBCC", "hat": "crown", "cape": "long"}, cookie=ca)
    check("rust appearance", st == 200 and b["appearance"]["face"] == "#aabbcc" and b["appearance"]["hat"] == "crown" and b["appearance"]["outfit"] == "hoodie", (st, b))
    st2, b2, _ = call("GET", A, cookie=ca, port=18000)
    check("python sees appearance", b2["appearance"] == b["appearance"], (b2["appearance"], b["appearance"]))
    for nm, bd in (("appearance bad color", {"face": "red"}), ("appearance bad model", {"hat": "zzz"}), ("appearance bad type", {"hat": 5}), ("appearance first error wins", {"hair": "x", "hat": "zzz"})):
        st, b, _ = call("PATCH", f"{A}/appearance", bd, cookie=ca)
        st2, b2, _ = call("PATCH", f"{A}/appearance", bd, cookie=ca, port=18000)
        check(f"parity {nm}", st == st2 and b == b2 and st == 422, (st, b, st2, b2))
    st, b, _ = call("PATCH", f"{A}/privacy", {"visibility": "public"}, cookie=ck(hf))
    st2, b2, _ = call("PATCH", f"{A}/privacy", {"visibility": "public"}, cookie=ck(hf), port=18000)
    check("founder privacy parity", st == st2 == 200 and b == b2, (st, b, st2, b2))
    # ---- WebSocket geçidi (/ws/office: Rust sonlandırır, Python hub'ına aktarır) ----
    from websockets.sync.client import connect as ws_connect
    def ws_welcome(port, cookie, name):
        hdr = {"Cookie": cookie} if cookie else {}
        with ws_connect(f"ws://127.0.0.1:{port}/ws/office", additional_headers=hdr, open_timeout=5) as w:
            w.send(json.dumps({"type": "hello", "name": name, "title": "Test"}))
            first = json.loads(w.recv(timeout=5))
            w.send(json.dumps({"type": "ping-not-a-real-type"}))
            w.send(json.dumps({"type": "chat", "channel": "genel", "text": "merhaba ws"}))
            seen = [first]
            try:
                for _ in range(5):
                    seen.append(json.loads(w.recv(timeout=1.5)))
            except Exception:
                pass
            return seen
    via_rust = ws_welcome(18080, ca, "Ali Rust")
    check("ws via rust: welcome frame", via_rust[0].get("type") in ("welcome", "init", "hello") or "peers" in via_rust[0] or "you" in via_rust[0], str(via_rust[0])[:200])
    direct = ws_welcome(18000, cv, "Veli Direkt")
    check("ws direct python same frame shape", set(via_rust[0].keys()) == set(direct[0].keys()), (list(via_rust[0].keys()), list(direct[0].keys())))
    check("ws via rust: chat echoed back", any(m.get("type") == "chat" and m.get("text") == "merhaba ws" for m in via_rust), [m.get("type") for m in via_rust])
    for port in (18080, 18000):
        try:
            with ws_connect(f"ws://127.0.0.1:{port}/ws/office", open_timeout=5) as w:
                w.send(json.dumps({"type": "hello", "name": "Anonim"}))
                w.recv(timeout=3)
            rejected = False
        except Exception as e:
            rejected = True
        check(f"ws without session rejected (port {port})", rejected, "")
    # iki istemci arası yayın: A, B'nin geldiğini ve sohbetini alır
    with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": ca}, open_timeout=5) as wa, \
         ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": cv}, open_timeout=5) as wb:
        wa.send(json.dumps({"type": "hello", "name": "Ali A"})); json.loads(wa.recv(timeout=5))
        wb.send(json.dumps({"type": "hello", "name": "Veli B"})); json.loads(wb.recv(timeout=5))
        got = []
        try:
            for _ in range(4):
                got.append(json.loads(wa.recv(timeout=1.5)))
        except Exception:
            pass
        check("ws broadcast: A sees B join", any(m.get("type") == "peer" for m in got), [m.get("type") for m in got])
        wb.send(json.dumps({"type": "chat", "channel": "genel", "text": "selam A"}))
        got = []
        try:
            for _ in range(4):
                got.append(json.loads(wa.recv(timeout=1.5)))
        except Exception:
            pass
        check("ws broadcast: A receives B's chat", any(m.get("type") == "chat" and m.get("text") == "selam A" for m in got), [m.get("type") for m in got])
    # sesli oda sinyali: yalnız aynı sesli odadakiler arasında iletilir (link modunda Rust hızlı yolu)
    sig0 = call("GET", "/rust/metrics")[1]["signals_fast"]
    with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": ca}, open_timeout=5) as wa, \
         ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": cv}, open_timeout=5) as wb:
        wa.send(json.dumps({"type": "hello", "name": "Ali A"})); ida = json.loads(wa.recv(timeout=5))["self"]["id"]
        wb.send(json.dumps({"type": "hello", "name": "Veli B"})); idb = json.loads(wb.recv(timeout=5))["self"]["id"]
        _drain(wa, lambda m: False, 3, 0.8)
        # B sesli odada değil: sinyal düşer
        wa.send(json.dumps({"type": "voice", "voice": True, "channel": "room"})); _drain(wa, lambda m: m.get("type") == "peer", 4)
        wa.send(json.dumps({"type": "signal", "to": idb, "data": {"sdp": "x"}}))
        got = _drain(wb, lambda m: m.get("type") == "signal", 6, 1.0)
        check("signal not delivered to non-voice peer", not any(m.get("type") == "signal" for m in got), [m.get("type") for m in got])
        wb.send(json.dumps({"type": "voice", "voice": True, "channel": "room"})); _drain(wb, lambda m: m.get("type") == "peer", 4)
        time.sleep(0.3)
        wa.send(json.dumps({"type": "signal", "to": idb, "data": {"sdp": "offer"}}))
        got = _drain(wb, lambda m: m.get("type") == "signal", 8)
        sg = [m for m in got if m.get("type") == "signal"]
        check("signal delivered within voice room", len(sg) == 1 and sg[0]["from"] == ida and sg[0]["data"] == {"sdp": "offer"}, got)
        # B odadan çıkınca yeniden düşer
        wb.send(json.dumps({"type": "voice", "voice": False})); _drain(wb, lambda m: m.get("type") == "peer", 4)
        time.sleep(0.3)
        wa.send(json.dumps({"type": "signal", "to": idb, "data": {"sdp": "late"}}))
        got = _drain(wb, lambda m: m.get("type") == "signal", 6, 1.0)
        check("signal dropped after leaving voice", not any(m.get("type") == "signal" for m in got), got)
    if env.get("HUB_LINK") == "1":
        check("signal fast path counted", call("GET", "/rust/metrics")[1]["signals_fast"] > sig0, "")
    time.sleep(0.5)
    health = call("GET", "/rust/health")[1]
    check("hub_link flag matches mode", health.get("hub_link") is bool(env.get("HUB_LINK") == "1"), health)
    if env.get("HUB_LINK") == "1":
        m0 = call("GET", "/rust/metrics")[1]
        check("metrics counted frames", m0["frames_in"] >= 2 and m0["frames_out"] >= 2 and m0["open"] == 0, m0)
        # aşırı büyük kare -> 1009, hub'a ulaşmaz
        code = None
        with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": ca}, open_timeout=5) as w:
            w.send(json.dumps({"type": "hello", "name": "Ali A"})); w.recv(timeout=5)
            w.send("x" * 200000)
            try:
                w.recv(timeout=5)
            except Exception as e:
                code = getattr(getattr(e, "rcvd", None), "code", None) or repr(e)
        check("oversize frame closes 1009", code == 1009, code)
        # sel: hız sınırı -> 1008
        code = None; sent = 0
        with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": ca}, open_timeout=5) as w:
            w.send(json.dumps({"type": "hello", "name": "Ali A"})); w.recv(timeout=5)
            try:
                try:
                    for _ in range(2000):
                        w.send(json.dumps({"type": "ping"})); sent += 1
                except Exception:
                    pass
                for _ in range(2500):
                    w.recv(timeout=3)
            except Exception as e:
                code = getattr(getattr(e, "rcvd", None), "code", None) or repr(e)
        check("flood closes 1008", code == 1008, (code, sent))
        m1 = call("GET", "/rust/metrics")[1]
        check("metrics oversize/dropped/rate_closed", m1["oversize"] >= 1 and m1["dropped"] >= 1 and m1["rate_closed"] >= 1, m1)
        # normal trafik etkilenmez
        with ws_connect("ws://127.0.0.1:18080/ws/office", additional_headers={"Cookie": ca}, open_timeout=5) as w:
            w.send(json.dumps({"type": "hello", "name": "Ali A"}))
            check("normal client after limits", json.loads(w.recv(timeout=5)).get("type") is not None, "")
    # ---- üniversite kataloğu ----
    def seed_catalog():
        rows = {"u": ("uni-kbu", "Karabük Üniversitesi", "karabuk-universitesi", "Karabük", "", "karabuk.edu.tr"),
                "d": [(f"dep-{i}", "uni-kbu", ["Mühendislik Fakültesi", "Edebiyat Fakültesi", ""][i % 3], f"Bölüm {i}", "") for i in range(6)],
                "p": [(f"prof-{i}", f"dep-{i % 6}", "Prof. Dr.", f"Hoca Ğüşöç {i:03d}", "", f"h{i}@x.edu" if i < 60 else "", "", f"https://x/{i}") for i in range(80)],
                "c": [(f"crs-{i}", f"prof-{i % 40}", f"Ders {i}", "2023", "") for i in range(120)],
                "m": [("mat-1", "prof-0", "Ders 0", "not", "Vize", "2023", "Not A", "/f/a", "ali", 0, 0), ("mat-2", "prof-0", "Ders 0", "cikmis", "Final", "2023", "Çıkmış B", "/f/b", "veli", 2, 5),
                      ("mat-3", "prof-0", "", "slayt", "Genel", "", "Slayt C", "/f/c", "ali", 0, 0), ("mat-4", "prof-0", "Ders 9", "garip", "Genel", "", "D", "/f/d", "ali", 0, 0)]}
        qs = [("insert into universities (id,name,slug,city,logo_url,domain) values (%s,%s,%s,%s,%s,%s)", [rows["u"]]),
              ("insert into university_departments (id,university_id,faculty_name,department_name,source_url) values (%s,%s,%s,%s,%s)", rows["d"]),
              ("insert into university_professors (id,department_id,title,full_name,photo_url,email,phone,profile_url) values (%s,%s,%s,%s,%s,%s,%s,%s)", rows["p"]),
              ("insert into university_courses (id,professor_id,course_name,years,source_url) values (%s,%s,%s,%s,%s)", rows["c"]),
              ("insert into academic_materials (id,professor_id,course_name,material_type,exam_term,academic_year,title,file_url,uploader_id,upvotes,downloads,created_at) values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'2026-01-02T03:04:05+00:00')", rows["m"])]
        if pg:
            import psycopg
            with psycopg.connect(env["DATABASE_URL"]) as c:
                for q, rs in qs:
                    c.cursor().executemany(q, rs)
        else:
            import sqlite3
            with sqlite3.connect(tmp / "data" / "bcd_ofis.db") as c:
                for q, rs in qs:
                    c.executemany(q.replace("%s", "?"), rs)
    seed_catalog()
    def uni_parity(nm, path, who=None, expect=None):
        import urllib.parse
        path = urllib.parse.quote(path, safe="/?&=:")
        st, b, _ = call("GET", path, cookie=who); st2, b2, _ = call("GET", path, cookie=who, port=18000)
        check(f"uni parity {nm}", st == st2 and b == b2 and (expect is None or st == expect), (st, str(b)[:300], st2, str(b2)[:300]))
        return st, b
    st, b = uni_parity("list", "/api/universities", ca, 200)
    check("uni list counts", b["universities"][0]["counts"] == {"departments": 6, "professors": 80, "materials": 4}, b)
    st, b = uni_parity("get", "/api/universities/karabuk-universitesi", ca, 200)
    check("uni faculties grouped", [f["name"] for f in b["faculties"]] == sorted({"Mühendislik Fakültesi", "Edebiyat Fakültesi", "Diğer"}, key=lambda x: [f["name"] for f in b["faculties"]].index(x)) and len(b["faculties"]) == 3, b["faculties"])
    uni_parity("get alias", "/api/universities/karabuk", ca, 404)
    uni_parity("get missing", "/api/universities/yok", ca, 404)
    for q in ("", "?limit=5&offset=3", "?q=hoca", "?q=ğÜŞ", "?q=mühendislik", "?q=bölüm 2", "?department_id=dep-1", "?department_id=dep-1&q=007", "?limit=0", "?limit=999", "?limit=-4", "?offset=-5", "?offset=500",
              "?limit=abc", "?offset=1.5", "?limit=", "?q=yokyokyok"):
        uni_parity(f"professors {q}", f"/api/universities/karabuk-universitesi/professors{q}", ca)
    uni_parity("professors alias", "/api/universities/kbu/professors?limit=3", ca, 200)
    uni_parity("professors missing uni", "/api/universities/yok/professors", ca, 404)
    for q in ("", "?type=cikmis", "?type=slayt", "?type=bogus"):
        uni_parity(f"materials {q}", f"/api/professors/prof-0/materials{q}", ca, 200)
    uni_parity("materials prof w/o materials", "/api/professors/prof-5/materials", ca, 200)
    uni_parity("materials missing prof", "/api/professors/yok/materials", ca, 404)
    st, b, _ = call("POST", "/api/materials/mat-1/upvote")
    st2, b2, _ = call("POST", "/api/materials/mat-1/upvote", port=18000)
    check("upvote unauth parity", st == st2 and st in (401, 403), (st, b, st2, b2))
    st, b, _ = call("POST", "/api/materials/mat-1/upvote", cookie=ca)
    check("rust upvote", st == 200 and b["voted"] is True and b["material"]["upvotes"] == 1 and b["material"]["id"] == "mat-1", (st, b))
    st2, b2, _ = call("POST", "/api/materials/mat-1/upvote", cookie=ca, port=18000)
    check("upvote idempotent + parity", st2 == 200 and b2 == b, (b, b2))
    st, b, _ = call("POST", "/api/materials/mat-1/upvote", cookie=cv)
    check("upvote by second user", st == 200 and b["material"]["upvotes"] == 2, (st, b))
    st, b, _ = call("POST", "/api/materials/yok/upvote", cookie=ca); st2, b2, _ = call("POST", "/api/materials/yok/upvote", cookie=ca, port=18000)
    check("upvote missing parity", st == st2 == 404 and b == b2, (st, b, st2, b2))
    st, b, _ = call("POST", "/api/materials/mat-2/download", cookie=ca)
    st2, b2, _ = call("POST", "/api/materials/mat-2/download", cookie=ca, port=18000)
    check("download bumps (rust then python)", st == 200 and b["material"]["downloads"] == 6 and b2["material"]["downloads"] == 7 and {**b["material"], "downloads": 0} == {**b2["material"], "downloads": 0}, (b, b2))
    st, b, _ = call("POST", "/api/materials/yok/download", cookie=ca); st2, b2, _ = call("POST", "/api/materials/yok/download", cookie=ca, port=18000)
    check("download missing parity", st == st2 == 404 and b == b2, (st, b, st2, b2))
    uni_parity("list after votes", "/api/universities", ca, 200)
    uni_parity("materials after votes", "/api/professors/prof-0/materials", ca, 200)
    # ---- bağlantılar (/api/connections/*) ----
    def conn_parity(nm, method, path, body=None, who=None, expect=None):
        st, b, _ = call(method, path, body, cookie=who)
        st2, b2, _ = call(method, path, body, cookie=who, port=18000)
        check(f"connections parity {nm}", st == st2 and b == b2 and (expect is None or st == expect), (st, str(b)[:300], st2, str(b2)[:300]))
        return st, b
    if not pg:
        # Elle bağlama kapalı (yalnız OAuth/Steam akışı bağlar): kayıtları kullanıcı dosyasına doğrudan yaz.
        import json as _json
        upath = tmp / "data" / "kullanicilar.json"
        doc = _json.loads(upath.read_text())
        for u in doc["users"]:
            if u["username"] == "ali":
                u["connections"] = [{"provider": "github", "handle": "ali-gh", "verified": True, "at": "2026-01-01T00:00:00+00:00", "avatar": "https://a/x.png", "profile_url": "https://gh/ali",
                                     "display_name": "Ali G", "recent_games": [{"n": i} for i in range(8)], "steam_id": "765", "synced": True},
                                    {"provider": "bogus", "handle": "x"}, {"provider": "kick", "handle": "ali kick", "verified": False}]
        upath.write_text(_json.dumps(doc, ensure_ascii=False))
        time.sleep(1.2)
    for who_nm, who in (("ali", ca), ("veli", cv), ("founder", cf)):
        conn_parity(f"status {who_nm}", "GET", "/api/connections/status", who=who, expect=200)
        conn_parity(f"games {who_nm}", "GET", "/api/connections/games", who=who, expect=200)
        conn_parity(f"own {who_nm}", "GET", "/api/user/connections", who=who, expect=200)
    st, b = conn_parity("status shape", "GET", "/api/connections/status", who=ca, expect=200)
    check("status lists github+kick enriched", pg or ([r["provider"] for r in b["connections"]] == ["github", "kick"] and b["connections"][0]["avatar"] == "https://a/x.png" and b["connections"][0]["url"] == "https://gh/ali"
          and len(b["connections"][0]["recent_games"]) == 5 and b["connections"][0]["synced"] is True and b["connections"][0]["display_name"] == "Ali G"), b["connections"])
    check("status flags", set(b["oauth"]) == {"github", "epic", "riot", "twitch", "kick", "spotify"} and b["connectable"]["steam"] is True, b)
    st, b = conn_parity("games catalog", "GET", "/api/connections/games", who=ca, expect=200)
    check("games catalog loaded (file mode)", pg or len(b["games"]) >= 10, len(b["games"]))
    for u in ("ali", "ALI", "boss", "veli", "yok-kimse", ""):
        conn_parity(f"user/{u}", "GET", f"/api/connections/user/{u}", who=cv)
    st, b, _ = call("PATCH", "/api/account/connections", {"show": False}, cookie=ca)
    conn_parity("user hidden", "GET", "/api/connections/user/ali", who=cv, expect=200)
    conn_parity("own hidden flag", "GET", "/api/user/connections", who=ca, expect=200)
    call("PATCH", "/api/account/connections", {"show": True}, cookie=ca)
    acts = ({"show_activity": False}, {"show_activity": True}, {}, {"custom_games": [{"exe": "foo.exe", "name": "Foo"}, {"exe": "bad", "name": "x"}, {"exe": "A B.EXE", "name": " Spacey ", "icon": "ABCDEFGHIJKL"},
            {"exe": "x.exe", "name": "Y"}, {"exe": "ok-1.exe", "name": "Ok Game", "icon": ""}]}, {"custom_games": []}, {"show_activity": False, "custom_games": [{"exe": "z" * 90 + ".exe", "name": "Uzun"}]})
    for i, bd in enumerate(acts):
        st, b, _ = call("PATCH", "/api/connections/activity", bd, cookie=ca)
        st2, b2, _ = call("PATCH", "/api/connections/activity", bd, cookie=cv, port=18000)
        check(f"activity patch parity {i}", st == st2 == 200 and b == b2, (st, b, st2, b2))
    st, b, _ = call("PATCH", "/api/connections/activity", {"show_activity": False, "custom_games": [{"exe": "a1.exe", "name": "Alpha"}]}, cookie=ca)
    st2, b2, _ = call("GET", "/api/connections/games", cookie=ca, port=18000)
    check("python sees rust activity write", b2["show_activity"] is False and b2["custom_games"] == [{"exe": "a1.exe", "name": "Alpha", "icon": "🎮"}], b2)
    for nm, bd in (("bad list", {"custom_games": "x"}), ("bad item", {"custom_games": [1]}), ("bad bool", {"show_activity": "maybe"}), ("null list", {"custom_games": None})):
        st, b, _ = call("PATCH", "/api/connections/activity", bd, cookie=ca)
        st2, b2, _ = call("PATCH", "/api/connections/activity", bd, cookie=ca, port=18000)
        check(f"activity validation parity {nm}", st == st2 and b == b2, (st, b, st2, b2))
    call("PATCH", "/api/connections/activity", {"show_activity": True, "custom_games": []}, cookie=ca)
    # Rust, istemci kapanınca yukarı akışı da kapatır (kişi çevrimdışı olur)
    time.sleep(0.5)
    st, b, _ = call("GET", "/api/social", cookie=ca)
    check("rust social overview still works after ws", st == 200, (st, str(b)[:100]))
    # Python tarafında yönetici devre dışı bırakır -> Rust girişi reddeder.
    st, b, _ = call("POST", f"/api/auth/users/ali/disable", cookie=ck(hf), port=18000)
    st, b, _ = call("POST", "/api/auth/login", {"username": "ali", "password": "newpass-1234"})
    check("disabled user -> 403 from rust", st == 403 and b["detail"] == "Hesap devre dışı.", (st, b))
    # Support de aynı kimlikle çalışır.
    st, b, _ = call("POST", "/api/support/tickets", {"body": "merhaba"}, cookie=ck(hf))
    check("support with founder session", st == 200, (st, b))
finally:
    for p in procs:
        p.terminate()
print("ALL OK" if ok else "FAILURES")
sys.exit(0 if ok else 1)
