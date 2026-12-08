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
       "TEAM_INVITE_CODE": "INV-1", "DATABASE_URL": "", "APP_ROOT": str(tmp), "PYTHON_UPSTREAM": "http://127.0.0.1:18000",
       "RUST_BIND": "127.0.0.1:18080"}
launcher = tmp / "py_server.py"
launcher.write_text(f"""
import sys; sys.path.insert(0, {str(ROOT)!r})
from pathlib import Path
import api.auth as auth
auth.USERS_PATH = Path({str(tmp / 'data' / 'kullanicilar.json')!r})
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
