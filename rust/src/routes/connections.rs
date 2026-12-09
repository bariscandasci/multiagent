//! `/api/connections/{status,games,activity,user/*}` ve `/api/user/connections` (Python `api/connections.py`).
//! OAuth/Steam akışları (login, callback, confirm, manual) ve `detected-game` (yerel süreç taraması) Python'da kalır.
use crate::{
    auth,
    routes::{account::connections as base_rows, auth::{json_err, read_body}, communities::opt_bool},
    users::{fold, s},
    AppState,
};
use axum::{extract::{Path, Request, State}, http::HeaderMap, response::Response, routing::{get, patch}, Json, Router};
use serde_json::{json, Map, Value};

type Res = Result<Json<Value>, Response>;

const GUIDE: &str = "Hesaplarını resmi giriş ekranları üzerinden güvenle bağla ve profilinde göster.";
const OAUTH: [(&str, &str, &str); 6] = [
    ("github", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"), ("epic", "EPIC_CLIENT_ID", "EPIC_CLIENT_SECRET"), ("riot", "RIOT_CLIENT_ID", "RIOT_CLIENT_SECRET"),
    ("twitch", "TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET"), ("kick", "KICK_CLIENT_ID", "KICK_CLIENT_SECRET"), ("spotify", "SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"),
];

pub fn read_router() -> Router<AppState> {
    use crate::proxy::forward as fb;
    Router::new()
        .route("/api/connections/status", get(status).fallback(fb))
        .route("/api/connections/games", get(games).fallback(fb))
        .route("/api/connections/user/{username}", get(user_connections).fallback(fb))
        .route("/api/user/connections", get(own).fallback(fb))
}

/// Yalnız dosya arka ucunda (kullanıcı kaydına Rust yazabiliyorsa).
pub fn write_router() -> Router<AppState> {
    use crate::proxy::forward as fb;
    Router::new().route("/api/connections/activity", patch(update_activity).fallback(fb))
}

fn env_set(k: &str) -> bool { std::env::var(k).map(|v| !v.is_empty()).unwrap_or(false) }

/// Python `_require`: oturum yoksa 401 "Oturum yok.".
async fn account(st: &AppState, h: &HeaderMap) -> Result<(Value, Value), Response> {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    auth::effective_account(&st.cfg, &store, h).map(|a| (store, a)).ok_or_else(|| json_err(401, json!("Oturum yok.")))
}

fn empty() -> Value { json!({}) }

fn valid_exe(exe: &str) -> bool {
    let low = exe.to_lowercase();
    let Some(stem) = low.strip_suffix(".exe") else { return false };
    let n = stem.chars().count();
    (2..=80).contains(&n) && stem.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ' '))
}

fn py_str(v: Option<&Value>) -> String {
    match v { None | Some(Value::Null) => String::new(), Some(Value::String(t)) => t.clone(), Some(Value::Bool(false)) => String::new(), Some(o) => o.to_string() }
}

fn clean_games(list: &[Value]) -> Vec<Value> {
    let mut out = vec![];
    for item in list {
        if !item.is_object() { continue; }
        let exe = py_str(item.get("exe")).trim().to_string();
        let name = py_str(item.get("name")).trim().to_string();
        if valid_exe(&exe) && name.chars().count() >= 2 {
            let icon = { let i = py_str(item.get("icon")); if i.is_empty() { "🎮".to_string() } else { i } };
            out.push(json!({"exe": exe, "name": name.chars().take(64).collect::<String>(), "icon": icon.chars().take(8).collect::<String>()}));
        }
    }
    out
}

/// Python `activity_prefs`.
fn prefs(record: &Value) -> Value {
    let show = record.get("privacy").and_then(|p| p.get("show_activity")).and_then(Value::as_bool).unwrap_or(true);
    let games = record.get("custom_games").and_then(Value::as_array).cloned().unwrap_or_default();
    json!({"show_activity": show, "custom_games": clean_games(&games)})
}

/// Python `_connection_rows`: temel satırlar + zengin alanlar.
fn rows(record: &Value) -> Vec<Value> {
    let mut raw: std::collections::HashMap<String, &Value> = Default::default();
    for it in record.get("connections").and_then(Value::as_array).into_iter().flatten().filter(|i| i.is_object()) { raw.insert(s(it, "provider").to_string(), it); }
    base_rows(record).into_iter().map(|mut row| {
        let Some(extra) = raw.get(s(&row, "provider")).copied() else { return row };
        let o = row.as_object_mut().unwrap();
        let truthy = |k: &str| extra.get(k).map(|v| crate::auth::truthy(v)).unwrap_or(false);
        if truthy("avatar") { o.insert("avatar".into(), json!(py_str(extra.get("avatar")))); }
        if truthy("profile_url") { o.insert("url".into(), json!(py_str(extra.get("profile_url")))); }
        if truthy("display_name") { o.insert("display_name".into(), json!(py_str(extra.get("display_name")))); }
        if truthy("recent_games") { o.insert("recent_games".into(), Value::Array(extra["recent_games"].as_array().cloned().unwrap_or_default().into_iter().take(5).collect())); }
        if truthy("steam_id") { o.insert("steam_id".into(), json!(py_str(extra.get("steam_id")))); }
        if truthy("synced") { o.insert("synced".into(), json!(true)); }
        row
    }).collect()
}

fn record_of(store: &Value, account: &Value) -> Value {
    auth::record(store, account).filter(|r| r.is_object()).cloned().unwrap_or_else(empty)
}

async fn status(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, a) = account(&st, &h).await?;
    let rec = &record_of(&store, &a);
    let mut oauth = Map::new();
    let mut connectable = Map::new();
    connectable.insert("steam".into(), json!(true));
    for (id, cid, sec) in OAUTH { oauth.insert(id.into(), json!(env_set(cid) && env_set(sec))); connectable.insert(id.into(), json!(true)); }
    Ok(Json(json!({"steam_api": !std::env::var("STEAM_API_KEY").unwrap_or_default().trim().is_empty(), "oauth": oauth, "connectable": connectable,
        "connections": rows(rec), "activity": prefs(rec), "guide": {"security": GUIDE, "steam": GUIDE, "oauth": GUIDE}})))
}

async fn games(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, a) = account(&st, &h).await?;
    let p = prefs(&record_of(&store, &a));
    let catalog = st.store.game_catalog().await.map_err(|e| json_err(500, json!(e)))?;
    let list: Vec<Value> = catalog["games"].as_array().into_iter().flatten().filter(|g| g.is_object() && !g.get("ignore").map(crate::auth::truthy).unwrap_or(false)).cloned().collect();
    Ok(Json(json!({"games": list, "custom_games": p["custom_games"], "show_activity": p["show_activity"]})))
}

async fn user_connections(State(st): State<AppState>, Path(username): Path<String>, h: HeaderMap) -> Res {
    let (store, _) = account(&st, &h).await?;
    let wanted = fold(&username);
    let rec: Option<&Value> = match st.cfg.admin_credentials() {
        Some((name, _)) if fold(name) == wanted => Some(&store["founder"]).filter(|f| f.is_object()).or(Some(&Value::Null)),
        _ => store["users"].as_array().into_iter().flatten().find(|u| u.is_object() && fold(s(u, "username")) == wanted),
    };
    let list = match rec {
        None => vec![],
        Some(r) if r.get("show_connections").and_then(Value::as_bool) == Some(false) => vec![],
        Some(r) => rows(if r.is_object() { r } else { &Value::Null }),
    };
    Ok(Json(json!({"username": username, "connections": list})))
}

async fn own(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, a) = account(&st, &h).await?;
    let rec = &record_of(&store, &a);
    Ok(Json(json!({"username": a["username"], "connections": rows(rec), "show_connections": rec.get("show_connections").and_then(Value::as_bool) != Some(false)})))
}

async fn update_activity(State(st): State<AppState>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let show = opt_bool(&b, "show_activity", &mut errs);
    let mut custom: Option<Vec<Value>> = None;
    match b.get("custom_games") {
        None | Some(Value::Null) => {}
        Some(Value::Array(list)) => {
            for (i, it) in list.iter().enumerate() { if !it.is_object() { errs.push(json!({"type": "dict_type", "loc": ["body", "custom_games", i], "msg": "Input should be a valid dictionary", "input": it})); } }
            custom = Some(list.iter().take(40).cloned().collect());
        }
        Some(v) => errs.push(json!({"type": "list_type", "loc": ["body", "custom_games"], "msg": "Input should be a valid list", "input": v})),
    }
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let (_, a) = account(&st, &h).await?;
    let out = st.users.edit(move |store| {
        let Some(rec) = auth_record_mut(store, &a) else { return Err(crate::users::AuthError(404, "Hesap bulunamadı.".into())) };
        if let Some(v) = show {
            let mut privacy = rec.get("privacy").filter(|p| p.is_object()).cloned().unwrap_or(json!({}));
            privacy["show_activity"] = json!(v);
            rec["privacy"] = privacy;
        }
        if let Some(list) = &custom { rec["custom_games"] = Value::Array(clean_games(list)); }
        Ok(prefs(rec))
    }).await.map_err(crate::routes::auth::auth_err)?;
    Ok(Json(json!({"activity": out})))
}

fn auth_record_mut<'a>(store: &'a mut Value, account: &Value) -> Option<&'a mut Value> { crate::session::record_mut(store, account) }
