"""Rust hesap okuma uçlarının Python çıktısıyla birebir aynı olduğunu sınamak için sabit veri üretir.

Kullanım: python scripts/gen_rust_parity_fixture.py > rust/tests/fixtures/parity.json
"""
import base64
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
tmp = Path(tempfile.mkdtemp())
os.environ.update(ADMIN_USERNAME="boss", ADMIN_PASSWORD="founder-pass-1", SESSION_SECRET="s3cret", DATABASE_URL="")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import api.auth as auth  # noqa: E402
from api.account import router  # noqa: E402

auth.USERS_PATH = tmp / "kullanicilar.json"
auth.ITERATIONS = 1000
store = {
    "invite_code": "x",
    "founder": {"name": "Barış", "title": "Kurucu", "style": {"accent": "#ff0000", "bio": "  selam   dünya "},
                "cosmetics": {"frame": "sakura", "plate": "bogus"}, "email": "baris@example.com", "email_verified": True,
                "privacy": {"visibility": "public", "calls": "nobody", "show_activity": False},
                "app_prefs": {"theme": "synthwave-80", "custom_css": "a{}", "app": {"zoom": 500, "wallpaper": True, "spoilers": "always", "chatFont": "x"}},
                "connections": [{"provider": "github", "handle": "bcd", "verified": True, "at": "2026-01-01"}, {"provider": "nope", "handle": "x"}],
                "referrals": [{"username": "ayse", "at": "2026-02-01"}, {"username": "mehmet", "at": "2026-02-02"}, {"username": "yok", "at": "2026-02-03"}],
                "sessions": [{"id": "f1", "created_at": "2026-03-01T00:00:00+00:00", "agent": "x", "ip": "1.1.1.1"}]},
    "users": [],
}
for name, extra in (("ayse", {"last_login": "2026-03-01"}), ("mehmet", {"disabled": True}), ("ali", {})):
    store["users"].append({"username": name, "name": name.title(), "title": "Dev", "password_hash": auth.hash_password("pw-" + name),
                           "role": "employee", "disabled": False, "created_at": "2026-01-01T00:00:00+00:00", **extra})
store["users"][2].update(
    email="ali.veli@mail.example.org", username_changed_at="2099-01-01T00:00:00+00:00",
    sessions=[{"id": "a1", "created_at": "2026-03-01T00:00:00+00:00", "agent": "UA", "ip": "2.2.2.2"}, {"id": "a2"}],
    appearance={"face": "#ABCDEF", "hat": "crown", "glasses": "zzz"}, show_connections=False,
    connections=[{"provider": "steam", "handle": "al", "at": "x"}],
    totp={"enabled": False}, cosmetics={"effect": "elci"}, referrals=[],
)
store["users"].append({"username": "otp", "name": "Otp", "title": "", "password_hash": auth.hash_password("pw-otp"), "role": "employee",
                       "totp": {"enabled": True, "secret": "JBSWY3DPEHPK3PXP"}})
auth.USERS_PATH.write_text(json.dumps(store), encoding="utf-8")
auth.reset_store_cache()


def cookie(account, sid):
    # issue_token oturum kaydeder; kaydı bozmamak için imzayı doğrudan üretiriz.
    import base64 as b, hashlib, hmac, time
    payload = {"u": account["username"], "r": account["role"], "exp": 4102444800}
    if sid:
        payload["s"] = sid
    body = b.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    return body + "." + hmac.new(auth._session_key(), body.encode(), hashlib.sha256).hexdigest()


def basic(u, p):
    return "Basic " + base64.b64encode(f"{u}:{p}".encode()).decode()


app = FastAPI()
app.include_router(router)
client = TestClient(app)
cases = {
    "founder_cookie": {"cookie": cookie({"username": "boss", "role": "founder"}, "f1")},
    "founder_dead_sid": {"cookie": cookie({"username": "boss", "role": "founder"}, "zzz")},
    "employee_cookie": {"cookie": cookie({"username": "ali", "role": "employee"}, "a1")},
    "employee_revoked": {"cookie": cookie({"username": "ali", "role": "employee"}, "gone")},
    "disabled_cookie": {"cookie": cookie({"username": "mehmet", "role": "employee"}, "")},
    "bad_signature": {"cookie": "abc.def"},
    "basic_employee": {"authorization": basic("Ayse", "pw-ayse")},
    "basic_bad": {"authorization": basic("ayse", "nope")},
    "basic_founder": {"authorization": basic("boss", "founder-pass-1")},
    "basic_totp": {"authorization": basic("otp", "pw-otp")},
    "anonymous": {},
}
out = {"users": store, "cases": {}}
for key, headers in cases.items():
    h = {}
    if "cookie" in headers:
        h["Cookie"] = f"bcd_session={headers['cookie']}"
    if "authorization" in headers:
        h["Authorization"] = headers["authorization"]
    entry = {"headers": h}
    for path in ("/api/account", "/api/account/prefs"):
        r = client.get(path, headers=h)
        entry[path] = {"status": r.status_code, "body": r.json()}
    out["cases"][key] = entry
print(json.dumps(out, ensure_ascii=False, indent=1))
