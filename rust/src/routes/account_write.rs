//! `api/account.py` yazma uçları (presence'a dokunmayanlar): e-posta, parola, 2FA, oturumlar, tercihler.
//! Kalanlar (süs, görünüm, gizlilik, kullanıcı adı, devre dışı/silme) hub bildirimi gerektirdiği için
//! Python'da kalır.
use crate::{
    auth::{self, verify_password},
    routes::account::{clean_app_prefs, prefs_of, require, THEMES},
    routes::auth::{auth_err, field, json_err, read_body},
    session::{hash_password, now_iso, record_mut, verify_totp},
    users::{s, AuthError},
    AppState,
};
use axum::{
    extract::{Path, Request, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};
use subtle::ConstantTimeEq;

const ISSUER: &str = "BCD Technologies";

fn fail<T>(code: u16, msg: &str) -> Result<T, AuthError> {
    Err(AuthError(code, msg.into()))
}

fn mask(email: &str) -> String {
    if email.is_empty() { return String::new(); }
    let (local, domain) = email.split_once('@').unwrap_or((email, ""));
    let (host, tld) = domain.rsplit_once('.').unwrap_or(("", domain));
    let dots = |t: &str| format!("{}{}", t.chars().take(1).collect::<String>(), "•".repeat(2.max(t.chars().count().saturating_sub(1))));
    format!("{}@{}.{}", dots(local), dots(host), tld)
}

/// `^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,24}$`
fn email_ok(e: &str) -> bool {
    let Some((local, domain)) = e.split_once('@') else { return false };
    let plain = |t: &str| !t.chars().any(|c| c == '@' || c.is_whitespace());
    let ln = local.chars().count();
    if !(1..=64).contains(&ln) || !plain(local) || !plain(domain) { return false; }
    let chars: Vec<char> = domain.chars().collect();
    chars.iter().enumerate().any(|(i, c)| *c == '.' && i >= 1 && (2..=24).contains(&(chars.len() - i - 1)))
}

fn check_password(cfg: &crate::config::Config, account: &Value, record: &Value, password: &str) -> Result<(), AuthError> {
    let ok = if s(account, "role") == "employee" {
        verify_password(password, s(record, "password_hash"))
    } else {
        cfg.admin_credentials().map(|c| bool::from(password.as_bytes().ct_eq(c.1.as_bytes()))).unwrap_or(false)
    };
    if ok { Ok(()) } else { fail(403, "Parola hatalı.") }
}

/// Kimliği çözer, hesap kaydını kilit altında düzenler. `f(record, store_snapshot_users)`.
async fn edit<T: Send + 'static>(
    st: &AppState,
    account: Value,
    f: impl FnOnce(&mut Value) -> Result<T, AuthError> + Send + 'static,
) -> Result<T, AuthError> {
    st.users
        .edit(move |store| {
            let Some(rec) = record_mut(store, &account) else { return fail(404, "Hesap bulunamadı.") };
            f(rec)
        })
        .await
}

fn rec_sessions(rec: &Value) -> Vec<Value> {
    rec.get("sessions").and_then(Value::as_array).cloned().unwrap_or_default()
}

fn out<T: serde::Serialize>(r: Result<T, AuthError>) -> Response {
    match r {
        Ok(v) => Json(v).into_response(),
        Err(e) => auth_err(e),
    }
}

async fn who(st: &AppState, h: &HeaderMap) -> Result<Value, Response> {
    require(st, h).await.map(|(_, a)| a).map_err(|e| e.into_response())
}

// ---- E-posta ----

pub async fn reveal_email(State(st): State<AppState>, h: HeaderMap) -> Response {
    match require(&st, &h).await {
        Ok((store, a)) => {
            let empty = json!({});
            let rec = auth::record(&store, &a).unwrap_or(&empty);
            Json(json!({"email": s(rec, "email")})).into_response()
        }
        Err(e) => e.into_response(),
    }
}

pub async fn update_email(State(st): State<AppState>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let mut errs = vec![];
    let mut get = |n: &str, mx, d| field(&b, n, 0, mx, d).map_err(|e| errs.push(e)).unwrap_or_default();
    let (email, password) = (get("email", 120, None), get("password", 128, Some("")));
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    let email = email.trim().to_string();
    if !email.is_empty() && !email_ok(&email) { return json_err(422, json!("Geçerli bir e-posta adresi yazın.")); }
    let (cfg, acc, e2) = (st.cfg.clone(), account.clone(), email.clone());
    let r = edit(&st, account, move |rec| {
        if !s(rec, "email").is_empty() { check_password(&cfg, &acc, rec, &password)?; }
        rec["email"] = json!(e2);
        rec["email_verified"] = json!(false);
        Ok(())
    }).await;
    out(r.map(|_| json!({"masked": mask(&email), "set": !email.is_empty(), "verified": false})))
}

// ---- Parola ----

pub async fn change_password(State(st): State<AppState>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let mut errs = vec![];
    let mut get = |n: &str| field(&b, n, 1, 128, None).map_err(|e| errs.push(e)).unwrap_or_default();
    let (current, new) = (get("current"), get("new"));
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    if s(&account, "role") != "employee" {
        return json_err(403, json!("Kurucu parolası sunucu ortamındaki ADMIN_PASSWORD ile yönetilir."));
    }
    if new.chars().count() < 8 { return json_err(422, json!("Yeni parola en az 8 karakter olmalı.")); }
    let sid = s(&account, "sid").to_string();
    let (cfg, acc) = (st.cfg.clone(), account.clone());
    let r = edit(&st, account, move |rec| {
        check_password(&cfg, &acc, rec, &current)?;
        rec["password_hash"] = json!(hash_password(&new));
        // Bu cihaz dışındaki oturumlar kapanır.
        rec["sessions"] = Value::Array(rec_sessions(rec).into_iter().filter(|i| s(i, "id") == sid).collect());
        Ok(())
    }).await;
    out(r.map(|_| json!({"changed": true})))
}

// ---- 2FA ----

fn b32_encode(data: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let (mut out, mut acc, mut bits) = (String::new(), 0u32, 0u32);
    for &b in data {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(A[((acc >> bits) & 31) as usize] as char);
        }
        acc &= (1 << bits) - 1;
    }
    if bits > 0 { out.push(A[((acc << (5 - bits)) & 31) as usize] as char); }
    out
}

pub async fn setup_totp(State(st): State<AppState>, h: HeaderMap) -> Response {
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let mut raw = [0u8; 20];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut raw);
    let secret = b32_encode(&raw);
    let sec = secret.clone();
    let r = edit(&st, account.clone(), move |rec| {
        let mut totp = rec.get("totp").and_then(Value::as_object).cloned().unwrap_or_default();
        if totp.get("enabled").map(auth::truthy).unwrap_or(false) { return fail(409, "İki adımlı doğrulama zaten açık."); }
        totp.insert("pending".into(), json!(sec));
        rec["totp"] = Value::Object(totp);
        Ok(())
    }).await;
    let label = format!("{ISSUER}:{}", s(&account, "username")).replace(' ', "%20");
    out(r.map(|_| json!({"secret": secret, "otpauth": format!("otpauth://totp/{label}?secret={secret}&issuer={}&digits=6&period=30", ISSUER.replace(' ', "%20"))})))
}

async fn code_of(req: Request) -> Result<(HeaderMap, String), Response> {
    let (h, _, b) = read_body(req).await?;
    let code = field(&b, "code", 1, 12, None).map_err(|e| json_err(422, json!([e])))?;
    Ok((h, code))
}

pub async fn enable_totp(State(st): State<AppState>, req: Request) -> Response {
    let (h, code) = match code_of(req).await { Ok(x) => x, Err(r) => return r };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let r = edit(&st, account, move |rec| {
        let pending = rec.get("totp").map(|t| s(t, "pending").to_string()).unwrap_or_default();
        if pending.is_empty() { return fail(409, "Önce kurulumu başlatın."); }
        if !verify_totp(&pending, &code) { return fail(422, "Kod doğrulanamadı; uygulamadaki güncel 6 haneli kodu yazın."); }
        rec["totp"] = json!({"enabled": true, "secret": pending, "enabled_at": now_iso()});
        Ok(())
    }).await;
    out(r.map(|_| json!({"totp_enabled": true})))
}

pub async fn disable_totp(State(st): State<AppState>, req: Request) -> Response {
    let (h, code) = match code_of(req).await { Ok(x) => x, Err(r) => return r };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let r = edit(&st, account, move |rec| {
        let totp = rec.get("totp").cloned().unwrap_or(Value::Null);
        if !totp.get("enabled").map(auth::truthy).unwrap_or(false) { return fail(409, "İki adımlı doğrulama zaten kapalı."); }
        if !verify_totp(s(&totp, "secret"), &code) { return fail(422, "Kod doğrulanamadı."); }
        rec["totp"] = json!({});
        Ok(())
    }).await;
    out(r.map(|_| json!({"totp_enabled": false})))
}

// ---- Oturumlar ----

pub async fn revoke_session(State(st): State<AppState>, Path(id): Path<String>, h: HeaderMap) -> Response {
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let r = edit(&st, account, move |rec| {
        rec["sessions"] = Value::Array(rec_sessions(rec).into_iter().filter(|i| s(i, "id") != id).collect());
        Ok(())
    }).await;
    out(r.map(|_| json!({"revoked": true})))
}

pub async fn revoke_others(State(st): State<AppState>, h: HeaderMap) -> Response {
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let sid = s(&account, "sid").to_string();
    let r = edit(&st, account, move |rec| {
        rec["sessions"] = Value::Array(rec_sessions(rec).into_iter().filter(|i| s(i, "id") == sid).collect());
        Ok(())
    }).await;
    out(r.map(|_| json!({"revoked": true})))
}

// ---- Tercihler ----

pub async fn save_prefs(State(st): State<AppState>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let mut errs = vec![];
    let opt = |n: &str, mx: usize, errs: &mut Vec<Value>| match b.get(n) {
        None | Some(Value::Null) => None,
        Some(_) => field(&b, n, 0, mx, None).map_err(|e| errs.push(e)).ok(),
    };
    let theme = opt("theme", usize::MAX, &mut errs);
    let css = opt("custom_css", crate::routes::account::MAX_CSS, &mut errs);
    let app = match b.get("app") {
        None | Some(Value::Null) => None,
        Some(v) if v.is_object() => Some(v.clone()),
        Some(v) => { errs.push(json!({"type": "dict_type", "loc": ["body", "app"], "msg": "Input should be a valid dictionary", "input": v})); None }
    };
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    if theme.as_deref().map(|t| !THEMES.contains(&t)).unwrap_or(false) { return json_err(422, json!("Geçersiz tema.")); }
    let r = edit(&st, account, move |rec| {
        let current = prefs_of(rec);
        let mut merged = current.clone();
        if let Some(t) = theme { merged["theme"] = json!(t); }
        if let Some(c) = css { merged["custom_css"] = json!(c); }
        if let Some(a) = app {
            let mut m = current["app"].as_object().cloned().unwrap_or_default();
            if let Value::Object(n) = clean_app_prefs(&a) { m.extend(n); }
            merged["app"] = Value::Object(m);
        }
        rec["app_prefs"] = merged.clone();
        Ok(merged)
    }).await;
    out(r)
}


// ---- Profil: süsler, oda karakteri, gizlilik (hub bildirimi köprüden) ----

pub fn profile_router() -> axum::Router<AppState> {
    use crate::proxy::forward as fb;
    use axum::routing::patch;
    axum::Router::new()
        .route("/api/account/cosmetics", patch(update_cosmetics).fallback(fb))
        .route("/api/account/appearance", patch(update_appearance).fallback(fb))
        .route("/api/account/privacy", patch(update_privacy).fallback(fb))
        .route("/api/account/connections", patch(show_connections).fallback(fb))
        .route("/api/account/connections/{provider}", axum::routing::put(connect).delete(disconnect).fallback(fb))
        .route("/api/account/referral-link", axum::routing::get(referral_link).fallback(fb))
        .route("/api/account/username", axum::routing::post(change_username).fallback(fb))
        .route("/api/account/disable", axum::routing::post(disable_account).fallback(fb))
        .route("/api/account/delete", axum::routing::post(delete_account).fallback(fb))
}

fn hub(st: &AppState) -> &crate::hub::Hub { st.hub.as_ref().expect("hub") }
fn username_of(a: &Value) -> String { s(a, "username").to_string() }

async fn update_cosmetics(State(st): State<AppState>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let mut errs = vec![];
    let mut want: Vec<(&'static str, Option<String>)> = vec![];
    for slot in ["frame", "plate", "effect"] {
        want.push((slot, crate::routes::communities::opt_str(&b, slot, 32, &mut errs)));
    }
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let user = username_of(&account);
    let r = st.users.edit(move |store| {
        let valid = {
            let Some(rec) = record_mut(store, &account) else { return fail(404, "Hesap bulunamadı.") };
            rec.clone()
        };
        let cat = crate::routes::account::catalog();
        let valid_refs = crate::routes::account::referral_rows(store, &valid).iter().filter(|r| s(r, "status") == "valid").count() as i64;
        let Some(rec) = record_mut(store, &account) else { return fail(404, "Hesap bulunamadı.") };
        let raw = rec.get("cosmetics").filter(|c| c.is_object()).cloned();
        let mut equipped = serde_json::Map::new();
        for slot in ["frame", "plate", "effect"] {
            let pick = raw.as_ref().map(|r| s(r, slot)).unwrap_or("");
            let ok = cat[slot].as_array().unwrap().iter().any(|i| s(i, "id") == pick);
            equipped.insert(slot.into(), json!(if ok { pick } else { "none" }));
        }
        for (slot, wanted) in &want {
            let Some(w) = wanted else { continue };
            let Some(item) = cat[*slot].as_array().unwrap().iter().find(|i| s(i, "id") == w) else { return fail(422, "Geçersiz süs.") };
            if valid_refs < item.get("referrals").and_then(Value::as_i64).unwrap_or(0) { return fail(403, "Bu süs henüz kilitli; Referans ödüllerinden açılır."); }
            equipped.insert((*slot).into(), json!(w));
        }
        rec["cosmetics"] = Value::Object(equipped.clone());
        Ok(Value::Object(equipped))
    }).await;
    match r {
        Ok(eq) => { hub(&st).announce(&user).await; Json(json!({"equipped": eq})).into_response() }
        Err(e) => auth_err(e),
    }
}

async fn update_appearance(State(st): State<AppState>, req: Request) -> Response {
    use crate::routes::account::{appearance, COLORS, MODELS};
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    const KEYS: [&str; 13] = ["face", "hair", "top", "bottom", "shoes", "hat", "glasses", "outfit", "headphones", "hair_style", "backpack", "cape", "face_mark"];
    let mut errs = vec![];
    let mut wanted: Vec<(&str, String)> = vec![];
    for k in KEYS {
        match b.get(k) {
            None | Some(Value::Null) => {}
            Some(Value::String(t)) => wanted.push((k, t.clone())),
            Some(v) => errs.push(json!({"type": "string_type", "loc": ["body", k], "msg": "Input should be a valid string", "input": v})),
        }
    }
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let is_hex = |t: &str| t.len() == 7 && t.starts_with('#') && t[1..].chars().all(|c| c.is_ascii_hexdigit());
    for (k, v) in &wanted {
        if COLORS.iter().any(|(c, _)| c == k) && !is_hex(v) { return json_err(422, json!("Renk #rrggbb biçiminde olmalı.")); }
        if let Some((_, opts)) = MODELS.iter().find(|(m, _)| m == k) { if !opts.contains(&v.as_str()) { return json_err(422, json!("Geçersiz model.")); } }
    }
    let user = username_of(&account);
    let r = st.users.edit(move |store| {
        let Some(rec) = record_mut(store, &account) else { return fail(404, "Hesap bulunamadı.") };
        let mut merged = appearance(rec);
        for (k, v) in &wanted { merged[*k] = json!(v); }
        rec["appearance"] = merged;
        let cleaned = appearance(rec);
        rec["appearance"] = cleaned.clone();
        Ok(cleaned)
    }).await;
    match r {
        Ok(a) => { hub(&st).appearance(&user, a.clone()).await; Json(json!({"appearance": a})).into_response() }
        Err(e) => auth_err(e),
    }
}

async fn update_privacy(State(st): State<AppState>, req: Request) -> Response {
    use crate::routes::communities::{opt_bool, opt_str};
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let mut errs = vec![];
    let vis = opt_str(&b, "visibility", usize::MAX, &mut errs);
    let calls = opt_str(&b, "calls", usize::MAX, &mut errs);
    let fr = opt_bool(&b, "friend_requests", &mut errs);
    let dm = opt_bool(&b, "direct_messages", &mut errs);
    let act = opt_bool(&b, "show_activity", &mut errs);
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    if vis.as_deref().map(|v| !["public", "communities", "friends", "private"].contains(&v)).unwrap_or(false) { return json_err(422, json!("Geçersiz görünürlük.")); }
    if calls.as_deref().map(|v| !["everyone", "friends", "nobody"].contains(&v)).unwrap_or(false) { return json_err(422, json!("Geçersiz arama tercihi.")); }
    let user = username_of(&account);
    let r = st.users.edit(move |store| {
        let Some(rec) = record_mut(store, &account) else { return fail(404, "Hesap bulunamadı.") };
        let mut merged = crate::routes::account::privacy(rec);
        if let Some(v) = vis { merged["visibility"] = json!(v); }
        if let Some(v) = calls { merged["calls"] = json!(v); }
        if let Some(v) = fr { merged["friend_requests"] = json!(v); }
        if let Some(v) = dm { merged["direct_messages"] = json!(v); }
        if let Some(v) = act { merged["show_activity"] = json!(v); }
        rec["privacy"] = merged.clone();
        Ok(merged)
    }).await;
    match r {
        Ok(p) => { hub(&st).announce(&user).await; Json(json!({"privacy": p})).into_response() }
        Err(e) => auth_err(e),
    }
}

// ---- Bağlantılar, davet bağlantısı, devre dışı / silme ----

const PROVIDER_NAMES: [(&str, &str); 7] = [("steam", "Steam"), ("github", "GitHub"), ("epic", "Epic Games"), ("riot", "Riot Games"), ("twitch", "Twitch"), ("kick", "Kick"), ("spotify", "Spotify")];

async fn connect(State(st): State<AppState>, Path(provider): Path<String>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    if let Err(e) = field(&b, "handle", 1, 60, None) { return json_err(422, json!([e])); }
    if let Err(r) = who(&st, &h).await { return r; }
    match PROVIDER_NAMES.iter().find(|(id, _)| *id == provider) {
        None => json_err(404, json!("Bilinmeyen hizmet.")),
        Some((_, name)) => json_err(403, json!(format!("{name} hesabını bağlamak için Ayarlar → Bağlantılar’dan resmi giriş ekranını kullanın."))),
    }
}

async fn disconnect(State(st): State<AppState>, Path(provider): Path<String>, h: HeaderMap) -> Response {
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let user = username_of(&account);
    let r = edit(&st, account, move |rec| {
        let kept: Vec<Value> = rec.get("connections").and_then(Value::as_array).into_iter().flatten().filter(|i| i.is_object() && s(i, "provider") != provider).cloned().collect();
        rec["connections"] = Value::Array(kept);
        Ok(crate::routes::account::connections(rec))
    }).await;
    match r {
        Ok(rows) => { hub(&st).announce(&user).await; Json(json!({"connections": rows})).into_response() }
        Err(e) => auth_err(e),
    }
}

async fn show_connections(State(st): State<AppState>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let show = match b.get("show") {
        None => return json_err(422, json!([{"type": "missing", "loc": ["body", "show"], "msg": "Field required", "input": b}])),
        Some(Value::Null) => return json_err(422, json!([{"type": "bool_type", "loc": ["body", "show"], "msg": "Input should be a valid boolean", "input": null}])),
        Some(_) => {
            let mut errs = vec![];
            match crate::routes::communities::opt_bool(&b, "show", &mut errs) { Some(v) => v, None => return json_err(422, Value::Array(errs)) }
        }
    };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    let user = username_of(&account);
    match edit(&st, account, move |rec| { rec["show_connections"] = json!(show); Ok(()) }).await {
        Ok(()) => { hub(&st).announce(&user).await; Json(json!({"show_connections": show})).into_response() }
        Err(e) => auth_err(e),
    }
}

async fn referral_link(State(st): State<AppState>, h: HeaderMap) -> Response {
    let (store, account) = match require(&st, &h).await { Ok(x) => x, Err(e) => return e.into_response() };
    let scheme = if crate::routes::auth::https(&h) { "https" } else { "http" };
    let host = h.get("host").and_then(|v| v.to_str().ok()).unwrap_or("127.0.0.1");
    let stored = s(&store, "invite_code").trim().to_string();
    let code = if stored.is_empty() { st.cfg.team_invite_code.clone() } else { stored };
    Json(json!({"link": format!("{scheme}://{host}/giris?ref={}&davet={code}", s(&account, "username"))})).into_response()
}

async fn signed_out(st: &AppState, h: &HeaderMap, username: &str) -> Response {
    hub(st).kick(username).await;
    let mut resp = Json(json!({"ok": true})).into_response();
    resp.headers_mut().append(axum::http::header::SET_COOKIE, crate::routes::auth::expired(crate::routes::auth::https(h)));
    resp
}

fn danger_body(b: &Value) -> Result<(String, String), Response> {
    let mut errs = vec![];
    let pw = field(b, "password", 1, 128, None).map_err(|e| errs.push(e)).unwrap_or_default();
    let confirm = field(b, "confirm", 0, 32, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    if errs.is_empty() { Ok((pw, confirm)) } else { Err(json_err(422, Value::Array(errs))) }
}

async fn disable_account(State(st): State<AppState>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let (pw, _) = match danger_body(&b) { Ok(x) => x, Err(r) => return r };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    if s(&account, "role") != "employee" { return json_err(403, json!("Kurucu hesabı devre dışı bırakılamaz.")); }
    let user = username_of(&account);
    let (cfg, acc) = (st.cfg.clone(), account.clone());
    let r = edit(&st, account, move |rec| {
        check_password(&cfg, &acc, rec, &pw)?;
        rec["disabled"] = json!(true);
        rec["sessions"] = json!([]);
        Ok(())
    }).await;
    match r { Ok(()) => signed_out(&st, &h, &user).await, Err(e) => auth_err(e) }
}

async fn delete_account(State(st): State<AppState>, req: Request) -> Response {
    let (h, _, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let (pw, confirm) = match danger_body(&b) { Ok(x) => x, Err(r) => return r };
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    if s(&account, "role") != "employee" { return json_err(403, json!("Kurucu hesabı silinemez.")); }
    if confirm.to_lowercase() != s(&account, "username").to_lowercase() { return json_err(422, json!("Onay için kullanıcı adınızı yazın.")); }
    let user = username_of(&account);
    let (cfg, acc) = (st.cfg.clone(), account.clone());
    let r = st.users.edit(move |store| {
        let wanted = s(&acc, "username").to_lowercase();
        let Some(i) = store["users"].as_array().and_then(|a| a.iter().position(|u| u.is_object() && s(u, "username").to_lowercase() == wanted)) else { return fail(404, "Hesap bulunamadı.") };
        check_password(&cfg, &acc, &store["users"][i], &pw)?;
        store["users"].as_array_mut().unwrap().remove(i);
        Ok(())
    }).await;
    match r { Ok(()) => signed_out(&st, &h, &user).await, Err(e) => auth_err(e) }
}

// ---- Kullanıcı adı ----

const USERNAME_COOLDOWN_DAYS: i64 = 30;

fn username_ok(u: &str) -> bool { (3..=32).contains(&u.chars().count()) && u.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) }

async fn change_username(State(st): State<AppState>, req: Request) -> Response {
    let (h, peer, b) = match read_body(req).await { Ok(x) => x, Err(r) => return r };
    let mut errs = vec![];
    let new_raw = field(&b, "username", 1, 32, None).map_err(|e| errs.push(e)).unwrap_or_default();
    let pw = field(&b, "password", 1, 128, None).map_err(|e| errs.push(e)).unwrap_or_default();
    if !errs.is_empty() { return json_err(422, Value::Array(errs)); }
    let account = match who(&st, &h).await { Ok(a) => a, Err(r) => return r };
    if s(&account, "role") != "employee" { return json_err(403, json!("Kurucu kullanıcı adı sunucu ortamındaki ADMIN_USERNAME ile yönetilir.")); }
    let new = new_raw.trim().to_string();
    let old = username_of(&account);
    if !username_ok(&new) { return json_err(422, json!("Kullanıcı adı 3-32 karakter olmalı; harf, rakam, nokta, alt çizgi veya tire içerebilir.")); }
    let lower = new.to_lowercase();
    if st.cfg.admin_credentials().map(|c| c.0.to_lowercase() == lower).unwrap_or(false) || lower == "yerel" { return json_err(409, json!("Bu kullanıcı adı alınmış.")); }
    if new == old { return json_err(422, json!("Yeni kullanıcı adı eskisiyle aynı.")); }
    let (cfg, acc, n2, o2) = (st.cfg.clone(), account.clone(), new.clone(), old.clone());
    let agent = h.get("user-agent").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let ip = h.get("x-forwarded-for").and_then(|v| v.to_str().ok()).and_then(|v| v.split(',').next()).map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).unwrap_or(peer);
    let role = s(&account, "role").to_string();
    let r = st.users.edit(move |store| {
        let wanted = o2.to_lowercase();
        let Some(i) = store["users"].as_array().and_then(|a| a.iter().position(|u| u.is_object() && s(u, "username").to_lowercase() == wanted)) else { return fail(404, "Hesap bulunamadı.") };
        check_password(&cfg, &acc, &store["users"][i], &pw)?;
        let changed = s(&store["users"][i], "username_changed_at").to_string();
        if !changed.is_empty() {
            if let Ok(t) = chrono::DateTime::parse_from_rfc3339(&changed) {
                if t.with_timezone(&chrono::Utc) + chrono::Duration::days(USERNAME_COOLDOWN_DAYS) > chrono::Utc::now() { return fail(429, "Kullanıcı adı 30 günde bir değiştirilebilir."); }
            }
        }
        let want_new = n2.to_lowercase();
        if store["users"].as_array().unwrap().iter().enumerate().any(|(j, u)| j != i && u.is_object() && s(u, "username").to_lowercase() == want_new) { return fail(409, "Bu kullanıcı adı alınmış."); }
        {
            let rec = &mut store["users"][i];
            rec["username"] = json!(n2);
            rec["username_changed_at"] = json!(crate::session::now_iso());
            rec["sessions"] = json!([]);
        }
        for u in store["users"].as_array_mut().unwrap().iter_mut().filter(|u| u.is_object()) {
            if s(u, "referred_by").to_lowercase() == wanted { u["referred_by"] = json!(n2); }
            if let Some(list) = u.get_mut("referrals").and_then(Value::as_array_mut) {
                for item in list.iter_mut().filter(|x| x.is_object()) { if s(item, "username").to_lowercase() == wanted { item["username"] = json!(n2); } }
            }
        }
        let renamed = json!({"username": n2, "role": role});
        Ok(crate::session::register_session(store, &renamed, &agent, &ip))
    }).await;
    let sid = match r { Ok(x) => x, Err(e) => return auth_err(e) };
    let db = st.db.as_deref();
    let _ = crate::communities::rename_member(&st.cfg, db, &old, &new).await;
    if let Some(db) = db { let _ = crate::social::rename_user(db, &old, &new).await; }
    crate::communities::rename_author(db, &old, &new).await;
    hub(&st).rename_user(&old, &new).await;
    let token = crate::session::sign(&st.cfg, &new, "employee", &sid);
    let mut resp = Json(json!({"username": new})).into_response();
    resp.headers_mut().append(axum::http::header::SET_COOKIE, crate::routes::auth::cookie(&token, crate::routes::auth::https(&h)));
    resp
}
