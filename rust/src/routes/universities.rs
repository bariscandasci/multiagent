//! `/api/universities*`, `/api/professors/{id}/materials` (GET), `/api/materials/{id}/upvote|download` (Python `api/universities.py`).
//! Yükleme (multipart POST) ve senkronizasyon uçları Python'da kalır.
use crate::{auth, routes::auth::{auth_err, json_err}, universities as ux, AppState};
use axum::{extract::{Path, Query, Request, State}, response::Response, routing::{get, post}, Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;

type Res = Result<Json<Value>, Response>;

pub fn router() -> Router<AppState> {
    use crate::proxy::forward as fb;
    Router::new()
        .route("/api/universities", get(list).fallback(fb))
        .route("/api/universities/{slug}", get(one).fallback(fb))
        .route("/api/universities/{slug}/professors", get(professors).fallback(fb))
        .route("/api/professors/{id}/materials", get(materials).fallback(fb))
        .route("/api/materials/{id}/upvote", post(upvote).fallback(fb))
        .route("/api/materials/{id}/download", post(download).fallback(fb))
}

fn db(st: &AppState) -> &crate::db::Db { st.db.as_ref().expect("db") }
fn done(r: Result<Value, crate::users::AuthError>) -> Res { r.map(Json).map_err(auth_err) }
async fn up(st: AppState, req: Request) -> Response { crate::proxy::forward(State(st), req).await }

async fn list(State(st): State<AppState>, req: Request) -> Res {
    if !ux::catalog_ready(db(&st)).await.map_err(auth_err)? { return Err(up(st, req).await); }
    done(ux::list(db(&st)).await)
}

async fn one(State(st): State<AppState>, Path(slug): Path<String>, req: Request) -> Res {
    let seeded = ux::kbu_id(db(&st)).await.map_err(auth_err)?.is_some();
    if !seeded || (ux::is_kbu_alias(slug.trim()) && !ux::catalog_ready(db(&st)).await.map_err(auth_err)?) { return Err(up(st, req).await); }
    done(ux::get(db(&st), &slug).await)
}

/// FastAPI `int` sorgu alanı: geçerli tamsayı değilse 422 biçimini Python üretir.
fn int(q: &HashMap<String, String>, k: &str, d: i64) -> Option<i64> {
    match q.get(k) { None => Some(d), Some(v) => v.parse::<i64>().ok() }
}

async fn professors(State(st): State<AppState>, Path(slug): Path<String>, Query(q): Query<HashMap<String, String>>, req: Request) -> Res {
    let (Some(limit), Some(offset)) = (int(&q, "limit", 60), int(&q, "offset", 0)) else { return Err(up(st, req).await) };
    if ux::kbu_id(db(&st)).await.map_err(auth_err)?.is_none() { return Err(up(st, req).await); }
    let g = |k: &str| q.get(k).cloned().unwrap_or_default();
    done(ux::professors(db(&st), &slug, &g("department_id"), &g("q"), limit, offset).await)
}

async fn materials(State(st): State<AppState>, Path(id): Path<String>, Query(q): Query<HashMap<String, String>>) -> Res {
    done(ux::materials(db(&st), &id, q.get("type").map(String::as_str).unwrap_or("")).await)
}

async fn upvote(State(st): State<AppState>, Path(id): Path<String>, h: axum::http::HeaderMap) -> Res {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    let name = auth::effective_account(&st.cfg, &store, &h).and_then(|a| a["username"].as_str().map(str::to_string)).unwrap_or_default();
    if name.is_empty() || name == auth::LOCAL_USERNAME { return Err(json_err(401, json!("Giriş gerekli."))); }
    done(ux::upvote(db(&st), &id, &name).await)
}

async fn download(State(st): State<AppState>, Path(id): Path<String>) -> Res { done(ux::download(db(&st), &id).await) }
