//! `GET /api/account/card/{username}`: başka kullanıcının profil kartı (Python `api/account.py`).
use crate::{
    auth, communities as cx, social as sx,
    routes::account::{self, catalog, connections, equipped, privacy},
    routes::auth::json_err,
    users::{fold, s},
    AppState,
};
use axum::{extract::{Path, State}, http::HeaderMap, response::Response, routing::get, Json, Router};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/account/card/{username}", get(card).fallback(crate::proxy::forward))
        .route("/api/account/export", get(export).fallback(crate::proxy::forward))
}

/// `_target`: (hesap, kayıt); kapatılmış hesaplar bulunmaz.
fn target(st: &AppState, store: &Value, username: &str) -> Option<(Value, Value)> {
    let wanted = fold(username.trim());
    let founder_name = st.cfg.admin_credentials().map(|c| c.0.to_string()).unwrap_or_else(|| auth::LOCAL_USERNAME.to_string());
    if !wanted.is_empty() && wanted == fold(&founder_name) {
        let p = auth::founder_profile(store);
        let record = if store["founder"].is_object() { store["founder"].clone() } else { json!({}) };
        return Some((json!({"username": founder_name, "role": "founder", "name": p["name"], "title": p["title"], "avatar": p["avatar"], "style": p["style"]}), record));
    }
    let user = store["users"].as_array()?.iter().find(|u| u.is_object() && fold(s(u, "username")) == wanted && !u.get("disabled").map(auth::truthy).unwrap_or(false))?;
    let name = if s(user, "name").is_empty() { s(user, "username") } else { s(user, "name") };
    Some((json!({"username": s(user, "username"), "role": "employee", "name": name, "title": s(user, "title"),
        "avatar": auth::clean_avatar(s(user, "avatar")), "style": auth::clean_style(user.get("style").unwrap_or(&Value::Null))}), user.clone()))
}

async fn card(State(st): State<AppState>, Path(username): Path<String>, h: HeaderMap) -> Result<Json<Value>, Response> {
    let (store, viewer) = account::require(&st, &h).await.map_err(|e| axum::response::IntoResponse::into_response(e))?;
    let Some((tgt, record)) = target(&st, &store, &username) else { return Err(json_err(404, json!("Kullanıcı bulunamadı."))) };
    let db = st.db.as_deref().expect("db");
    let me = fold(s(&viewer, "username")) == fold(s(&tgt, "username"));
    let link = if me { "self".to_string() } else { sx::relation(db, s(&viewer, "username"), s(&tgt, "username")).await.map_err(crate::routes::auth::auth_err)? };
    let mut mutual = vec![];
    if !me {
        for doc in cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))? {
            if cx::member_role(&doc, Some(&viewer)).is_some() && cx::member_role(&doc, Some(&tgt)).is_some() {
                let name = if s(&doc, "name").is_empty() { s(&doc, "id") } else { s(&doc, "name") };
                mutual.push(json!({"id": s(&doc, "id"), "name": name, "icon": s(&doc, "icon")}));
            }
        }
    }
    let priv_ = privacy(&record);
    let visibility = s(&priv_, "visibility").to_string();
    let friend = link == "friend";
    let allowed = me || visibility == "public" || (visibility == "communities" && (!mutual.is_empty() || friend)) || (visibility == "friends" && friend);
    let (status, activity) = st.hub.as_ref().expect("hub").card_live(s(&tgt, "username")).await;
    let mut out = json!({"username": tgt["username"], "name": tgt["name"], "avatar": tgt["avatar"], "status": status, "relation": link, "limited": !allowed});
    if !allowed {
        out["visibility"] = json!(visibility);
        return Ok(Json(out));
    }
    let show = record.get("show_connections").and_then(Value::as_bool) != Some(false);
    let o = out.as_object_mut().unwrap();
    o.insert("title".into(), tgt["title"].clone());
    o.insert("role".into(), tgt["role"].clone());
    o.insert("style".into(), tgt["style"].clone());
    o.insert("cosmetics".into(), equipped(&record, &catalog()));
    o.insert("connections".into(), Value::Array(if show { connections(&record) } else { vec![] }));
    o.insert("mutual_communities".into(), Value::Array(mutual));
    o.insert("created_at".into(), json!(s(&record, "created_at")));
    o.insert("activity".into(), if priv_.get("show_activity").and_then(Value::as_bool).unwrap_or(true) { activity } else { Value::Null });
    Ok(Json(out))
}

/// `GET /api/account/export`: hesap verisi (parola özeti, 2FA gizli anahtarı ve oturumlar hariç) indirilebilir JSON.
async fn export(State(st): State<AppState>, h: HeaderMap) -> Result<Response, Response> {
    let (store, account) = account::require(&st, &h).await.map_err(|e| axum::response::IntoResponse::into_response(e))?;
    let record = crate::auth::record(&store, &account).cloned().unwrap_or(json!({}));
    let mut acc = serde_json::Map::new();
    for (k, v) in record.as_object().into_iter().flatten() {
        if !["password_hash", "totp", "sessions"].contains(&k.as_str()) { acc.insert(k.clone(), v.clone()); }
    }
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    let communities: Vec<Value> = cx::list_for(&st.cfg, &store, &docs, Some(&account)).as_array().into_iter().flatten()
        .map(|c| json!({"id": c["id"], "name": c["name"], "role": c["role"].get("name").cloned().unwrap_or(Value::Null)})).collect();
    let db = st.db.as_deref().expect("db");
    let friends = sx::overview(db, &st.cfg, &store, s(&account, "username"), &Default::default()).await.map_err(crate::routes::auth::auth_err)?;
    let sessions = record.get("sessions").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
    let totp = record.get("totp").and_then(|t| t.get("enabled")).map(auth::truthy).unwrap_or(false);
    let payload = json!({
        "exported_at": cx::now_iso(), "account": acc, "username": account["username"], "role": account["role"],
        "security": {"totp_enabled": totp, "sessions": sessions}, "communities": communities, "friends": friends,
    });
    let body = serde_json::to_string_pretty(&payload).unwrap_or_default();
    let name = format!("bcd-veri-{}.json", s(&account, "username"));
    Ok(axum::response::Response::builder()
        .header("content-type", "application/json")
        .header("content-disposition", format!("attachment; filename=\"{name}\""))
        .body(axum::body::Body::from(body)).unwrap())
}
