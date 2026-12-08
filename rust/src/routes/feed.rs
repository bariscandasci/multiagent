//! `/api/feed/*` (Python `api/feed.py`).
use crate::{
    auth, feed as fx,
    routes::auth::{auth_err, field, json_err, read_body},
    AppState,
};
use axum::{extract::{Path, Query, Request, State}, http::HeaderMap, response::Response, routing::{get, post}, Json, Router};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

type Res = Result<Json<Value>, Response>;

pub fn router() -> Router<AppState> {
    use crate::proxy::forward as fb;
    Router::new()
        .route("/api/feed", get(list).post(create).fallback(fb))
        .route("/api/feed/meta/suggestions", get(suggestions).fallback(fb))
        .route("/api/feed/meta/notes", get(read_notes).put(write_notes).fallback(fb))
        .route("/api/feed/follow/{username}", post(follow).delete(unfollow).fallback(fb))
        .route("/api/feed/{post_id}/like", post(like).fallback(fb))
        .route("/api/feed/{post_id}/comments", get(comments).post(comment).fallback(fb))
        .route("/api/feed/{post_id}/view", post(view).fallback(fb))
}

fn db(st: &AppState) -> &crate::db::Db { st.db.as_ref().expect("db") }

/// `_user`: (kullanıcı adı, depo). Zorunluysa oturum yok / yerel hesap → 401.
async fn user(st: &AppState, h: &HeaderMap, required: bool) -> Result<(String, Value), Response> {
    let store = st.users.load().await.map_err(|e| json_err(500, json!(e)))?;
    let name = auth::effective_account(&st.cfg, &store, h).and_then(|a| a["username"].as_str().map(str::to_string)).unwrap_or_default();
    if required && (name.is_empty() || name == auth::LOCAL_USERNAME) { return Err(json_err(401, json!("Akış için giriş yapın."))); }
    Ok((if name == auth::LOCAL_USERNAME { String::new() } else { name }, store))
}

async fn online(st: &AppState) -> HashSet<String> { st.hub.as_ref().expect("hub").presence().await.online.into_iter().collect() }

fn done(r: Result<Value, crate::users::AuthError>) -> Res { r.map(Json).map_err(auth_err) }

async fn list(State(st): State<AppState>, Query(q): Query<HashMap<String, String>>, h: HeaderMap) -> Res {
    let (me, store) = user(&st, &h, false).await?;
    let g = |k: &str, d: &str| q.get(k).cloned().unwrap_or_else(|| d.to_string());
    done(fx::list_posts(db(&st), &st.cfg, &store, &me, &g("tab", "all"), &g("sort", "new"), &g("topic", ""), &g("before", ""), &online(&st).await).await)
}

async fn create(State(st): State<AppState>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let mut errs = vec![];
    let mut get = |n: &str, max: usize| field(&b, n, 0, max, Some("")).map_err(|e| errs.push(e)).unwrap_or_default();
    let p = fx::NewPost { text: get("text", fx::MAX_TEXT), topic: get("topic", 40), media_url: get("media_url", 200), media_kind: get("media_kind", 20), link_url: get("link_url", 400), invite_code: get("invite_code", 40), community_id: get("community_id", 24) };
    if !errs.is_empty() { return Err(json_err(422, Value::Array(errs))); }
    let (me, store) = user(&st, &h, true).await?;
    done(fx::create_post(db(&st), &st.cfg, &store, &me, p).await)
}

async fn suggestions(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (me, store) = user(&st, &h, false).await?;
    let docs = crate::communities::all(&st.cfg, st.db.as_deref()).await.map_err(|e| json_err(500, json!(e)))?;
    done(fx::suggestions(db(&st), &st.cfg, &store, &docs, &me, &online(&st).await).await)
}

async fn read_notes(State(st): State<AppState>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h, true).await?;
    done(fx::get_notes(db(&st), &me).await)
}

async fn write_notes(State(st): State<AppState>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let text = field(&b, "text", 0, 8000, Some("")).map_err(|e| json_err(422, json!([e])))?;
    let (me, _) = user(&st, &h, true).await?;
    done(fx::save_notes(db(&st), &me, &text).await)
}

async fn follow(State(st): State<AppState>, Path(u): Path<String>, h: HeaderMap) -> Res {
    let (me, store) = user(&st, &h, true).await?;
    done(fx::follow(db(&st), &st.cfg, &store, &me, &u).await)
}

async fn unfollow(State(st): State<AppState>, Path(u): Path<String>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h, true).await?;
    done(fx::unfollow(db(&st), &me, &u).await)
}

async fn like(State(st): State<AppState>, Path(id): Path<String>, h: HeaderMap) -> Res {
    let (me, _) = user(&st, &h, true).await?;
    done(fx::toggle_like(db(&st), &me, &id).await)
}

async fn comments(State(st): State<AppState>, Path(id): Path<String>, h: HeaderMap) -> Res {
    let (_, store) = user(&st, &h, false).await?;
    done(fx::list_comments(db(&st), &st.cfg, &store, &id, &online(&st).await).await)
}

async fn comment(State(st): State<AppState>, Path(id): Path<String>, req: Request) -> Res {
    let (h, _, b) = read_body(req).await?;
    let text = field(&b, "text", 1, fx::MAX_COMMENT, None).map_err(|e| json_err(422, json!([e])))?;
    let (me, store) = user(&st, &h, true).await?;
    done(fx::add_comment(db(&st), &st.cfg, &store, &me, &id, &text).await)
}

async fn view(State(st): State<AppState>, Path(id): Path<String>) -> Res { done(fx::bump_views(db(&st), &id).await) }
