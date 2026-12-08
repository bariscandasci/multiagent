//! Giriş / kayıt / çıkış (`api/auth.py` yazma tarafı). Dosya arka ucunda Rust, Postgres'te Python yazar.
use crate::{
    auth::{self, clean_avatar, clean_style, verify_password},
    config::Config,
    users::{find_user, fold, s, AuthError, Users},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;

const MAX_AGE: i64 = 14 * 24 * 3600;
pub const MAX_AGE_SECS: i64 = MAX_AGE;
const MAX_SESSIONS: usize = 10;
const ITERATIONS: u32 = 260_000;
const OTP_REQUIRED: &str = "İki adımlı doğrulama kodu gerekli.";

pub fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S+00:00").to_string()
}

fn err<T>(code: u16, msg: &str) -> Result<T, AuthError> {
    Err(AuthError(code, msg.into()))
}

fn truthy(v: Option<&Value>) -> bool {
    v.map(auth::truthy).unwrap_or(false)
}

// ---- TOTP (RFC 6238) ----

fn b32(secret: &str) -> Option<Vec<u8>> {
    let (mut bits, mut acc, mut out) = (0u32, 0u32, Vec::new());
    for c in secret.trim_end_matches('=').chars() {
        let v = match c.to_ascii_uppercase() {
            c @ 'A'..='Z' => c as u32 - 'A' as u32,
            c @ '2'..='7' => c as u32 - '2' as u32 + 26,
            _ => return None,
        };
        acc = (acc << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

fn hotp(secret: &str, counter: u64) -> Option<String> {
    let mut mac = Hmac::<sha1::Sha1>::new_from_slice(&b32(secret)?).ok()?;
    mac.update(&counter.to_be_bytes());
    let d = mac.finalize().into_bytes();
    let o = (d[19] & 0x0f) as usize;
    let v = u32::from_be_bytes([d[o], d[o + 1], d[o + 2], d[o + 3]]) & 0x7fff_ffff;
    Some(format!("{:06}", v % 1_000_000))
}

pub fn verify_totp(secret: &str, code: &str) -> bool {
    let text: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if text.len() != 6 || !text.chars().all(|c| c.is_ascii_digit()) { return false; }
    let step = (chrono::Utc::now().timestamp() / 30) as i64;
    [-1i64, 0, 1].iter().any(|d| hotp(secret, (step + d) as u64).map(|h| h == text).unwrap_or(false))
}

// ---- Parola / token ----

pub fn hash_password(password: &str) -> String {
    let mut salt = [0u8; 16];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut salt);
    let mut out = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, ITERATIONS, &mut out);
    format!("pbkdf2_sha256${ITERATIONS}${}${}", hex::encode(salt), hex::encode(out))
}

fn session_key(cfg: &Config) -> Vec<u8> {
    let secret = if !cfg.session_secret.is_empty() { cfg.session_secret.clone() }
        else { cfg.admin_credentials().map(|c| c.1.to_string()).unwrap_or_else(|| "bcd-local".into()) };
    Sha256::digest([b"bcd-session:".as_slice(), secret.as_bytes()].concat()).to_vec()
}

pub fn sign(cfg: &Config, username: &str, role: &str, sid: &str) -> String {
    let mut p = serde_json::Map::new();
    p.insert("u".into(), json!(username));
    p.insert("r".into(), json!(role));
    p.insert("exp".into(), json!(chrono::Utc::now().timestamp() + MAX_AGE));
    if !sid.is_empty() { p.insert("s".into(), json!(sid)); }
    let body = URL_SAFE_NO_PAD.encode(serde_json::to_string(&Value::Object(p)).unwrap());
    let mut mac = Hmac::<Sha256>::new_from_slice(&session_key(cfg)).unwrap();
    mac.update(body.as_bytes());
    format!("{body}.{}", hex::encode(mac.finalize().into_bytes()))
}

// ---- Kayıt erişimi ----

pub fn record_mut<'a>(store: &'a mut Value, account: &Value) -> Option<&'a mut Value> {
    if s(account, "role") == "founder" {
        if !store["founder"].is_object() {
            store["founder"] = json!({"name": "Barış Can Daşcı", "title": "Kurucu (Admin)"});
        }
        return Some(&mut store["founder"]);
    }
    let wanted = fold(s(account, "username"));
    store["users"].as_array_mut()?.iter_mut().find(|u| u.is_object() && fold(s(u, "username")) == wanted)
}

pub fn register_session(store: &mut Value, account: &Value, agent: &str, ip: &str) -> String {
    let mut sid = [0u8; 8];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut sid);
    let sid = hex::encode(sid);
    let Some(rec) = record_mut(store, account) else { return String::new() };
    let mut list: Vec<Value> = rec.get("sessions").and_then(Value::as_array).into_iter().flatten()
        .filter(|i| i.is_object() && !s(i, "id").is_empty()).cloned().collect();
    list.push(json!({"id": sid, "created_at": now_iso(), "agent": agent.chars().take(160).collect::<String>(), "ip": ip.chars().take(64).collect::<String>()}));
    let skip = list.len().saturating_sub(MAX_SESSIONS);
    rec["sessions"] = Value::Array(list.into_iter().skip(skip).collect());
    sid
}

fn public(account: &Value) -> Value {
    json!({
        "authenticated": true,
        "username": s(account, "username"),
        "name": s(account, "name"),
        "title": s(account, "title"),
        "role": s(account, "role"),
        "avatar": clean_avatar(s(account, "avatar")),
        "style": clean_style(account.get("style").unwrap_or(&Value::Null)),
    })
}

pub struct Issued {
    pub account: Value,
    pub token: String,
}

fn label(v: &str, field: &str) -> Result<String, AuthError> {
    let t = v.split_whitespace().collect::<Vec<_>>().join(" ");
    let n = t.chars().count();
    if n < 2 || n > 80 || t.chars().any(|c| (c as u32) < 32) {
        return err(422, &format!("{field} 2 ile 80 karakter arasında olmalı."));
    }
    Ok(t)
}

fn user_ok(u: &str) -> bool {
    (3..=32).contains(&u.chars().count()) && u.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// Parola/TOTP doğrulamasını (yavaş PBKDF2) kilit dışında yapar; kayıt işlemleri kilit altında.
pub async fn login(users: &Arc<Users>, cfg: &Arc<Config>, username: String, password: String, otp: String, agent: String, ip: String) -> Result<Issued, AuthError> {
    let store = users.load().await.map_err(|e| AuthError(500, e))?;
    let cfg2 = cfg.clone();
    let account = tokio::task::spawn_blocking(move || -> Result<Value, AuthError> {
        let given = username.trim();
        if let Some(u) = find_user(&store, given) {
            if truthy(u.get("disabled")) && verify_password(&password, s(u, "password_hash")) {
                return err(403, "Hesap devre dışı.");
            }
        }
        let account = authenticate(&cfg2, &store, given, &password).ok_or(AuthError(401, "Kullanıcı adı veya şifre hatalı.".into()))?;
        let totp = auth::record(&store, &account).and_then(|r| r.get("totp")).cloned().unwrap_or(Value::Null);
        let shared = if truthy(totp.get("enabled")) { s(&totp, "secret").to_string() } else { String::new() };
        if !shared.is_empty() {
            if otp.trim().is_empty() { return err(428, OTP_REQUIRED); }
            if !verify_totp(&shared, &otp) { return err(401, "Doğrulama kodu hatalı."); }
        }
        Ok(account)
    }).await.map_err(|e| AuthError(500, e.to_string()))??;
    issue(users, cfg, account, true, agent, ip).await
}

fn authenticate(cfg: &Config, store: &Value, username: &str, password: &str) -> Option<Value> {
    auth::authenticate(cfg, store, username, password)
}

/// `_touch_login` (isteğe bağlı) + oturum kaydı + imzalı çerez. Tek kilit altında tek yazım.
async fn issue(users: &Arc<Users>, cfg: &Arc<Config>, account: Value, touch: bool, agent: String, ip: String) -> Result<Issued, AuthError> {
    let acc = account.clone();
    let sid = users.edit(move |store| {
        if touch {
            if let Some(r) = record_mut(store, &acc) { r["last_login"] = json!(now_iso()); }
        }
        Ok(register_session(store, &acc, &agent, &ip))
    }).await?;
    let token = sign(cfg, s(&account, "username"), s(&account, "role"), &sid);
    Ok(Issued { account, token })
}

pub fn public_account(i: &Issued) -> Value {
    public(&i.account)
}

pub async fn register(users: &Arc<Users>, cfg: &Arc<Config>, b: RegisterIn, agent: String, ip: String) -> Result<Issued, AuthError> {
    let creds = cfg.admin_credentials().map(|(u, _)| u.to_string());
    let invite_env = cfg.team_invite_code.clone();
    let hash_input = b.password.clone();
    let (cleaned, person, job) = (b.username.trim().to_string(), b.name.clone(), b.title.clone());
    // Parola ve alan denetimleri, davet kodu kontrolünden sonra gelir (Python sırası).
    let pre = users.load().await.map_err(|e| AuthError(500, e))?;
    let invite = { let t = s(&pre, "invite_code").trim().to_string(); if t.is_empty() { invite_env } else { t } };
    if !same(b.invite_code.trim(), &invite) { return err(403, "Davet kodu hatalı."); }
    if !user_ok(&cleaned) {
        return err(422, "Kullanıcı adı 3-32 karakter olmalı ve harf, rakam, nokta, alt çizgi veya tire içerebilir.");
    }
    let pl = hash_input.chars().count();
    if pl < 8 || pl > 128 { return err(422, "Şifre en az 8 karakter olmalı."); }
    let person = label(&person, "Ad soyad")?;
    let job = label(&job, "Unvan")?;
    if creds.as_deref().map(|c| fold(c) == fold(&cleaned)).unwrap_or(false) { return err(409, "Bu kullanıcı adı alınmış."); }
    let hash = tokio::task::spawn_blocking(move || hash_password(&hash_input)).await.map_err(|e| AuthError(500, e.to_string()))?;
    let ref_raw = b.r#ref.trim().to_string();
    let (c2, p2, j2, h2) = (cleaned.clone(), person.clone(), job.clone(), hash);
    users.edit(move |store| {
        if find_user(store, &c2).is_some() { return err(409, "Bu kullanıcı adı alınmış."); }
        if store["users"].as_array().map(|a| a.len()).unwrap_or(0) >= 200 { return err(403, "Ekip listesi dolu."); }
        let created = now_iso();
        let mut record = json!({
            "username": c2, "name": p2, "title": j2, "password_hash": h2,
            "role": "employee", "disabled": false, "created_at": created,
        });
        // Davet eden: geçerli hesap (kurucu ya da devre dışı olmayan çalışan).
        let referrer: Option<(String, bool)> = if ref_raw.is_empty() || !user_ok(&ref_raw) { None }
            else if let Some(c) = creds.as_deref().filter(|c| fold(&ref_raw) == fold(c)) { Some((c.to_string(), true)) }
            else { find_user(store, &ref_raw).filter(|u| !truthy(u.get("disabled"))).map(|u| (s(u, "username").to_string(), false)) };
        if let Some((name, is_founder)) = referrer.filter(|(n, _)| fold(n) != fold(&c2)) {
            record["referred_by"] = json!(name);
            let acc = json!({"username": name, "role": if is_founder { "founder" } else { "employee" }});
            if let Some(owner) = record_mut(store, &acc) {
                if !owner.get("referrals").map(Value::is_array).unwrap_or(false) { owner["referrals"] = json!([]); }
                owner["referrals"].as_array_mut().unwrap().push(json!({"username": c2, "at": created}));
            }
        }
        store["users"].as_array_mut().unwrap().push(record);
        Ok(())
    }).await?;
    let account = json!({"username": cleaned, "name": person, "title": job, "role": "employee"});
    issue(users, cfg, account, false, agent, ip).await
}

pub struct RegisterIn {
    pub invite_code: String,
    pub name: String,
    pub title: String,
    pub username: String,
    pub password: String,
    pub r#ref: String,
}

fn same(a: &str, b: &str) -> bool {
    use subtle::ConstantTimeEq;
    Sha256::digest(a.as_bytes()).ct_eq(&Sha256::digest(b.as_bytes())).into()
}

/// Çıkış: oturum kaydı hesaptan düşer (`api.account.end_session`).
pub async fn logout(users: &Arc<Users>, account: Option<Value>) -> Result<(), AuthError> {
    let Some(acc) = account else { return Ok(()) };
    let sid = s(&acc, "sid").to_string();
    if sid.is_empty() { return Ok(()); }
    let r = users.edit(move |store| {
        let Some(rec) = record_mut(store, &acc) else { return err(404, "Hesap bulunamadı.") };
        let kept: Vec<Value> = rec.get("sessions").and_then(Value::as_array).into_iter().flatten().filter(|i| s(i, "id") != sid).cloned().collect();
        rec["sessions"] = Value::Array(kept);
        Ok(())
    }).await;
    r
}
