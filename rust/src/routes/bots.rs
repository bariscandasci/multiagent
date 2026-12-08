//! `/api/bots/*` okuma uçları (api/bot_system.py). Kurma/özel bot yazma ve komut motoru Python'da.
use crate::{auth, bots as bx, communities as cx, routes::auth::json_err, AppState};
use axum::{extract::{Path, Query, State}, http::HeaderMap, response::Response, routing::get, Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn router() -> Router<AppState> {
    use crate::proxy::forward as fb;
    Router::new()
        .route("/api/bots/catalog", get(catalog).fallback(fb))
        .route("/api/bots/manageable", get(manageable).fallback(fb))
        .route("/api/bots/installed/{cid}", get(installed).fallback(fb))
        .route("/api/bots/commands", get(commands).fallback(fb))
        .route("/api/bots/custom/mine", get(mine).fallback(fb))
        .route("/api/bots/{bot_id}", get(detail).fallback(fb))
}

type Res = Result<Json<Value>, Response>;
fn e500(e: String) -> Response { json_err(500, json!(e)) }

/// Oturum ara katmanı (Python: kimlik doğrulama açıkken oturumsuz 401) + hesap.
async fn who(st: &AppState, h: &HeaderMap) -> Result<(Value, Value), Response> {
    let store = st.users.load().await.map_err(e500)?;
    let a = auth::effective_account(&st.cfg, &store, h).ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    Ok((store, a))
}

async fn catalog(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>, h: HeaderMap) -> Res {
    who(&st, &h).await?;
    let g = |k: &str| q.get(k).cloned().unwrap_or_default();
    bx::catalog(&st.store, &g("q"), &g("category")).await.map(Json).map_err(e500)
}

async fn manageable(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, a) = who(&st, &h).await?;
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(e500)?;
    Ok(Json(json!({"communities": bx::manageable(&cx::list_for(&st.cfg, &store, &docs, Some(&a)))})))
}

async fn installed(State(st): State<AppState>, Path(cid): Path<String>, h: HeaderMap) -> Res {
    let (_, a) = who(&st, &h).await?;
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(e500)?;
    let doc = docs.iter().find(|d| d["id"].as_str() == Some(&cid)).ok_or_else(|| json_err(404, json!("Topluluk bulunamadı.")))?;
    if cid != cx::DEFAULT_ID && cx::member_role(doc, Some(&a)).is_none() {
        return Err(json_err(403, json!("Bu topluluğun üyesi değilsiniz.")));
    }
    Ok(Json(json!({"bots": bx::installed_view(&st.store, doc).await.map_err(e500)?})))
}

async fn commands(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>, h: HeaderMap) -> Res {
    who(&st, &h).await?;
    let cid = match (q.get("community_id").filter(|v| !v.is_empty()), q.get("channel").filter(|v| !v.is_empty())) {
        (Some(c), _) => c.clone(),
        (None, Some(ch)) => cx::split_channel_key(ch).0,
        _ => cx::DEFAULT_ID.to_string(),
    };
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(e500)?;
    let rows = match docs.iter().find(|d| d["id"].as_str() == Some(&cid)) {
        Some(doc) => bx::commands_for(&st.store, doc).await.map_err(e500)?,
        None => vec![],
    };
    Ok(Json(json!({"commands": rows})))
}

async fn mine(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (_, a) = who(&st, &h).await?;
    let name = a["username"].as_str().unwrap_or("");
    if name.is_empty() { return Err(json_err(401, json!("Topluluklar için giriş yapın."))); }
    Ok(Json(json!({"bots": bx::my_custom(&st.store, name).await.map_err(e500)?})))
}

async fn detail(State(st): State<AppState>, Path(id): Path<String>, h: HeaderMap) -> Res {
    who(&st, &h).await?;
    let bot = bx::get_bot(&st.store, &id).await.map_err(e500)?.ok_or_else(|| json_err(404, json!("Bot bulunamadı.")))?;
    Ok(Json(bx::detail(&bot, bx::similar(&bot, 3))))
}
