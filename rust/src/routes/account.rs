//! `api/account.py` okuma uçları: `GET /api/account`, `GET /api/account/prefs`.
//! Yazma uçları (PATCH/PUT/POST/DELETE) Python'da kalır; bkz. `proxy::forward`.
use crate::{auth, proxy, users::{fold, s}, AppState};
use axum::{extract::State, http::{HeaderMap, StatusCode}, routing::get, Json, Router};
use serde_json::{json, Map, Value};

const SLOTS: [&str; 3] = ["frame", "plate", "effect"];
pub const THEMES: [&str; 22] = [
    "koyu-gece", "saf-siyah", "siber-neon", "zumrut-arena", "kizil-kusatma", "terminal-matrix", "gece-ide",
    "lofi-studio", "synthwave-80", "odak-kutuphane", "doodle-espor", "doodle-arcade", "doodle-code", "doodle-pcb",
    "doodle-rhythm", "doodle-jazz", "doodle-library", "doodle-space", "doodle-coffee", "doodle-origami", "acik", "mor-lounge",
];
pub const MAX_CSS: usize = 20000;
const PROVIDERS: [(&str, &str, &str); 7] = [
    ("steam", "Steam", "https://steamcommunity.com/id/{}"),
    ("github", "GitHub", "https://github.com/{}"),
    ("epic", "Epic Games", "https://store.epicgames.com/u/{}"),
    ("riot", "Riot Games", "https://tracker.gg/valorant/profile/riot/{}"),
    ("twitch", "Twitch", "https://www.twitch.tv/{}"),
    ("kick", "Kick", "https://kick.com/{}"),
    ("spotify", "Spotify", "https://open.spotify.com/user/{}"),
];
pub const COLORS: [(&str, &str); 5] = [("face", "#f0c2a0"), ("hair", "#1f1610"), ("top", "#2563eb"), ("bottom", "#262a36"), ("shoes", "#17120e")];
pub const MODELS: [(&str, &[&str]); 8] = [
    ("hat", &["none", "cap", "beanie", "crown", "halo", "horns"]),
    ("glasses", &["none", "round", "shades", "visor"]),
    ("outfit", &["hoodie", "jacket", "tee", "suit", "vest"]),
    ("headphones", &["none", "on", "neon"]),
    ("hair_style", &["short", "long", "bun", "fade", "spikes"]),
    ("backpack", &["none", "pack", "sling"]),
    ("cape", &["none", "short", "long"]),
    ("face_mark", &["none", "blush", "freckles", "scar"]),
];
const MODEL_DEFAULTS: [(&str, &str); 8] = [
    ("hat", "none"), ("glasses", "none"), ("outfit", "hoodie"), ("headphones", "none"),
    ("hair_style", "short"), ("backpack", "none"), ("cape", "none"), ("face_mark", "none"),
];

/// `writable`: dosya arka ucu; false iken yazma yöntemleri Python'a gider.
pub fn router(writable: bool) -> Router<AppState> {
    use axum::routing::{delete, post};
    use crate::routes::account_write as w;
    let mut r = Router::new().route("/api/account", get(read_account).fallback(proxy::forward));
    if !writable {
        return r
            .route("/api/account/prefs", get(read_prefs).fallback(proxy::forward))
            .route("/api/account/email", get(w::reveal_email).fallback(proxy::forward));
    }
    r = r
        .route("/api/account/prefs", get(read_prefs).put(w::save_prefs).fallback(proxy::forward))
        .route("/api/account/email", get(w::reveal_email).put(w::update_email).fallback(proxy::forward))
        .route("/api/account/password", post(w::change_password).fallback(proxy::forward))
        .route("/api/account/2fa/setup", post(w::setup_totp).fallback(proxy::forward))
        .route("/api/account/2fa/enable", post(w::enable_totp).fallback(proxy::forward))
        .route("/api/account/2fa/disable", post(w::disable_totp).fallback(proxy::forward))
        .route("/api/account/sessions/revoke-others", post(w::revoke_others).fallback(proxy::forward))
        .route("/api/account/sessions/{id}", delete(w::revoke_session).fallback(proxy::forward));
    r
}

pub fn catalog() -> Value {
    let label = |slot: &str, id: &str| -> &'static str {
        match (slot, id) {
            ("effect", "gece-taci") => "Yıldız Tozu", ("effect", "sakura") => "Sakura Yaprakları",
            ("effect", "neon-altin") => "Neon Parıltı", ("effect", "aurora") => "Aurora Dalgası",
            ("effect", "obsidyen") => "Karanlık Kıvılcım", ("effect", "ember") => "Köz Yağmuru",
            (_, "gece-taci") => "Gece Tacı", (_, "sakura") => "Sakura", (_, "neon-altin") => "Neon Altın",
            (_, "aurora") => "Kuzey Işıkları", (_, "obsidyen") => "Obsidyen", (_, "ember") => "Köz Alevi",
            _ => "",
        }
    };
    let mut out = Map::new();
    for (slot, elci, n) in [("frame", "Elçi Çerçevesi", 1), ("plate", "Elçi Plakası", 5), ("effect", "Elçi Aurası", 10)] {
        let mut items = vec![json!({"id": "none", "name": "Yok"})];
        for id in ["gece-taci", "sakura", "neon-altin", "aurora", "obsidyen", "ember"] {
            items.push(json!({"id": id, "name": label(slot, id)}));
        }
        items.push(json!({"id": "elci", "name": elci, "referrals": n}));
        out.insert(slot.into(), Value::Array(items));
    }
    Value::Object(out)
}

fn status_of(user: Option<&Value>) -> &'static str {
    match user {
        None => "rejected",
        Some(u) if u.get("disabled").and_then(Value::as_bool).unwrap_or(false) => "rejected",
        Some(u) if !s(u, "last_login").is_empty() => "valid",
        Some(_) => "pending",
    }
}

pub fn referral_rows(store: &Value, record: &Value) -> Vec<Value> {
    let users: Vec<&Value> = store["users"].as_array().map(|a| a.iter().filter(|u| u.is_object()).collect()).unwrap_or_default();
    record.get("referrals").and_then(Value::as_array).into_iter().flatten()
        .filter(|i| i.is_object() && !s(i, "username").is_empty())
        .map(|i| {
            let user = users.iter().find(|u| fold(s(u, "username")) == fold(s(i, "username"))).copied();
            let name = user.map(|u| s(u, "name")).filter(|n| !n.is_empty()).unwrap_or(s(i, "username"));
            json!({"username": s(i, "username"), "name": name, "at": s(i, "at"), "status": status_of(user)})
        })
        .collect()
}

pub fn equipped(record: &Value, cat: &Value) -> Value {
    let raw = record.get("cosmetics").filter(|c| c.is_object());
    let mut out = Map::new();
    for slot in SLOTS {
        let pick = raw.map(|r| s(r, slot)).unwrap_or("");
        let ok = cat[slot].as_array().unwrap().iter().any(|i| s(i, "id") == pick);
        out.insert(slot.into(), json!(if ok { pick } else { "none" }));
    }
    Value::Object(out)
}

pub fn appearance(record: &Value) -> Value {
    let raw = record.get("appearance").filter(|a| a.is_object()).cloned().unwrap_or(Value::Null);
    let is_hex = |t: &str| t.len() == 7 && t.starts_with('#') && t[1..].chars().all(|c| c.is_ascii_hexdigit());
    let mut out = Map::new();
    for (k, d) in COLORS {
        let v = s(&raw, k);
        out.insert(k.into(), json!(if is_hex(v) { v.to_lowercase() } else { d.to_string() }));
    }
    for (k, d) in MODEL_DEFAULTS {
        let v = s(&raw, k);
        let ok = MODELS.iter().find(|(m, _)| *m == k).map(|(_, o)| o.contains(&v)).unwrap_or(false);
        out.insert(k.into(), json!(if ok { v } else { d }));
    }
    // Python sırası: face, hair, top, bottom, shoes, hat, glasses, outfit, headphones, hair_style, backpack, cape, face_mark
    Value::Object(out)
}

pub fn privacy(record: &Value) -> Value {
    let raw = record.get("privacy").filter(|p| p.is_object()).cloned().unwrap_or(Value::Null);
    let vis = s(&raw, "visibility");
    let calls = s(&raw, "calls");
    let flag = |k: &str| raw.get(k).and_then(Value::as_bool).unwrap_or(true);
    json!({
        "visibility": if ["public", "communities", "friends", "private"].contains(&vis) { vis } else { "communities" },
        "friend_requests": flag("friend_requests"),
        "direct_messages": flag("direct_messages"),
        "calls": if ["everyone", "friends", "nobody"].contains(&calls) { calls } else { "friends" },
        "show_activity": flag("show_activity"),
    })
}

pub fn connections(record: &Value) -> Vec<Value> {
    record.get("connections").and_then(Value::as_array).into_iter().flatten().filter_map(|i| {
        let (_, name, url) = PROVIDERS.iter().find(|(id, _, _)| *id == s(i, "provider"))?;
        Some(json!({
            "provider": s(i, "provider"), "name": name, "handle": s(i, "handle"),
            "url": url.replace("{}", s(i, "handle")),
            "verified": i.get("verified").and_then(Value::as_bool).unwrap_or(false), "at": s(i, "at"),
        }))
    }).collect()
}

fn mask(email: &str) -> String {
    if email.is_empty() { return String::new(); }
    let (local, domain) = email.split_once('@').unwrap_or((email, ""));
    let (host, tld) = domain.rsplit_once('.').unwrap_or(("", domain));
    let dots = |t: &str| format!("{}{}", t.chars().take(1).collect::<String>(), "•".repeat(2.max(t.chars().count().saturating_sub(1))));
    format!("{}@{}.{}", dots(local), dots(host), tld)
}

fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S+00:00").to_string()
}

fn next_change(changed: &str) -> String {
    chrono::DateTime::parse_from_rfc3339(changed)
        .map(|d| (d.with_timezone(&chrono::Utc) + chrono::Duration::days(30)).format("%Y-%m-%dT%H:%M:%S+00:00").to_string())
        .unwrap_or_default()
}

fn view(store: &Value, account: &Value) -> Value {
    let empty = json!({});
    let record = auth::record(store, account).unwrap_or(&empty);
    let cat = catalog();
    let referrals = referral_rows(store, record);
    let valid = referrals.iter().filter(|r| s(r, "status") == "valid").count() as i64;
    let count = |st: &str| referrals.iter().filter(|r| s(r, "status") == st).count();
    let unlocked = |item: &Value| valid >= item.get("referrals").and_then(Value::as_i64).unwrap_or(0);
    let mut catalog_out = Map::new();
    for slot in SLOTS {
        let items: Vec<Value> = cat[slot].as_array().unwrap().iter().map(|i| {
            let mut m = i.as_object().unwrap().clone();
            m.insert("unlocked".into(), json!(unlocked(i)));
            Value::Object(m)
        }).collect();
        catalog_out.insert(slot.into(), Value::Array(items));
    }
    let tiers: Vec<Value> = [(1, "frame", "Elçi Çerçevesi"), (5, "plate", "Elçi Plakası"), (10, "effect", "Elçi Aurası")]
        .iter().map(|(goal, slot, reward)| json!({"goal": goal, "slot": slot, "reward": reward, "progress": valid.min(*goal), "done": valid >= *goal})).collect();
    let totp = record.get("totp").cloned().unwrap_or(json!({}));
    let sid = s(account, "sid");
    let email = s(record, "email");
    let nc = next_change(s(record, "username_changed_at"));
    let people: Vec<&Value> = referrals.iter().skip(referrals.len().saturating_sub(20)).collect();
    let sessions: Vec<Value> = record.get("sessions").and_then(Value::as_array).into_iter().flatten().rev()
        .filter(|i| i.is_object()).map(|i| {
            let mut m = i.as_object().unwrap().clone();
            m.insert("current".into(), json!(s(i, "id") == sid));
            Value::Object(m)
        }).collect();
    let mut models = Map::new();
    for (k, o) in MODELS { models.insert(k.into(), json!(o)); }
    let is_emp = s(account, "role") == "employee";
    json!({
        "username": s(account, "username"),
        "role": s(account, "role"),
        "managed_by_env": !is_emp,
        "cosmetics": {"equipped": equipped(record, &cat), "catalog": catalog_out},
        "appearance": appearance(record),
        "appearance_options": {"models": models},
        "referral": {
            "code": s(account, "username"),
            "counts": {"pending": count("pending"), "valid": count("valid"), "rejected": count("rejected")},
            "tiers": tiers,
            "people": people,
        },
        "email": {"masked": mask(email), "set": !email.is_empty(), "verified": record.get("email_verified").map(auth::truthy).unwrap_or(false)},
        "security": {
            "totp_enabled": totp.get("enabled").and_then(Value::as_bool).unwrap_or(false),
            "sessions": sessions,
            "username_next_change": if nc > now_iso() { nc } else { String::new() },
        },
        "privacy": privacy(record),
        "connections": connections(record),
        "show_connections": record.get("show_connections").and_then(Value::as_bool) != Some(false),
        "providers": PROVIDERS.iter().map(|(id, name, _)| json!({"id": id, "name": name})).collect::<Vec<_>>(),
    })
}

type Resp = Result<Json<Value>, (StatusCode, Json<Value>)>;

pub async fn require(st: &AppState, h: &HeaderMap) -> Result<(Value, Value), (StatusCode, Json<Value>)> {
    let store = st.users.load().await.map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({"detail": e}))))?;
    match auth::effective_account(&st.cfg, &store, h) {
        Some(a) => Ok((store, a)),
        None => Err((StatusCode::UNAUTHORIZED, Json(json!({"detail": "Oturum yok."})))),
    }
}

async fn read_account(State(st): State<AppState>, h: HeaderMap) -> Resp {
    let (store, account) = require(&st, &h).await?;
    Ok(Json(view(&store, &account)))
}

pub fn clean_app_prefs(raw: &Value) -> Value {
    let mut out = Map::new();
    let Some(o) = raw.as_object() else { return Value::Object(out) };
    for (k, lo, hi) in [("zoom", 50i64, 200i64), ("chatFont", 0, 24)] {
        if let Some(n) = o.get(k).and_then(Value::as_f64) {
            out.insert(k.into(), json!((n.trunc() as i64).clamp(lo, hi)));
        }
    }
    for k in ["wallpaper", "unreadBadges", "linkPreviews", "reactions", "emoticons"] {
        if let Some(b) = o.get(k).and_then(Value::as_bool) { out.insert(k.into(), json!(b)); }
    }
    if let Some(v) = o.get("spoilers").and_then(Value::as_str).filter(|v| ["click", "always"].contains(v)) {
        out.insert("spoilers".into(), json!(v));
    }
    Value::Object(out)
}

pub fn prefs_of(record: &Value) -> Value {
    let raw = record.get("app_prefs").filter(|p| p.is_object()).cloned().unwrap_or(Value::Null);
    let theme = s(&raw, "theme");
    json!({
        "theme": if THEMES.contains(&theme) { theme } else { "koyu-gece" },
        "custom_css": s(&raw, "custom_css").chars().take(MAX_CSS).collect::<String>(),
        "app": clean_app_prefs(raw.get("app").unwrap_or(&Value::Null)),
    })
}

async fn read_prefs(State(st): State<AppState>, h: HeaderMap) -> Resp {
    let (store, account) = require(&st, &h).await?;
    let empty = json!({});
    let record = auth::record(&store, &account).unwrap_or(&empty);
    Ok(Json(prefs_of(record)))
}

/// `/api/auth/me` için süsler, karakter ve (izin verilmişse) bağlantılar (`public_extras`).
pub fn public_extras(store: &Value, account: &Value) -> Value {
    let empty = json!({});
    let record = auth::record(store, account).unwrap_or(&empty);
    let show = record.get("show_connections").and_then(Value::as_bool) != Some(false);
    json!({
        "cosmetics": equipped(record, &catalog()),
        "appearance": appearance(record),
        "connections": if show { connections(record) } else { vec![] },
    })
}
