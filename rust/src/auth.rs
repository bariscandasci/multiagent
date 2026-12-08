//! Oturum çerezi (HMAC) ve Basic Auth doğrulaması (`api/auth.py` okuma tarafı).
use crate::{config::Config, users::{find_user, s}};
use axum::http::{header, HeaderMap};
use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

pub const COOKIE: &str = "bcd_session";
pub const LOCAL_USERNAME: &str = "yerel";

fn same(a: &str, b: &str) -> bool {
    Sha256::digest(a.as_bytes()).ct_eq(&Sha256::digest(b.as_bytes())).into()
}

fn session_key(cfg: &Config) -> Vec<u8> {
    let secret = if !cfg.session_secret.is_empty() {
        cfg.session_secret.clone()
    } else {
        cfg.admin_credentials().map(|c| c.1.to_string()).unwrap_or_else(|| "bcd-local".into())
    };
    Sha256::digest([b"bcd-session:".as_slice(), secret.as_bytes()].concat()).to_vec()
}

fn read_token(cfg: &Config, token: &str) -> Option<Value> {
    let (body, sig) = token.split_once('.')?;
    if body.is_empty() || sig.is_empty() { return None; }
    let mut mac = Hmac::<Sha256>::new_from_slice(&session_key(cfg)).ok()?;
    mac.update(body.as_bytes());
    let expected = hex::encode(mac.finalize().into_bytes());
    if sig.len() != expected.len() || !bool::from(sig.as_bytes().ct_eq(expected.as_bytes())) { return None; }
    let raw = URL_SAFE_NO_PAD.decode(body.trim_end_matches('=')).ok()?;
    let payload: Value = serde_json::from_slice(&raw).ok()?;
    let exp = payload.get("exp")?.as_i64().unwrap_or(0);
    (payload.is_object() && exp >= chrono::Utc::now().timestamp()).then_some(payload)
}

pub fn clean_avatar(v: &str) -> String {
    let t = v.trim();
    let ok = t.strip_prefix("/api/attachments/att-").map(|h| h.len() == 24 && h.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))).unwrap_or(false);
    if ok { t.to_string() } else { String::new() }
}

fn cap(v: &Value, k: &str, d: &str, n: usize) -> String {
    let t = v.get(k).and_then(Value::as_str).filter(|x| !x.is_empty()).unwrap_or(d);
    t.chars().take(n).collect()
}

pub fn clean_style(raw: &Value) -> Value {
    let accent = cap(raw, "accent", "#5865f2", 7);
    let name_color = cap(raw, "nameColor", "#FFFFFF", 7);
    let theme = cap(raw, "theme", &accent, 7);
    let squash = |t: &str, n: usize| t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(n).collect::<String>();
    json!({
        "font": cap(raw, "font", "yuvarlak", 32),
        "accent": if accent.starts_with('#') { accent.clone() } else { "#5865f2".into() },
        "nameColor": if name_color.starts_with('#') { name_color } else { "#FFFFFF".into() },
        "nameGradient": raw.get("nameGradient").map(truthy).unwrap_or(false),
        "theme": if theme.starts_with('#') { theme.clone() } else { "#5865f2".into() },
        "pronouns": squash(s(raw, "pronouns"), 40),
        "handle": s(raw, "handle").trim().chars().take(32).collect::<String>(),
        "bannerColor": cap(raw, "bannerColor", &theme, 7),
        "bannerImage": cap(raw, "bannerImage", "", 120),
        "bio": squash(s(raw, "bio"), 190),
    })
}

pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0).unwrap_or(true),
        Value::String(t) => !t.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

fn session_alive(record: Option<&Value>, sid: &str) -> bool {
    record.and_then(|r| r.get("sessions")).and_then(Value::as_array)
        .map(|a| a.iter().any(|i| s(i, "id") == sid)).unwrap_or(false)
}

fn employee(user: &Value, fallback: &str, sid: Option<&str>) -> Value {
    let mut a = json!({
        "username": if s(user, "username").is_empty() { fallback } else { s(user, "username") },
        "name": if s(user, "name").is_empty() { fallback } else { s(user, "name") },
        "title": s(user, "title"),
        "role": "employee",
        "avatar": clean_avatar(s(user, "avatar")),
        "style": clean_style(user.get("style").unwrap_or(&Value::Null)),
    });
    if let Some(sid) = sid { a["sid"] = json!(sid); }
    a
}

pub fn founder_profile(store: &Value) -> Value {
    let f = &store["founder"];
    let pick = |k: &str, d: &str| { let t = s(f, k).trim(); if t.is_empty() { d.to_string() } else { t.to_string() } };
    json!({
        "name": pick("name", "Barış Can Daşcı"),
        "title": pick("title", "Kurucu (Admin)"),
        "avatar": clean_avatar(s(f, "avatar")),
        "style": clean_style(f.get("style").unwrap_or(&Value::Null)),
    })
}

fn founder_account(cfg: &Config, store: &Value, sid: Option<&str>) -> Value {
    let p = founder_profile(store);
    let mut a = json!({
        "username": cfg.admin_credentials().map(|c| c.0).unwrap_or(LOCAL_USERNAME),
        "name": p["name"], "title": p["title"], "role": "founder",
        "avatar": p["avatar"], "style": p["style"],
    });
    if let Some(sid) = sid { a["sid"] = json!(sid); }
    a
}

fn cookie_token(h: &HeaderMap) -> String {
    for v in h.get_all(header::COOKIE) {
        for part in String::from_utf8_lossy(v.as_bytes()).split(';') {
            if let Some((n, raw)) = part.trim().split_once('=') {
                if n == COOKIE { return raw.to_string(); }
            }
        }
    }
    String::new()
}

fn account_from_token(cfg: &Config, store: &Value, token: &str) -> Option<Value> {
    let p = read_token(cfg, token)?;
    let (username, role, sid) = (s(&p, "u"), s(&p, "r"), s(&p, "s"));
    if role == "founder" {
        let creds = cfg.admin_credentials()?;
        if !same(username, creds.0) { return None; }
        if !sid.is_empty() && !session_alive(Some(&store["founder"]), sid) { return None; }
        return Some(founder_account(cfg, store, Some(sid)));
    }
    if role != "employee" { return None; }
    let user = find_user(store, username)?;
    if user.get("disabled").map(truthy).unwrap_or(false) { return None; }
    if !sid.is_empty() && !session_alive(Some(user), sid) { return None; }
    Some(employee(user, username, Some(sid)))
}

fn basic_pair(h: &HeaderMap) -> Option<(String, String)> {
    let v = h.get(header::AUTHORIZATION)?.to_str().ok()?;
    if !v.to_lowercase().starts_with("basic ") { return None; }
    let raw = STANDARD.decode(v.split_once(' ')?.1.trim()).ok()?;
    let (u, p) = String::from_utf8(raw).ok()?.split_once(':').map(|(a, b)| (a.to_string(), b.to_string()))?;
    (!u.is_empty()).then_some((u, p))
}

pub fn verify_password(password: &str, stored: &str) -> bool {
    let parts: Vec<&str> = stored.splitn(4, '$').collect();
    if parts.len() != 4 || parts[0] != "pbkdf2_sha256" { return false; }
    let Ok(rounds) = parts[1].parse::<u32>() else { return false };
    if rounds < 1 || rounds > 1_000_000 { return false; }
    let Ok(salt) = hex::decode(parts[2]) else { return false };
    let mut out = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, rounds, &mut out);
    hex::encode(out).as_bytes().ct_eq(parts[3].as_bytes()).into()
}

pub fn authenticate(cfg: &Config, store: &Value, username: &str, password: &str) -> Option<Value> {
    let given = username.trim();
    if let Some(c) = cfg.admin_credentials() {
        if same(given, c.0) && same(password, c.1) { return Some(founder_account(cfg, store, None)); }
    }
    let user = find_user(store, given)?;
    if user.get("disabled").map(truthy).unwrap_or(false) { return None; }
    verify_password(password, s(user, "password_hash")).then(|| { let mut a = employee(user, given, None); a.as_object_mut().unwrap().remove("sid"); a })
}

pub fn record<'a>(store: &'a Value, account: &Value) -> Option<&'a Value> {
    if s(account, "role") == "founder" { return Some(&store["founder"]); }
    find_user(store, s(account, "username"))
}

/// Çerez, yoksa Basic Auth. 2FA'lı hesap Basic Auth ile giremez.
pub fn identity(cfg: &Config, store: &Value, h: &HeaderMap) -> Option<Value> {
    if let Some(a) = account_from_token(cfg, store, &cookie_token(h)) { return Some(a); }
    let (u, p) = basic_pair(h)?;
    let a = authenticate(cfg, store, &u, &p)?;
    let totp = record(store, &a).and_then(|r| r.get("totp")).cloned().unwrap_or(Value::Null);
    if totp.get("enabled").map(truthy).unwrap_or(false) && !s(&totp, "secret").is_empty() { return None; }
    Some(a)
}

/// Kimlik doğrulaması kapalıysa (yerel geliştirme) yerel kurucu.
pub fn effective_account(cfg: &Config, store: &Value, h: &HeaderMap) -> Option<Value> {
    identity(cfg, store, h).or_else(|| {
        cfg.admin_credentials().is_none().then(|| {
            let mut a = founder_account(cfg, store, None);
            a["username"] = json!(LOCAL_USERNAME);
            a.as_object_mut().unwrap().remove("avatar");
            a.as_object_mut().unwrap().remove("style");
            a
        })
    })
}
