//! `/api/communities` (liste) ve `/api/communities/discover`. Diğer uçlar Python'a gider.
use crate::{auth, communities as cx, proxy::forward as fb, routes::auth::json_err, AppState};
use axum::{extract::State, http::HeaderMap, response::Response, routing::get, Json, Router};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/communities", get(list).fallback(fb))
        .route("/api/communities/discover", get(discover).fallback(fb))
}

type Res = Result<Json<Value>, Response>;

async fn ctx(st: &AppState, h: &HeaderMap) -> Result<(Value, Option<Value>, Vec<Value>), Response> {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    // Kimlik doğrulama açıkken oturumsuz istek (Python'da ara katman 401 verir).
    let account = auth::effective_account(&st.cfg, &store, h)
        .ok_or_else(|| json_err(401, json!("Oturum yok.")))?;
    let account = Some(account);
    let docs = cx::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    Ok((store, account, docs))
}

async fn list(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, account, docs) = ctx(&st, &h).await?;
    Ok(Json(json!({"communities": cx::list_for(&st.cfg, &store, &docs, account.as_ref())})))
}

async fn discover(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (store, account, docs) = ctx(&st, &h).await?;
    let online = st.hub.as_ref().expect("hub").presence().await.online;
    Ok(Json(cx::discover(&st.cfg, &store, &docs, account.as_ref(), &online)))
}
